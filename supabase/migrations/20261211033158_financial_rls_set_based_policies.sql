-- ============================================================
-- PROGRESO - SET-BASED RLS FOR LOANS, INSTALLMENTS AND PAYMENTS
--
-- Problem: the SELECT policies of loans, installments, payments and
-- payment_allocations called `private.can_access_customer/loan/payment()`
-- once per row. Those SECURITY DEFINER functions cannot be inlined, and each
-- call resolved `private.current_app_role()` (profile, credentials and
-- collector working hours) again. On PROD (2026-12-10) a client or loan
-- detail read of `installment_balances` took a median of 1.6 s and up to 5 s
-- with only ~7,000 installments, and it grows with every payment.
--
-- Fix: the same four policies (same names, PERMISSIVE, TO authenticated,
-- FOR SELECT) evaluate the role once per statement and check membership in
-- the caller's own ids:
--   (select private.current_app_role()) in (admin, supervisor)
--   or <column> in (select private.collector_<entity>_ids())
-- The first arm is an InitPlan and the second a hashed SubPlan, so each row
-- costs a hash lookup instead of nested queries.
--
-- Authorization is unchanged (supabase/tests/rls_financial_tables_test.sql):
--   * admin and supervisor (operational, per current_app_role) see every row;
--   * an operational collector sees only rows of customers whose
--     collector_id is the caller;
--   * anyone else (inactive, pending PIN change, outside working hours,
--     stale credentials) sees nothing, because current_app_role() is null.
-- The `can_access_*` helpers stay: RPCs may still use them.
--
-- Rollback: ALTER POLICY back to `private.can_access_customer(customer_id)`
-- (loans), `private.can_access_loan(loan_id)` (installments, payments) and
-- `private.can_access_payment(payment_id)` (payment_allocations), then drop
-- the three helpers below.
-- ============================================================


-- ============================================================
-- 1. Ids of the calling collector's portfolio
--
-- SECURITY DEFINER so they read the base tables without re-entering RLS.
-- They only return rows when the caller is an operational collector, and
-- only that collector's own rows.
-- ============================================================

create or replace function private.collector_customer_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select c.id
  from public.customers c
  where c.collector_id = (select auth.uid())
    and (select private.current_app_role()) = 'collector'::public.app_role;
$$;

create or replace function private.collector_loan_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select l.id
  from public.loans l
  join public.customers c on c.id = l.customer_id
  where c.collector_id = (select auth.uid())
    and (select private.current_app_role()) = 'collector'::public.app_role;
$$;

create or replace function private.collector_payment_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select p.id
  from public.payments p
  join public.loans l on l.id = p.loan_id
  join public.customers c on c.id = l.customer_id
  where c.collector_id = (select auth.uid())
    and (select private.current_app_role()) = 'collector'::public.app_role;
$$;

-- Policies run with the caller's privileges, so `authenticated` must be able
-- to execute the helpers (it already has USAGE on schema private).
revoke all on function private.collector_customer_ids() from public, anon;
revoke all on function private.collector_loan_ids() from public, anon;
revoke all on function private.collector_payment_ids() from public, anon;

grant execute on function private.collector_customer_ids() to authenticated;
grant execute on function private.collector_loan_ids() to authenticated;
grant execute on function private.collector_payment_ids() to authenticated;


-- ============================================================
-- 2. Policies
-- ============================================================

alter policy loans_select
on public.loans
using (
  (select private.current_app_role()) in (
    'admin'::public.app_role,
    'supervisor'::public.app_role
  )
  or customer_id in (select private.collector_customer_ids())
);

alter policy installments_select
on public.installments
using (
  (select private.current_app_role()) in (
    'admin'::public.app_role,
    'supervisor'::public.app_role
  )
  or loan_id in (select private.collector_loan_ids())
);

alter policy payments_select
on public.payments
using (
  (select private.current_app_role()) in (
    'admin'::public.app_role,
    'supervisor'::public.app_role
  )
  or loan_id in (select private.collector_loan_ids())
);

alter policy payment_allocations_select
on public.payment_allocations
using (
  (select private.current_app_role()) in (
    'admin'::public.app_role,
    'supervisor'::public.app_role
  )
  or payment_id in (select private.collector_payment_ids())
);
