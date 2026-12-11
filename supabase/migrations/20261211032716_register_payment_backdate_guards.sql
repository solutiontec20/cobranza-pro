-- ============================================================
-- PROGRESO - GUARDS FOR BACKDATED PAYMENTS
--
-- Field test (PROD, 2026-12-10): after voiding a wrong payment of a previous
-- day, the administrator could only register the correction with today's
-- date, so today's collection grew by S/ 210 that belonged to 07/12-09/12.
--
-- `register_payment` already accepts `p_paid_at` from administrators and
-- supervisors (collectors always post at now(), FIN-002), and books the
-- payment and its cash movement on that Lima date. The admin screen now sends
-- a past date chosen by the user, so the date gets the guards it lacked:
--   * it cannot be in the future (Lima date after today);
--   * a past date cannot be earlier than the loan's start date;
--   * a validated cash day stays closed: the ledger trigger already rejects
--     it with 'Cannot register cash movements once the cash closure has been
--     validated'.
-- Repeating an operation id with another business date is rejected like any
-- other different payment. Collectors keep the server timestamp, so their
-- repeated calls are compared as before.
--
-- Same signature, so the grants and the PostgREST contract do not change.
-- The body is the current definition
-- (20261208154616_payment_operation_idempotency.sql, permission line
-- included) plus the guards above.
--
-- Rollback: re-create the function from
-- 20261208154616_payment_operation_idempotency.sql.
-- ============================================================

