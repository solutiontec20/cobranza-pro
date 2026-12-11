-- ============================================================
-- PROGRESO - VOIDS COUNT ON THE ORIGINAL CASH DAY
--
-- Field test (PROD, 2026-12-10):
--   * Voiding a payment did not change the cash closure screen: it showed
--     gross collections, voided payments included, and only "Efectivo
--     esperado" subtracted them.
--   * `void_payment` and `resolve_void_loan_request` booked the reversal on
--     the day of the void. Payments of 07/12 and 08/12 voided on 10/12
--     reduced the cash of 10/12, whose expected cash dropped to -345.
--   * `private.collector_expected_cash` ignored `loan_void` inflows, so a
--     voided loan kept reducing the collector's expected cash.
--
-- Rule approved by the client on 2026-12-10:
--   * A reversal belongs to the cash day of the movement it reverses while
--     that day is not validated.
--   * A validated day is immutable (FIN-001,
--     20261112142955_protect_validated_cash_days_and_payment_timestamps.sql),
--     so the reversal then falls back to the day of the void and the screens
--     show it as an adjustment of a validated day.
--   * The reversal keeps `occurred_at = now()`, its author and its reason.
--
-- The breakdown view gains four trailing columns so the screens can show
-- net amounts and the adjustments separately:
--   * same_day_voided_cash_amount / same_day_voided_digital_amount: voided
--     payments of the same day;
--   * loan_void_amount: every loan_void inflow booked that day (expected cash);
--   * same_day_loan_void_amount: voided loans disbursed that same day.
-- Booked-day totals minus same-day totals are the adjustments of validated
-- days.
--
-- Existing reversals booked on a later day move to their original day when
-- neither day is validated, audited with the system reason 'Void reversal
-- moved to the original cash day' (Auditoría shows the before/after day).
-- On PROD that moves 17 payment voids (S/ 1,535) and 1 loan void (S/ 100),
-- all of one collector; the only validated day (2026-11-11) is not involved.
--
-- Rollback: restore the previous definitions of the five objects below from
-- 20261025130000_cash_closure_operations.sql (view and expected cash),
-- 20261123190000_apply_access_permissions.sql (void_payment and
-- resolve_void_loan_request, keeping their permission line) and drop
-- private.cash_reversal_business_date. Moved reversals keep their original
-- day in private.audit_log.old_data.
-- ============================================================


-- ============================================================
-- 1. Cash day of a reversal
-- ============================================================

create or replace function private.cash_reversal_business_date(
  p_collector_id uuid,
  p_original_business_date date
)
returns date
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'America/Lima')::date;
  v_status public.cash_closure_status;
begin
  if p_original_business_date is null or p_original_business_date >= v_today then
    return v_today;
  end if;

  -- Lock the original day's closure so it cannot be validated while the
  -- reversal is being written in this transaction.
  select cc.status
    into v_status
  from public.cash_closures cc
  where cc.collector_id = p_collector_id
    and cc.business_date = p_original_business_date
  for update;

  if found and v_status = 'validated'::public.cash_closure_status then
    return v_today;
  end if;

  return p_original_business_date;
end;
$$;

revoke all
on function private.cash_reversal_business_date(uuid, date)
from public, anon, authenticated;


-- ============================================================
-- 2. Expected cash counts voided loans
-- ============================================================

create or replace function private.collector_expected_cash(
  p_collector_id uuid,
  p_business_date date
)
returns numeric(12,2)
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    sum(
      case
        when cm.movement_type in ('opening_float', 'allowance')
          and cm.direction = 'inflow'::public.cash_direction
        then cm.amount

        when cm.movement_type = 'collection'
          and cm.direction = 'inflow'::public.cash_direction
          and lower(btrim(coalesce(cm.payment_method, ''))) = 'cash'
        then cm.amount

        when cm.movement_type = 'payment_void'
          and cm.direction = 'outflow'::public.cash_direction
          and lower(btrim(coalesce(cm.payment_method, ''))) = 'cash'
        then -cm.amount

        -- A voided loan gives back the cash its disbursement took out.
        when cm.movement_type = 'loan_void'
          and cm.direction = 'inflow'::public.cash_direction
        then cm.amount

        when cm.movement_type in ('loan_disbursement', 'operating_expense')
          and cm.direction = 'outflow'::public.cash_direction
        then -cm.amount

        else 0
      end
    ),
    0
  )::numeric(12,2)
  from public.cash_movements cm
  where cm.collector_id = p_collector_id
    and cm.business_date = p_business_date;
