-- ============================================================
-- PROGRESO - DIRECT LOAN VOID FOR THE ADMINISTRATOR
--
-- Requested by the client on 2026-12-11: the administrator voids a loan
-- from its detail screen, without waiting for a collector request.
-- Decisions approved the same day:
--   * Who: whoever holds `loans.void`. The permission leaves
--     `supervisor_default`, so today only the system administrator has it.
--     Approving a collector's void request also voids a loan, so it needs
--     `loans.void` too. Nothing here checks the base role beyond "back
--     office": a future roles module only has to grant the permission.
--   * Same guards as the request flow: only active loans, and a loan with
--     posted payments is not voided (its payments are voided first).
--   * Voiding a renewal reopens the loan it renewed. `renew_loan` carried
--     that loan's unpaid balance into the renewal's principal, so voiding
--     only the renewal made the debt vanish. It never happened on PROD (the
--     only voided loan was not a renewal), but 60 of 242 active loans are
--     renewals.
--   * Pending correction requests of the voided loan are closed in the same
--     transaction (void requests resolved, edit requests rejected): they
--     could never be approved once the loan is voided.
--   * The cash that returns is the loan's `loan_disbursement` movement in
--     the ledger, not `loans.disbursed_amount`: `admin_update_loan` rewrites
--     that column to the principal whenever a renewal is edited.
--
-- Objects
--   1. `loans.void` leaves `supervisor_default`.
--   2. `loans_previous_loan_unique_idx` ignores voided loans, so a reopened
--      loan can be renewed again.
--   3. `private.void_loan`: guards and effects shared by both entry points.
--   4. `public.admin_void_loan(p_loan_id, p_reason)`.
--   5. `public.admin_void_loan_preview(p_loan_id)`: what the void would do,
--      read from the same sources, for the confirmation dialog.
--   6. `public.resolve_void_loan_request`: same signature, now through
--      `private.void_loan`, and it also requires `loans.void`.
--   7. `public.admin_analytics_series`: same body, except that a voided
--      renewal is no longer the successor of the loan it renewed. Without it
--      a reopened loan that is renewed again would be counted twice in
--      "Por cobrar".
--
-- Rollback: re-add `loans.void` to supervisor_default; recreate the index
-- without the status predicate (only possible while no reopened loan has
-- been renewed again); drop `public.admin_void_loan`,
-- `public.admin_void_loan_preview` and `private.void_loan`; restore
-- `resolve_void_loan_request` from 20261211032139_cash_void_original_day.sql
-- and `admin_analytics_series` from
-- 20261203182856_analytics_scheduled_receivables.sql.
-- ============================================================


-- ============================================================
-- 1. Only the system administrator voids loans for now
-- ============================================================

delete from private.access_role_permissions role_permission
using private.access_roles role_row
where role_row.id = role_permission.role_id
  and role_row.slug = 'supervisor_default'
  and role_permission.permission_code = 'loans.void';

-- current_access_context.updatedAt reports when the role last changed.
update private.access_roles
set updated_at = clock_timestamp()
where slug = 'supervisor_default';


-- ============================================================
-- 2. A voided renewal does not block renewing the reopened loan
-- ============================================================

drop index public.loans_previous_loan_unique_idx;

-- A loan still cannot have two live renewals.
create unique index loans_previous_loan_unique_idx
  on public.loans (previous_loan_id)
  where previous_loan_id is not null
    and status <> 'voided'::public.loan_status;


-- ============================================================
-- 3. Shared void of a loan
-- ============================================================

