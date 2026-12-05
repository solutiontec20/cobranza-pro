# Unit test audit fixes

Objective: delete the useless unit tests, correct the tests that pass even when the code is wrong, and fix the bugs found by the 2026-12-04 unit test audit (Engram topic `testing/unit-test-audit`).
Branch: `ray`, shared with another session that sweeps uncommitted files into its own commits, so each work unit is committed as soon as it is verified, with explicit paths. Delivery: work-unit commits on `ray`; PR slicing stays with the user (forecast ~900 authored lines, above the 400-line chain threshold).
Test runner: `pnpm test:ci --include <spec>` (Vitest through `ng test`); seam check `pnpm test:ci`, `pnpm build`, `pnpm e2e`.

## Specs

- **S1 — Delete the useless tests** ("Borra los test que no sirvan"). They cannot fail for any realistic bug:
  - `src/app/app.spec.ts:11` "should create the app" (delete the file)
  - `src/app/core/models/correction-reason.model.spec.ts:9` and `src/app/core/models/void-reason.model.spec.ts:8` (a constant compared with its own literal)
  - `src/app/modules/admin/loans/loan-edit-reasons.spec.ts:4` and `:12` (re-export, duplicates the model specs; delete the file)
  - `src/app/modules/admin/dashboard/admin-dashboard.store.spec.ts:67` (initial signals) and `:83` (asserts the keys of its own mock)
  - `src/app/modules/collector/client-detail/collector-loan.store.spec.ts:64` (only checks two method names are absent)
  - `src/app/core/adapters/supabase-analytics.repository.spec.ts:92` and `src/app/core/adapters/supabase-collector-portfolio.repository.spec.ts:242` (already guaranteed by the compiler)
  - `src/app/modules/admin/analytics/financial-series-chart.spec.ts:95` and `:126` (fixed template text, the names claim data)
  - `src/app/core/calculations/loan-statement-image-layout.spec.ts:137` (the clamp hides any overflow)
- **S2 — Correct the tests that pass even when the code is wrong** ("Tests que pasan aunque el código esté mal estos corrgielos"):
  - S2.1 Invented messages: `daily-control.store.spec.ts:132,144` must use messages an adapter really emits; `analytics.store.spec.ts:339` must mock an adapter message that differs from the store fallback.
  - S2.2 Boundaries away from the edge: moroso is "more than 5 days" (`collection-dashboard.store.ts:190`), so 5 days must be `warning` and stay out of the moroso filter while 6 days is `defaulted`; the monthly Sunday rule needs `firstDueOn('2026-10-15', 'monthly')` = `'2026-11-16'` (REQUERIMIENTO.md: "si la cuota cae el domingo 15, se cobra el lunes 16").
  - S2.3 Equal fixture values: `supabase-admin-dashboard.repository.spec.ts` (every risk bucket is 1) and `supabase-collector-portfolio.repository.spec.ts` (installment = scheduled = collected = 10) need distinct values with hand-derived expectations.
  - S2.4 Expected value read from the code under test: `cash-closure.store.spec.ts:166` and `collector-cash-closure.store.spec.ts:76,94` must assert literal Lima dates (the selected date, or a fixed clock).
  - S2.5 Titles that are never asserted: the "…and reloads" tests in `cash-closure.store.spec.ts` (:152, :185, :198, :215) and `collector-cash-closure.store.spec.ts` (:128, :165) must prove the reload; `correction-requests.store.spec.ts:128` must prove it subscribes only once.
  - S2.6 Single-microtask waits: `auth.service.spec.ts:148,198` must fail if `initialize()` stops waiting for the auth-event reconciliation.
- **S3 — Fix the bugs** ("soluciona estos bugs"):
  - S3.1 Route-level stores survive logout, so a collector can see the previous collector's summary and list on the same device. Route injectors must be destroyed when their route is left (`withAutoCleanupInjectors()`), proven with the app's router configuration.
  - S3.2 `roundMoney` must round half-cent ties away from zero like Postgres `numeric` `round()`: 111 at 20% in 16 → installment 8.33 and last 8.25; 117 at 10% in 4 → 32.18 and last 32.16; 500 at 20% in 24 → 25 and 25.
  - S3.3 `supabase-collector.repository.ts` must translate plain PostgREST error objects (`{ code, message }`), e.g. `COLLECTOR_PHONE_INVALID` → 'El teléfono debe contener 9 dígitos e iniciar en 9.'
  - S3.4 `supabase-correction-request.repository.ts` must translate the real SQL message 'Loans with posted payments cannot be updated' (the current fragment 'loan has payment history' is never raised).
  - S3.5 A write that succeeded must be reported as success when only the follow-up reload fails (collector cash closure `requestExpense`/`requestAllowance`/`submitClosure`, admin cash-closure mutations, `LoansStore.voidPayment`), with a message saying it was saved but the information could not be refreshed.
  - S3.6 Admin `CashClosureStore.load` must ignore a response that belongs to an older request.
  - S3.7 The daily-control CSV export must neutralize text cells that start with any trigger on OWASP's current CSV injection list (`=`, `+`, `-`, `@`, tab, carriage return, line feed, and the full-width `＝`, `＋`, `－`, `＠`), without altering numeric values.

