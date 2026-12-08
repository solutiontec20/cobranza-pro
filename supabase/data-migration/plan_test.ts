import { assertEquals, assertFalse, assertStringIncludes, assertThrows } from '@std/assert';
import {
  apiLabel,
  assertCommitConfirmed,
  assertProjects,
  type AuditChange,
  blockingTargetRows,
  checkReplace,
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
  replaceSequenceState,
  type ReplaceState,
  type SourceUser,
  type TargetReplaceState,
} from './plan.ts';

const PROD_REF = 'abcdefghijklmnopqrst';
const DB = 'TARGET_DB_URL';
const API = 'TARGET_API_URL';

const uuid = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const EARLIER = '2026-12-06T00:31:00+00:00';
const LATER = '2026-12-07T09:15:00+00:00';

// DEV after the first copy: profile 3 was created in DEV afterwards.
function devRows(): ReplaceState {
  return {
    keys: {
      'public.profiles': [uuid(1), uuid(2), uuid(3)],
      'public.payments': [uuid(10)],
    },
    audit: {
      'private.audit_log': { '1': 'md5-1', '2': 'md5-2' },
      'private.access_control_audit_log': {},
    },
    updatedAt: { 'public.cash_expenses': { [uuid(20)]: '2026-12-07 10:00:00.000000' } },
  };
}

// The target as the first copy left it.
function targetRows(): TargetReplaceState {
  return {
    keys: {
      'public.profiles': [uuid(1), uuid(2)],
      'public.payments': [uuid(10)],
    },
    audit: {
      'private.audit_log': { '1': 'md5-1', '2': 'md5-2' },
      'private.access_control_audit_log': {},
    },
    updatedAt: { 'public.cash_expenses': { [uuid(20)]: '2026-12-07 10:00:00.000000' } },
    auditChanges: {},
  };
}

// An audit row of profile 1 whose old and new data differ only in `changed`.
function profileChange(
  changed: Record<string, [unknown, unknown]>,
  action = 'UPDATE',
  tableName = 'profiles',
): AuditChange {
  const row = { id: uuid(1), dni: '11111111', full_name: 'User 1', must_change_pin: false };
  const side = (index: 0 | 1) =>
    Object.fromEntries(Object.entries(changed).map(([column, values]) => [column, values[index]]));
  return { tableName, action, oldData: { ...row, ...side(0) }, newData: { ...row, ...side(1) } };
}

// Adds private.audit_log rows that only the target has, by id.
function withTargetAudit(
  target: TargetReplaceState,
  changes: Record<string, AuditChange>,
): TargetReplaceState {
  const digests = Object.fromEntries(Object.keys(changes).map((id) => [id, `target-md5-${id}`]));
  return {
    ...target,
    audit: {
      ...target.audit,
      'private.audit_log': { ...target.audit['private.audit_log'], ...digests },
    },
    auditChanges: { ...target.auditChanges, ...changes },
  };
}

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
    replace: false,
  });
  assertEquals(parseCli(['users', '--hide-pins']), {
    command: 'users',
    commit: false,
    confirmTarget: undefined,
    hidePins: true,
    replace: false,
  });
  assertThrows(() => parseCli([]));
  assertThrows(() => parseCli(['drop']));
  assertThrows(() => parseCli(['data', '--force']));
  assertThrows(() => parseCli(['verify', '--commit', '--confirm-target=local']));
  assertThrows(() => parseCli(['preflight', '--commit', '--confirm-target=local']));
});

