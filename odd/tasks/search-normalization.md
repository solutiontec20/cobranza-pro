# Search normalization

Objective: every search input ignores case, accents and extra spaces, and finds several words in any order, without a perceptible performance cost.
Branch: `ray` (shared with another session that commits there; each work unit is committed with explicit paths as soon as it is verified). Delivery: work-unit commits on `ray`; push and PR slicing stay with the user (forecast ~1,000 authored lines, most of it the copied body of `admin_list_audit_events`).
Test runners: `pnpm test:ci --include <spec>` (Vitest through `ng test`); SQL: `pnpm supabase test db` (pgTAP) only runs in the CI `database` job because Docker is not installed on this machine.

## Specs

- **S1 — Matching rule for every search input.**
  - User request (verbatim, L1): "los inputs de buscador de todos tienen un algoritmo de bussqueda que hace que los similares igual pueda encontrarlo o es sensible a mayusculas y minisculas o tildes ?? si es asi aplica la mejor estrategia que no rompe rendimiento"
  - Case-insensitive and accent-insensitive: "jose" finds "José", "nunez" finds "Núñez", "guimac" finds "Güimac", "angel" finds "ÁNGEL".
  - Extra spaces are ignored: the query and the data are trimmed and internal runs of whitespace count as one space.
  - Several words in any order: a row matches when ONE of its searched fields contains EVERY word of the query, so "juan perez" finds "Pérez Quispe, Juan". A single word behaves as today (any searched field may contain it). Every row found today is still found.
  - Typed characters are literal: `%` and `_` match themselves, never act as wildcards.
  - An empty or whitespace-only query shows everything, as today.
  - The searched fields of each screen stay as today. DNI rules stay as today: admin clients and admin loans match DNIs that contain the digits; audit matches DNIs that start with the digits.
  - One normalization everywhere, identical in TypeScript and SQL: Unicode NFD, remove combining marks U+0300–U+036F, lowercase, collapse whitespace, trim. ñ becomes n and ü becomes u.
- **S2 — Server-side searches** (`admin_list_clients_page`, `admin_list_loans_page`, `admin_list_audit_events`) apply S1 through shared helper functions in the `private` schema, in a new additive migration.
  - Each RPC is redefined from its CURRENT definition, changing only the search predicate and what it needs. Signature, return type, `security definer`, `set search_path = ''`, grants, ordering, pagination and every permission check stay identical.
  - The deployed `admin_list_loans_page` starts with `perform private.require_back_office_permission('loans.view');`, injected by `20261123190000_apply_access_permissions.sql`. It is NOT in the text of `20261120205034_fix_admin_list_loans_page_return_type.sql`, so a copy of that file alone would drop it.
  - `admin_list_clients_page` keeps `perform private.require_permission('clients.view');` and `admin_list_audit_events` keeps `perform private.require_back_office_permission('audit.view');`. The latest audit definition is `20261208025219_fix_audit_creation_values.sql`, not yet applied to DEV.
  - The query is normalized once per call; each searched field is normalized at most once per row.
- **S3 — Client-side searches** use the shared helper in `src/app/core/calculations/text.ts` and apply S1:
  - collector dashboard and collector clients (`collection-dashboard.store.ts`);
  - admin collectors (`collectors.store.ts`);
  - admin daily control (`daily-control.store.ts`);
  - admin dashboard collector performance (`dashboard.ts`);
  - admin correction requests (`correction-requests.ts`);
  - roles "Buscar usuario" (`access-control.ts`), which today is accent-sensitive.
    The query is normalized once per filter pass, not once per row.
- **S4 — Performance does not degrade perceptibly.**
  - No extension and no new index at the current volume: a trigram index would not be chosen by the planner for ~250 rows, and multi-word matching in any order cannot use one.
  - Threshold to revisit: customers above ~20,000 rows or a search taking more than ~100 ms. The path then is a stored normalized column plus a `pg_trgm` GIN index.
  - Evidence: L3.
- **S5 — Documentation:** AGENTS.md states the convention, so future search inputs reuse the same helpers.

Out of scope: typo tolerance (fuzzy matching such as "peres" finding "Pérez"); PrimeNG `p-select [filter]` dropdowns (their default `contains` matcher already removes accents and lowercases, `node_modules/primeng/fesm2022/primeng-api.mjs:118-123`); adding searched fields; adding debounce to the loans search.

## Tasks