create or replace function public.register_payment(
  p_loan_id uuid,
  p_amount numeric,
  p_payment_method text,
  p_paid_at timestamptz default now(),
  p_notes text default null,
  p_operation_id uuid default null
)
returns table (
  payment_id uuid,
  allocated_amount numeric,
  remaining_balance numeric,
  resulting_loan_status public.loan_status
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid;
  v_role public.app_role;
  v_effective_paid_at timestamptz;
  v_business_date date;
  v_today date := (now() at time zone 'America/Lima')::date;

  v_customer_id uuid;
  v_collector_id uuid;
  v_loan_status public.loan_status;
  v_started_on date;

  v_outstanding numeric(12,2);
  v_remaining numeric(12,2);
  v_allocation numeric(12,2);

  v_payment_id uuid;
  v_after_balance numeric(12,2);

  v_result_status public.loan_status;

  v_existing record;

  r record;
begin
  perform private.require_back_office_permission('payments.register');

  -- ----------------------------------------------------------
  -- Authentication
  -- ----------------------------------------------------------

  v_actor := auth.uid();

  if v_actor is null then
    raise exception 'Authentication required'
      using errcode = '42501';
  end if;


  select private.current_app_role()
    into v_role;


  if v_role is null then
    raise exception 'Active application profile required'
      using errcode = '42501';
  end if;


  -- Collectors may only post at the authoritative server timestamp. Admins and
  -- supervisors retain the existing audited backdating capability.
  v_effective_paid_at := case
    when v_role = 'collector'::public.app_role then now()
    else p_paid_at
  end;


  -- ----------------------------------------------------------
  -- Input validation
  -- ----------------------------------------------------------

  if p_amount is null or p_amount <= 0 then
    raise exception 'Payment amount must be greater than zero'
      using errcode = '22023';
  end if;


  if p_amount <> round(p_amount, 2) then
    raise exception 'Payment amount may contain at most two decimals'
      using errcode = '22023';
  end if;


  if p_payment_method is null
     or btrim(p_payment_method) = ''
  then
    raise exception 'Payment method is required'
      using errcode = '22023';
  end if;


  if v_effective_paid_at is null then
    raise exception 'Payment date is required'
      using errcode = '22023';
  end if;


  v_business_date := (v_effective_paid_at at time zone 'America/Lima')::date;


  if v_business_date > v_today then
    raise exception 'Payment date cannot be in the future'
      using errcode = '22023';
  end if;


  -- ----------------------------------------------------------
  -- Lock loan
  --
  -- Serializes concurrent payments on the same loan.
  -- ----------------------------------------------------------

  select
    l.customer_id,
    l.status,
    l.started_on
  into
    v_customer_id,
    v_loan_status,
    v_started_on
  from public.loans l
  where l.id = p_loan_id
  for update;


  if not found then
    raise exception 'Loan not found'
      using errcode = '22023';
  end if;


  -- ----------------------------------------------------------
  -- Repeated operation
  --
  -- Checked after the loan lock, so a concurrent call with the same id waits for the first one
  -- and finds its payment here. It comes before the status check because the repeated payment
  -- may be the one that settled the loan. Collectors always post at now(), so only back-office
  -- calls compare the business date.
  -- ----------------------------------------------------------

  if p_operation_id is not null then
    select
      p.id,
      p.loan_id,
      p.amount,
      p.payment_method,
      p.created_by,
      p.business_date
    into v_existing
    from public.payments p
    where p.operation_id = p_operation_id;

    if found then
      if v_existing.created_by is distinct from v_actor
         or v_existing.loan_id is distinct from p_loan_id
         or v_existing.amount <> p_amount
         or v_existing.payment_method is distinct from btrim(p_payment_method)
         or (
           v_role <> 'collector'::public.app_role
           and v_existing.business_date is distinct from v_business_date
         )
      then
        raise exception 'Operation id was already used for a different payment'
          using errcode = '22023';
      end if;

      return query
      select
        v_existing.id,
        v_existing.amount::numeric(12,2),
        private.loan_outstanding(p_loan_id)::numeric(12,2),
        v_loan_status;

      return;
    end if;
  end if;


  if v_loan_status <> 'active'::public.loan_status then
    raise exception 'Payments can only be registered on active loans'
      using errcode = '22023';
  end if;


  if v_business_date < v_today and v_business_date < v_started_on then
    raise exception 'Payment date cannot be before the loan start date'
      using errcode = '22023';
  end if;


  -- ----------------------------------------------------------
  -- Lock customer assignment
  -- ----------------------------------------------------------

  select c.collector_id
    into v_collector_id
  from public.customers c
  where c.id = v_customer_id
  for share;


  if not found then
    raise exception 'Customer not found'
      using errcode = '22023';
  end if;


  -- ----------------------------------------------------------
  -- Authorization
  -- ----------------------------------------------------------

  if v_role = 'collector'::public.app_role then

    if v_collector_id <> v_actor then
      raise exception 'Collector cannot register payments for another portfolio'
        using errcode = '42501';
    end if;

  elsif v_role not in (
    'admin'::public.app_role,
    'supervisor'::public.app_role
  ) then

    raise exception 'Insufficient privileges'
      using errcode = '42501';

  end if;


  -- ----------------------------------------------------------
  -- Current outstanding
  -- ----------------------------------------------------------

  select private.loan_outstanding(p_loan_id)
    into v_outstanding;


  if v_outstanding <= 0 then
    raise exception 'Loan has no outstanding balance'
      using errcode = '22023';
  end if;


  if p_amount > v_outstanding then
    raise exception
      'Payment exceeds outstanding loan balance'
      using errcode = '22023';
  end if;


  -- ----------------------------------------------------------
  -- Insert payment
  -- ----------------------------------------------------------

  insert into public.payments (
    loan_id,
    collector_id,
    amount,
    payment_method,
    paid_at,
    business_date,
    status,
    created_by,
    notes,
    operation_id
  )
  values (
    p_loan_id,
    v_collector_id,
    p_amount::numeric(12,2),
    btrim(p_payment_method),
    v_effective_paid_at,
    v_business_date,
    'posted'::public.payment_status,
    v_actor,
    nullif(btrim(p_notes), ''),
    p_operation_id
  )
  returning id
  into v_payment_id;


  -- ----------------------------------------------------------
  -- Allocate oldest outstanding installments first.
  --
  -- This supports:
  -- - partial payments
  -- - exact installments
  -- - advance payments across multiple installments
  -- ----------------------------------------------------------

  v_remaining := p_amount::numeric(12,2);


  for r in

    select
      i.id as installment_id,

      (
        i.scheduled_amount
        -
        coalesce(
          sum(pa.amount)
            filter (
              where p.status =
                'posted'::public.payment_status
            ),
          0
        )
      )::numeric(12,2)
        as outstanding_amount

    from public.installments i

    left join public.payment_allocations pa
      on pa.installment_id = i.id
      and pa.superseded_at is null

    left join public.payments p
      on p.id = pa.payment_id

    where i.loan_id = p_loan_id
      and i.superseded_at is null

    group by
      i.id,
      i.installment_number,
      i.scheduled_amount

    having
      i.scheduled_amount
      -
      coalesce(
        sum(pa.amount)
          filter (
            where p.status =
              'posted'::public.payment_status
          ),
        0
      )
      > 0

    order by i.installment_number

  loop

    exit when v_remaining <= 0;


    v_allocation :=
      least(
        v_remaining,
        r.outstanding_amount
      );


    insert into public.payment_allocations (
      payment_id,
      installment_id,
      amount
    )
    values (
      v_payment_id,
      r.installment_id,
      v_allocation
    );


    v_remaining :=
      v_remaining - v_allocation;

  end loop;


  if v_remaining <> 0 then
    raise exception 'Unable to fully allocate payment'
      using errcode = '22023';
  end if;


  -- ----------------------------------------------------------
  -- Register cash ledger movement
  -- ----------------------------------------------------------

  insert into public.cash_movements (
    collector_id,
    customer_id,
    loan_id,
    payment_id,
    direction,
    movement_type,
    amount,
    payment_method,
    occurred_at,
    business_date,
    created_by
  )
  values (
    v_collector_id,
    v_customer_id,
    p_loan_id,
    v_payment_id,
    'inflow'::public.cash_direction,
    'collection',
    p_amount::numeric(12,2),
    btrim(p_payment_method),
    v_effective_paid_at,
    v_business_date,
    v_actor
  );


  -- ----------------------------------------------------------
  -- Determine resulting loan balance
  -- ----------------------------------------------------------

  v_after_balance :=
    (
      v_outstanding - p_amount
    )::numeric(12,2);


  if v_after_balance = 0 then

    perform set_config(
      'app.audit_reason',
      'Loan settled by payment ' || v_payment_id::text,
      true
    );


    update public.loans
    set
      status = 'paid'::public.loan_status,
      closed_at = v_effective_paid_at,
      close_reason = 'paid'
    where id = p_loan_id;


    v_result_status :=
      'paid'::public.loan_status;

  else

    v_result_status :=
      'active'::public.loan_status;

  end if;


  return query
  select
    v_payment_id,
    p_amount::numeric(12,2),
    v_after_balance,
    v_result_status;

end;
$function$;

revoke all on function public.register_payment(uuid, numeric, text, timestamptz, text, uuid)
  from public, anon, service_role;
grant execute on function public.register_payment(uuid, numeric, text, timestamptz, text, uuid)
  to authenticated;
