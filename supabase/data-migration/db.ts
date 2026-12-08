import postgres from 'postgres';
import {
  AUDIT_TABLES,
  COPIED_TABLES,
  CREDENTIAL_COLUMNS,
  digestColumns,
  REMAPPED_TABLE,
  replaceSequenceState,
  UNAUDITED_TABLES,
  type AuditChange,
  type AuthUser,
  type ReplaceState,
  type SourceUser,
  type TableStats,
  type TargetReplaceState,
} from './plan.ts';

export type Sql = postgres.Sql;
export type Tx = postgres.TransactionSql;

export interface Column {
  name: string;
  type: string;
  notNull: boolean;
  generated: boolean;
  identity: boolean;
}

export interface SchemaState {
  migrations: string[];
  tables: string[];
  columns: Map<string, Column[]>;
  config: string[];
  rowCounts: Record<string, number>;
}

export interface Snapshot {
  stats: Record<string, TableStats>;
  payloads: Record<string, string>;
  roleAssignments: string;
}

export interface CollectorSummary {
  collector: string;
  customers: number;
  activeLoans: number;
  outstanding: string;
  collected: string;
  blacklisted: number;
}

const ROLE_ASSIGNMENTS_QUERY = `
  select assignment.profile_id, role_row.slug, assignment.assigned_by, assignment.assigned_at
  from private.profile_access_roles assignment
  join private.access_roles role_row on role_row.id = assignment.role_id`;

const COPY_SET = [...COPIED_TABLES, REMAPPED_TABLE];
const AUDITED = new Set<string>(AUDIT_TABLES);
const UNAUDITED = new Set<string>(UNAUDITED_TABLES);

export function connect(url: string, label: string): Sql {
  return postgres(url, {
    ssl: label === 'local' ? false : 'require',
    prepare: false,
    max: 1,
    onnotice: () => {},
  });
}