- T1 — S1, S2, S4 (SQL) — delegated writer (parallel unit; Risk: item 1 migration, item 2 security-definer RPCs with permission checks) — done, independently verified (L8, L10), commit ca1aa94
- T2 — S1, S3, S4 (client) — delegated writer (parallel unit; Risk: none, `normalizeSearchText` had no other callers) — done, verified (L7), commit d1db038
- Seam check after T2 (T1 touches SQL only): `pnpm build` exit 0 (only the pre-existing CommonJS warnings); `CI=1 pnpm e2e` 54/54 in 1.8 min.
- T3 — S5, seam check (`pnpm test:ci`, `pnpm build`, `pnpm e2e`), independent verification of T1 — inline — done (L10); pgTAP and `db lint` on real Postgres remain pending in the CI `database` job

## Log

- L1 (2026-12-07, user, verbatim): "los inputs de buscador de todos tienen un algoritmo de bussqueda que hace que los similares igual pueda encontrarlo o es sensible a mayusculas y minisculas o tildes ?? si es asi aplica la mejor estrategia que no rompe rendimiento"
- L2: State found (read-only map, 2026-12-07):
  - Client-side lists already ignore case and accents through `normalizeSearchText` (`src/app/core/calculations/text.ts`), but match only one contiguous phrase.
  - Roles "Buscar usuario" lowercases without removing accents (`access-control.ts:74-81`).
  - `admin_list_clients_page` uses `ILIKE` (accent-sensitive).
  - `admin_list_audit_events` uses `strpos(lower(...))` (accent-sensitive).
  - `admin_list_loans_page` uses `translate(lower(...), 'áéíóúüñ', 'aeiouun')`: lowercase vowels and ñ only, one contiguous phrase.
  - No search supports words in any order. No `create extension` and no index on searched name or DNI columns exists.
- L3: Measurements on DEV (read-only, 2026-12-07). DEV: Postgres 17.11, ICU `en_US.UTF-8`, `lower('ÁÉÍÓÚÑÜ')` = 'áéíóúñü'. Per-row cost over 4,900 rows (the 245 real customers ×20), one evaluation per row:
  - `lower` 0.9 µs; `ILIKE` 1.3 µs;
  - NFD + `regexp_replace` + `lower` 3.9 µs;
  - `translate(lower())` with the 24 lowercase accented letters 4.6 µs, with 48 (both cases) 7.9 µs.
  - At today's 245 customers NFD costs < 1 ms per search; at 5,000 about 20 ms.
  - NFD + strip + lower is the cheapest accent-removing variant, mirrors the TypeScript helper exactly, and does not depend on the database locale: marks are removed before `lower()`, so even a C locale lowers the remaining ASCII letters.
- L4: Decision: shared NFD normalization in TypeScript and SQL; matching per field with every word required; no `unaccent` (extension plus a STABLE-function workaround for indexes), no `pg_trgm`, no generated column now.
- L5: Route declaration: two parallel writers with disjoint edit surfaces (SQL and client, several minutes each) plus the long-session context backstop; T3 inline; an independent verifier for T1 because it touches a migration and permission-checked RPCs.
- L6: Docker is unavailable locally (`docker` not found), so pgTAP cannot run here. T1 may observe RED/GREEN for the helper functions in a scratch PGlite outside the workspace; the RPC changes are verified by static review plus the CI `database` job when the PR is opened.
- L7: T2 result (2026-12-08).
  - `text.ts` now has `normalizeSearchText` (also collapses whitespace), `toSearchWords(query)` and `matchesSearchWords(fields, words)`. The six screens use them and keep their searched fields; the parent reviewed the diff against the allowed surface.
  - RED observed before the implementation:
    - every screen test failed with `expected [] to equal [...]`;
    - access control failed for "jose" vs "José";
    - `text.spec.ts` failed first on the missing exports, then on whitespace collapse.
  - GREEN: 7 affected spec files, 48/48; full `pnpm test:ci`, 58 files, 520/520. No existing expectation changed.
  - Consistency finding: JavaScript `\s` also matches U+00A0 and other Unicode spaces, while Postgres `\s` depends on the collation provider. T1 was told to collapse with an explicit class equal to JavaScript's `\s` and to test U+00A0.