$$;


-- ============================================================
-- 3. Breakdown view (existing columns unchanged, four new at the end)
-- ============================================================

create or replace view public.collector_cash_day_breakdown
with (security_invoker = true)
as
select
  cm.collector_id,
  cm.business_date,

  coalesce(sum(cm.amount) filter (
    where cm.movement_type = 'opening_float'
      and cm.direction = 'inflow'::public.cash_direction
  ), 0)::numeric(12,2) as opening_amount,

  coalesce(sum(cm.amount) filter (
    where cm.movement_type = 'allowance'
      and cm.direction = 'inflow'::public.cash_direction
  ), 0)::numeric(12,2) as allowance_amount,

  coalesce(sum(cm.amount) filter (
    where cm.movement_type = 'collection'
      and cm.direction = 'inflow'::public.cash_direction
      and lower(btrim(coalesce(cm.payment_method, ''))) = 'cash'
  ), 0)::numeric(12,2) as cash_collected_amount,

  coalesce(sum(cm.amount) filter (
    where cm.movement_type = 'collection'
      and cm.direction = 'inflow'::public.cash_direction
      and lower(btrim(coalesce(cm.payment_method, ''))) = 'yape'
  ), 0)::numeric(12,2) as yape_collected_amount,

  coalesce(sum(cm.amount) filter (
    where cm.movement_type = 'collection'
      and cm.direction = 'inflow'::public.cash_direction
      and lower(btrim(coalesce(cm.payment_method, ''))) = 'plin'
  ), 0)::numeric(12,2) as plin_collected_amount,

  coalesce(sum(cm.amount) filter (
    where cm.movement_type = 'collection'
      and cm.direction = 'inflow'::public.cash_direction
      and lower(btrim(coalesce(cm.payment_method, ''))) = 'transfer'
  ), 0)::numeric(12,2) as transfer_collected_amount,

  coalesce(sum(cm.amount) filter (
    where cm.movement_type = 'payment_void'
      and lower(btrim(coalesce(cm.payment_method, ''))) = 'cash'
  ), 0)::numeric(12,2) as voided_cash_amount,

  coalesce(sum(cm.amount) filter (
    where cm.movement_type = 'loan_disbursement'
      and cm.direction = 'outflow'::public.cash_direction
  ), 0)::numeric(12,2) as loan_disbursement_amount,

  coalesce(sum(cm.amount) filter (
    where cm.movement_type = 'operating_expense'
      and cm.direction = 'outflow'::public.cash_direction
  ), 0)::numeric(12,2) as operating_expense_amount,

  coalesce(sum(cm.amount) filter (
    where cm.movement_type = 'payment_void'
      and lower(btrim(coalesce(cm.payment_method, ''))) = 'cash'
      and original.business_date = cm.business_date
  ), 0)::numeric(12,2) as same_day_voided_cash_amount,

  coalesce(sum(cm.amount) filter (
    where cm.movement_type = 'payment_void'
      and lower(btrim(coalesce(cm.payment_method, ''))) in ('yape', 'plin', 'transfer')
      and original.business_date = cm.business_date
  ), 0)::numeric(12,2) as same_day_voided_digital_amount,

  coalesce(sum(cm.amount) filter (
    where cm.movement_type = 'loan_void'
      and cm.direction = 'inflow'::public.cash_direction
  ), 0)::numeric(12,2) as loan_void_amount,

  coalesce(sum(cm.amount) filter (
    where cm.movement_type = 'loan_void'
      and cm.direction = 'inflow'::public.cash_direction
      and original.business_date = cm.business_date
  ), 0)::numeric(12,2) as same_day_loan_void_amount

from public.cash_movements cm
left join public.cash_movements original
  on original.id = cm.reversal_of_id
group by cm.collector_id, cm.business_date;

grant select
on public.collector_cash_day_breakdown
to authenticated;


-- ============================================================
-- 4. void_payment: same body, reversal on the original cash day
-- ============================================================