create or replace function private.void_loan(
  p_loan_id uuid,
  p_actor uuid,
  p_reason text,
  p_resolving_request_id uuid default null
)
returns table (
  voided_loan_id uuid,
  reversed_amount numeric(12,2),
  reopened_loan_id uuid,
  reopened_loan_status public.loan_status,
  closed_request_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_reason text := btrim(p_reason);
  v_loan_status public.loan_status;
  v_customer_id uuid;
  v_previous_loan_id uuid;
  v_movement_id uuid;
  v_movement_collector_id uuid;
  v_movement_amount numeric(12,2);
  v_movement_business_date date;
  v_movement_count integer;
  v_previous_status public.loan_status;
  v_reopened_status public.loan_status;
  v_closed_requests integer;
begin
  if p_actor is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if v_reason is null or char_length(v_reason) not between 5 and 1000 then
    raise exception 'Void reason must contain between 5 and 1000 characters'
      using errcode = '22023';
  end if;

  -- Requests before the loan, the order the resolve_*_request functions use,
  -- so voiding while someone resolves a request of the same loan waits
  -- instead of deadlocking.
  perform 1
  from public.correction_requests cr
  where cr.loan_id = p_loan_id
    and cr.status = 'pending'::public.correction_request_status
    and cr.id is distinct from p_resolving_request_id
  order by cr.id
  for update;

  select l.status, l.customer_id, l.previous_loan_id
  into v_loan_status, v_customer_id, v_previous_loan_id
  from public.loans l
  where l.id = p_loan_id
  for update;

  if not found then
    raise exception 'Loan not found' using errcode = '22023';
  end if;

  if v_loan_status <> 'active'::public.loan_status then
    raise exception 'Only active loans may be voided' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.payments p
    where p.loan_id = p_loan_id
      and p.status = 'posted'::public.payment_status
  ) then
    raise exception 'Loans with posted payments cannot be voided'
      using errcode = '22023';
  end if;

  -- The ledger says how much cash left. A renewal that only refinanced its
  -- previous balance has no movement, and nothing returns.
  select count(*)::integer
  into v_movement_count
  from public.cash_movements cm
  where cm.loan_id = p_loan_id
    and cm.direction = 'outflow'::public.cash_direction
    and cm.movement_type = 'loan_disbursement';

  if v_movement_count > 1 then
    raise exception 'Loan disbursement cash movement is inconsistent'
      using errcode = '22023';
  end if;

  if v_movement_count = 1 then
    select cm.id, cm.collector_id, cm.amount, cm.business_date
    into v_movement_id, v_movement_collector_id, v_movement_amount, v_movement_business_date
    from public.cash_movements cm
    where cm.loan_id = p_loan_id
      and cm.direction = 'outflow'::public.cash_direction
      and cm.movement_type = 'loan_disbursement'
    for update;

    if exists (
      select 1 from public.cash_movements reversal
      where reversal.reversal_of_id = v_movement_id
    ) then
      raise exception 'Loan disbursement has already been reversed'
        using errcode = '22023';
    end if;
  end if;

  -- The renewed loan gets its carried balance back, so it must still be the
  -- one this renewal closed.
  if v_previous_loan_id is not null then
    select l.status
    into v_previous_status
    from public.loans l
    where l.id = v_previous_loan_id
    for update;

    if v_previous_status is distinct from 'renewed'::public.loan_status then
      raise exception 'The loan renewed by this loan cannot be reopened'
        using errcode = '22023';
    end if;
  end if;

  perform set_config('app.audit_reason', v_reason, true);

  update public.installments i
  set
    superseded_at = now(),
    superseded_by = p_actor,
    supersession_reason = v_reason
  where i.loan_id = p_loan_id
    and i.superseded_at is null;

  update public.loans l
  set
    status = 'voided'::public.loan_status,
    closed_at = now(),
    close_reason = v_reason
  where l.id = p_loan_id;

  if v_movement_id is not null then
    insert into public.cash_movements (
      collector_id,
      customer_id,
      loan_id,
      payment_id,
      reversal_of_id,
      direction,
      movement_type,
      amount,
      payment_method,
      occurred_at,
      business_date,
      notes,
      created_by
    ) values (
      v_movement_collector_id,
      v_customer_id,
      p_loan_id,
      null,
      v_movement_id,
      'inflow'::public.cash_direction,
      'loan_void',
      v_movement_amount,
      null,
      now(),
      private.cash_reversal_business_date(v_movement_collector_id, v_movement_business_date),
      v_reason,
      p_actor
    );
  end if;

  if v_previous_loan_id is not null then
    v_reopened_status := case
      when private.loan_outstanding(v_previous_loan_id) > 0 then 'active'::public.loan_status
      else 'paid'::public.loan_status
    end;

    perform set_config(
      'app.audit_reason',
      'Loan reopened because its renewal was voided: ' || v_reason,
      true
    );

    update public.loans l
    set
      status = v_reopened_status,
      closed_at = case
        when v_reopened_status = 'active'::public.loan_status then null
        else coalesce(
          (
            select max(p.paid_at)
            from public.payments p
            where p.loan_id = v_previous_loan_id
              and p.status = 'posted'::public.payment_status
          ),
          l.closed_at
        )
      end,
      close_reason = case
        when v_reopened_status = 'active'::public.loan_status then null
        else 'paid'
      end
    where l.id = v_previous_loan_id;

    perform set_config('app.audit_reason', v_reason, true);
  end if;

  -- Collectors read these notes in Spanish.
  update public.correction_requests cr
  set
    status = case
      when cr.request_type = 'edit_loan'::public.correction_request_type
        then 'rejected'::public.correction_request_status
      else 'resolved'::public.correction_request_status
    end,
    handled_by = p_actor,
    handled_at = now(),
    resolution_note = left(
      case
        when cr.request_type = 'edit_loan'::public.correction_request_type
          then 'No se aplicó porque el préstamo fue anulado. Motivo: '
        else 'Préstamo anulado. Motivo: '
      end || v_reason,
      1000
    )
  where cr.loan_id = p_loan_id
    and cr.status = 'pending'::public.correction_request_status
    and cr.id is distinct from p_resolving_request_id;

  get diagnostics v_closed_requests = row_count;

  return query
  select
    p_loan_id,
    coalesce(v_movement_amount, 0)::numeric(12,2),
    v_previous_loan_id,
    v_reopened_status,
    v_closed_requests;
