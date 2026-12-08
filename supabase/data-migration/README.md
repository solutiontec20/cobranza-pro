# DEV to PROD data migration

One-off tool that copies every DEV business record into PROD with the same ids and the full
audit history, and proves the copy before committing it. Specs, decisions and evidence:
[`odd/tasks/dev-to-prod-data-migration.md`](../../odd/tasks/dev-to-prod-data-migration.md).

## Commands

| Command     | Writes          | What it does                                                                                                                                                                                                                                                                                      |
| ----------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `preflight` | Nothing         | Compares migration history, column definitions and access-control configuration, and checks that the target has no data and which Auth users exist. With `--replace`, reports what a replace would keep, discard or lose instead.                                                                 |
| `users`     | Target Auth     | Creates the Auth user of every DEV profile with the same id and email and a new temporary PIN. Prints each PIN once; nothing stores it.                                                                                                                                                           |
| `data`      | Target database | Reads one consistent DEV snapshot and writes it in one transaction with `session_replication_role = replica`, then checks every foreign key, the row counts and an md5 digest per table before committing. With `--replace`, first empties the copied tables of a target that already has a copy. |
| `verify`    | Nothing         | Repeats the comparison against DEV and prints the per-collector reconciliation.                                                                                                                                                                                                                   |

DEV is only read. `users` and `data` are dry runs unless they get
`--commit --confirm-target=<label>`, where the label is `local` or the target project ref. A
`data` dry run performs the whole copy and every check, then rolls back. `--hide-pins` prints
created users without names, DNIs or PINs; with `--commit` it only works on the local stack,
because anywhere else those temporary PINs would be lost. Errors about an invalid database URL
name the variable and never print the URL, since it contains the password.

Every check compares profiles without their six credential columns: `must_change_pin`,
`credentials_invalid_before`, `failed_pin_attempts`, `pin_locked_at`, `pin_locked_until` and
`pin_changed_at`. They describe the PIN stored in each project's own Auth, so they differ by
design.

## Replacing a target that already has a copy

`preflight --replace` and `data --replace` are for a target that already received a copy while
work went on in DEV. Without `--replace`, `preflight` and `data` still stop when the target has
any row in the copied tables. `users` and `verify` do not accept `--replace`; run `users` first if
DEV has new profiles.

`data --replace` uses the same single transaction as a first copy. It locks the copied tables
against writes, logins included, and compares the target with the DEV snapshot. It waits at most
10 seconds for that lock: if another transaction keeps the tables busy, the replace fails with a
lock timeout, writes nothing and can simply be run again. Then it deletes
every copied row in the target, copies DEV and runs the same checks. Any failure rolls everything
back, so the target is never left half copied. It never writes the seeded access-control
configuration or `auth.users`. Without `--commit --confirm-target=<label>` it is a dry run.

The comparison decides what happens to the target's own data:

- **Kept:** the credential columns of every profile that already exists in the target, because
  its PIN lives in the target's Auth. Profiles that are new in DEV get the temporary-PIN reset of
  a first copy, and `pin_changed_at` comes from DEV.
- **Discarded and counted:** target `private.audit_log` rows that DEV does not have and that
  record a login or a PIN change, that is, an `UPDATE` of `profiles` that changed only credential
  columns and `updated_at`. A successful login of a profile without failed attempts changes only
  `updated_at`.
- **Stops the replace:** any other target row whose primary key is not in DEV; any other
  `private.audit_log` or `private.access_control_audit_log` row that DEV does not have, compared
  by id and content because both sides kept numbering from the same ids after the first copy; and
  any `cash_expenses` or `cash_allowance_requests` row updated in the target after DEV. The error
  names the table, the row count and up to three primary keys, never row contents, and nothing is
  written.

In this mode the `private.audit_log` identity sequence never moves backwards: it ends at the
higher of the copied maximum id and its current value. `setval` is not rolled back: if the commit
failed after aligning, the target would keep its own rows, and a sequence below them would make
every login fail on a duplicate id.

Messages of a replace:

- `preflight --replace` and `data --replace` print what the replace keeps and discards, for
  example
  `Replace check: keeps the target credential state of 4 profiles; discards 22 target audit rows of logins and PIN changes.`
- `data --replace` repeats the check with the target locked and prints it as
  `Target locked. Replace check: ...`. That one decides.
- A dry run ends with `Dry run OK: 15 tables replaced and verified, then rolled back.` and a
  commit with `Committed. Identity sequences aligned: private.audit_log.id.`, as in a first copy.
- Blockers look like `public.payments has 1 target row that DEV does not have (<primary key>).`
  or `public.cash_expenses has 1 row updated in the target after DEV (<primary key>).`.
  `preflight` lists them after `Preflight failed:`. If one appears after `preflight` passed,
  `data --replace` lists it after `Replace stopped; nothing was written:`.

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
[`odd/tasks/dev-to-prod-data-migration.md`](../../odd/tasks/dev-to-prod-data-migration.md); its
"Re-sincronización" section covers `--replace`. Run `verify` right after committing, before anyone
logs in: a login or PIN change in the target adds an audit row, and any new DEV activity also
makes it differ.