Deno.test('parseCli accepts --replace only for preflight and data', () => {
  assertEquals(parseCli(['preflight', '--replace']).replace, true);
  assertEquals(parseCli(['data', '--replace', '--commit', `--confirm-target=${PROD_REF}`]), {
    command: 'data',
    commit: true,
    confirmTarget: PROD_REF,
    hidePins: false,
    replace: true,
  });
  assertThrows(
    () => parseCli(['verify', '--replace']),
    Error,
    '"verify" does not accept --replace.',
  );
  assertThrows(() => parseCli(['users', '--replace']), Error, '"users" does not accept --replace.');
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

Deno.test('digestColumns leaves out the six profile credential columns', () => {
  assertEquals(
    digestColumns('public.profiles', [
      'id',
      'dni',
      'must_change_pin',
      'credentials_invalid_before',
      'failed_pin_attempts',
      'pin_locked_at',
      'pin_locked_until',
      'pin_changed_at',
      'updated_at',
    ]),
    ['id', 'dni', 'updated_at'],
  );
  assertEquals(digestColumns('public.loans', ['id', 'status']), ['id', 'status']);
});

Deno.test('blockingTargetRows stops a target that has data unless --replace is used', () => {
  const rowCounts = { 'public.profiles': 4, 'public.loans': 0, 'private.audit_log': 354 };
  assertEquals(blockingTargetRows(rowCounts, false), [
    'public.profiles (4)',
    'private.audit_log (354)',
  ]);
  assertEquals(blockingTargetRows({ 'public.loans': 0 }, false), []);
  assertEquals(blockingTargetRows(rowCounts, true), []);
});

Deno.test(
  'checkReplace keeps the credential state of the profiles that exist on both sides',
  () => {
    // Profile 3 only exists in DEV: it is not kept and gets the temporary-PIN reset.
    assertEquals(checkReplace(devRows(), targetRows()), {
      keptProfiles: 2,
      discardedAuditRows: 0,
      blockers: [],
    });
  },
);

Deno.test('checkReplace discards target audit rows of logins and PIN changes', () => {
  const target = withTargetAudit(targetRows(), {
    // Same id as a DEV row with other content: both sides kept numbering from the first copy.
    '2': profileChange({ failed_pin_attempts: [0, 1], updated_at: [EARLIER, LATER] }),
    '3': profileChange({
      credentials_invalid_before: [EARLIER, LATER],
      must_change_pin: [true, false],
      pin_changed_at: [null, LATER],
      updated_at: [EARLIER, LATER],
    }),
    '4': profileChange({
      failed_pin_attempts: [4, 5],
      pin_locked_at: [null, LATER],
      pin_locked_until: [null, LATER],
      updated_at: [EARLIER, LATER],
    }),
  });
  assertEquals(checkReplace(devRows(), target), {
    keptProfiles: 2,
    discardedAuditRows: 3,
    blockers: [],
  });
});

Deno.test('checkReplace allows a target audit row whose only change is updated_at', () => {
  // A successful PIN verification of a profile without failed attempts only touches updated_at.
  const target = withTargetAudit(targetRows(), {
    '3': profileChange({ updated_at: [EARLIER, LATER] }),
  });
  assertEquals(checkReplace(devRows(), target), {
    keptProfiles: 2,
    discardedAuditRows: 1,
    blockers: [],
  });
});

Deno.test('checkReplace blocks any other target audit row, compared by id and content', () => {
  const target = withTargetAudit(targetRows(), {
    '2': profileChange({ full_name: ['User 1', 'Renamed'], updated_at: [EARLIER, LATER] }),
    '3': profileChange({ updated_at: [EARLIER, LATER] }, 'INSERT'),
    '4': profileChange({ status: ['posted', 'voided'] }, 'UPDATE', 'payments'),
    '5': { tableName: 'profiles', action: 'UPDATE', oldData: null, newData: { updated_at: LATER } },
  });
  target.audit['private.access_control_audit_log'] = { [uuid(30)]: 'md5-30' };
  assertEquals(checkReplace(devRows(), target), {
    keptProfiles: 2,
    discardedAuditRows: 0,
    blockers: [
      'private.audit_log has 4 target rows that DEV does not have (2, 3, 4, ...).',
      `private.access_control_audit_log has 1 target row that DEV does not have (${uuid(30)}).`,
    ],
  });
});

Deno.test('checkReplace blocks target rows whose primary key is not in DEV', () => {
  const target = targetRows();
  target.keys['public.profiles'] = [uuid(1), uuid(2), uuid(9)];
  target.keys['public.payments'] = [uuid(10), uuid(14), uuid(13), uuid(12), uuid(11)];
  target.keys['public.correction_request_reads'] = [`(${uuid(40)},${uuid(1)})`];
  target.updatedAt['public.cash_expenses'] = {
    [uuid(20)]: '2026-12-07 10:00:00.000000',
    [uuid(21)]: '2026-12-07 09:00:00.000000',
  };
  assertEquals(checkReplace(devRows(), target).blockers, [
    `public.profiles has 1 target row that DEV does not have (${uuid(9)}).`,
    `public.payments has 4 target rows that DEV does not have (${uuid(11)}, ${uuid(12)}, ${uuid(13)}, ...).`,
    `public.correction_request_reads has 1 target row that DEV does not have ((${uuid(40)},${uuid(1)})).`,
    `public.cash_expenses has 1 target row that DEV does not have (${uuid(21)}).`,
  ]);
});

Deno.test('checkReplace blocks cash rows updated in the target after DEV', () => {
  const dev = devRows();
  dev.updatedAt['public.cash_allowance_requests'] = { [uuid(22)]: '2026-12-07 10:00:00.000000' };
  const target = targetRows();
  target.updatedAt['public.cash_expenses'] = { [uuid(20)]: '2026-12-07 10:00:00.000001' };
  target.updatedAt['public.cash_allowance_requests'] = {
    [uuid(22)]: '2026-12-07 09:59:59.999999',
  };
  assertEquals(checkReplace(dev, target).blockers, [
    `public.cash_expenses has 1 row updated in the target after DEV (${uuid(20)}).`,
  ]);
});

Deno.test('replaceSequenceState never moves an identity sequence backwards', () => {
  // The target numbered its own rows past the copied ones: they may survive a failed commit.
  assertEquals(replaceSequenceState(367n, { lastValue: 376n, isCalled: true }), {
    lastValue: 376n,
    isCalled: true,
  });
  assertEquals(replaceSequenceState(380n, { lastValue: 376n, isCalled: true }), {
    lastValue: 380n,
    isCalled: true,
  });
  // Not called yet: 20 was never handed out, so the next id stays 20.
  assertEquals(replaceSequenceState(10n, { lastValue: 20n, isCalled: false }), {
    lastValue: 19n,
    isCalled: true,
  });
  assertEquals(replaceSequenceState(null, { lastValue: 1n, isCalled: false }), {
    lastValue: 1n,
    isCalled: false,
  });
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
