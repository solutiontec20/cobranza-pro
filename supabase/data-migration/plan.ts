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

// Credential state of each environment: it describes the PIN that lives in that environment's
// auth.users, so digests leave it out and --replace keeps the target's values (S10, S11).
export const CREDENTIAL_COLUMNS = [
  'must_change_pin',
  'credentials_invalid_before',
  'failed_pin_attempts',
  'pin_locked_at',
  'pin_locked_until',
  'pin_changed_at',
] as const;

// --replace compares these by id and content: after the first copy, both sides kept numbering
// new rows from the same ids.
export const AUDIT_TABLES = ['private.audit_log', 'private.access_control_audit_log'] as const;

// No audit trigger records their updates, so updated_at is the only trace of a target change.
export const UNAUDITED_TABLES = ['public.cash_expenses', 'public.cash_allowance_requests'] as const;

export const COMMANDS = ['preflight', 'users', 'data', 'verify'] as const;
export type Command = (typeof COMMANDS)[number];

const WRITE_COMMANDS: ReadonlySet<Command> = new Set(['users', 'data']);
const REPLACE_COMMANDS: ReadonlySet<Command> = new Set(['preflight', 'data']);
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

export interface CliOptions {
  command: Command;
  commit: boolean;
  confirmTarget: string | undefined;
  hidePins: boolean;
  replace: boolean;
}

export interface AuditChange {
  tableName: string;
  action: string;
  oldData: unknown;
  newData: unknown;
}

// What --replace compares between the DEV snapshot and the target, by table (S9).
export interface ReplaceState {
  // Primary keys of the tables compared by key only.
  keys: Record<string, readonly string[]>;
  // md5 of every row of AUDIT_TABLES, by id.
  audit: Record<string, Readonly<Record<string, string>>>;
  // updated_at of every row of UNAUDITED_TABLES, by primary key, as fixed-width UTC text.
  updatedAt: Record<string, Readonly<Record<string, string>>>;
}

export interface TargetReplaceState extends ReplaceState {
  // What each target private.audit_log row changed, by id.
  auditChanges: Readonly<Record<string, AuditChange>>;
}

export interface ReplaceCheck {
  keptProfiles: number;
  discardedAuditRows: number;
  blockers: string[];
}

export interface SequenceState {
  lastValue: bigint;
  isCalled: boolean;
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
  'Usage: migrate.ts <preflight|users|data|verify> [--replace] [--commit --confirm-target=<label>] [--hide-pins]';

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
    replace: false,
  };

  for (const flag of flags) {
    if (flag === '--commit') options.commit = true;
    else if (flag === '--hide-pins') options.hidePins = true;
    else if (flag === '--replace') options.replace = true;
    else if (flag.startsWith('--confirm-target=')) {
      options.confirmTarget = flag.slice('--confirm-target='.length);
    } else throw new Error(`Unknown option "${flag}". ${USAGE}`);
  }

  if (options.commit && !WRITE_COMMANDS.has(options.command)) {
    throw new Error(`"${options.command}" is read-only and does not accept --commit.`);
  }
  if (options.replace && !REPLACE_COMMANDS.has(options.command)) {
    throw new Error(`"${options.command}" does not accept --replace.`);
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
  const credentials = new Set<string>(CREDENTIAL_COLUMNS);
  return columns.filter((column) => !credentials.has(column));
}

// Without --replace the target must be empty (S4); with it, checkReplace decides instead.
export function blockingTargetRows(
  rowCounts: Readonly<Record<string, number>>,
  replace: boolean,
): string[] {
  if (replace) return [];
  return Object.entries(rowCounts)
    .filter(([, rows]) => rows > 0)
    .map(([table, rows]) => `${table} (${rows})`);
}

const PROFILE_ACTIVITY_COLUMNS = new Set<string>([...CREDENTIAL_COLUMNS, 'updated_at']);
const SHOWN_KEYS = 3;

export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

// A few primary keys identify the rows without printing their contents.
function someKeys(keys: readonly string[]): string {
  const sorted = [...keys].sort();
  const shown = sorted.slice(0, SHOWN_KEYS).join(', ');
  return sorted.length > SHOWN_KEYS ? `${shown}, ...` : shown;
}

function notInDev(table: string, keys: readonly string[]): string[] {
  if (keys.length === 0) return [];
  return [
    `${table} has ${plural(keys.length, 'target row')} that DEV does not have (${someKeys(keys)}).`,
  ];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// A login or a PIN change: an UPDATE of a profile that only changed credential columns and
// updated_at. A successful login of a profile without failed attempts only changes updated_at.
function isCredentialActivity(change: AuditChange | undefined): boolean {
  if (change?.tableName !== 'profiles' || change.action !== 'UPDATE') return false;
  const { oldData, newData } = change;
  if (!isRecord(oldData) || !isRecord(newData)) return false;
  const columns = new Set([...Object.keys(oldData), ...Object.keys(newData)]);
  return [...columns].every(
    (column) =>
      PROFILE_ACTIVITY_COLUMNS.has(column) ||
      JSON.stringify(oldData[column]) === JSON.stringify(newData[column]),
  );
}

// S9: what --replace keeps, what it discards, and the target data it would lose without notice.
export function checkReplace(dev: ReplaceState, target: TargetReplaceState): ReplaceCheck {
  const check: ReplaceCheck = { keptProfiles: 0, discardedAuditRows: 0, blockers: [] };

  for (const [table, keys] of Object.entries(target.keys)) {
    const devKeys = new Set(dev.keys[table]);
    check.blockers.push(
      ...notInDev(
        table,
        keys.filter((key) => !devKeys.has(key)),
      ),
    );
    if (table === 'public.profiles') {
      check.keptProfiles = keys.filter((key) => devKeys.has(key)).length;
    }
  }

  for (const [table, rows] of Object.entries(target.updatedAt)) {
    const devRows = dev.updatedAt[table] ?? {};
    const keys = Object.keys(rows);
    check.blockers.push(
      ...notInDev(
        table,
        keys.filter((key) => !Object.hasOwn(devRows, key)),
      ),
    );
    // Fixed-width text, so string order is time order.
    const later = keys.filter((key) => Object.hasOwn(devRows, key) && rows[key] > devRows[key]);
    if (later.length) {
      check.blockers.push(
        `${table} has ${plural(later.length, 'row')} updated in the target after DEV (${someKeys(later)}).`,
      );
    }
  }

  for (const [table, rows] of Object.entries(target.audit)) {
    const devRows = dev.audit[table] ?? {};
    const missing = Object.keys(rows).filter(
      (id) => !Object.hasOwn(devRows, id) || devRows[id] !== rows[id],
    );
    const discarded = new Set(
      table === 'private.audit_log'
        ? missing.filter((id) => isCredentialActivity(target.auditChanges[id]))
        : [],
    );
    check.discardedAuditRows += discarded.size;
    check.blockers.push(
      ...notInDev(
        table,
        missing.filter((id) => !discarded.has(id)),
      ),
    );
  }
  return check;
}

// setval is not rolled back. If a --replace commit failed after aligning, the target would keep
// its own rows, which the sequence already handed out, so it never moves backwards (S8).
export function replaceSequenceState(maxId: bigint | null, current: SequenceState): SequenceState {
  const nextFromRows = (maxId ?? 0n) + 1n;
  const nextFromSequence = current.isCalled ? current.lastValue + 1n : current.lastValue;
  const next = nextFromRows > nextFromSequence ? nextFromRows : nextFromSequence;
  return next > 1n ? { lastValue: next - 1n, isCalled: true } : { lastValue: 1n, isCalled: false };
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
