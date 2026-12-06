import { assertEquals, assertFalse, assertStringIncludes, assertThrows } from '@std/assert';
import {
  apiLabel,
  assertCommitConfirmed,
  assertProjects,
  classifyTables,
  compareStats,
  COPIED_TABLES,
  CONFIG_TABLES,
  databaseLabel,
  DEV_PROJECT_REF,
  diffSets,
  digestColumns,
  parseCli,
  planUsers,
  REMAPPED_TABLE,
  type SourceUser,
} from './plan.ts';

const PROD_REF = 'abcdefghijklmnopqrst';
const DB = 'TARGET_DB_URL';
const API = 'TARGET_API_URL';

Deno.test('databaseLabel identifies local, pooler and direct connection strings', () => {
  assertEquals(
    databaseLabel('postgresql://postgres:postgres@127.0.0.1:54322/postgres', DB),
    'local',
  );
  assertEquals(
    databaseLabel('postgresql://postgres:postgres@localhost:54322/postgres', DB),
    'local',
  );
  assertEquals(
    databaseLabel(
      `postgresql://postgres.${PROD_REF}:secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres`,
      DB,
    ),
    PROD_REF,
  );
  assertEquals(
    databaseLabel(`postgresql://postgres:secret@db.${PROD_REF}.supabase.co:5432/postgres`, DB),
    PROD_REF,
  );
  assertThrows(() => databaseLabel('postgresql://postgres:secret@example.com:5432/postgres', DB));
});

Deno.test('databaseLabel never echoes the connection string it cannot parse', () => {
  const pooler = 'aws-0-us-east-1.pooler.supabase.com:5432/postgres';
  const cases = [
    [
      'FakePassword123',
      `postgresql://postgres.${PROD_REF}:FakePassword123@[POOLER-HOST]:5432/postgres`,
    ],
    ['fake#secret', `postgresql://postgres.${PROD_REF}:fake#secret@${pooler}`],
    ['fake/secret', `postgresql://postgres.${PROD_REF}:fake/secret@${pooler}`],
    ['fake?secret', `postgresql://postgres.${PROD_REF}:fake?secret@${pooler}`],
  ];
  for (const [password, url] of cases) {
    const error = assertThrows(() => databaseLabel(url, 'SOURCE_DB_URL'), Error);
    assertFalse(error.message.includes(password), error.message);
    assertStringIncludes(error.message, 'SOURCE_DB_URL');
  }
});

Deno.test('apiLabel identifies the local stack and hosted projects', () => {
  assertEquals(apiLabel('http://127.0.0.1:54321', API), 'local');
  assertEquals(apiLabel(`https://${PROD_REF}.supabase.co`, API), PROD_REF);
  assertThrows(() => apiLabel('https://example.com', API));
});

Deno.test('assertProjects only allows reading DEV and writing somewhere else', () => {
  assertProjects(DEV_PROJECT_REF, 'local');
  assertProjects(DEV_PROJECT_REF, PROD_REF);
  assertThrows(() => assertProjects(PROD_REF, 'local'));
  assertThrows(() => assertProjects(DEV_PROJECT_REF, DEV_PROJECT_REF));
});

Deno.test('parseCli reads the command and flags', () => {
  assertEquals(parseCli(['data', '--commit', '--confirm-target=local']), {
    command: 'data',
    commit: true,
    confirmTarget: 'local',
    hidePins: false,
  });
  assertEquals(parseCli(['users', '--hide-pins']), {
    command: 'users',
    commit: false,
    confirmTarget: undefined,
    hidePins: true,
  });
  assertThrows(() => parseCli([]));
  assertThrows(() => parseCli(['drop']));
  assertThrows(() => parseCli(['data', '--force']));
  assertThrows(() => parseCli(['verify', '--commit', '--confirm-target=local']));
  assertThrows(() => parseCli(['preflight', '--commit', '--confirm-target=local']));
});

