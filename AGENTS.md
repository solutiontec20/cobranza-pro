# Progreso

## Project Purpose

Progreso is a web application for managing customers, loans, installments, payments, balances, late payments and collector portfolios.

The product was renamed from CobranzaPro to Progreso. Technical identifiers keep the old name on purpose: the Auth email domain `@auth.cobranzapro.local` (renaming it locks every existing user out), the `cobranza-pro` package, Angular project and Cloudflare worker (renaming the worker changes the production URL), `public/cobranzapro-*.svg` file names, `localStorage` keys, `cobranzapro_test.*` / `cobranzapro_seed.*` SQL settings and applied migrations. Use "Progreso" only for user-facing text.

The application handles financial data, so security, auditability and data consistency are mandatory.

## Stack

- Angular 22 (standalone-by-default, zoneless-friendly signal APIs)
- TypeScript ~6
- PrimeNG 22 with Aura theme (`@primeuix/themes`)
- Tailwind CSS 4 (via `tailwindcss-primeui`, `@tailwindcss/postcss`)
- Supabase for Auth, PostgreSQL, RLS, RPC and Edge Functions (Deno)
- `@ngx-env/builder` for `.env`-based Angular build/serve/test (variables must be prefixed `NG_APP_`)
- Vitest for unit and business-logic tests (run through `ng test`, not a standalone `vitest` binary)
- Playwright for E2E tests
- Cloudflare Workers static assets (`wrangler`, `wrangler.jsonc`, SPA fallback serving `dist/cobranza-pro/browser`) — this is what the GitHub deploy workflows use; no Netlify config file exists in the repo
- Deno (devDependency `deno`) to type-check the Supabase Edge Functions (`pnpm functions:check`)
- pnpm exclusively (`packageManager: pnpm@11.28.5`); CI runs Node 24.15.0 and installs with `pnpm ci`

Do not use npm or yarn for project workflows.

## Essential Commands

```bash
pnpm install                 # install deps
pnpm start                   # ng serve (dev server)
pnpm build                   # ng build (production config by default)
pnpm watch                   # ng build --watch --configuration development
pnpm test                    # ng test (Vitest via @ngx-env/builder, watch mode)
pnpm test:ci                 # ng test --no-watch --no-progress (use this for one-shot/CI runs)
pnpm e2e                     # playwright test
pnpm e2e:ui                  # playwright test --ui
pnpm e2e:headed              # playwright test --headed
pnpm e2e:report              # playwright show-report
pnpm db:types                # regenerate src/app/core/supabase/database.types.ts from the local Supabase schema
pnpm functions:check         # `deno check --frozen` of each Edge Function (admin-create-collector, admin-reset-collector-pin, change-pin, login); run by CI and the prod deploy
pnpm exec prettier --check . # formatter check (there is no `format` script and no application ESLint config)
pnpm supabase db start       # start local Supabase stack
pnpm supabase db lint --local --level error
pnpm supabase test db        # run supabase/tests/*.sql (pgTAP-style) against the local DB
pnpm preview:cf / pnpm deploy # build + wrangler dev/deploy (Cloudflare)
```

Running a single spec/suite: `ng test` (builder `@ngx-env/builder:unit-test`, Vitest runner, jsdom by default) accepts `--include <glob|dir|file>` and `--filter <regex matched against suite/test names>` (confirmed with `pnpm exec ng test --help`), e.g. `pnpm test:ci --include src/app/modules/admin/loans/loans.store.spec.ts` or `pnpm test:ci --filter "^LoansStore"`. `--list-tests` lists discovered specs without running them. No coverage provider/threshold is configured. `tsconfig.spec.json` loads `vitest/globals` types.

Required env vars (see `.env.template`, consumed via `import.meta.env` thanks to `@ngx-env/builder`, typed in `src/env.d.ts`):

```
NG_APP_SUPABASE_URL=
NG_APP_SUPABASE_PUBLISHABLE_KEY=
NG_APP_PRIMENG_UI_KEY=
```

`src/app/core/config/app-env.ts` throws at startup if any of these are missing — never read `import.meta.env` directly elsewhere, go through `appEnv`.

## Angular

- Use modern Angular APIs and standalone components.
- Do not add `standalone: true`; it is unnecessary in Angular 22.
- Do not explicitly set `ChangeDetectionStrategy.OnPush`; it is the default behavior in Angular 22.
- Prefer Signals for application and component state.
- Use `computed()` for derived state.
- Use `input()` and `output()` instead of decorator-based inputs/outputs.
- Use `inject()` instead of constructor injection.
- Use native template control flow: `@if`, `@for`, `@switch`.
- Do not use `ngClass`; prefer class bindings.
- Do not use `ngStyle`; prefer style bindings.
- Prefer Signal Forms for new forms when appropriate.
- Otherwise prefer Reactive Forms over template-driven forms.
- Keep feature routes lazy-loaded.
- Keep components small and focused.
- Prefer inline templates for small components.
- When using external templates/styles, use paths relative to the component TypeScript file.
- Use `NgOptimizedImage` for static images when applicable.

## TypeScript