end;
$$;

revoke all on function private.void_loan(uuid, uuid, text, uuid)
from public, anon, authenticated;


-- ============================================================
-- 4. Direct void from the loan detail screen
-- ============================================================

create or replace function public.admin_void_loan(
  p_loan_id uuid,
  p_reason text
)
returns table (
  loan_id uuid,
  reversed_amount numeric(12,2),
  reopened_loan_id uuid,
  reopened_loan_status public.loan_status,
  closed_request_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_actor uuid;
  v_role public.app_role;
begin
  perform private.require_back_office_permission('loans.void');

  v_actor := auth.uid();

  if v_actor is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select private.current_app_role() into v_role;

  -- The permission decides who may void; collectors are outside dynamic RBAC.
  if v_role is null
    or v_role not in ('admin'::public.app_role, 'supervisor'::public.app_role)
  then
    raise exception 'Only back-office users may void loans' using errcode = '42501';
  end if;

  if p_reason is null or char_length(btrim(p_reason)) not between 5 and 1000 then
    raise exception 'Void reason must contain between 5 and 1000 characters'
      using errcode = '22023';
  end if;

  return query
  select
    v.voided_loan_id,
    v.reversed_amount,
    v.reopened_loan_id,
    v.reopened_loan_status,
    v.closed_request_count
  from private.void_loan(p_loan_id, v_actor, p_reason) v;
end;
$$;

revoke all
on function public.admin_void_loan(uuid, text)
from public, anon;

grant execute
on function public.admin_void_loan(uuid, text)
to authenticated;


-- ============================================================
-- 5. What the void would do, for the confirmation dialog
--
-- Same sources as private.void_loan: the ledger movement, the collector who
-- received it and private.loan_outstanding of the renewed loan. The cash
-- day follows private.cash_reversal_business_date without taking its lock.
-- ============================================================

create or replace function public.admin_void_loan_preview(p_loan_id uuid)
returns table (
  loan_id uuid,
  reversed_amount numeric(12,2),
  cash_collector_name text,
  disbursed_on date,
  cash_business_date date,
  previous_loan_id uuid,
  previous_loan_outstanding numeric(12,2),
  pending_request_count integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_role public.app_role;
  v_today date := (now() at time zone 'America/Lima')::date;
begin
  perform private.require_back_office_permission('loans.void');

  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select private.current_app_role() into v_role;

  if v_role is null
    or v_role not in ('admin'::public.app_role, 'supervisor'::public.app_role)
  then
    raise exception 'Only back-office users may void loans' using errcode = '42501';
  end if;

  return query
  select
    l.id,
    coalesce(movement.amount, 0)::numeric(12,2),
    movement.collector_name,
    movement.business_date,
    case
      when movement.business_date is null then null
      when movement.business_date >= v_today or movement.day_validated then v_today
      else movement.business_date
    end,
    l.previous_loan_id,
    case
      when l.previous_loan_id is not null
        then private.loan_outstanding(l.previous_loan_id)
    end,
    (
      select count(*)::integer
      from public.correction_requests cr
      where cr.loan_id = l.id
        and cr.status = 'pending'::public.correction_request_status
    )
  from public.loans l
  left join lateral (
    select
      cm.amount,
      cm.business_date,
      collector.full_name as collector_name,
      exists (
        select 1
        from public.cash_closures cc
        where cc.collector_id = cm.collector_id
          and cc.business_date = cm.business_date
          and cc.status = 'validated'::public.cash_closure_status
      ) as day_validated
    from public.cash_movements cm
    join public.profiles collector on collector.id = cm.collector_id
    where cm.loan_id = l.id
      and cm.direction = 'outflow'::public.cash_direction
      and cm.movement_type = 'loan_disbursement'
    order by cm.occurred_at
    limit 1
  ) movement on true
  where l.id = p_loan_id;

  if not found then
    raise exception 'Loan not found' using errcode = '22023';
  end if;
end;
$$;

revoke all
on function public.admin_void_loan_preview(uuid)
from public, anon;

grant execute
on function public.admin_void_loan_preview(uuid)
to authenticated;


-- ============================================================
-- 6. Approving a collector's void request: same void, same permission
-- ============================================================

create or replace function public.resolve_void_loan_request(
  p_request_id uuid,
  p_resolution_note text
)
returns table (
  id uuid,
  status public.correction_request_status,
  handled_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid;
  v_request public.correction_requests%rowtype;
begin
  perform private.require_back_office_permission('correction_requests.resolve');
  -- Approving the request voids the loan.
  perform private.require_back_office_permission('loans.void');
  v_actor := private.require_correction_request_reviewer();

  if p_resolution_note is null
    or char_length(btrim(p_resolution_note)) not between 5 and 1000
  then
    raise exception 'Resolution note must contain between 5 and 1000 characters'
      using errcode = '22023';
  end if;

  v_request := private.lock_pending_correction_request(
    p_request_id,
    'void_loan'::public.correction_request_type
  );

  perform 1
  from private.void_loan(v_request.loan_id, v_actor, p_resolution_note, p_request_id);

  return query
  update public.correction_requests cr
  set
    status = 'resolved'::public.correction_request_status,
    handled_by = v_actor,
    handled_at = now(),
    resolution_note = btrim(p_resolution_note)
  where cr.id = p_request_id
  returning cr.id, cr.status, cr.handled_at;
end;
$$;

revoke all
on function public.resolve_void_loan_request(uuid, text)
from public, anon;

grant execute
on function public.resolve_void_loan_request(uuid, text)
to authenticated;


-- ============================================================
-- 7. Analytics: a voided renewal is not a successor
--
-- Body copied from 20261203182856_analytics_scheduled_receivables.sql; the
-- only change is the `successor` join.
-- ============================================================

create or replace function public.admin_analytics_series(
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
    left join public.loans successor
      on successor.previous_loan_id = l.id
      and successor.status <> 'voided'::public.loan_status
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
