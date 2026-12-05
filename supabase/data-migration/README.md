# DEV to PROD data migration

One-off tool that copies every DEV business record into PROD with the same ids and the full
audit history, and proves the copy before committing it. Specs, decisions and evidence:
[`odd/tasks/dev-to-prod-data-migration.md`](../../odd/tasks/dev-to-prod-data-migration.md).

## Commands

| Command     | Writes          | What it does                                                                                                                                                                                                  |
| ----------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `preflight` | Nothing         | Compares migration history, column definitions and access-control configuration, and checks that the target has no data and which Auth users exist.                                                           |
| `users`     | Target Auth     | Creates the Auth user of every DEV profile with the same id and email and a new temporary PIN. Prints each PIN once; nothing stores it.                                                                       |
| `data`      | Target database | Reads one consistent DEV snapshot and writes it in one transaction with `session_replication_role = replica`, then checks every foreign key, the row counts and an md5 digest per table before committing. |
| `verify`    | Nothing         | Repeats the comparison against DEV and prints the per-collector reconciliation.                                                                                                                               |

DEV is only read. `users` and `data` are dry runs unless they get
`--commit --confirm-target=<label>`, where the label is `local` or the target project ref. A
`data` dry run performs the whole copy and every check, then rolls back. `--hide-pins` prints
created users without names, DNIs or PINs; with `--commit` it only works on the local stack,
because anywhere else those temporary PINs would be lost. Errors about an invalid database URL
name the variable and never print the URL, since it contains the password.

## Setup

1. Copy `.env.template` to `.env` in this folder and fill it in. `.env` is git-ignored; never
   commit it.
2. Run every command from the repository root:

```sh
pnpm exec deno task --config supabase/data-migration/deno.json migrate preflight
```

Tests for the planning logic:

```sh
pnpm exec deno task --config supabase/data-migration/deno.json test
```

## Cutover

The step-by-step runbook (preconditions, rehearsal, cutover, verification and rollback) lives in
the "Runbook" section of
[`odd/tasks/dev-to-prod-data-migration.md`](../../odd/tasks/dev-to-prod-data-migration.md).
Run `verify` right after committing, before anyone logs in: a PIN change or any new DEV activity
makes it differ.
