import { createClient } from '@supabase/supabase-js';
import { generateTemporaryPin } from '../functions/_shared/pin.ts';
import * as db from './db.ts';
import {
  apiLabel,
  assertCommitConfirmed,
  assertProjects,
  blockingTargetRows,
  checkReplace,
  classifyTables,
  type CliOptions,
  compareStats,
  databaseLabel,
  diffSets,
  parseCli,
  planUsers,
  plural,
  type ReplaceCheck,
} from './plan.ts';

class DryRunRollback extends Error {}

const READ_SNAPSHOT = 'isolation level repeatable read read only';

function requiredEnv(name: string): string {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error(`Missing ${name}. Copy .env.template to .env and fill it in.`);
  return value;
}

function summarize(values: readonly string[]): string {
  const shown = values.slice(0, 10).join(', ');
  return values.length > 10 ? `${shown} ... (+${values.length - 10} more)` : shown;
}

function describeDiff(missing: readonly string[], extra: readonly string[]): string {
  return summarize([
    ...missing.map((value) => `DEV only: ${value}`),
    ...extra.map((value) => `target only: ${value}`),
  ]);
}

function describeReplace(check: ReplaceCheck): string {
  return (
    `keeps the target credential state of ${plural(check.keptProfiles, 'profile')}; ` +
    `discards ${plural(check.discardedAuditRows, 'target audit row')} of logins and PIN changes.`
  );
}

export async function preflight(
  source: db.Sql,
  target: db.Sql,
  requireUsers: boolean,
  replace: boolean,
): Promise<Map<string, db.Column[]>> {
  const dev = await source.begin(READ_SNAPSHOT, async (tx) => {
    if (replace) await db.normalizeSession(tx);
    return {
      state: await db.readSchemaState(tx),
      users: await db.readSourceUsers(tx),
      rows: replace ? await db.readReplaceState(tx) : undefined,
    };
  });
  const goal = await target.begin(replace ? READ_SNAPSHOT : 'read only', async (tx) => {
    if (replace) await db.normalizeSession(tx);
    return {
      state: await db.readSchemaState(tx),
      users: await db.readAuthUsers(tx),
      rows: replace ? await db.readTargetReplaceState(tx) : undefined,
    };
  });

  const problems: string[] = [];
  const tables = classifyTables(dev.state.tables);
  if (tables.unknown.length) {
    problems.push(`DEV has tables outside the migration plan: ${summarize(tables.unknown)}`);
  }
  if (tables.missing.length) {
    problems.push(`DEV is missing planned tables: ${summarize(tables.missing)}`);
  }

  const migrations = diffSets(dev.state.migrations, goal.state.migrations);
  if (migrations.missing.length || migrations.extra.length) {
    problems.push(
      `Migration history differs: ${describeDiff(migrations.missing, migrations.extra)}`,
    );
  }

  const columns = diffSets(
    db.columnSignatures(dev.state.columns),
    db.columnSignatures(goal.state.columns),
  );
  if (columns.missing.length || columns.extra.length) {
    problems.push(`Column definitions differ: ${describeDiff(columns.missing, columns.extra)}`);
  }

  const config = diffSets(dev.state.config, goal.state.config);
  if (config.missing.length || config.extra.length) {
    problems.push(
      `Access control or collector hours differ: ${describeDiff(config.missing, config.extra)}`,
    );
  }

  const occupied = blockingTargetRows(goal.state.rowCounts, replace);
  if (occupied.length) problems.push(`The target already has data: ${summarize(occupied)}`);

  const users = planUsers(dev.users, goal.users);
  problems.push(...users.conflicts);
  if (requireUsers && users.create.length) {
    problems.push(
      `${users.create.length} Auth users are missing in the target; run "users" first.`,
    );
  }

  console.log('DEV rows to copy:');
  console.table(dev.state.rowCounts);
  console.log(
    `Auth users: ${users.existing.length} ready in the target, ${users.create.length} to create.`,
  );
  if (dev.rows && goal.rows) {
    const check = checkReplace(dev.rows, goal.rows);
    console.log(`Replace check: ${describeReplace(check)}`);
    problems.push(...check.blockers);
  }
  if (problems.length) throw new Error(`Preflight failed:\n- ${problems.join('\n- ')}`);

  console.log('Preflight OK.');
  return dev.state.columns;
}