- L8: T1 result (2026-12-08).
  - Migration `20261208043457_search_normalization.sql` adds three helpers, with execute revoked from public, anon and authenticated:
    - `private.normalize_search_text(text)`;
    - `private.search_word_patterns(text)`: escaped `'%word%'` patterns, called once per RPC call, keeps `set search_path = ''`;
    - `private.matches_search_words(text, text[])`.
      It redefines the three RPCs; each keeps its permission line as the first statement.
  - Deviation, within the brief's measured criterion: the normalize and match helpers use SQL-standard bodies without `SET search_path`, so the planner inlines them.
    - Searching 5,000 clients on PGlite (PostgreSQL 17.5) took 32 ms, against 166 ms with `SET`.
    - Consequence: two expected Security Advisor "Function Search Path Mutable" warnings, documented in AGENTS.md.
  - Loans DNI predicate changed from `LIKE` to `strpos`. It still means "the DNI contains the text"; the change is required for S1's literal `%` and `_`.
  - Audit: a whitespace-only query now shows every event, per S1. Before, a tab-only query showed none.
  - Tests: new `search_normalization_test.sql`, plan(18). Clients 11 → 17, loans 10 → 18, audit 35 → 41.
  - Writer evidence on PGlite 0.3.16 (PostgreSQL 17.5 with pgTAP):
    - the new assertions are RED before the migration and GREEN after;
    - the full suite is 31/32 both before and after; the one failure is a Realtime check PGlite cannot run.
  - Timings for 5,000 rows on PGlite (WASM; native Postgres is faster, and DEV measured 3.9 µs per row for the normalization):

    | Search  | Before | After    |
    | ------- | ------ | -------- |
    | Clients | 7 ms   | 32 ms    |
    | Loans   | 20 ms  | 58–96 ms |
    | Audit   | 7 ms   | 47–53 ms |

    Next lever if loans ever needs it: match collector names once per call instead of once per loan row.

  - pgTAP and `db lint` have not run on real Postgres (no Docker); the CI `database` job will run them.
- L9: DEV fingerprints for the verifier, read-only, 2026-12-08. MD5 of `prosrc` with CR removed:

  | Function | MD5                                |
  | -------- | ---------------------------------- |
  | clients  | `af31a9109567ecc87481199e74ea99ef` |
  | loans    | `037f84bf65b19475e1708b63f001d77e` |
  | audit    | `b6821965f5661bc82d159103462ee7aa` |

  The audit fingerprint is the 20261208002022 version: DEV does not have 20261208025219, and its audit body has CRLF line endings. All three are `security definer` with `search_path=""` and execute for postgres and authenticated only.

- L10: Verification and closure, 2026-12-08.
  - The independent verifier (read-only, its own PGlite harness) found no blockers. S1, S2 and the SQL side of S4 pass.
  - Drift: the repository text up to 20261208002022 reproduces the three DEV fingerprints, so re-creating each function from the repository drops nothing deployed.
  - Differential: only search lines change. Metadata, ACL, owner, comment and the first-statement permission line are identical.
  - Behavior:
    - superset invariant: 0 rows lost over 138 words, DNI fragments and 569 name substrings; only `%`/`_` queries lose rows, as S1 requires;
    - `total_count` equals the number of rows;
    - guards return the same errors before and after;
    - a hijacked `search_path` cannot redirect the helpers;
    - `EXPLAIN VERBOSE` shows both helpers inlined.
  - pgTAP on PGlite:

    | Run      | Passed | Failed |
    | -------- | ------ | ------ |
    | Baseline | 701    | 1      |
    | After    | 739    | 1      |

    The failure is the same Realtime publication check both times, which PGlite cannot run. The new assertions fail against the baseline.

  - Advisories, not fixed:
    - DNI searches do not trim tabs or no-break spaces; this predates the change, and the stores trim the query.
    - Roll back by dropping the three helpers in one statement: `matches_search_words` depends on `normalize_search_text`.
    - 42 rare code points (such as circled letters) lowercase differently in TypeScript and SQL; no Spanish letter is affected.
    - The number of query words is unbounded; only admins and supervisors reach these scans.
  - Parent checks:
    - spot check: full `pnpm test:ci`, 58/58 files;
    - seam check: `pnpm build` exit 0 and `CI=1 pnpm e2e` 54/54.
  - Commits: T2 d1db038, T1 ca1aa94; the docs commit carries AGENTS.md "Search inputs" (S5).
  - Still pending: pgTAP and `supabase db lint` on real Postgres, in the CI `database` job when the user opens the PR.