- Keep strict type checking enabled.
- Prefer type inference when the type is obvious.
- Avoid `any`.
- Use `unknown` when the type is uncertain.
- Keep state transformations pure and predictable.
- Do not mutate signals directly; use `set()` or `update()`.
- `tsconfig.json` additionally enables `noImplicitOverride`, `noPropertyAccessFromIndexSignature`, `noImplicitReturns`, `noFallthroughCasesInSwitch`, `strictInjectionParameters`, `strictInputAccessModifiers` — write code that satisfies these (e.g. use `override` on overridden members, as in `AppError`'s `override readonly cause`).
- Prettier (`.prettierrc`): single quotes, 100-char print width, Angular parser for `*.html`. Run via your editor/IDE; there is no separate `pnpm format` script.
- Components registered with `loadComponent` are `export default class ...` (e.g. `export default class Clients`) so the route can `import('./clients/clients')` without a `.then(m => m.X)`. Follow this for new routed components.
- File naming mirrors Angular conventions seen throughout: `<name>.ts` for components/services (no `.component.ts`/`.service.ts` suffix), `<name>.store.ts` for stores, `<name>.store.spec.ts` for store tests, `<name>.model.ts` for model files, `<name>.repository.ts` for repository interfaces, `supabase-<name>.repository.ts` for adapters, `<name>.html` for external templates sitting next to their `.ts`.

## Accessibility

- UI must meet WCAG AA minimum requirements.
- Maintain keyboard accessibility and visible focus states.
- Use appropriate ARIA attributes where needed.
- Prefer semantic HTML.
- New UI should be compatible with automated accessibility checks such as AXE.

## UI and Styling

- PrimeNG Aura is the main visual theme.
- Use PrimeNG components before creating equivalent custom UI components.
- Tailwind CSS 4 is primarily for layout, spacing and responsive behavior.
- Do not create a `tailwind.config.ts` unless a concrete requirement justifies it.
- Prefer semantic PrimeNG/Tailwind tokens such as surface, primary and text tokens instead of hard-coded colors.
- UI language is Spanish.
- Locale is `es-PE`.
- Design mobile-first.
- Dark mode is enabled through the shared application dark-mode selector.
- **Phone layouts must survive long names and five-digit amounts.**
  - The post-login shell scrolls inside `<main id="main-content">`, so content wider than the screen widens `<main>`, never the document.
  - A grid whose columns only start at `md:`/`lg:` has an implicit `auto` column below that breakpoint. One long `truncate` (nowrap) name then widens every card of the list. Collectors saw this as "descuadrado".
  - Declare `grid-cols-1` (Tailwind's `minmax(0, 1fr)`) on such grids, or give their items `min-w-0`.
  - Cards whose inner layout depends on their own width use container queries. `collection-client-card` shows Cuota/Saldo/Atraso as rows below `@min-[48ch]` and as 3 columns above it; the installment cards of the collector client page switch at `@min-[32ch]`.
  - **Put amount breakpoints in `ch`, never in px or rem.**
    - `Inter` is declared but not loaded, so every device draws the app with its own font: Roboto on Android, San Francisco on iPhone, Segoe UI on Windows, DejaVu Sans on the Linux CI runner. DejaVu Sans is 26% wider than Segoe UI.
    - A breakpoint tuned on one font overflows on another. The earlier 24rem one passed on Windows and failed on CI.
    - In a container query, `ch` is the width of a digit in the container's own font (verified in Chromium and WebKit), so wide fonts switch later.
    - Measured in Roboto, Segoe UI, Arial, Inter, Noto Sans, DejaVu Sans and Verdana: 48ch fits five-digit amounts in the client card, and 32ch fits four-digit amounts in the installment cards.
  - Collector pages have no side padding below `sm`: `<main>` already provides a 16 px gutter.
    - Its `max-[480px]:p-3` never applies, because Tailwind emits the px-based `max-[480px]` before the rem-based `max-lg` and `max-lg:p-4` wins.
    - Don't mix px and rem in competing breakpoint variants.
  - `e2e/responsive/collector-responsive.spec.ts` guards all of this. It forces a wide font (Verdana, or DejaVu Sans where Verdana is missing), so a Windows run fails where CI fails.

## Application Architecture

- SPA / CSR only.
- Do not introduce SSR.
- Do not introduce Astro for the application.
- Installable PWA **without a service worker** (no offline support): `public/manifest.webmanifest`, icons in `public/icons/` (`any` and `maskable` at 192/512 px, `apple-touch-icon.png` at 180 px) and the iOS tags in `src/index.html`. Covered by `e2e/pwa/installable.spec.ts`, which needs the full Chromium (`channel: 'chromium'`) because the default headless shell has no installability checker and always reports no errors. Cloudflare's SPA fallback answers a missing icon with `index.html` (200), so never assume a 404 will reveal it. Adding `@angular/service-worker` is Fase 1b of `docs/technical/PWA_OFFLINE_COBRADORES_ESPECIFICACION_TECNICA.md`: do it only with that plan (update strategy, never cache Supabase responses).
- Do not introduce a global state library unless a concrete problem requires it.
- Prefer Angular Signals, computed values and focused services first.
- Do not introduce libraries without a concrete requirement.
- Keep the architecture simple while preserving security, integrity and maintainability.

## Repository Structure

```
src/app/
  core/
    adapters/        Supabase implementations of the repository interfaces (SupabaseXRepository)
    repositories/     Repository interfaces + InjectionToken per feature (XRepository, X_REPOSITORY)
    models/           Plain TS interfaces/types per domain (client, collector, collector-portfolio, loan, cash-closure, admin-dashboard, profile, daily-control, correction-request) plus reason-code option lists (`correction-reason.model.ts`, `void-reason.model.ts`)
    calculations/     Pure, DI-free business calculations shared across modules: loan-calculations.ts, loan-payment-calculations.ts, cash-closure-calculations.ts, loan-detail-filtering.ts, money.ts (`roundMoney`), date-time.ts (America/Lima date helpers), text.ts (search normalization, see "Search inputs"). `modules/admin/loans/loan-calculations.ts` is only a re-export shim of these.
    supabase/         Supabase client factory (SUPABASE token) + generated database.types.ts
    errors/           AppError + GlobalErrorHandler
    services/         Cross-cutting app-wide services (layout, theme, toast)
    config/           app-env.ts (typed, validated env access)
  modules/
    admin/            Admin/supervisor screens (dashboard, analiticas, clientes, prestamos [+ :loanId detail], cobradores, control-diario, cierre-caja, solicitudes, auditoria)
    collector/         Collector screens (dashboard, clientes, cliente/:id, cierre-caja)
    auth/              Login, change-pin, auth.guard.ts, auth.routes.ts, auth.service.ts
    correction-requests/  CorrectionRequestsStore (shared by admin + collector; provided on the shell route in app.routes.ts, not per feature)
  shell/              App shell, sidebar, topbar (post-login layout)
  shared/             Reusable UI pieces (shared/ui/<name>/<name>.ts), pipes (`esDate`, `penCurrency`), directives (`digits-only.ts`), validators (folder currently empty)
supabase/
  migrations/         Timestamped SQL migrations (authoritative schema source)
  functions/          Deno Edge Functions (admin-create-collector, admin-reset-collector-pin, change-pin, login, _shared/pin.ts). Each function has its own `deno.json` + frozen `deno.lock`.
  tests/              SQL tests run by `pnpm supabase test db` (RLS, RPCs, constraints)
  seed.sql, SEED.md   Local-only seed + credentials/scenario table
e2e/                  Playwright specs: auth/login.spec.ts, admin/dashboard-responsive.spec.ts, responsive/routes-responsive.spec.ts, support/responsive-smoke.ts
odd/tasks/            ODD task records (allowance-request-workflow.md, clean-dev-bootstrap-admin.md, responsive-filters-and-tables.md): objective, scope, constraints and slices for past/ongoing work
openspec/             Spec-driven workflow config (`config.yaml`: `strict_tdd: true`, Given/When/Then specs, rollback/migration-impact notes in proposals); `changes/` holds proposals (e.g. add-customer-identity-evidence), `specs/` is empty
docs/entrega/         Client-facing deliverable docs (01_DOCUMENTO_FUNCIONAL.md)
REQUERIMIENTO.md     Spanish business-requirements document from the client — the authoritative source for business rules (see "Confirmed business rules" below). Treat it like a migration or model file: read it before assuming or changing loan/payment/blacklist/cash-closure behavior.
MIGRATION.md         Historical plan for migrating the original static MVP to this Angular app — useful background, not a live task list.
```

Not present (don't cite them without checking the tree): the root `scripts/` and `mvp/` directories, `cobranza_diaria_edwin.md`, `payment-balance-and-allocation.md`, `netlify.toml`.

### Repository + Adapter + Store pattern (follow this for every new feature)

This is the dominant pattern in `core/` and `modules/admin/*`; match it exactly for new features.

1. **Model** (`core/models/<feature>.model.ts`): plain interfaces in camelCase, independent from DB column names (e.g. `ClientListItem`, `CreateClientInput`).
2. **Repository interface** (`core/repositories/<feature>.repository.ts`): an interface plus an `InjectionToken`, e.g.:
   ```ts
   export interface ClientRepository { list(): Promise<ClientListItem[]>; create(input: CreateClientInput): Promise<Client>; }
   export const CLIENT_REPOSITORY = new InjectionToken<ClientRepository>('CLIENT_REPOSITORY');
   ```
3. **Supabase adapter** (`core/adapters/supabase-<feature>.repository.ts`): implements the interface, injects `SUPABASE` (typed `SupabaseClient<Database>`), maps `snake_case` DB rows to camelCase models by hand, and translates Supabase/Postgres errors into `AppError` (see below). Decorated with `@Service({ autoProvided: false })` — **not** `@Injectable`, and never `providedIn: 'root'`, because it must be provided per-route alongside its token.
4. **Store** (`modules/<area>/<feature>/<feature>.store.ts`): a plain class decorated with `@Injectable()` (no `providedIn`), injects the repository token via `inject()`, exposes `signal`s for data/`loading`/`saving`/`error`, and wraps repository calls in try/catch that sets `error` via `AppError.from(error).message`. Methods return `boolean` success flags for mutations where the UI needs to know whether to close a dialog/reset a form.
5. **Wiring**: both the Store and the `{ provide: X_REPOSITORY, useClass: SupabaseXRepository }` pair are provided in the **route's `providers` array** (see `modules/admin/admin.routes.ts`, `modules/collector/collector.routes.ts`), not in `app.config.ts`. `app.config.ts` only provides app-wide singletons (`AUTH_REPOSITORY`, `GlobalErrorHandler`, PrimeNG config, `LOCALE_ID` `es-PE`). The one exception is `CorrectionRequestsStore` + `CORRECTION_REQUEST_REPOSITORY`, provided on the post-login shell route in `app.routes.ts` because the topbar/notifications need it for every role. Follow per-route provisioning for new features so each lazy chunk only pulls in what it needs and stores don't leak singleton state across routes. Leaving the post-login shell (logout, PIN change or any redirect to `/login`) destroys every route injector below it, so the next user of a shared device starts with fresh stores: `app.routes.ts` flags the shell with `data: { destroyInjectorsOnLeave: true }`, and `app.config.ts` combines `withAutoCleanupInjectors()` with `SessionRouteReuseStrategy` (`core/routing/`), which destroys only flagged routes, so screens inside the session keep their stores. `app.config.spec.ts` fails if the flag disappears from the real shell route.
6. **Tests**: `*.store.spec.ts` next to the store, using `TestBed` with a hand-mocked repository object (`{ provide: X_REPOSITORY, useValue: repository }`, methods as `vi.fn<Repo['method']>()`). Pure calculation helpers (e.g. `loan-calculations.ts`) are tested directly without TestBed.

### `@Service` vs `@Injectable`

Both exist in this codebase and are **not interchangeable by convention here**:

- `@Service(...)` (Angular's newer decorator) is used for two different cases: (a) **all** Supabase adapters, including `SupabaseAuthRepository`, use `@Service({ autoProvided: false })` because they must be wired to their repository token explicitly (adapters in route `providers`, `SupabaseAuthRepository` explicitly in `app.config.ts` via `{ provide: AUTH_REPOSITORY, useClass: SupabaseAuthRepository }`); (b) app-wide root singletons (`AuthService`, `layout.service.ts`, `theme.service.ts`, `toast.service.ts`) use plain `@Service()`, which is root-provided by default.
- `@Injectable()` (no `providedIn`) is used for per-route feature stores (`ClientsStore`, `CollectorsStore`, `LoansStore`, `CollectionDashboardStore`, `AdminDashboardStore`, `DailyControlStore`, etc.) that are provided in route `providers` arrays, not globally.

New singleton/root services: use `@Service()`. New per-route feature stores: use `@Injectable()` + route-level providers, matching `admin.routes.ts`.

### Routing and role gating

`app.routes.ts`: `/login` (guarded by `publicGuard`) and a post-login shell (`shell/app-shell`, `authGuard` on activate + activateChild) whose children are `cambiar-pin`, `cobrador` (`canMatch: [collectorCanMatch]`, `canActivate: [operationalGuard]`, lazy `COLLECTOR_ROUTES`) and `admin` (`canMatch: [adminCanMatch]`, `operationalGuard`, lazy `ADMIN_ROUTES`; admin **and** supervisor share these routes). `collectorCanMatch`/`adminCanMatch` redirect a user of the wrong role to their own area; anything unmatched goes to `/login`. Route `title`s use the `'<Nombre> | Progreso'` format. Frontend gating is UX only — authorization is enforced by RLS/RPCs.

### Error handling (`AppError`)

`core/errors/app-error.ts` defines `AppError extends Error` with a closed `AppErrorCode` union (`AUTH_INVALID_CREDENTIALS`, `AUTH_SESSION_EXPIRED`, `AUTH_UNAUTHORIZED`, `SUPABASE_CONNECTION`, `SUPABASE_RLS`, `SUPABASE_RPC`, `VALIDATION`, `NETWORK`, `UNKNOWN`) and a `cause`. Adapters translate raw Postgres/Supabase errors (by `error.code`, e.g. `23505` unique violation, `23503` FK violation, `23514` check violation, `42501` permission denied, or by substring-matching the RPC's `RAISE EXCEPTION` message) into `AppError` with a **Spanish, user-facing message**. Stores never show raw Supabase errors to the UI — they always go through `AppError.from(error).message`. Follow this translation pattern (code-first, then message substring) for any new adapter.

### Authentication mechanics

- UX is DNI + 6-digit PIN, but under the hood it is Supabase Auth email/password: `email = \`${dni}@auth.cobranzapro.local\`` and `password = <pin>`. Don't be confused by "password" fields in Supabase Auth — the PIN is the password.
- `AuthService` (`modules/auth/auth.service.ts`) wraps `AUTH_REPOSITORY` (`SupabaseAuthRepository`, provided app-wide in `app.config.ts`), persists the current `Profile` to `localStorage` under `cobranzapro_user`, and exposes `isAuthenticated`, `isAdmin`, `isSupervisor`, `isCollector`, `mustChangePin` as `computed()` signals.
- Route guards (`modules/auth/auth.guard.ts`): `authGuard` (must be logged in; for collectors it also calls `AuthService.ensureCurrentAccess()`), `operationalGuard` (logged in **and** not forced to change PIN — used on the admin/collector feature routes), `collectorCanMatch` / `adminCanMatch` (role-based `canMatch`), `publicGuard` (redirects an already-logged-in user away from `/login`, respecting `mustChangePin` and collector access hours).
- **Collector access window**: collectors may only operate within the configured daily interval (default 07:00 inclusive to 20:00 exclusive, America/Lima; stored in the database and editable only by the system administrator, see "Roles y permisos"); admins/supervisors are unrestricted by time. Enforced in Postgres (`private.collector_access_is_open`, checked inside `private.current_app_role()`, migration `20261105143252_collector_access_hours.sql`) and surfaced via the `current_access_status` RPC. `AuthService` caches the check for ≤5 s, schedules a re-check at closing time, re-checks on tab `visibilitychange`, and **fails closed** (clears the session) on any error; the login screen shows an `?accessClosed=1` message. For pgTAP the DB clock can be overridden with the `app.test_business_timestamp` GUC, honored only when `session_user = 'postgres'` (so PostgREST clients cannot spoof it) — use it in new SQL tests that depend on business hours.
- `private.current_app_role()` also returns null (i.e. the user loses all RLS/RPC access) for inactive profiles, profiles with `must_change_pin = true`, and JWTs issued before `profiles.credentials_invalid_before`.
- PIN changes and admin-driven collector/PIN management go through Supabase Edge Functions (`supabase/functions/change-pin`, `admin-create-collector`, `admin-reset-collector-pin`, plus the pre-auth `login` function), not direct table writes, because they need `auth.updateUser` / service-role operations the frontend must never perform directly. `/cambiar-pin` is shared by every role (`service_complete_pin_change`, migration `20261109182103_generalize_self_service_pin_change.sql`); only the collector working-hours check is collector-specific. Shared PIN validation (`isSixDigitPin`, `isWeakPin`) lives in `supabase/functions/_shared/pin.ts`.
- Local/dev auth users and fixture data are seeded by `supabase/seed.sql` (see `supabase/SEED.md`; all seeded users share PIN `123456`), not by a Node script. **Never run the seed against the hosted DEV/PROD projects** (see `odd/tasks/clean-dev-bootstrap-admin.md`).

### No mock/fixture data remains in the application

Every screen is now backed by Supabase (real tables/views/RPCs) through the repository + adapter + store pattern. The `AppStoreService` in-memory/`localStorage` fixture store, its `LegacyLoan`/`Payment`/`AuditLog`/`AppDatabase`/`Installment` models (`legacy-loan.model.ts`, `payment.model.ts`, `installment.model.ts`), and the dead `FrequencyType`/`RiskLevel`/`LoanStatus`/`InstallmentStatus` type aliases in `profile.model.ts` have all been deleted — they have no remaining callers. If you are asked to add a new screen, follow the Repository + Adapter + Store pattern below; do not reintroduce a client-side mock store.
- `modules/collector/collection.model.ts` (`CollectionClient`, `CollectionSummary`, `CollectionRisk`, `CollectionFilter`, `CollectionSort`) is the camelCase shape `CollectionDashboardStore` maps real `CollectorPortfolioEntry` rows into — it is a presentation-layer model, not a mock one.
- `mvp/` (static HTML prototype) is no longer in the repo; `MIGRATION.md` only documents the historical migration.
- `modules/admin/audit/*` (route `auditoria`) is the real, Supabase-backed audit screen; see "Auditoría module" below.

### Daily Control module — Supabase-backed

`modules/admin/daily-control/*` (route `control-diario`) follows the repository/adapter/store pattern end-to-end: `admin.routes.ts` wires `DAILY_CONTROL_REPOSITORY` to `SupabaseDailyControlRepository` (`core/adapters/supabase-daily-control.repository.ts`), which calls the `admin_daily_control_report(p_business_date, p_collector_id)` RPC (`supabase/migrations/20261026130000_admin_daily_control_report.sql`). That RPC — unlike `installment_balances`/`customer_financial_status`, which always represent "right now" — computes every amount **as of the chosen cut-off date**, because the UI's date picker allows any historical date, not just today; a payment dated after the cut-off must not count yet. Only non-superseded installments are considered, matching `installment_balances`'s own behavior after a schedule replacement. The old fixture-backed `InMemoryDailyControlRepository` has been deleted.

### Admin Dashboard module — Supabase-backed

`modules/admin/dashboard/*` (route `dashboard`, the default admin landing page) also follows the repository/adapter/store pattern: `admin.routes.ts` wires `ADMIN_DASHBOARD_REPOSITORY` to `SupabaseAdminDashboardRepository` (`core/adapters/supabase-admin-dashboard.repository.ts`), backed by two RPCs (`admin_dashboard_summary`, `admin_dashboard_collector_performance`, `supabase/migrations/20261026140000_admin_dashboard_summary.sql`). Two judgment calls worth knowing before touching this screen (documented in the migration's own header comment too): (1) `total_cobrado` only sums payments on **currently active** loans — a loan that has since been fully paid off stops contributing, matching the pre-migration fixture's exact behavior; (2) the four-tier risk distribution (green/yellow/orange/red, bucketed at 0 / 1-5 / 6-10 / >10 days overdue, driving the "Morosidad mayor a 10 días" KPI) is a **different, older convention** than the >5-day automatic blacklist rule confirmed in REQUERIMIENTO.md §6 (`customer_financial_status.is_blacklisted`) — don't conflate the two. Both RPCs only consider customers with a currently active loan when bucketing by risk/delay; a customer with no loan or only a paid-off one still counts toward `total_clientes` but never shows up in any risk bucket. The dashboard is an **operational snapshot of right now** and runs no historical queries: its store only loads the summary and the collector performance, and it links to Analíticas via "Ver análisis detallado".

### Analíticas module — Supabase-backed, lazy

`modules/admin/analytics/*` (route `/admin/analiticas`, entry "Analíticas" in the real menu inside `shell/app-shell.ts` — `shell/sidebar/sidebar.ts` is unused dead code, admin and supervisor via the existing `adminCanMatch`) holds the historical/comparative analysis moved out of the dashboard (spec: `ANALITICAS_ESPECIFICACION_TECNICA.md`, task record `odd/tasks/analytics-module.md`). `admin.routes.ts` wires `ANALYTICS_REPOSITORY` to `SupabaseAnalyticsRepository` and provides `AnalyticsStore` on that route only, so no analytical query runs until the screen is opened. Things worth knowing before touching it:

- **It shows exactly the selected period, never a wider window.** Presets: `day` (default, today), `week` (Monday–Sunday), `month` (calendar month), `year` (calendar year) and `custom` (free range, max 10 years). `rangeForPreset` derives the inclusive Lima dates; `bucketForRange` picks the chart point size from the range length (≤62 days → day, ≤400 → week, ≤1830 → month, else year). The earlier version wrongly summed a whole month for "Diario"; do not reintroduce fixed windows.
- Three read-only RPCs (migration `20261123020000_admin_analytics_rpcs.sql`, pgTAP `admin_analytics_test.sql`, admin/supervisor only, revoked from `public`/`anon`): `admin_analytics_series(p_start, p_end, p_bucket, p_collector_id)`, `admin_analytics_collectors(p_start, p_end)` and `admin_analytics_expense_categories(p_start, p_end, p_collector_id)`. The last two are `security invoker`; `admin_analytics_series` is `security definer` since `20261203182856_analytics_scheduled_receivables.sql` (per-row RLS over installments took seconds per year), keeping its auth/role checks and the `analytics.view` permission line as first statement. The older `admin_dashboard_financial_series` (fixed windows) is no longer called by the app; leave it, don't edit its migration.
- Every figure is a **flow** (movements whose Lima `business_date` is inside the range): collections = posted payments with non-superseded allocations; interest = allocation × (total − principal) / total; disbursements = `loan_disbursement` outflows net of `loan_void` inflows; expenses = **approved** `cash_expenses` only (an approved allowance/viático is a cash inflow, never an expense); net profit = interest − expenses. **State** indicators (outstanding balance, active clients, delinquency) must not be added to this series or filtered by a date range; they need their own RPC with an approved definition. Period-over-period comparison is intentionally not implemented until the client approves it.
- "Por cobrar" (client-approved `docs/entrega/04_PROPUESTA_INDICADOR_POR_COBRAR.md`) is a flow **by due date**: `scheduled_amount` = current installments due in the bucket (paid loans count; voided loans, superseded installments and a renewed loan's installments after its successor's `started_on` do not), `scheduled_due_to_date` = the part due on or before Lima today, `scheduled_collected` = posted allocations to those installments paid on or before **`p_end` of the whole range** (not the bucket), so buckets add up and past periods stay fixed. The client derives "Pendiente del período" = scheduled − collected (never negative) and shows no compliance percentage. Installments follow the customer's **current** collector; payments keep the collector who registered them.
- Collector analysis: the optional `collectorId` filters the series and the categories; the per-collector comparison table/chart always lists every collector for the period (so changing the filter does not re-query it). `payments_count` counts posted payments; `clients_attended` counts distinct customers paid.
- `AnalyticsStore` runs four `resource()`s (collector options, series, collectors, categories) keyed by their query with the `AbortSignal` forwarded to Supabase (`.abortSignal()`), the same technique as `DailyControlStore`. Dates and ranges are validated (`isValidDate`, `isValidRange`) before any query; the page restores the last valid input and shows a warning otherwise.
- Charts (Chart.js: `financial-series-chart.ts`, `collectors-chart.ts`, `expense-categories-chart.ts`) are only imported from this folder and rendered inside `@defer (on viewport)`; evolution charts are hidden when the period has a single point (a day). Every chart has a table alternative. Tests: `analytics.store.spec.ts`, `analytics-calculations.spec.ts`, `financial-series-chart.spec.ts`, `supabase-analytics.repository.spec.ts`, and Playwright `e2e/admin/analytics.spec.ts` (stubs the RPCs, no real backend).

### Auditoría module — Supabase-backed, read-only

`modules/admin/audit/*` (route `/admin/auditoria`, menu entry "Auditoría", permission `audit.view`; task record `odd/tasks/audit-module.md`) answers "who registered or changed what, when and why", including the history of one client (DNI or name filter; the admin loan detail links to it). `admin.routes.ts` wires `AUDIT_REPOSITORY` to `SupabaseAuditRepository` and provides `AuditStore` on that route only. Things worth knowing before touching it:

- Two RPCs (migration `20261208002022_admin_audit_events.sql`, whose corrected definitions are reasserted by `20261208025219_fix_audit_creation_values.sql` because the first version had already reached DEV; pgTAP `admin_audit_events_test.sql`), `security definer` with the `audit.view` permission line as first statement, admin/supervisor only, revoked from `public`/`anon`: `admin_list_audit_events(p_start, p_end, p_category, p_actor_id, p_customer_search, p_limit, p_offset)` (Lima date range of at most 3660 days, pages of 1–200 rows with `total_count`) and `admin_list_audit_actors()` (options for the user filter).
- **Nothing new is captured: events are rebuilt from data that already exists**, so the history is retroactive and no write path changed. Creations come from each row's author column (`created_by`, `requested_by`); every UPDATE comes from `private.audit_log` (before/after snapshots, `actor_user_id` from `app.audit_actor_id` or `auth.uid()`, `reason` from `app.audit_reason`); role, assignment and collector-schedule changes come from `private.access_control_audit_log`. Installment and allocation rows changed in one transaction become one `schedule_updated` / `allocations_updated` event with `affected_rows`.
- Gaps that come from the existing data, not from the screen: `cash_expenses` and `cash_allowance_requests` have no audit trigger, so only their creation and their **latest** review are known; a NULL actor means a process without a user (migrations, service role) and the UI shows "Sistema"; system reasons are stored in English (`failed login attempt`, `Cash closure validated`, ...) and translated in `audit-labels.ts`.
- For a new mutating RPC to show up here with its reason, set `app.audit_reason` (plus `app.audit_actor_id` when it runs as service role) before its UPDATEs, as `void_payment` and `admin_update_loan` do. To audit a new table, attach `private.audit_update()` and extend the `table_name` → category/action mapping in `admin_list_audit_events` (unknown tables fall back to category `other` and action `record_updated`).
- `audit.view` exposes the trail of **every** module (client personal data, payments, users, access changes). It is `sensitive`, so custom roles can hold it; today `system_administrator` and `supervisor_default` both include it.

### Roles y permisos (RBAC) — database-authoritative

Spec: `docs/technical/ROLES_Y_PERMISOS_ESPECIFICACION_TECNICA.md`; task record: `odd/tasks/access-control-rbac.md`.

- **Two layers.** The base roles `admin | supervisor | collector` (`profiles.role`, the `app_role` enum) are unchanged and still drive RLS, portfolio ownership and collector hours. On top of that, **admin and supervisor** profiles hold exactly one configurable *access role*; collectors are outside dynamic RBAC. Angular only uses permissions for UX; PostgreSQL decides.
- **Model** (migration `20261123153531_access_control_rbac.sql`, schema `private`, no API access): `access_roles`, `access_permissions` (28 seeded codes such as `loans.update`, never created from the UI), `access_role_permissions`, `profile_access_roles`, `access_control_audit_log`. Reserved roles: `system_administrator` (everything) and `supervisor_default` (everything except `loans.create`, `loans.void`, `collectors.manage`, `collectors.reset_pin`, `roles.manage`). `loans.void` left `supervisor_default` in `20261211161638_admin_void_loan.sql` (client decision of 2026-12-11: only the administrator voids loans); the other four were never supervisor capabilities. Trigger `profiles_assign_default_access_role` assigns the default role on insert/base-role change.
- **Rules enforced in SQL:** custom roles can never hold `restricted` permissions; every action permission requires its module `.view`; all mutations need `roles.manage` **and** the system-administrator role, a non-blank reason, a before/after audit row and bump `credentials_invalid_before` (affected users must log in again); no self-assignment.
- **Enforcement** (migration `20261123190000_apply_access_permissions.sql`): helpers `private.require_back_office_permission`, `..._any_permission` (enforced for admin and supervisor, collectors pass through to their own rules) and `private.require_admin_permission` (enforced only for base role `admin`, because those RPCs are admin-only and a supervisor must keep receiving the function's own denial message). The migration patches **28 existing RPCs from their current definition**, inserting the check as the first statement of the body. **If a later migration redefines any of those RPCs it must keep that line (copy it from the latest definition)**; `access_permissions_enforcement_test.sql` assertion #1 fails otherwise. Direct client writes are covered by the trigger `customers_enforce_access_permissions` (create / update / reassign / deactivate).
- **Known limits (intentional, documented):** RLS `SELECT` policies still look only at the base role, so a back-office user could read tables through the Data API outside the RPCs; the screens read through RPCs. `loans.create` is only effective for base role `admin` (`admin_create_loan` is admin-only). `admin_list_collectors` accepts any of `collectors.view | loans.view | clients.view` and `renew_loan` accepts `loans.create | loans.update` because their screens share those lookups.
- **Collector hours** (migration `20261123160420_configurable_collector_schedule.sql`): one shared interval in the database (default 07:00–20:00, fixed `America/Lima`), `admin_get/update_collector_access_schedule` for the system administrator only, reason + audit, fails closed when missing or invalid.
- **Angular:** `AccessControlService` (provided on the post-login shell route, in-memory, fails closed, only shares an in-flight load for the same user) exposes `can()` / `canAny()`; the `permissionCanMatch` guard reads `data: { permission }` on every admin route and redirects to `/admin/sin-acceso`; the menu in `shell/app-shell.ts` is filtered by permission; screens hide actions with `@if (access.can('x'))`. The `/admin/roles` screen (Signal Forms, reason required, no-op saves disabled) manages roles, assignments and the collector schedule. `supabase-access-control.repository.ts` translates the exact SQL messages (`KNOWN_ACCESS_ERRORS`); keep it aligned when an RPC message changes.
- **E2E stubs:** `prepareResponsiveSmoke(page, profile, { accessPermissions })` answers `current_access_context` (full permissions for admin, supervisor-default for supervisor, i.e. without `ADMIN_ONLY_PERMISSIONS`); any spec that opens an admin route needs it (or its own stub) or the guard fails closed.

### Shared UI components (`shared/ui/<name>/<name>.ts`)

Small reusable presentational pieces (e.g. `CollectionMetric`, `CollectionClientCard`) live under `shared/ui/<kebab-name>/<kebab-name>.ts`, one component per folder, **not** `export default` (unlike routed page components). They use `input()` for all props (including `input.required<T>()` and `input('default')` for optional ones with a default), put static classes via the `host: { class: '...' }` object instead of a wrapper `@HostBinding`, and favor an inline template with Tailwind utility/PrimeNG surface tokens. Follow this shape for new small shared widgets instead of inventing a different folder layout.

### Export patterns (`daily-control-export.service.ts`)

Per-route export services (provided alongside the feature's store, e.g. `DailyControlExportService` in `admin.routes.ts`) implement CSV generation with a plain string-building helper, and XLSX/PDF via **dynamic `import('exceljs')` / jsPDF** (`jspdf` + `jspdf-autotable`) inside the method that needs them, so those heavy libraries stay out of the eagerly-loaded bundle. Follow this dynamic-import approach for any new Excel/PDF export rather than a static top-level import.

### Signal Forms in practice

`modules/admin/loans/loan-detail/loan-detail.ts` is the concrete reference for Signal Forms usage: imports `form`, `FormField`, `max`, `maxLength`, `min`, `required`, `submit`, `validate` from `@angular/forms/signals`, builds a plain TS model interface (e.g. `LoanEditModel`) and a `form(signal(model), schema)` call, and binds fields with `[field]="theForm.prop"` + `<app-FormField>`-style wiring. Read this file before writing a new Signal Form instead of guessing the API shape.

### Correction requests (collector → admin/supervisor workflow)

Collectors cannot edit or void loans/payments directly. They file a persisted request (`correction_requests` table; types `edit_loan` | `void_loan` | `void_payment`; status `pending` | `resolved` | `rejected`; reason 5–1000 chars) via `create_correction_request`. Admin/supervisor see them in `admin/solicitudes` (`CorrectionRequests`) and resolve through `resolve_edit_loan_request`, `resolve_void_loan_request`, `resolve_void_payment_request` or `reject_correction_request` (all with a mandatory resolution note). Related RPCs: `list_correction_requests`, `list_my_correction_requests`, `count_pending_correction_requests`, `count_my_unread_correction_requests`, `mark_my_correction_requests_read`. `SupabaseCorrectionRequestRepository` also exposes `subscribe()` over Supabase Realtime `postgres_changes` (collectors: UPDATEs filtered by `requested_by`; admin/supervisor: INSERT + UPDATE) and `CorrectionRequestsStore` reconciles counts on (re)subscribe. Business guards live in SQL and are matched by substring in the adapter (e.g. one pending request per action, only active loans editable/voidable, loans with posted payments cannot be voided or edited — void payments first). Approving a `void_loan` request voids the loan, so it needs `loans.void` on top of `correction_requests.resolve` (see "Loan void" below); the button only shows with that permission.

### Loan void (direct, or by approving a request)

The administrator voids a loan from its detail screen (`/admin/prestamos/:loanId`, button "Anular préstamo", visible with `access.can('loans.void')` on an active loan). Migration `20261211161638_admin_void_loan.sql`, pgTAP `admin_void_loan_test.sql`.

- **One implementation.** `admin_void_loan(p_loan_id, p_reason)` and `resolve_void_loan_request` both call `private.void_loan`. Change the rules there, not in the RPCs.
- **Who.** Whoever holds `loans.void`; today only `system_administrator`. Both RPCs check it with `private.require_back_office_permission`, never the base role, so a future roles module only needs to grant the permission. Custom roles cannot hold it while `loans.void` stays `restricted`.
- **Guards.** The loan must be active and have no posted payments. When it has posted payments, the dialog offers "Anular los pagos primero", which preselects them in the bulk payment void.
- **Cash comes from the ledger.** The void reverses the loan's `loan_disbursement` movement (0 or 1; more is an error), never `loans.disbursed_amount`: `admin_update_loan` rewrites that column to the principal whenever a renewal is edited, and a refinancing without new cash has no movement at all.
- **Preview.** The dialog loads `admin_void_loan_preview(p_loan_id)` (same permission line, `stable`) before it lets the user confirm: the cash that returns, the collector who received it (not the client's current collector), the cash day, the renewed loan's outstanding balance and the pending requests the void closes. Keep it reading the same sources as `private.void_loan`.
- **Effects.**
  - The loan becomes `voided`, with `closed_at` and `close_reason` set to the reason.
  - Its installments are superseded.
  - A `loan_void` inflow returns the disbursed cash on the disbursement's cash day (`private.cash_reversal_business_date`).
  - Its pending correction requests close: void requests as resolved, edit requests as rejected, with a Spanish note the collector reads. They are locked before the loan, the same order as the `resolve_*_request` functions, so a concurrent resolution waits instead of deadlocking.
- **Renewals.** Voiding a renewal reopens the loan it replaced, because `renew_loan` had carried that loan's unpaid balance into the renewal's principal.
  - The replaced loan becomes `active` if it still owes, or `paid` with its last payment date otherwise.
  - Audit reason: `Loan reopened because its renewal was voided: <reason>`, translated in `audit-labels.ts`.
  - `loans_previous_loan_unique_idx` ignores voided loans, so the reopened loan can be renewed again, and `admin_analytics_series` ignores voided successors.
- **Reading a voided loan.** It has no active schedule, so `getDetail` returns it with `installments: []` and balance 0 instead of failing, and reads its `loan_void` movement into `LoanDetail.lifecycle.voidReversal` for the banner. The client loan history keeps a voided loan's paid amount instead of deriving it from the 0 balance. On the collector side, `findLatestLoanId` and `currentClientLoanId` (history links) both skip voided loans, which keeps "Crear préstamo" and renewal available.

### Audited reason codes (`core/models/correction-reason.model.ts`, `void-reason.model.ts`)

Auditable "reason for change" inputs use predefined reason codes instead of free text only: `LoanEditReasonCode` (`'amount_error' | 'rate_error' | 'installment_count_error' | 'other'`) with `LOAN_EDIT_REASON_OPTIONS` (`{ label, value }[]` for `p-select`) and a pure `resolveLoanEditReason(code, customReason)` that returns the label for predefined codes or the trimmed custom text for `'other'` (empty/whitespace-only resolves to `null`, which the caller must treat as invalid). `CorrectionRejectionReasonCode`/`resolveCorrectionRejectionReason` and `PAYMENT_VOID_REASON_OPTIONS`/`LOAN_VOID_REASON_OPTIONS`/`resolveVoidReason` follow the same shape (each has a `.spec.ts`). `modules/admin/loans/loan-edit-reasons.ts` just re-exports the loan-edit pieces. Reuse this pattern for any new auditable reason input.

### Search inputs (`core/calculations/text.ts` + `private` search helpers)

Every search ignores case, accents and extra spaces, and finds several words in any order. A row matches when ONE of its searched fields contains EVERY word of the query. `%` and `_` are literal, and a blank query shows everything. Task record: `odd/tasks/search-normalization.md`.

- **Same normalization on both sides:** NFD, remove U+0300–U+036F, lowercase, collapse whitespace (the set JavaScript's `\s` matches) and trim, so "Núñez" becomes "nunez". `normalizeSearchText` and `private.normalize_search_text` must change together.
- **Client filters** call `toSearchWords(query)` once per filter pass, inside the `computed`, and `matchesSearchWords(fields, words)` per row. Never compare raw `toLowerCase()` strings.
- **Server searches** (`admin_list_clients_page`, `admin_list_loans_page`, `admin_list_audit_events`, migration `20261208043457_search_normalization.sql`) compute `private.search_word_patterns(p_search)` once per call and filter with `private.matches_search_words(field, patterns)`. DNI predicates stay as they were: clients and loans match a DNI that contains the digits, audit one that starts with them. A new server search reuses these helpers.
- **`private.normalize_search_text` and `private.matches_search_words` have no `SET search_path`, on purpose.** They use a SQL-standard body with `pg_catalog.`-qualified calls, whose names are resolved when the function is created, so the planner can inline them. With `SET search_path`, a 5,000-row search was about 5× slower.
  - The Security Advisor lists both as "Function Search Path Mutable". That warning is expected: do not "fix" it.
  - `search_normalization_test.sql` fails if they stop being inlined.
- **No index or extension at the current volume.** Revisit above ~20,000 customers or ~100 ms per search, with a stored normalized column and a `pg_trgm` GIN index. PrimeNG `p-select [filter]` already ignores accents and case. 

## Supabase and Database

- All schema changes must be versioned as Supabase migrations.
- Do not use manual production schema changes as the normal development workflow.
- Test migrations in UAT before applying them to production.
- Never expose `service_role`, secret keys, database passwords or privileged credentials in frontend code.
- Frontend may use the Supabase publishable key with correct RLS policies.
- RLS is mandatory for access-control boundaries.
- Collector A must never be able to access Collector B's portfolio.
- Production Supabase MCP access must remain read-only.
- Prefer PostgreSQL/RPC transactions for critical financial operations.

### Concrete conventions observed in `supabase/`

- Migration files live in `supabase/migrations/`, named `<UTC timestamp>_<snake_case_description>.sql` (e.g. `20261020165847_secure_collector_pin_management.sql`). Create new migrations the same way (via `pnpm supabase migration new <name>` or an equivalent timestamped file) — never edit an already-applied migration.
- Core tables so far: `profiles` (role: `admin`/`collector`/`supervisor`, `dni`, `active`), `customers` (`document_number`, `collector_id` FK to `profiles`, `active`), `loans` (`principal_amount`, `interest_rate_percent`, `total_amount`, `installment_count`, `frequency`, `started_on`, `first_due_on`, `status`), plus derived views/tables `installment_balances` and `customer_financial_status` used for balances/overdue aggregation. Always check `src/app/core/supabase/database.types.ts` (regenerate with `pnpm db:types`) before assuming a column name/type.
- Financial writes (creating/updating a loan, registering a payment, listing collectors, changing a collector's PIN, admin collector management) go through **Postgres RPC functions** called via `supabase.rpc('fn_name', { p_arg: ... })`, e.g. `admin_create_loan`, `admin_update_loan`, `register_payment`, `admin_list_collectors`, `service_complete_collector_pin_change`. RPC parameter names are snake_case and prefixed `p_`. Business-rule violations are surfaced as Postgres `RAISE EXCEPTION` text that adapters match by substring (see Error handling above) — read the migration that defines the RPC before assuming what message/condition it raises. `register_payment` authorizes admins/supervisors to pay on behalf of any customer while still recording the customer's actually-assigned collector on the payment/ledger rows — don't assume the caller's id is the collector id for that RPC.
- `collector_create_customer_loan` and `collector_list_portfolio` (migration `20261022114539_collector_portfolio_rpcs.sql`) are RPCs that let an active collector create a customer+loan atomically (also inserting the `loan_disbursement` cash-outflow row) and list their own portfolio with today's scheduled/outstanding/collected amounts and overdue days, enforced via `auth.uid()`/`private.current_app_role()` checks inside the function. Both are called from `core/adapters/supabase-collector-portfolio.repository.ts`, which backs `CollectionDashboardStore` (`modules/collector/collection-dashboard.store.ts`) — the collector module is fully Supabase-backed. `collector_list_portfolio` is `security definer` since `20261211030635_collector_portfolio_performance.sql`: as `security invoker` it took ~7 s on PROD and 18% of calls hit the 8 s `authenticated` statement timeout ("No se pudo cargar tu cartera de clientes"). It keeps the same checks, scopes every row to `customers.collector_id = auth.uid()`, and inlines the `installment_balances` logic for the caller's active loans; `collector_portfolio_rpcs_test.sql` compares its figures with `installment_balances`.
- **Financial RLS is set-based** (`20261211033158_financial_rls_set_based_policies.sql`). The SELECT policies of `loans`, `installments`, `payments` and `payment_allocations` are `(select private.current_app_role()) in (admin, supervisor) or <column> in (select private.collector_<customer|loan|payment>_ids())`: one InitPlan plus one hashed SubPlan per statement. Never write a policy that calls a function per row (the old `private.can_access_*` checks made every read over these tables cost seconds); `rls_financial_tables_test.sql` fails if a public policy calls `can_access_*` again.
- Admin-privileged operations that Postgres RLS alone can't gate safely (creating a collector's auth user, resetting a PIN, changing a PIN, login) are implemented as **Supabase Edge Functions** under `supabase/functions/<name>/index.ts` (Deno), using `withSupabase({ auth: 'user' }, ...)` from `@supabase/server` to get a user-scoped `ctx.supabase` and a privileged `ctx.supabaseAdmin` (`login` uses `auth: 'none'`). Shared helpers go in `supabase/functions/_shared/`. Each function pins its imports in its own `deno.json` with a `frozen` `deno.lock`: after changing a function's imports, regenerate the lock and run `pnpm functions:check`. Gotcha: `login/index.ts` says `supabase/config.toml` configures it with `verify_jwt = false`, but `config.toml` currently only has a `[functions.change-pin]` block (`verify_jwt = true`) — verify the deployed JWT setting for `login` before touching function config or deploys.
- Other tables/RPCs added after the core ones (read their migration before touching them): `cash_closures`/`cash_movements`/`cash_expenses` (`20261025130000_cash_closure_operations.sql`), `cash_allowance_requests` (viaticum requests; approval creates an `allowance` **inflow** that raises expected cash, unlike `cash_expenses`, whose approval is an operating-expense **outflow**; `20261105144500_collector_allowance_requests.sql`, task doc `odd/tasks/allowance-request-workflow.md`), `correction_requests` (see section above), loan renewal (`20261024220000_loan_renewal.sql`), `collector_create_loan` (`20261024221000`), and a DB check that the first due date is after disbursement (`20261031154121_enforce_first_due_after_disbursement.sql`).
- Ledger integrity guards in SQL (`20261112142955_protect_validated_cash_days_and_payment_timestamps.sql`): a **validated cash day is immutable** (`private.assert_cash_day_open`, enforced by trigger on the ledger tables so every present and future RPC is covered) and collectors cannot choose a payment's accounting timestamp. Don't work around these from the frontend or in new RPCs.
- **Voids count on the original cash day** (`20261211032139_cash_void_original_day.sql`, approved by the client on 2026-12-10). `void_payment` (also used by `void_payments_bulk` and `resolve_void_payment_request`) and `resolve_void_loan_request` book the reversal on the `business_date` of the movement they reverse through `private.cash_reversal_business_date`; only when that day is already validated does it fall back to the day of the void. `occurred_at`, author and reason stay those of the void. `private.collector_expected_cash` (and `calculateExpectedCash`) add `loan_void` inflows: a voided loan gives its cash back. The migration also moved the reversals already booked on a later day to their original day, with the audit reason `Void reversal moved to the original cash day`. Any new reversal must use the same helper.
- **Person names are normalized in the database** (`20261208154137_person_name_normalization.sql`, task record `odd/tasks/customer-name-normalization.md`). The trigger `private.normalize_full_name()` runs on every insert and every change of `customers.full_name` / `profiles.full_name`. It does not run on copies made with `session_replication_role = replica`, which is what the DEV→PROD copy tool uses.
  - Rule (`private.normalize_person_name`): each word starts with a capital; `de/del/la/las/los/y` stay lowercase after the first word; a word that starts with a capital and has another one (`McDonald`) is kept; whitespace collapses. It does not fix typos or add accents.
  - Don't capitalize names in Angular: the stored value already comes back normalized from inserts and updates.
  - The migration normalized the existing names once with the audit reason `Name capitalization normalized`. Auditoría translates it, and the original spelling stays in `private.audit_log.old_data`.
- **`register_payment` is idempotent** (`20261208154616_payment_operation_idempotency.sql`, task record `odd/tasks/payment-idempotency.md`).
  - Both payment dialogs (admin `loan-detail`, collector `client-detail`) create an operation id with `newOperationId()` (`core/calculations/operation-id.ts`) when the dialog opens, send it as `p_operation_id` on every attempt, and renew it after a successful payment.
  - The RPC stores it in `payments.operation_id` (unique). A repeat by the same user with the same loan, amount and method returns the original payment; different data raises `Operation id was already used for a different payment`.
  - The lookup runs after the loan's `FOR UPDATE` lock, so concurrent repeats serialize.
  - Reuse this pattern for other mutating RPCs that a retry could duplicate (expenses and allowances still lack it). When adding a parameter, drop the old signature (PostgREST cannot choose between overloads) and keep the permission line.
- **Backdated payments (admin and supervisor only)** (`20261211032716_register_payment_backdate_guards.sql`). The admin payment dialog (`loan-detail`, field "Fecha del pago", default today) sends `paidOn`; the adapter turns a past date into `p_paid_at` at noon in Lima and omits it for today. `register_payment` books the payment and its cash movement on that Lima date and rejects a future date (`Payment date cannot be in the future`), a past date before `loans.started_on` (`Payment date cannot be before the loan start date`) and a validated day (ledger trigger). For back office the operation id comparison includes the business date. Collectors still post at `now()` (FIN-002); their dialog has no date.
- **Customer data quality is enforced in the database** (`20261208155931_customer_duplicate_prevention.sql`, task record `odd/tasks/customer-duplicate-prevention.md`). Every write by an application user (`auth.uid()` present) is checked. Writes without one (migrations, the service role) are not, and copies run in replica mode, where no trigger fires.
  - **Who is checked.** BEFORE triggers run before RLS, so the duplicate check only runs for users RLS accepts: operational admins and supervisors (all portfolios), and active collectors (own portfolio). Anyone else gets the RLS error and learns nothing about existing customers.
  - **Format.** The DNI has exactly 8 digits (Peru only). The phone is optional, and when present it is a 9-digit mobile starting with 9. Both are checked on insert and when the field changes, so legacy rows (9-digit DNI, phones saved with `51`) don't block other edits. The admin and collector forms validate the same rules.
  - **Possible duplicates.** Creating a customer stops with `Possible duplicate customer requires a confirmation reason` when another customer has:
    - the same name (same words, ignoring case, accents, spaces and order; at least 2 words);
    - the same mobile (also when saved with `51`);
    - a DNI one digit away.

    Inactive customers count.
  - **Confirmation reason.** The creation goes through with `customers.duplicate_confirmation_reason` (5–500 characters). Auditoría shows it among the creation values. An exact DNI keeps the unique-constraint error.
  - **Portfolio scope.** Collectors are only compared with their own portfolio, so nothing of another portfolio is revealed.
  - **Shared rules.** `private.possible_duplicate_customers` holds the rules. It backs:
    - the trigger;
    - `find_possible_duplicate_customers` (the "¿Es este cliente?" warning in both forms, via `injectPossibleDuplicateLookup` in `modules/customer-duplicates/`, which waits 400 ms after typing);
    - `admin_list_possible_duplicate_customers` ("Posibles duplicados" report in Clientes, `clients.view`).
  - **Changing the rule.** Change it there and keep `comparableQuery` in the lookup aligned.
  - **pgTAP fixtures.** Fixtures inserted while a `request.jwt.claim.sub` is still set count as app writes: use DNIs that are not one digit apart.
- SQL tests (pgTAP-style) live in `supabase/tests/*_test.sql`, one file per concern (39 files, e.g. `access_control_rbac_test.sql`, `admin_audit_events_test.sql`, `access_permissions_enforcement_test.sql`, `admin_void_loan_test.sql`, `collector_access_schedule_config_test.sql`, `rls_customers_test.sql`, `rls_financial_tables_test.sql`, `financial_rpcs_test.sql`, `admin_loan_management_test.sql`, `admin_collector_management_test.sql`, `collector_access_hours_test.sql`, `login_lockout_test.sql`, `correction_requests_test.sql`, `cash_closure_*_test.sql`, `cash_void_original_day_test.sql`, `payment_backdating_test.sql`, `financial_closed_day_integrity_test.sql`, `loan_renewal_test.sql`, `schema_test.sql`). Run them locally with `pnpm supabase db start` then `pnpm supabase test db` (this is exactly what CI's `database` job does). New migrations that change behavior should ship with a test file or an update to the relevant one.
- The daily/schedule-related migrations have been iterated several times in place via **new, additive migrations** rather than edits (`update_loan_schedule` → `daily_schedule_monday_saturday` → `fix_payment_active_schedule_allocation` → `repair_active_daily_schedules` → `reconcile_incomplete_payment_allocations` → `reassert_new_daily_schedule_monday_saturday`). This is the expected way to correct a previously-shipped schedule/allocation bug here: ship a new migration that repairs existing rows and reasserts the function definition, never rewrite an already-applied migration file.
- `pnpm supabase db lint --local --level error` is run in CI before the SQL tests — run it locally too after changing the schema.
- `supabase/seed.sql` (loaded automatically by `supabase db start`/`db reset`, see `[db.seed]` in `config.toml`) seeds the **local** stack only with fictional admin/supervisor/collector logins (real DNI+PIN via `auth.users`+`auth.identities`, so `/login` works) and a set of customers/loans/payments covering the confirmed business scenarios (full/partial/advance payment, mild overdue, automatic blacklist, fully paid loan, voided payment, cash closure). It creates everything through the real RPCs (`admin_create_loan`, `register_payment`, etc.), simulating each actor the same way `supabase/tests/*.sql` does. See `supabase/SEED.md` for the full credentials/scenario table before writing Playwright specs or doing manual QA against the local stack.

## Financial Integrity

- Financial operations must be transactional.
- Payments and financial records must remain auditable.
- Do not physically delete payment history or other critical financial history.
- Corrections should preserve who changed the record, when it changed and why.
- Business rules not covered by `REQUERIMIENTO.md` or existing code (e.g. new late-payment penalties, new interest schemes) must still not be invented — confirm with the user.

### Confirmed business rules (`REQUERIMIENTO.md`)

The client-provided `REQUERIMIENTO.md` (Spanish) is now the authoritative source for the rules below. Some are already implemented in code (noted inline); others are specified but not yet built — check the relevant model/store/migration before assuming a rule is live.

- **Roles**: `admin` (full access, creates users), `supervisor` (sees/corrects all portfolios, cannot create users or reassign a client's collector), `collector` (only own clients; cannot correct/void payments or edit an existing loan). Matches `Profile.role` and the RLS/RPC authorization already in migrations.
- **Loan total**: `total = principal + principal * rate / 100`, interest charged **once** (simple, not compounding); default rate is 20% if unspecified but is editable per loan (10/20/30/%...). Implemented in `core/calculations/loan-calculations.ts` (`calculateLoanSummary`) and mirrored in the `admin_create_loan` / `admin_update_loan` RPCs.
- **Installment amount**: `total / installmentCount`, rounded to cents; the **last installment absorbs the rounding remainder** so the schedule always sums exactly to `total`. Implemented in `calculateLoanSummary` (`lastInstallmentAmount`) and the schedule-generation RPCs.
- **Collection calendar** (`firstDueOn` + schedule-generation RPCs):
  - **Daily**: Monday–Saturday, **Sunday is skipped**; holidays are collected normally. Implemented (migration `20261021010000_daily_schedule_monday_saturday.sql` and later repair migrations extend/reassert this to Mon–Sat).
  - **Weekly**: same weekday every week.
  - **Monthly**: same day-of-month; if that day is a Sunday, roll to Monday, *unless* that Monday falls in the next month, in which case roll back to the preceding Saturday instead.
- **Payment application**: tracks "should have been paid as of today" vs. "actually paid"; partial payments carry the shortfall forward to the next due date; advance payments cover multiple future installments at once; allocation is oldest-unpaid-installment-first. The real implementation lives in the `register_payment` Postgres RPC (`supabase/migrations/20261019181116_financial_rpcs.sql`, revised by `20261021163406_fix_payment_active_schedule_allocation.sql`) — read that function before changing allocation behavior. Client-side `core/calculations/loan-payment-calculations.ts` (`calculateLoanPaymentSummary`) only derives display summaries; money is always rounded through `roundMoney` (`core/calculations/money.ts`).
- **Blacklist**: a client automatically enters a blacklist state after **more than 5 days** of accumulated overdue, and automatically exits once caught up — no manual toggle. No separate interest/penalty is charged for being overdue. A blacklisted client cannot renew their loan. Implemented as the computed `customer_financial_status.is_blacklisted` column (defined in `20261007021233_initial_schema.sql`, present in `database.types.ts`, read by `supabase-client.repository.ts` and `collection-dashboard.store.ts`); there is no manual flag or dedicated RPC. Check `loan_renewal_test.sql` / `customer_financial_status_test.sql` before changing it.
- **Loans/renewals**: one active loan per client at a time; a renewal closes the previous loan and creates a new one linked to it, carrying over any outstanding balance into the new loan's principal. New loans can be created by admin, supervisor and collector; only admin/supervisor can edit an existing loan afterwards (matches `admin.routes.ts` wiring and the admin/supervisor-only loan-edit UI). Only holders of `loans.void` (today the administrator) void a loan, directly or by approving a request; a voided renewal reopens the loan it replaced (see "Loan void"). Collectors reach edits/voids only through correction requests (see above).
- **Corrections/audit**: a posted payment is never deleted — only voided/corrected, preserving who/when/before/after/why. A client's assigned collector cannot be changed except via an explicit bulk portfolio-reassignment action (collector leaving the company).
- **Daily cash closure**: per collector, per day — system shows expected vs. registered, collector reports delivered cash/Yape, supervisor/admin validates, differences are recorded with an observation; outflows (new loan disbursements, refunds) are also tracked as cash movements, not just inflows. Modeled by `CashClosure`/`CollectorCashDay`/`CashDayBreakdown`/`CashExpense` in `core/models/cash-closure.model.ts`, backed by `core/adapters/supabase-cash-closure.repository.ts` for both `modules/admin/cash-closure/*` (route `cierre-caja`) and `modules/collector/cash-closure/*` — fully Supabase-backed, not fixture data. Both screens show **net** figures from `summarizeCashDay` (`core/calculations/cash-closure-calculations.ts`): collections and loans minus the same-day voids (with an "Anulados" note), plus an "Ajuste de días validados" line for voids of validated days booked on a later day; they add up to the expected cash. The view `collector_cash_day_breakdown` provides `same_day_voided_cash_amount`, `same_day_voided_digital_amount`, `loan_void_amount` and `same_day_loan_void_amount` for this. The separate `modules/admin/daily-control/*` screen (route `control-diario`) is a different report (scheduled/collected/overdue per loan as of a chosen cut-off date, not a cash reconciliation) — see its own section below.
- **Reports/exports**: Excel, PDF and TXT formats; admin/supervisor can export every report, collectors can only export their own payment history/schedule. `DailyControlExportService` already implements `csv`/`xlsx`/`pdf` (via dynamic `import('exceljs')` / `jspdf`+`jspdf-autotable`) for the daily-control report — follow that pattern (dynamic import, keep the heavy export libs out of the main bundle) for new export features; no TXT exporter exists yet.
- **Timezone**: all dates/times are Peru time (`es-PE`, America/Lima); the business day closes on that clock. On the client, never build business dates with `new Date()`/`toISOString()`: use `core/calculations/date-time.ts` (`currentLimaDate`, `toIsoDateLima`, `parseDateValue` — date-only strings are anchored at Lima noon — and `formatEsDate`) or the `esDate` / `penCurrency` pipes in `shared/pipes/`. In SQL use `(now() at time zone 'America/Lima')::date`.
- **Auth lockout (progressive cooldown)**: `supabase/migrations/20261026120000_login_attempt_lockout.sql` introduced the lock; `20261112143117_temporize_pin_lockout.sql` **replaced the permanent lock with a temporary cooldown**. `service_record_login_attempt` (service-role only, called by the `login` Edge Function around the real `signInWithPassword`) increments `profiles.failed_pin_attempts`; from the 5th consecutive failure it sets `pin_locked_until` = now + 15/30/60/120/240 min and then 480 min for 10+ failures; a successful PIN resets everything. The cooldown pauses new credential checks only — an already-valid session keeps its RLS/RPC access (so anonymous requests can't interrupt a working collector). `admin_prepare_collector_pin_reset` (admin issues a new PIN) also clears the lock. The `login` function returns the same generic `DNI o PIN incorrecto.` for unknown DNI and wrong PIN (no user-enumeration oracle).

## Authentication

- The requested user experience is DNI + PIN.
- Do not implement an insecure custom authentication shortcut.
- PINs must never be stored as plain text.
- Authentication design must include appropriate rate limiting / lockout considerations.

## Testing

### Unit / Business Logic

Use Vitest for:

- interest and amount calculations
- installment calculations
- schedule generation
- partial payments
- advance payments
- balances
- rounding
- late-payment rules
- state transitions

Do not chase 100% coverage as a metric.

Concrete pattern observed: `*.store.spec.ts` files sit next to the store they test (e.g. `src/app/modules/admin/loans/loans.store.spec.ts`) and mock the repository via `TestBed.configureTestingModule({ providers: [Store, { provide: X_REPOSITORY, useValue: repository }] })`, with `repository` built as plain objects of `vi.fn<Repo['method']>()`. Adapters, guards and services also have specs (`core/adapters/supabase-*.repository.spec.ts`, `auth.guard.spec.ts`, `auth.service.spec.ts`). Pure helper modules in `core/calculations/` (`calculateLoanSummary`, `firstDueOn`, `roundMoney`, loan-detail filtering) are tested directly with `describe`/`it`/`expect` and no Angular TestBed — prefer extracting pure calculation functions like this for anything involving money/dates so they can be unit-tested without DI. Vitest runs through `ng test` (the `@ngx-env/builder:unit-test` builder), not a bare `vitest` CLI; `tsconfig.spec.json` only includes `src/**/*.spec.ts`.

### Database / Security

Use Supabase/PostgreSQL tests for:

- RLS
- RPC functions
- constraints
- role permissions
- denied-access scenarios

Mandatory security case:

```text
Collector A must not be able to access Collector B's customers or financial data.
```

### E2E

Use Playwright only for critical journeys, such as:

- administrator login
- collector login
- administrator creates collector
- administrator creates customer
- administrator creates loan
- collector sees only assigned portfolio
- collector cannot access another collector's customer
- collector registers payment
- payment updates balance/installments correctly
- administrator sees consolidated information

Do not create E2E tests for purely cosmetic behavior.

Current state: `e2e/auth/login.spec.ts` (asserts `/login` loads), `e2e/pwa/installable.spec.ts` (Chrome's installability check plus the iPhone icon, see Application Architecture) plus **responsive smoke specs** (`e2e/admin/dashboard-responsive.spec.ts`, `e2e/responsive/routes-responsive.spec.ts`, `e2e/responsive/collector-responsive.spec.ts`, helpers `e2e/support/responsive-smoke.ts` and `e2e/support/collector-fixtures.ts`). The smoke specs do **not** hit Supabase: `prepareResponsiveSmoke` seeds a fake Supabase session in `localStorage` (key `sb-<project-ref>-auth-token`, derived from `NG_APP_SUPABASE_URL`, which `playwright.config.ts` loads from `.env`), stubs `**/auth/v1/user`, the user's `profiles` row (`profiles?id=eq.<id>`) and every other `**/rest/v1/**` request (e.g. `/rpc/current_access_status`, `/rpc/admin_dashboard_summary`, default `[]`), runs at 360/768/1280 px viewports and fails on console/page errors. `expectNoHorizontalOverflow` checks both the document and `#main-content` (the shell scrolls inside `<main>`, so a document-only check misses content wider than the screen). Empty stubs hide layout bugs that only long content triggers. Because of that, `collector-responsive.spec.ts` loads a realistic portfolio from `stubCollectorData`: long names, five-digit balances, a voided payment and a full cash day. It runs the four collector screens at 320/360/427/768/1280 px with a wide font, and checks every width from 320 to 1440 px in 4 px steps for amounts that leave their cell. It also checks that every `<dd>` amount fits its cell and that the mobile drawer takes the focus and closes with Escape. The app ignores any profile cached by the page, so a spec that only writes `localStorage['cobranzapro_user']` lands on `/login`. Stubs for lists of collectors must match `profiles?*role=eq.collector*`, otherwise they swallow the session profile. When you add or rename an RPC that a screen calls on load, update the stub so these specs keep passing. The full list of critical journeys above is the target coverage, not what's implemented — don't assume real-login journeys exist without checking `e2e/`. `playwright.config.ts` starts `pnpm exec ng serve --host 127.0.0.1 --port 4200` (reuses a running server locally) unless `PLAYWRIGHT_BASE_URL` is set; Chromium only, serial (`fullyParallel: false`), in CI 1 retry, `maxFailures: 5` (a broken shared helper fails fast instead of retrying every test) and `failOnFlakyTests`.

## CI and deployment (`.github/workflows/`)

- `ci.yml` triggers on PRs targeting `main` or `dev` (and manually). `checks` job (Node 24.15.0, `pnpm ci`): `pnpm audit --audit-level=high` → `pnpm functions:check` → `pnpm test:ci` → `pnpm build` → install Playwright Chromium → `pnpm e2e` (uploads `playwright-report/`). Requires `NG_APP_PRIMENG_UI_KEY` (secret) and `NG_APP_SUPABASE_URL` / `NG_APP_SUPABASE_PUBLISHABLE_KEY` (repo variables).
- `database` job: `pnpm supabase db start` → `pnpm supabase db lint --local --level error` → `pnpm supabase test db`. Runs independently of the Angular checks job.
- `audit-security.yml` (push/PR on `main`): `pnpm audit --audit-level=high` and `pnpm audit signatures`.
- `deploy-dev.yml` (push to `dev`): build, then `pnpm wrangler preview --name dev` (Cloudflare).
- `deploy-production.yml` (push to `main`, GitHub environment `Production`): `pnpm functions:check`, then **`supabase db push` to the production database (`--dry-run` first, then for real) and `supabase functions deploy`**, then the Cloudflare deploy. Merging to `main` therefore applies new migrations to PROD — migrations must be additive, tested in DEV/local first, and never edit an already-applied file.
- `main-source-guard.yml` (PRs targeting `main`): job `Only dev can merge into main` fails unless the pull request comes from this repository's `dev` branch. GitHub has no native rule for allowed source branches, so this job is meant to be a required status check in the `main` ruleset; renaming the job breaks that requirement. It uses `pull_request` (`pull_request_target` is blocked by default in public repositories since 2026-12-02), reads only the event payload and has no token permissions — keep it without checkout or secrets.
- Mirror CI locally before pushing a PR: `pnpm test:ci && pnpm build && pnpm e2e`, plus `pnpm functions:check` if you touched an Edge Function, and `pnpm supabase db lint --local --level error && pnpm supabase test db` if you touched `supabase/`.

## Environments

### UAT

- Uses Supabase UAT.
- Contains fake/test data.
- May be used by Playwright and manual QA/UAT.
- May be reset when needed.

### Production

- Uses Supabase PROD.
- Contains real data.
- Must not be used for destructive automated tests.
- MCP access must remain read-only.

## Git and Deployment

- `main` represents production-ready code and deploys to production on push (see CI and deployment above); `dev` deploys the DEV preview.
- Prefer feature branches and pull requests.
- Validate changes before merging to `main`.
- Deploys go through Cloudflare (`wrangler`); the repo has no Netlify config even though the MCP config lists a Netlify server.

## Package Manager

Use pnpm exclusively.

Preferred commands:

```bash
pnpm install
pnpm start
pnpm build
pnpm test
pnpm e2e
pnpm supabase ...
```

## AI Agent Tooling in This Repo

- Agent-facing instructions are duplicated across `AGENTS.md` (this file, the detailed/authoritative one), `.github/copilot-instructions.md`, `.claude/CLAUDE.md` and `.gemini/GEMINI.md` (the latter three are a shorter, generic Angular/TypeScript style guide, identical to each other). Keep `AGENTS.md` as the source of truth for anything repo-specific; the other three are not meant to be kept in sync with it line-by-line.
- `.agents/skills/` contains locally-installed skill packs (`angular-developer`, `angular-component`, `angular-testing`, `vitest`, `supabase`, `supabase-postgres-best-practices`, `security-review`, `playwright-cli`, `agent-browser`, `frontend-design`, `web-design-guidelines`, `typescript-advanced-types`) with their own `SKILL.md` — consult the relevant one before guessing an Angular/Vitest/Supabase/Playwright API shape. `.axet-code/skills/` holds the skill set used by the aXet.code runtime. `.atl/skill-registry.md` is git-ignored tooling output.
- `odd/tasks/*.md` and `openspec/` record the Organic-Driven / spec-driven workflow used for non-trivial changes (objective, authorized scope, constraints, slices, tests). Read the matching task doc before continuing work it describes; `openspec/config.yaml` sets `strict_tdd: true` and names `pnpm test:ci`, `pnpm supabase test db`, `pnpm e2e` and `pnpm build` as the verification commands.
- `.vscode/mcp.json` (plus the user-level `mcp.json`) is the only MCP config VS Code / GitHub Copilot loads: `angular-cli`, `primeng` and `supabase-dev`, the hosted Supabase MCP scoped to Cobranza Pro Dev (DEV/UAT, `idwbhwfyfvyaqsefvlnc`) with `read_only=true` and `features=database,debugging,development,docs,functions` (OAuth in the browser on first start; no token in the file). Use it to inspect schema, data, migration history, advisors, logs and deployed Edge Functions. Schema changes still go through `supabase/migrations/*.sql` and `pnpm supabase db push --linked` from a CLI linked to DEV — never MCP `apply_migration`, which records a remote version that differs from the local file name (see L8 in `odd/tasks/loan-list-server-pagination.md`). PROD is intentionally not configured there.
- `.agents/mcp_config.json` and `.antigravity/mcp.json` configure MCP tool access for other agent runtimes (Angular CLI, Playwright, Supabase UAT, read-only Supabase PROD, GitHub, Netlify); VS Code / Copilot does not read them — never add private tokens/credentials to these files or elsewhere in the repo.

## Decision Rule

When choosing between a more sophisticated solution and a simpler one, choose the simplest option that preserves:

1. security
2. financial integrity
3. auditability
4. maintainability
5. future growth without unnecessary rewrites 