async function users(
  source: db.Sql,
  target: db.Sql,
  options: CliOptions,
  targetLabel: string,
): Promise<void> {
  const apiUrl = requiredEnv('TARGET_API_URL');
  const apiTarget = apiLabel(apiUrl, 'TARGET_API_URL');
  if (apiTarget !== targetLabel) {
    throw new Error(`TARGET_API_URL is "${apiTarget}" but TARGET_DB_URL is "${targetLabel}".`);
  }

  const devUsers = await source.begin('read only', (tx) => db.readSourceUsers(tx));
  const plan = planUsers(devUsers, await target.begin('read only', (tx) => db.readAuthUsers(tx)));
  if (plan.conflicts.length) {
    throw new Error(`Cannot create users:\n- ${plan.conflicts.join('\n- ')}`);
  }

  console.log(
    `${plan.existing.length} users already exist in the target; ${plan.create.length} to create.`,
  );
  if (plan.create.length === 0) return;
  if (!options.commit) {
    console.log(
      `Dry run: nothing was created. Re-run with --commit --confirm-target=${targetLabel}.`,
    );
    return;
  }

  const admin = createClient(apiUrl, requiredEnv('TARGET_SECRET_KEY'), {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  // Each PIN is printed right after its user exists, so a later failure cannot lose it.
  for (const user of plan.create) {
    const pin = generateTemporaryPin(user.dni);
    const { error } = await admin.auth.admin.createUser({
      id: user.id,
      email: user.email,
      password: pin,
      email_confirm: true,
    });
    if (error) throw new Error(`Could not create the Auth user ${user.id}: ${error.message}`);
    console.log(
      options.hidePins
        ? `Created ${user.role} ${user.id}.`
        : `Created ${user.role} ${user.fullName} (DNI ${user.dni}) - temporary PIN ${pin}`,
    );
  }

  const recheck = planUsers(
    devUsers,
    await target.begin('read only', (tx) => db.readAuthUsers(tx)),
  );
  if (recheck.create.length || recheck.conflicts.length) {
    throw new Error(
      'The new users are not visible through TARGET_DB_URL; both URLs must be the same project.',
    );
  }
  console.log('All users exist in the target. The temporary PINs are not stored anywhere.');
}

export async function data(source: db.Sql, target: db.Sql, options: CliOptions): Promise<void> {
  const columns = await preflight(source, target, true, options.replace);
  const { snapshot, devRows } = await source.begin(READ_SNAPSHOT, async (tx) => {
    await db.normalizeSession(tx);
    // Preflight used an earlier snapshot; the copy must use the same column definitions.
    const { columns: current } = await db.readSchemaState(tx);
    const drift = diffSets(db.columnSignatures(columns), db.columnSignatures(current));
    if (drift.missing.length || drift.extra.length) {
      throw new Error('The DEV schema changed after preflight; run "data" again.');
    }
    return {
      snapshot: await db.readSnapshot(tx, columns),
      devRows: options.replace ? await db.readReplaceState(tx) : undefined,
    };
  });

  let aligned: string[] = [];
  try {
    await target.begin(async (tx) => {
      await db.normalizeSession(tx);
      let credentials: string | undefined;
      if (devRows) {
        // Checked again here, with the target locked, against the snapshot being copied (S9).
        await db.lockCopySet(tx);
        const check = checkReplace(devRows, await db.readTargetReplaceState(tx));
        if (check.blockers.length) {
          throw new Error(
            `Replace stopped; nothing was written:\n- ${check.blockers.join('\n- ')}`,
          );
        }
        console.log(`Target locked. Replace check: ${describeReplace(check)}`);
        credentials = await db.readTargetCredentials(tx);
        await db.deleteCopySet(tx);
      }
      await db.copySnapshot(tx, snapshot, columns);
      if (credentials) await db.keepTargetCredentials(tx, credentials);

      const problems = [
        ...compareStats(snapshot.stats, await db.readStats(tx, columns)),
        ...(await db.findOrphans(tx)),
      ];
      if (problems.length) {
        throw new Error(`Verification failed; nothing was written:\n- ${problems.join('\n- ')}`);
      }
      if (!options.commit) throw new DryRunRollback();
      aligned = await db.alignIdentitySequences(tx, columns, options.replace);
    });
  } catch (error) {
    if (!(error instanceof DryRunRollback)) throw error;
    const action = options.replace ? 'replaced' : 'copied';
    console.log(
      `Dry run OK: ${Object.keys(snapshot.stats).length} tables ${action} and verified, then rolled back.`,
    );
    return;
  }

  console.log(`Committed. Identity sequences aligned: ${aligned.join(', ') || 'none'}.`);
  console.log('Run "verify" now, before anyone logs in, to compare DEV and the target again.');
}

export async function verify(source: db.Sql, target: db.Sql): Promise<void> {
  const dev = await source.begin(READ_SNAPSHOT, async (tx) => {
    await db.normalizeSession(tx);
    const { columns } = await db.readSchemaState(tx);
    return {
      columns,
      stats: await db.readStats(tx, columns),
      summary: await db.collectorSummary(tx),
    };
  });
  const goal = await target.begin(READ_SNAPSHOT, async (tx) => {
    await db.normalizeSession(tx);
    return {
      stats: await db.readStats(tx, dev.columns),
      orphans: await db.findOrphans(tx),
      summary: await db.collectorSummary(tx),
    };
  });

  console.table(
    Object.fromEntries(
      Object.entries(dev.stats).map(([table, stats]) => [
        table,
        {
          DEV: stats.rows,
          target: goal.stats[table]?.rows ?? 0,
          identical: stats.digest === goal.stats[table]?.digest,
        },
      ]),
    ),
  );

  const summaryDiffers = JSON.stringify(dev.summary) !== JSON.stringify(goal.summary);
  console.log('Per-collector reconciliation (DEV):');
  console.table(dev.summary);
  console.log(
    summaryDiffers ? 'The target reconciliation DIFFERS:' : 'The target reconciliation matches.',
  );
  if (summaryDiffers) console.table(goal.summary);

  const problems = [
    ...compareStats(dev.stats, goal.stats),
    ...goal.orphans,
    ...(summaryDiffers ? ['The per-collector reconciliation differs.'] : []),
  ];
  if (problems.length) throw new Error(`The target differs from DEV:\n- ${problems.join('\n- ')}`);
  console.log('The target matches DEV.');
}

async function main(): Promise<void> {
  const options = parseCli(Deno.args);
  const sourceUrl = requiredEnv('SOURCE_DB_URL');
  const targetUrl = requiredEnv('TARGET_DB_URL');
  const sourceLabel = databaseLabel(sourceUrl, 'SOURCE_DB_URL');
  const targetLabel = databaseLabel(targetUrl, 'TARGET_DB_URL');
  assertProjects(sourceLabel, targetLabel);
  assertCommitConfirmed(options, targetLabel);

  const mode = options.commit ? 'COMMIT' : 'dry run';
  console.log(`${options.command}: DEV ${sourceLabel} (read-only) -> ${targetLabel} [${mode}]`);

  const source = db.connect(sourceUrl, sourceLabel);
  const target = db.connect(targetUrl, targetLabel);
  try {
    switch (options.command) {
      case 'preflight':
        await preflight(source, target, false, options.replace);
        break;
      case 'users':
        await users(source, target, options, targetLabel);
        break;
      case 'data':
        await data(source, target, options);
        break;
      case 'verify':
        await verify(source, target);
        break;
    }
  } finally {
    await Promise.all([source.end(), target.end()]);
  }
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    Deno.exit(1);
  }
}
