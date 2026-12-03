-- "Por cobrar" in Analíticas, as approved by the client in
-- docs/entrega/04_PROPUESTA_INDICADOR_POR_COBRAR.md.
--
-- admin_analytics_series gains three columns per bucket; the existing ones keep their values.
--   * scheduled_amount: current installments whose due date falls inside the bucket.
--   * scheduled_due_to_date: the part of scheduled_amount already due on today's Lima date, so a
--     period with future days can show its whole schedule and what is due so far (decision 5).
--   * scheduled_collected: posted, non-superseded allocations to those same installments whose
--     payment business date is on or before p_end, the end of the REQUESTED RANGE (not of the
--     bucket). Buckets therefore add up to the period figure, and a past period stays fixed even
--     if its installments are paid later. Advance payments made before the range count; voided
--     payments never do.
--
-- Which installments count (decisions 1 to 6):
--   1. only those due inside the range: arrears from earlier periods are not added;
--   2. installments of fully paid loans count;
--   3. a renewed loan counts only up to its renewal date, after which its balance belongs to the
--      new loan. The renewal date is the start date of the loan that replaced it, because
--      renewals are often registered days after they happened; closed_at is only a fallback;
--   4. voided loans never count;
--   6. only the current schedule counts: installments superseded by an edit do not.
-- The collector filter follows the customer's CURRENT collector (accepted limitation, section 5),
-- while collections keep the collector who registered each payment. "Pendiente del período" is
-- scheduled_amount - scheduled_collected; it can never be negative because the allocation trigger
-- caps each installment at its scheduled amount.
--
-- Changing the return type requires dropping the function. The new body keeps, as its first
-- statement, the permission check added by 20261123190000_apply_access_permissions.sql, and the
-- same grants.
--
-- The function becomes SECURITY DEFINER, like admin_daily_control_report, admin_dashboard_summary
-- and the admin list pages. As SECURITY INVOKER every installment, allocation and payment row was
-- filtered by a per-row RLS function call: one year of DEV data (about 6,000 installments) took
-- 3.8 s for this part alone versus 21 ms without RLS. Authorization is unchanged: the body still
-- requires an authenticated admin or supervisor with analytics.view before reading anything, and
-- those roles may read every row under RLS anyway. Only aggregates are returned.
--
-- Rollback: drop this version and re-create the one in 20261123020000_admin_analytics_rpcs.sql
-- with the analytics.view check as its first statement. No data is modified.

drop function public.admin_analytics_series(date, date, text, uuid);