create or replace function public.void_payment(
  p_payment_id uuid,
  p_reason text
)
returns table (
  payment_id uuid,
  loan_id uuid,
  remaining_balance numeric(12,2)
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid;
  v_role public.app_role;

  v_loan_id uuid;
  v_customer_id uuid;
  v_collector_id uuid;

  v_amount numeric(12,2);
  v_payment_method text;

  v_payment_status public.payment_status;
  v_loan_status public.loan_status;

  v_original_movement_id uuid;
  v_original_business_date date;

  v_remaining_balance numeric(12,2);
begin
  perform private.require_back_office_permission('payments.void');

  v_actor := auth.uid();


  if v_actor is null then
    raise exception 'Authentication required'
      using errcode = '42501';
  end if;


  select private.current_app_role()
    into v_role;


  -- Only privileged users may void payments.
  if v_role not in (
    'admin'::public.app_role,
    'supervisor'::public.app_role
  ) then

    raise exception 'Only administrators or supervisors may void payments'
      using errcode = '42501';

  end if;


  if p_reason is null
     or btrim(p_reason) = ''
  then
    raise exception 'Void reason is required'
      using errcode = '22023';
  end if;


  -- ----------------------------------------------------------
  -- Lock payment
  -- ----------------------------------------------------------

  select
    p.loan_id,
    p.collector_id,
    p.amount,
    p.payment_method,
    p.status
  into
    v_loan_id,
    v_collector_id,
    v_amount,
    v_payment_method,
    v_payment_status
  from public.payments p
  where p.id = p_payment_id
  for update;


  if not found then
    raise exception 'Payment not found'
      using errcode = '22023';
  end if;


  if v_payment_status = 'voided'::public.payment_status then
    raise exception 'Payment is already voided'
      using errcode = '22023';
  end if;


  -- ----------------------------------------------------------
  -- Lock related loan
  -- ----------------------------------------------------------

  select
    l.customer_id,
    l.status
  into
    v_customer_id,
    v_loan_status
  from public.loans l
  where l.id = v_loan_id
  for update;


  if not found then
    raise exception 'Loan not found'
      using errcode = '22023';
  end if;


  -- Do not modify historical loans already renewed.
  if v_loan_status in (
    'renewed'::public.loan_status,
    'voided'::public.loan_status
  ) then

    raise exception
      'Payments on renewed or voided loans cannot be voided directly'
      using errcode = '22023';

  end if;


  -- ----------------------------------------------------------
  -- Locate original cash movement
  -- ----------------------------------------------------------

  select cm.id, cm.business_date
    into v_original_movement_id, v_original_business_date
  from public.cash_movements cm
  where cm.payment_id = p_payment_id
    and cm.direction =
      'inflow'::public.cash_direction
    and cm.movement_type = 'collection'
  limit 1;


  if v_original_movement_id is null then
    raise exception 'Original cash movement not found'
      using errcode = '22023';
  end if;


  -- ----------------------------------------------------------
  -- Audit reason consumed by audit trigger
  -- ----------------------------------------------------------

  perform set_config(
    'app.audit_reason',
    btrim(p_reason),
    true
  );


  -- ----------------------------------------------------------
  -- Void payment
  -- ----------------------------------------------------------

  update public.payments
  set
    status = 'voided'::public.payment_status,
    voided_at = now(),
    voided_by = v_actor,
    void_reason = btrim(p_reason)
  where id = p_payment_id;


  -- ----------------------------------------------------------
  -- Create reversing cash movement on the cash day of the
  -- payment (or today when that day is already validated).
  --
  -- The original ledger entry stays untouched.
  -- ----------------------------------------------------------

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
  )
  values (
    v_collector_id,
    v_customer_id,
    v_loan_id,
    null,
    v_original_movement_id,
    'outflow'::public.cash_direction,
    'payment_void',
    v_amount,
    v_payment_method,
    now(),
    private.cash_reversal_business_date(v_collector_id, v_original_business_date),
    btrim(p_reason),
    v_actor
  );


  -- ----------------------------------------------------------
  -- Payment allocations stay in place.
  --
  -- Because calculations only consider payments with
  -- status = posted, they automatically stop counting.
  -- ----------------------------------------------------------

  select private.loan_outstanding(v_loan_id)
    into v_remaining_balance;


  -- If the payment had closed the loan, reopen it.
  if v_loan_status = 'paid'::public.loan_status
     and v_remaining_balance > 0
  then

    -- Avoid violating one-active-loan-per-customer.
    if exists (
      select 1
      from public.loans l
      where l.customer_id = v_customer_id
        and l.id <> v_loan_id
        and l.status =
          'active'::public.loan_status
    ) then

      raise exception
        'Payment cannot be voided because customer already has another active loan'
        using errcode = '22023';

    end if;


    perform set_config(
      'app.audit_reason',
      'Loan reopened because payment '
      || p_payment_id::text
      || ' was voided: '
      || btrim(p_reason),
      true
    );


    update public.loans
    set
      status = 'active'::public.loan_status,
      closed_at = null,
      close_reason = null
    where id = v_loan_id;

  end if;


  return query
  select
    p_payment_id,
    v_loan_id,
    v_remaining_balance;