Out of scope: the REQUERIMIENTO.md rule "cuota casi redonda → subir a S/30" (needs a client-defined threshold) and the new tests of audit section 4 that are not tied to these bugs.

## Tasks

- T1 — S1, S2.1, S2.2 (moroso), S2.3, S2.5 (correction requests) — delegated writer A — done, commit `0d4ae35` (test-only, 15 files +80/−213; every corrected test failed under its named mutation; implementation files byte-identical). S2.5 note: the store resubscribes by design on every initialization, so the test proves a duplicate "subscribed" signal does not trigger an extra reload (mutations: dropping `initialSyncCompleted`, re-initializing on reconnect)
- T2 — S3.2, S2.2 (monthly), S3.5, S3.6, S2.4, S2.5 (cash closure) — delegated writer B — done: `2fdc29c` (roundMoney + parity and monthly Sunday tests), `ae1f394` (cash-closure partial success, stale-response guard, literal Lima dates, proven reloads), `0e8be9f` (voidPayment partial success). RED observed for every behavior fix; corrected tests fail under their mutations; full suite 51 files / 439 tests green at writer time. Found (out of scope): admin `cash-closure.html` has no `<p-toast />`, so its success toasts never show
- T3 — S3.1, S3.3, S3.4, S3.7 — delegated writer C — done: S3.3 + S3.4 `701810d`, S3.7 `10855da` + `e2c73a2` (line feed and full-width triggers, see L6), S3.1 `7cd242f` (RED observed for each). S3.1 first used global `withAutoCleanupInjectors()`, which reset every admin screen's in-memory state when switching screens (unrequested behavior change); it was narrowed to the post-login shell with `SessionRouteReuseStrategy` + `data: { destroyInjectorsOnLeave: true }`, proven with a lazy child, in-session state kept, and a wiring guard on the real shell route
- T4 — S2.6 — inline (parent); `auth.service.*` holds another session's uncommitted work, so it is not committed by this feature — done (uncommitted): mutation `await reconciliation` → `void reconciliation` makes both corrected tests fail; restored byte-identical (SHA-256 match); spec 16/16 green
- T5 — seam check (`pnpm test:ci`, `pnpm build`, `pnpm e2e`) and independent verification of S3.1 and S3.7 (security) — done. Seam check on the shared working tree (includes another session's uncommitted work): unit 51/51 files green, production build OK (only pre-existing budget and non-ESM warnings), e2e 52/52 with `CI=1`. Independent verifier: S3.1 pass, S3.7 pass, no blockers (advisories in L5-L7)

## Log

- L1 (2026-12-04, user, verbatim): "Borra los test que no sirvan ## 2. Tests que pasan aunque el código esté mal estos corrgielos  y soluciona estos bugs"
- L2: The lists come from the audit reply (sections 1, 2 and 3). Every bug in S3 was verified against the code before this request.
- L3: Route declaration: three units with disjoint edit surfaces launched together (parallel writer trigger) plus the parent context backstop; T4 runs inline after the writers.
- L4: S3.1 approach: `withAutoCleanupInjectors()` instead of a full reload on logout. It covers every exit path that navigates to `/login` and avoids editing `auth.service.ts` (another session's uncommitted work). Evidence: `BaseRouteReuseStrategy.shouldDestroyInjector` returns `true` (`@angular/router` 22.2.3, `fesm2022/_router-chunk.mjs:4257`).
- L5: Independent verification passed S3.1 and S3.7 with no blockers. Every same-tab session end (logout, PIN change, access-window closure, guard redirects, the `'**'` route) lands on the top-level `/login`, outside the flagged shell; destroying the shell providers is safe (the topbar removes the realtime channel first). The real-route probe could not be executed because the organization's content exclusion policy blocked the verifier's scratch copy, so those exit paths were traced from code.
- L6: OWASP's current CSV injection page (https://owasp.org/www-community/attacks/CSV_Injection, fetched 2026-12-04) lists line feed and the full-width `＝＋－＠`, which the first S3.7 fix missed. S3.7 was rewritten and fixed in `e2c73a2` (RED: 5 new cases failed; GREEN; old vs new output identical for realistic values). Known limit, stated by OWASP itself: Excel may drop the leading `'` after the user saves and reopens the CSV; the tab-prefix alternative keeps a tab in the data, so it was not adopted.
- L7: Open, needs the user's decision (pre-existing, not caused by this feature): a user change in another tab of the same browser does not navigate (`AuthService.handleAuthStateChange` clears or reconciles the user but stays on the screen), so the tab keeps the previous user's screen and, after an in-shell navigation, their route stores. The fix belongs in `auth.service.ts`, which holds another session's uncommitted work.
- L8: Not committed by this feature: S2.6 in `src/app/modules/auth/auth.service.spec.ts` (mixed with another session's uncommitted changes in the same file). Found out of scope: the admin `cash-closure.html` has no `<p-toast />`, so its success toasts never show.