create function public.admin_analytics_series(
  p_start date,
  p_end date,
  p_bucket text,
  p_collector_id uuid default null
)
returns table (
  bucket_start date,
  bucket_end date,
  collected_amount numeric(12,2),
  interest_collected numeric(12,2),
  loan_disbursements numeric(12,2),
  operating_expenses numeric(12,2),
  net_profit numeric(12,2),
  payments_count integer,
  scheduled_amount numeric(12,2),
  scheduled_due_to_date numeric(12,2),
  scheduled_collected numeric(12,2)
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_role public.app_role;
  v_first date;
  v_step interval;
  v_today date := (now() at time zone 'America/Lima')::date;
begin
  perform private.require_back_office_permission('analytics.view');
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select private.current_app_role() into v_role;
  if v_role is null then
    raise exception 'Active application profile required' using errcode = '42501';
  end if;

  if v_role not in ('admin'::public.app_role, 'supervisor'::public.app_role) then
    raise exception 'Only administrators or supervisors may view analytics'
      using errcode = '42501';
  end if;

  if p_start is null or p_end is null then
    raise exception 'Start and end dates are required' using errcode = '22023';
  end if;

  if p_end < p_start then
    raise exception 'End date must not precede start date' using errcode = '22023';
  end if;

  if p_end - p_start > 3660 then
    raise exception 'Date range is too large' using errcode = '22023';
  end if;

  case p_bucket
    when 'day' then
      if p_end - p_start > 400 then
        raise exception 'Too many daily buckets for the requested range'
          using errcode = '22023';
      end if;
      v_first := p_start;
      v_step := interval '1 day';
    when 'week' then
      v_first := date_trunc('week', p_start::timestamp)::date;
      v_step := interval '1 week';
    when 'month' then
      v_first := date_trunc('month', p_start::timestamp)::date;
      v_step := interval '1 month';
    when 'year' then
      v_first := date_trunc('year', p_start::timestamp)::date;
      v_step := interval '1 year';
    else
      raise exception 'Unsupported analytics bucket' using errcode = '22023';
  end case;

  return query
  with buckets as (
    select
      greatest(g.start_ts::date, p_start) as b_start,
      least((g.start_ts + v_step - interval '1 day')::date, p_end) as b_end
    from generate_series(v_first::timestamp, p_end::timestamp, v_step) as g(start_ts)
  ), payment_totals as (
    select
      p.business_date as activity_date,
      sum(pa.amount) as collected,
      sum(
        pa.amount * (l.total_amount - l.principal_amount) / nullif(l.total_amount, 0)
      ) as interest,
      count(distinct p.id) as pay_count
    from public.payments p
    join public.payment_allocations pa on pa.payment_id = p.id
    join public.loans l on l.id = p.loan_id
    where p.status = 'posted'::public.payment_status
      and pa.superseded_at is null
      and p.business_date between p_start and p_end
      and (p_collector_id is null or p.collector_id = p_collector_id)
    group by p.business_date
  ), disbursement_totals as (
    select
      cm.business_date as activity_date,
      sum(
        case
          when cm.movement_type = 'loan_disbursement'
            and cm.direction = 'outflow'::public.cash_direction then cm.amount
          when cm.movement_type = 'loan_void'
            and cm.direction = 'inflow'::public.cash_direction then -cm.amount
          else 0
        end
      ) as disbursed
    from public.cash_movements cm
    where cm.business_date between p_start and p_end
      and (p_collector_id is null or cm.collector_id = p_collector_id)
      and (
        (cm.movement_type = 'loan_disbursement'
          and cm.direction = 'outflow'::public.cash_direction)
        or (cm.movement_type = 'loan_void'
          and cm.direction = 'inflow'::public.cash_direction)
      )
    group by cm.business_date
  ), expense_totals as (
    select
      cm.business_date as activity_date,
      sum(cm.amount) as spent
    from public.cash_expenses ce
    join public.cash_movements cm on cm.id = ce.cash_movement_id
    where ce.status = 'approved'::public.cash_expense_status
      and cm.movement_type = 'operating_expense'
      and cm.direction = 'outflow'::public.cash_direction
      and cm.business_date between p_start and p_end
      and (p_collector_id is null or ce.collector_id = p_collector_id)
    group by cm.business_date
  ), scheduled_installments as (
    select
      i.id as installment_id,
      i.due_date,
      i.scheduled_amount as amount
    from public.installments i
    join public.loans l on l.id = i.loan_id
    join public.customers c on c.id = l.customer_id
    left join public.loans successor on successor.previous_loan_id = l.id
    where i.superseded_at is null
      and i.due_date between p_start and p_end
      and l.status <> 'voided'::public.loan_status
      and (
        l.status <> 'renewed'::public.loan_status
        or i.due_date <= coalesce(
          successor.started_on,
          (l.closed_at at time zone 'America/Lima')::date
        )
      )
      and (p_collector_id is null or c.collector_id = p_collector_id)
  ), scheduled_collections as (
    select
      si.installment_id,
      sum(pa.amount) as collected
    from scheduled_installments si
    join public.payment_allocations pa on pa.installment_id = si.installment_id
    join public.payments p on p.id = pa.payment_id
    where pa.superseded_at is null
      and p.status = 'posted'::public.payment_status
      and p.business_date <= p_end
    group by si.installment_id
  ), scheduled_totals as (
    select
      si.due_date as activity_date,
      sum(si.amount) as scheduled,
      sum(si.amount) filter (where si.due_date <= v_today) as due_to_date,
      sum(coalesce(sc.collected, 0)) as collected
    from scheduled_installments si
    left join scheduled_collections sc on sc.installment_id = si.installment_id
    group by si.due_date
  )
  select
    b.b_start,
    b.b_end,
    coalesce((
      select sum(pt.collected)
      from payment_totals pt
      where pt.activity_date between b.b_start and b.b_end
    ), 0)::numeric(12,2),
    coalesce((
      select sum(pt.interest)
      from payment_totals pt
      where pt.activity_date between b.b_start and b.b_end
    ), 0)::numeric(12,2),
    coalesce((
      select sum(dt.disbursed)
      from disbursement_totals dt
      where dt.activity_date between b.b_start and b.b_end
    ), 0)::numeric(12,2),
    coalesce((
      select sum(et.spent)
      from expense_totals et
      where et.activity_date between b.b_start and b.b_end
    ), 0)::numeric(12,2),
    (
      coalesce((
        select sum(pt.interest)
        from payment_totals pt
        where pt.activity_date between b.b_start and b.b_end
      ), 0)
      - coalesce((
        select sum(et.spent)
        from expense_totals et
        where et.activity_date between b.b_start and b.b_end
      ), 0)
    )::numeric(12,2),
    coalesce((
      select sum(pt.pay_count)
      from payment_totals pt
      where pt.activity_date between b.b_start and b.b_end
    ), 0)::integer,
    coalesce((
      select sum(st.scheduled)
      from scheduled_totals st
      where st.activity_date between b.b_start and b.b_end
    ), 0)::numeric(12,2),
    coalesce((
      select sum(st.due_to_date)
      from scheduled_totals st
      where st.activity_date between b.b_start and b.b_end
    ), 0)::numeric(12,2),
    coalesce((
      select sum(st.collected)
      from scheduled_totals st
      where st.activity_date between b.b_start and b.b_end
    ), 0)::numeric(12,2)
  from buckets b
  order by b.b_start;
end;
$$;

revoke all on function public.admin_analytics_series(date, date, text, uuid) from public, anon;
grant execute on function public.admin_analytics_series(date, date, text, uuid) to authenticated;