function quoteIdent(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

function quoteTable(table: string): string {
  const [schema, name] = table.split('.');
  return `${quoteIdent(schema)}.${quoteIdent(name)}`;
}

function columnsOf(columns: Map<string, Column[]>, table: string): Column[] {
  const tableColumns = columns.get(table);
  if (!tableColumns) throw new Error(`No column definition found for ${table}.`);
  return tableColumns;
}

// Digests compare text renderings, so both sessions must render values identically.
export async function normalizeSession(tx: Tx): Promise<void> {
  await tx`set local timezone = 'UTC'`;
  await tx`set local datestyle = 'ISO, YMD'`;
  await tx`set local intervalstyle = 'postgres'`;
}

export function columnSignatures(columns: Map<string, Column[]>): string[] {
  return [...columns].flatMap(([table, tableColumns]) =>
    tableColumns.map((column) =>
      [
        `${table}.${column.name} ${column.type}`,
        column.notNull ? 'not null' : '',
        column.generated ? 'generated' : '',
        column.identity ? 'identity' : '',
      ]
        .filter(Boolean)
        .join(' '),
    ),
  );
}

export async function readSchemaState(tx: Tx): Promise<SchemaState> {
  const migrations = await tx`
    select version from supabase_migrations.schema_migrations order by version`;

  const columnRows = await tx`
    select n.nspname || '.' || c.relname as table_name,
      a.attname as name,
      format_type(a.atttypid, a.atttypmod) as type,
      a.attnotnull as not_null,
      a.attgenerated <> '' as generated,
      a.attidentity <> '' as identity
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'private')
      and c.relkind in ('r', 'p')
      and a.attnum > 0
      and not a.attisdropped
    order by 1, a.attnum`;

  const columns = new Map<string, Column[]>();
  for (const row of columnRows) {
    const table = String(row.table_name);
    const tableColumns = columns.get(table) ?? [];
    tableColumns.push({
      name: String(row.name),
      type: String(row.type),
      notNull: Boolean(row.not_null),
      generated: Boolean(row.generated),
      identity: Boolean(row.identity),
    });
    columns.set(table, tableColumns);
  }

  const config = await tx`
    select 'permission ' || code || ' ' || module || ' ' || action || ' ' || risk_level
      || ' ' || active as item
    from private.access_permissions
    union all
    select 'role ' || slug || ' ' || is_system || ' ' || active from private.access_roles
    union all
    select 'grant ' || role_row.slug || ' ' || grant_row.permission_code
    from private.access_role_permissions grant_row
    join private.access_roles role_row on role_row.id = grant_row.role_id
    union all
    select 'schedule ' || start_time || ' ' || end_time || ' ' || timezone
    from private.collector_access_schedule`;

  const rowCounts: Record<string, number> = {};
  for (const table of [...COPIED_TABLES, REMAPPED_TABLE]) {
    if (!columns.has(table)) continue;
    const [row] = await tx.unsafe(`select count(*)::int as n from ${quoteTable(table)}`);
    rowCounts[table] = Number(row.n);
  }

  return {
    migrations: migrations.map((row) => String(row.version)),
    tables: [...columns.keys()],
    columns,
    config: config.map((row) => String(row.item)),
    rowCounts,
  };
}

export async function readSourceUsers(tx: Tx): Promise<SourceUser[]> {
  const rows = await tx`
    select p.id::text as id, p.dni, p.full_name, p.role::text as role, u.email
    from public.profiles p
    left join auth.users u on u.id = p.id
    order by p.role, p.full_name`;

  return rows.map((row) => {
    if (!row.email) throw new Error(`Profile ${row.id} has no Auth user in DEV.`);
    return {
      id: String(row.id),
      email: String(row.email),
      dni: String(row.dni),
      fullName: String(row.full_name),
      role: String(row.role),
    };
  });
}

export async function readAuthUsers(tx: Tx): Promise<AuthUser[]> {
  const rows = await tx`select id::text as id, coalesce(email, '') as email from auth.users`;
  return rows.map((row) => ({ id: String(row.id), email: String(row.email) }));
}

async function digestQuery(tx: Tx, query: string): Promise<TableStats> {
  const [row] = await tx.unsafe(`
    select count(*)::int as rows,
      md5(coalesce(string_agg(x::text, E'\\n' order by x::text collate "C"), '')) as digest
    from (${query}) x`);
  return { rows: Number(row.rows), digest: String(row.digest) };
}

export async function readStats(
  tx: Tx,
  columns: Map<string, Column[]>,
): Promise<Record<string, TableStats>> {
  const stats: Record<string, TableStats> = {};
  for (const table of COPIED_TABLES) {
    const names = columnsOf(columns, table).map((column) => column.name);
    const list = digestColumns(table, names).map(quoteIdent).join(', ');
    stats[table] = await digestQuery(tx, `select ${list} from ${quoteTable(table)}`);
  }
  stats[REMAPPED_TABLE] = await digestQuery(tx, ROLE_ASSIGNMENTS_QUERY);
  return stats;
}

export async function readSnapshot(tx: Tx, columns: Map<string, Column[]>): Promise<Snapshot> {
  const payloads: Record<string, string> = {};
  for (const table of COPIED_TABLES) {
    const [row] = await tx.unsafe(
      `select coalesce(json_agg(t), '[]'::json)::text as payload from ${quoteTable(table)} t`,
    );
    payloads[table] = String(row.payload);
  }

  const [roles] = await tx.unsafe(
    `select coalesce(json_agg(x), '[]'::json)::text as payload from (${ROLE_ASSIGNMENTS_QUERY}) x`,
  );

  return { stats: await readStats(tx, columns), payloads, roleAssignments: String(roles.payload) };
}

// Runs in replica mode: history is inserted exactly as it is, without re-running
// business triggers (audit, validated cash days, payment validations) or FK triggers.
export async function copySnapshot(
  tx: Tx,
  snapshot: Snapshot,
  columns: Map<string, Column[]>,
): Promise<void> {
  await tx`set local session_replication_role = replica`;

  for (const table of COPIED_TABLES) {
    const insertable = columnsOf(columns, table).filter((column) => !column.generated);
    const list = insertable.map((column) => quoteIdent(column.name)).join(', ');
    const overriding = insertable.some((column) => column.identity)
      ? ' overriding system value'
      : '';
    // `$1::text::json`, not `$1::json`: postgres.js asks the server for the parameter type and
    // would JSON.stringify a json parameter again, turning the payload into a JSON string.
    await tx.unsafe(
      `insert into ${quoteTable(table)} (${list})${overriding}
       select ${list} from json_populate_recordset(null::${quoteTable(table)}, $1::text::json)`,
      [snapshot.payloads[table]],
    );
  }

  await tx.unsafe(
    `insert into private.profile_access_roles (profile_id, role_id, assigned_by, assigned_at)
     select x.profile_id, role_row.id, x.assigned_by, x.assigned_at
     from json_to_recordset($1::text::json)
       as x(profile_id uuid, slug text, assigned_by uuid, assigned_at timestamptz)
     join private.access_roles role_row on role_row.slug = x.slug`,
    [snapshot.roleAssignments],
  );

  await tx`
    update public.profiles
    set must_change_pin = true,
      credentials_invalid_before = date_trunc('second', clock_timestamp()),
      failed_pin_attempts = 0,
      pin_locked_at = null,
      pin_locked_until = null`;
}

// setval is not transactional, so this only runs right before a real commit.
export async function alignIdentitySequences(
  tx: Tx,
  columns: Map<string, Column[]>,
  replace = false,
): Promise<string[]> {
  const aligned: string[] = [];
  for (const table of COPIED_TABLES) {
    for (const column of columnsOf(columns, table).filter((item) => item.identity)) {
      if (replace) {
        await keepSequenceAhead(tx, table, column.name);
      } else {
        const name = quoteIdent(column.name);
        await tx.unsafe(
          `select setval(pg_get_serial_sequence($1, $2), coalesce(max(${name}), 1),
             max(${name}) is not null)
           from ${quoteTable(table)}`,
          [quoteTable(table), column.name],
        );
      }
      aligned.push(`${table}.${column.name}`);
    }
  }
  return aligned;
}

// With --replace the sequence may already be past the copied ids; it never moves backwards (S8).
async function keepSequenceAhead(tx: Tx, table: string, column: string): Promise<void> {
  const [row] = await tx.unsafe(
    `select pg_get_serial_sequence($1, $2) as sequence, max(${quoteIdent(column)})::text as max_id
     from ${quoteTable(table)}`,
    [quoteTable(table), column],
  );
  // The catalog returns the sequence name already quoted.
  const [current] = await tx.unsafe(
    `select last_value::text as last_value, is_called from ${String(row.sequence)}`,
  );
  const next = replaceSequenceState(row.max_id === null ? null : BigInt(row.max_id), {
    lastValue: BigInt(current.last_value),
    isCalled: Boolean(current.is_called),
  });
  await tx.unsafe('select setval($1::regclass, $2::bigint, $3::boolean)', [
    String(row.sequence),
    next.lastValue.toString(),
    next.isCalled,
  ]);
}

// One text expression per primary key, such as t."id"::text, to compare rows between databases.
async function readKeyExpressions(tx: Tx): Promise<Map<string, string>> {
  const rows = await tx`
    select n.nspname || '.' || c.relname as table_name,
      case when count(*) = 1 then min(format('t.%I::text', a.attname))
        else 'row(' || string_agg(format('t.%I', a.attname), ', ' order by k.ord) || ')::text'
      end as expression
    from pg_constraint con
    join pg_class c on c.oid = con.conrelid
    join pg_namespace n on n.oid = c.relnamespace
    cross join lateral unnest(con.conkey) with ordinality as k(attnum, ord)
    join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.attnum
    where con.contype = 'p' and n.nspname in ('public', 'private')
    group by n.nspname, c.relname`;
  return new Map(rows.map((row) => [String(row.table_name), String(row.expression)]));
}

function byKey(rows: readonly postgres.Row[]): Record<string, string> {
  return Object.fromEntries(rows.map((row) => [String(row.key), String(row.value)]));
}

// What --replace compares (S9). Run it after normalizeSession: the md5 compares text renderings.
export async function readReplaceState(tx: Tx): Promise<ReplaceState> {
  const keyOf = await readKeyExpressions(tx);
  const state: ReplaceState = { keys: {}, audit: {}, updatedAt: {} };
  for (const table of COPY_SET) {
    const key = keyOf.get(table);
    if (!key) throw new Error(`${table} is missing or has no primary key.`);
    const source = `from ${quoteTable(table)} t`;
    if (AUDITED.has(table)) {
      state.audit[table] = byKey(
        await tx.unsafe(`select ${key} as key, md5(t::text) as value ${source}`),
      );
    } else if (UNAUDITED.has(table)) {
      state.updatedAt[table] = byKey(
        await tx.unsafe(
          `select ${key} as key,
             to_char(t.updated_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI:SS.US') as value
           ${source}`,
        ),
      );
    } else {
      const rows = await tx.unsafe(`select ${key} as key ${source}`);
      state.keys[table] = rows.map((row) => String(row.key));
    }
  }
  return state;
}

function parseJson(value: unknown): unknown {
  return value === null ? null : JSON.parse(String(value));
}

export async function readTargetReplaceState(tx: Tx): Promise<TargetReplaceState> {
  const rows = await tx`
    select id::text as id, table_name, action, old_data::text as old_data,
      new_data::text as new_data
    from private.audit_log`;
  const auditChanges: Record<string, AuditChange> = {};
  for (const row of rows) {
    auditChanges[String(row.id)] = {
      tableName: String(row.table_name),
      action: String(row.action),
      oldData: parseJson(row.old_data),
      newData: parseJson(row.new_data),
    };
  }
  return { ...(await readReplaceState(tx)), auditChanges };
}

// EXCLUSIVE blocks every write to the copy set, logins included, until the transaction ends; plain
// reads keep working. The timeout keeps a long wait from queueing every target write behind it.
export async function lockCopySet(tx: Tx): Promise<void> {
  await tx`set local lock_timeout = '10s'`;
  await tx.unsafe(`lock table ${COPY_SET.map(quoteTable).join(', ')} in exclusive mode`);
}

export async function readTargetCredentials(tx: Tx): Promise<string> {
  const list = CREDENTIAL_COLUMNS.map(quoteIdent).join(', ');
  const [row] = await tx.unsafe(
    `select coalesce(json_agg(x), '[]'::json)::text as payload
     from (select id, ${list} from public.profiles) x`,
  );
  return String(row.payload);
}

// Replica mode: no trigger runs, so validated cash days can be emptied and nothing cascades into the
// seeded configuration. Children go first; findOrphans checks every foreign key after the copy.
export async function deleteCopySet(tx: Tx): Promise<void> {
  await tx`set local session_replication_role = replica`;
  for (const table of [...COPY_SET].reverse()) {
    await tx.unsafe(`delete from ${quoteTable(table)}`);
  }
}

// Profiles the target already had get back its credential state (S10); new ones keep the reset
// that copySnapshot applied.
export async function keepTargetCredentials(tx: Tx, credentials: string): Promise<void> {
  const assignments = CREDENTIAL_COLUMNS.map(
    (column) => `${quoteIdent(column)} = kept.${quoteIdent(column)}`,
  ).join(', ');
  await tx.unsafe(
    `update public.profiles p set ${assignments}
     from json_populate_recordset(null::public.profiles, $1::text::json) kept
     where kept.id = p.id`,
    [credentials],
  );
}

// Replica mode skipped every FK check, so each foreign key is verified explicitly.
export async function findOrphans(tx: Tx): Promise<string[]> {
  const checks = await tx`
    select con.conname as name,
      format(
        'select count(*)::int as n from %I.%I c where %s and not exists '
          || '(select 1 from %I.%I p where %s)',
        child_ns.nspname, child.relname,
        string_agg(format('c.%I is not null', child_col.attname), ' and ' order by k.ord),
        parent_ns.nspname, parent.relname,
        string_agg(format('p.%I = c.%I', parent_col.attname, child_col.attname), ' and '
          order by k.ord)
      ) as query
    from pg_constraint con
    join pg_class child on child.oid = con.conrelid
    join pg_namespace child_ns on child_ns.oid = child.relnamespace
    join pg_class parent on parent.oid = con.confrelid
    join pg_namespace parent_ns on parent_ns.oid = parent.relnamespace
    cross join lateral unnest(con.conkey, con.confkey)
      with ordinality as k(child_attnum, parent_attnum, ord)
    join pg_attribute child_col
      on child_col.attrelid = con.conrelid and child_col.attnum = k.child_attnum
    join pg_attribute parent_col
      on parent_col.attrelid = con.confrelid and parent_col.attnum = k.parent_attnum
    where con.contype = 'f' and child_ns.nspname in ('public', 'private')
    group by con.oid, con.conname, child_ns.nspname, child.relname, parent_ns.nspname,
      parent.relname
    order by con.conname`;

  const orphans: string[] = [];
  for (const check of checks) {
    const [row] = await tx.unsafe(String(check.query));
    if (Number(row.n) > 0) orphans.push(`${check.name}: ${row.n} rows point to missing records.`);
  }
  return orphans;
}

export async function collectorSummary(tx: Tx): Promise<CollectorSummary[]> {
  const rows = await tx`
    select p.full_name,
      (select count(*)::int from public.customers c where c.collector_id = p.id) as customers,
      (select count(*)::int
         from public.loans l
         join public.customers c on c.id = l.customer_id
        where c.collector_id = p.id and l.status = 'active') as active_loans,
      (select coalesce(sum(s.outstanding_amount), 0)::text
         from public.customer_financial_status s
         join public.customers c on c.id = s.customer_id
        where c.collector_id = p.id) as outstanding,
      (select coalesce(sum(pay.amount), 0)::text
         from public.payments pay
        where pay.collector_id = p.id and pay.status = 'posted') as collected,
      (select count(*)::int
         from public.customer_financial_status s
         join public.customers c on c.id = s.customer_id
        where c.collector_id = p.id and s.is_blacklisted) as blacklisted
    from public.profiles p
    where p.role = 'collector'
    order by p.full_name collate "C", p.id`;

  return rows.map((row) => ({
    collector: String(row.full_name),
    customers: Number(row.customers),
    activeLoans: Number(row.active_loans),
    outstanding: String(row.outstanding),
    collected: String(row.collected),
    blacklisted: Number(row.blacklisted),
  }));
}
