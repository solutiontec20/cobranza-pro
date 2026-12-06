export const DEV_PROJECT_REF = 'idwbhwfyfvyaqsefvlnc';

export const COPIED_TABLES = [
  'public.profiles',
  'public.customers',
  'public.loans',
  'public.installments',
  'public.payments',
  'public.payment_allocations',
  'public.cash_movements',
  'public.cash_closures',
  'public.cash_expenses',
  'public.cash_allowance_requests',
  'public.correction_requests',
  'public.correction_request_reads',
  'private.audit_log',
  'private.access_control_audit_log',
] as const;

// Role ids are generated per project, so assignments travel by role slug.
export const REMAPPED_TABLE = 'private.profile_access_roles';

// Seeded by migrations in every project; they must already match, never be copied.
export const CONFIG_TABLES = [
  'private.access_permissions',
  'private.access_roles',
  'private.access_role_permissions',
  'private.collector_access_schedule',
] as const;

// Same state that admin_prepare_collector_pin_reset leaves after issuing a temporary PIN.
export const PROFILE_RESET_COLUMNS = [
  'must_change_pin',
  'credentials_invalid_before',
  'failed_pin_attempts',
  'pin_locked_at',
  'pin_locked_until',
] as const;

export const COMMANDS = ['preflight', 'users', 'data', 'verify'] as const;
export type Command = (typeof COMMANDS)[number];

const WRITE_COMMANDS: ReadonlySet<Command> = new Set(['users', 'data']);
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

export interface CliOptions {
  command: Command;
  commit: boolean;
  confirmTarget: string | undefined;
  hidePins: boolean;
}

export interface AuthUser {
  id: string;
  email: string;
}

export interface SourceUser extends AuthUser {
  dni: string;
  fullName: string;
  role: string;
}

export interface UserPlan {
  create: SourceUser[];
  existing: SourceUser[];
  conflicts: string[];
}

export interface TableStats {
  rows: number;
  digest: string;
}

export const USAGE =
  'Usage: migrate.ts <preflight|users|data|verify> [--commit --confirm-target=<label>] [--hide-pins]';

// Never echo the input: a database URL carries the password.
function parseUrl(value: string, variable: string): URL {
  try {
    return new URL(value);
  } catch {
    throw new Error(
      `${variable} is not a valid URL. Percent-encode special characters in the password.`,
    );
  }
}

export function databaseLabel(dbUrl: string, variable: string): string {
  const url = parseUrl(dbUrl, variable);
  if (LOCAL_HOSTS.has(url.hostname)) return 'local';

  const pooler = /^postgres\.([a-z0-9]{20})$/.exec(url.username);
  if (pooler) return pooler[1];

  const direct = /^db\.([a-z0-9]{20})\.supabase\.co$/.exec(url.hostname);
  if (direct) return direct[1];

  throw new Error(`Cannot identify the Supabase project of ${variable} (host "${url.hostname}").`);
}

export function apiLabel(apiUrl: string, variable: string): string {
  const url = parseUrl(apiUrl, variable);
  if (LOCAL_HOSTS.has(url.hostname)) return 'local';

  const hosted = /^([a-z0-9]{20})\.supabase\.co$/.exec(url.hostname);
  if (hosted) return hosted[1];

  throw new Error(`Cannot identify the Supabase project of ${variable} (host "${url.hostname}").`);
}

export function assertProjects(sourceLabel: string, targetLabel: string): void {
  if (sourceLabel !== DEV_PROJECT_REF) {
    throw new Error(`The source must be DEV (${DEV_PROJECT_REF}), not "${sourceLabel}".`);
  }
  if (targetLabel === sourceLabel) {
    throw new Error('The target cannot be the DEV project.');
  }
}

export function parseCli(args: readonly string[]): CliOptions {
  const [command, ...flags] = args;
  if (!COMMANDS.includes(command as Command)) throw new Error(USAGE);

  const options: CliOptions = {
    command: command as Command,
    commit: false,
    confirmTarget: undefined,
    hidePins: false,
  };

  for (const flag of flags) {
    if (flag === '--commit') options.commit = true;
    else if (flag === '--hide-pins') options.hidePins = true;
    else if (flag.startsWith('--confirm-target=')) {
      options.confirmTarget = flag.slice('--confirm-target='.length);
    } else throw new Error(`Unknown option "${flag}". ${USAGE}`);
  }

  if (options.commit && !WRITE_COMMANDS.has(options.command)) {
    throw new Error(`"${options.command}" is read-only and does not accept --commit.`);
  }
  return options;
}

export function assertCommitConfirmed(options: CliOptions, targetLabel: string): void {
  if (!options.commit) return;
  if (options.confirmTarget !== targetLabel) {
    throw new Error(`--commit writes to "${targetLabel}"; add --confirm-target=${targetLabel}.`);
  }
  if (options.hidePins && targetLabel !== 'local') {
    throw new Error('--hide-pins only works on the local stack; elsewhere the PINs would be lost.');
  }
}

export function diffSets(
  expected: Iterable<string>,
  actual: Iterable<string>,
): { missing: string[]; extra: string[] } {
  const want = new Set(expected);
  const have = new Set(actual);
  return {
    missing: [...want].filter((value) => !have.has(value)).sort(),
    extra: [...have].filter((value) => !want.has(value)).sort(),
  };
}

export function classifyTables(found: readonly string[]): { unknown: string[]; missing: string[] } {
  const { missing, extra } = diffSets([...COPIED_TABLES, REMAPPED_TABLE, ...CONFIG_TABLES], found);
  return { unknown: extra, missing };
}

export function digestColumns(table: string, columns: readonly string[]): string[] {
  if (table !== 'public.profiles') return [...columns];
  const reset = new Set<string>(PROFILE_RESET_COLUMNS);
  return columns.filter((column) => !reset.has(column));
}

export function loginEmail(dni: string): string {
  return `${dni}@auth.cobranzapro.local`;
}

export function planUsers(source: readonly SourceUser[], target: readonly AuthUser[]): UserPlan {
  const emailById = new Map(target.map((user) => [user.id, user.email.toLowerCase()]));
  const idByEmail = new Map(target.map((user) => [user.email.toLowerCase(), user.id]));
  const plan: UserPlan = { create: [], existing: [], conflicts: [] };

  for (const user of source) {
    const email = user.email.toLowerCase();
    if (email !== loginEmail(user.dni)) {
      plan.conflicts.push(`${user.id}: the DEV email does not match the login email of its DNI.`);
      continue;
    }

    const targetEmail = emailById.get(user.id);
    const targetId = idByEmail.get(email);
    if (targetEmail === undefined && targetId === undefined) plan.create.push(user);
    else if (targetEmail === email && targetId === user.id) plan.existing.push(user);
    else
      plan.conflicts.push(`${user.id}: the target already uses this id or email for another user.`);
  }
  return plan;
}

export function compareStats(
  source: Readonly<Record<string, TableStats>>,
  target: Readonly<Record<string, TableStats>>,
): string[] {
  const problems: string[] = [];
  for (const [table, expected] of Object.entries(source)) {
    const actual = target[table];
    if (!actual) {
      problems.push(`${table}: missing in the target.`);
      continue;
    }
    if (actual.rows !== expected.rows) {
      problems.push(`${table}: ${actual.rows} rows, expected ${expected.rows}.`);
    }
    if (actual.digest !== expected.digest) problems.push(`${table}: content differs from DEV.`);
  }
  return problems;
}
