-- ============================================================
-- PROGRESO - COLLECTOR PORTFOLIO PERFORMANCE
--
-- Problem (PROD, 2026-12-10): `collector_list_portfolio` took a median of
-- 6.7 s and 30 of 164 calls hit the 8 s statement timeout of the
-- `authenticated` role, so collectors saw "No se pudo cargar tu cartera de
-- clientes". The function ran as SECURITY INVOKER and aggregated every
-- posted payment and the whole `installment_balances` view before keeping
-- the caller's loans. The RLS policies of installments, payments and
-- payment_allocations call `private.can_access_loan/payment` once per row,
-- and each call resolves `private.current_app_role()` (profile and access
-- hours). It was not data volume: about 13,000 rows produced tens of
-- thousands of internal lookups, and the cost grows with every payment.
--
-- Fix: the same function, signature and result, now SECURITY DEFINER and
-- scoped explicitly to the caller. Authorization does not change:
--   * the body keeps the same checks (authenticated, active collector
--     inside working hours through `private.current_app_role()`);
--   * every row derives from customers whose collector_id is the caller,
--     which is exactly what RLS allowed before;
--   * only the caller's active loans are aggregated.
-- The balance logic of `installment_balances` (non-superseded installments,
-- non-superseded allocations of posted payments, overdue days against the
-- Lima date of now()) is inlined for those loans only. Comparing both
-- versions on PROD data gave the same 252 rows, and the new query took
-- about 0.2 s against 6.7 s. Same approach as `admin_analytics_series`
-- (20261203182856_analytics_scheduled_receivables.sql).
-- ============================================================

create or replace function public.collector_list_portfolio(
  p_business_date date default ((now() at time zone 'America/Lima')::date)
)
returns table (
  customer_id uuid,
  document_number text,
  full_name text,
  phone text,
  address text,
  notes text,
  loan_id uuid,
  principal_amount numeric(12,2),
  interest_rate_percent numeric(7,4),
  total_amount numeric(12,2),
  installment_count smallint,
  frequency public.loan_frequency,
  started_on date,
  first_due_on date,
  loan_status public.loan_status,
  remaining_balance numeric(12,2),
  installment_amount numeric(12,2),
  today_scheduled_amount numeric(12,2),
  today_outstanding_amount numeric(12,2),
  today_collected_amount numeric(12,2),
  overdue_days integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_today date := (now() at time zone 'America/Lima')::date;
begin
  if v_actor is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if p_business_date is null then
    raise exception 'Business date is required' using errcode = '22023';
  end if;

  if (select private.current_app_role()) is distinct from 'collector'::public.app_role then
    raise exception 'Only active collectors may list a portfolio'
      using errcode = '42501';
  end if;

  return query
  with portfolio_loans as (
    select l.id
    from public.loans l
    join public.customers c on c.id = l.customer_id
    where c.collector_id = v_actor
      and c.active = true
      and l.status = 'active'::public.loan_status
  ),
  posted_payments as (
    select
      p.loan_id,
      coalesce(sum(p.amount), 0)::numeric(12,2) as paid_total,
      coalesce(sum(p.amount) filter (where p.business_date = p_business_date), 0)::numeric(12,2)
        as collected_today
    from public.payments p
    join portfolio_loans pl on pl.id = p.loan_id
    where p.status = 'posted'::public.payment_status
    group by p.loan_id
  ),
  current_installments as (
    select i.id, i.loan_id, i.installment_number, i.due_date, i.scheduled_amount
    from public.installments i
    join portfolio_loans pl on pl.id = i.loan_id
    where i.superseded_at is null
  ),
  allocation_totals as (
    select
      pa.installment_id,
      coalesce(
        sum(pa.amount) filter (where p.status = 'posted'::public.payment_status),
        0
      )::numeric(12,2) as paid_amount
    from public.payment_allocations pa
    join current_installments ci on ci.id = pa.installment_id
    join public.payments p on p.id = pa.payment_id
    where pa.superseded_at is null
    group by pa.installment_id
  ),
  balances as (
    select
      ci.loan_id,
      ci.installment_number,
      ci.due_date,
      ci.scheduled_amount,
      greatest(ci.scheduled_amount - coalesce(a.paid_amount, 0), 0)::numeric(12,2)
        as outstanding_amount
    from current_installments ci
    left join allocation_totals a on a.installment_id = ci.id
  ),
  schedule as (
    select
      b.loan_id,
      coalesce(min(b.scheduled_amount) filter (where b.installment_number = 1), 0)::numeric(12,2)
        as installment_amount,
      coalesce(sum(b.scheduled_amount) filter (where b.due_date = p_business_date), 0)::numeric(12,2)
        as scheduled_today,
      coalesce(sum(b.outstanding_amount) filter (where b.due_date = p_business_date), 0)::numeric(12,2)
        as outstanding_today,
      coalesce(
        max(
          case
            when b.outstanding_amount > 0 and b.due_date < v_today then v_today - b.due_date
            else 0
          end
        ),
        0
      )::integer as max_overdue_days
    from balances b
    group by b.loan_id
  )
  select
    c.id,
    c.document_number,
    c.full_name,
    c.phone,
    c.address,
    c.notes,
    l.id,
    l.principal_amount,
    l.interest_rate_percent,
    l.total_amount,
    l.installment_count,
    l.frequency,
    l.started_on,
    l.first_due_on,
    l.status,
    case
      when l.id is null then 0
      else greatest(l.total_amount - coalesce(pp.paid_total, 0), 0)
    end::numeric(12,2),
    coalesce(s.installment_amount, 0)::numeric(12,2),
    coalesce(s.scheduled_today, 0)::numeric(12,2),
    coalesce(s.outstanding_today, 0)::numeric(12,2),
    coalesce(pp.collected_today, 0)::numeric(12,2),
    coalesce(s.max_overdue_days, 0)::integer
  from public.customers c
  left join public.loans l
    on l.customer_id = c.id
    and l.status = 'active'::public.loan_status
  left join posted_payments pp on pp.loan_id = l.id
  left join schedule s on s.loan_id = l.id
  where c.active = true
    and c.collector_id = v_actor
  order by
    coalesce(s.max_overdue_days, 0) desc,
    c.full_name,
    c.id;
end;
$$;

revoke execute
on function public.collector_list_portfolio(date)
from public, anon;

grant execute
on function public.collector_list_portfolio(date)
to authenticated;