Deno.test('assertCommitConfirmed requires the exact target label to commit', () => {
  assertCommitConfirmed(parseCli(['data']), PROD_REF);
  assertCommitConfirmed(parseCli(['data', '--commit', `--confirm-target=${PROD_REF}`]), PROD_REF);
  assertThrows(() => assertCommitConfirmed(parseCli(['data', '--commit']), PROD_REF));
  assertThrows(() =>
    assertCommitConfirmed(parseCli(['data', '--commit', '--confirm-target=local']), PROD_REF),
  );
});

Deno.test('assertCommitConfirmed only lets --hide-pins commit on the local stack', () => {
  assertCommitConfirmed(
    parseCli(['users', '--commit', '--confirm-target=local', '--hide-pins']),
    'local',
  );
  assertThrows(() =>
    assertCommitConfirmed(
      parseCli(['users', '--commit', `--confirm-target=${PROD_REF}`, '--hide-pins']),
      PROD_REF,
    ),
  );
});

Deno.test(
  'classifyTables reports tables outside the plan and planned tables that are missing',
  () => {
    const planned = [...COPIED_TABLES, REMAPPED_TABLE, ...CONFIG_TABLES];
    assertEquals(classifyTables(planned), { unknown: [], missing: [] });
    assertEquals(classifyTables([...planned.filter((t) => t !== 'public.loans'), 'public.notes']), {
      unknown: ['public.notes'],
      missing: ['public.loans'],
    });
  },
);

Deno.test('diffSets lists missing and extra values', () => {
  assertEquals(diffSets(['a', 'b', 'c'], ['b', 'c', 'd']), { missing: ['a'], extra: ['d'] });
  assertEquals(diffSets(['a'], ['a']), { missing: [], extra: [] });
});

Deno.test('digestColumns leaves out the profile columns reset by the migration', () => {
  assertEquals(
    digestColumns('public.profiles', [
      'id',
      'dni',
      'must_change_pin',
      'credentials_invalid_before',
      'failed_pin_attempts',
      'pin_locked_at',
      'pin_locked_until',
      'updated_at',
    ]),
    ['id', 'dni', 'updated_at'],
  );
  assertEquals(digestColumns('public.loans', ['id', 'status']), ['id', 'status']);
});

Deno.test('planUsers creates missing users and stops on any identity conflict', () => {
  const user = (id: string, dni: string): SourceUser => ({
    id,
    dni,
    email: `${dni}@auth.cobranzapro.local`,
    fullName: `User ${dni}`,
    role: 'collector',
  });
  const newUser = user('00000000-0000-0000-0000-000000000001', '11111111');
  const existing = user('00000000-0000-0000-0000-000000000002', '22222222');

  assertEquals(
    planUsers([newUser, existing], [{ id: existing.id, email: existing.email.toUpperCase() }]),
    { create: [newUser], existing: [existing], conflicts: [] },
  );

  const sameEmailOtherId = planUsers([newUser], [{ id: existing.id, email: newUser.email }]);
  assertEquals(sameEmailOtherId.create, []);
  assertEquals(sameEmailOtherId.conflicts.length, 1);

  const sameIdOtherEmail = planUsers([newUser], [{ id: newUser.id, email: 'x@example.com' }]);
  assertEquals(sameIdOtherEmail.create, []);
  assertEquals(sameIdOtherEmail.conflicts.length, 1);

  const emailNotFromDni = planUsers([{ ...newUser, email: 'other@example.com' }], []);
  assertEquals(emailNotFromDni.create, []);
  assertEquals(emailNotFromDni.conflicts.length, 1);
});

Deno.test('compareStats reports row count, digest and missing-table differences', () => {
  const source = {
    'public.loans': { rows: 2, digest: 'a' },
    'public.payments': { rows: 3, digest: 'b' },
    'public.customers': { rows: 1, digest: 'c' },
  };
  assertEquals(compareStats(source, structuredClone(source)), []);
  assertEquals(
    compareStats(source, {
      'public.loans': { rows: 1, digest: 'a' },
      'public.payments': { rows: 3, digest: 'x' },
    }).length,
    3,
  );
});