end;
$$;

revoke execute
on function public.void_payment(uuid, text)
from public, anon;

grant execute
on function public.void_payment(uuid, text)
to authenticated;


-- ============================================================
-- 5. resolve_void_loan_request: same body, loan_void on the
--    disbursement's cash day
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
  v_loan_status public.loan_status;
  v_customer_id uuid;
  v_disbursed_amount numeric(12,2);
  v_movement_id uuid;
  v_movement_collector_id uuid;
  v_movement_amount numeric(12,2);
  v_movement_business_date date;
  v_movement_count integer;
begin
  perform private.require_back_office_permission('correction_requests.resolve');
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

  select l.status, l.customer_id, l.disbursed_amount
  into v_loan_status, v_customer_id, v_disbursed_amount
  from public.loans l
  where l.id = v_request.loan_id
  for update;

  if not found then
    raise exception 'Loan not found' using errcode = '22023';
  end if;

  if v_loan_status <> 'active'::public.loan_status then
    raise exception 'Only active loans may be voided' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.payments p
    where p.loan_id = v_request.loan_id
      and p.status = 'posted'::public.payment_status
  ) then
    raise exception 'Loans with posted payments cannot be voided'
      using errcode = '22023';
  end if;

  select count(*)::integer
  into v_movement_count
  from public.cash_movements cm
  where cm.loan_id = v_request.loan_id
    and cm.direction = 'outflow'::public.cash_direction
    and cm.movement_type = 'loan_disbursement';

  if v_disbursed_amount > 0 and v_movement_count <> 1 then
    raise exception 'Loan disbursement cash movement is inconsistent'
      using errcode = '22023';
  end if;

  if v_disbursed_amount = 0 and v_movement_count <> 0 then
    raise exception 'Zero-disbursement loan has an inconsistent cash movement'
      using errcode = '22023';
  end if;

  if v_movement_count = 1 then
    select cm.id, cm.collector_id, cm.amount, cm.business_date
    into v_movement_id, v_movement_collector_id, v_movement_amount, v_movement_business_date
    from public.cash_movements cm
    where cm.loan_id = v_request.loan_id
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

  perform set_config('app.audit_reason', btrim(p_resolution_note), true);

  update public.installments
  set
    superseded_at = now(),
    superseded_by = v_actor,
    supersession_reason = btrim(p_resolution_note)
  where loan_id = v_request.loan_id
    and superseded_at is null;

  update public.loans l
  set
    status = 'voided'::public.loan_status,
    closed_at = now(),
    close_reason = btrim(p_resolution_note)
  where l.id = v_request.loan_id;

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
      v_request.loan_id,
      null,
      v_movement_id,
      'inflow'::public.cash_direction,
      'loan_void',
      v_movement_amount,
      null,
      now(),
      private.cash_reversal_business_date(v_movement_collector_id, v_movement_business_date),
      btrim(p_resolution_note),
      v_actor
    );
  end if;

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
-- 6. Move existing reversals to their original cash day
-- ============================================================

do $$
begin
  perform set_config('app.audit_reason', 'Void reversal moved to the original cash day', true);

  update public.cash_movements reversal
  set business_date = original.business_date
  from public.cash_movements original
  where original.id = reversal.reversal_of_id
    and reversal.movement_type in ('payment_void', 'loan_void')
    and reversal.collector_id = original.collector_id
    and reversal.business_date <> original.business_date
    and not exists (
      select 1
      from public.cash_closures cc
      where cc.collector_id = reversal.collector_id
        and cc.business_date in (reversal.business_date, original.business_date)
        and cc.status = 'validated'::public.cash_closure_status
    );

  perform set_config('app.audit_reason', '', true);
end;
$$;
