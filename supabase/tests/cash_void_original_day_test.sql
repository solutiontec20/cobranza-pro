begin;

create extension if not exists pgtap with schema extensions;

select plan(10);

select set_config(
  'app.test_business_timestamp',
  (
    (
      (now() at time zone 'America/Lima')::date + time '12:00:00'
    ) at time zone 'America/Lima'
  )::text,
  true
);

select set_config(
  'cobranzapro_test.today',
  ((now() at time zone 'America/Lima')::date)::text,
  true
);

select set_config(
  'cobranzapro_test.day_2',
  (current_setting('cobranzapro_test.today')::date - 2)::text,
  true
);

select set_config(
  'cobranzapro_test.day_3',
  (current_setting('cobranzapro_test.today')::date - 3)::text,
  true
);

select set_config(
  'cobranzapro_test.day_4',
  (current_setting('cobranzapro_test.today')::date - 4)::text,
  true
);

insert into auth.users (id, email)
values
  ('a7000000-0000-0000-0000-000000000001', 'void-day.collector@test.local'),
  ('a7000000-0000-0000-0000-000000000002', 'void-day.admin@test.local');

insert into public.profiles (id, dni, full_name, role, active)
values
  ('a7000000-0000-0000-0000-000000000001', '87100001', 'Void Day Collector', 'collector', true),
  ('a7000000-0000-0000-0000-000000000002', '87100002', 'Void Day Administrator', 'admin', true);

set local role authenticated;
set local request.jwt.claim.sub = 'a7000000-0000-0000-0000-000000000001';

select * from public.collector_create_customer_loan(
  '87200001', 'Cliente Anulaciones Pagos', null, 'Calle Uno 123', null,
  200, 10, 'daily', 20, current_setting('cobranzapro_test.today')::date - 10
);

select * from public.collector_create_customer_loan(
  '87300002', 'Cliente Prestamo Anulado', null, 'Calle Dos 456', null,
  50, 10, 'daily', 5, current_setting('cobranzapro_test.today')::date - 10
);

reset role;

select set_config(
  'cobranzapro_test.payment_loan',
  (
    select l.id::text
    from public.loans l
    join public.customers c on c.id = l.customer_id
    where c.document_number = '87200001'
  ),
  true
);

select set_config(
  'cobranzapro_test.voided_loan',
  (
    select l.id::text
    from public.loans l
    join public.customers c on c.id = l.customer_id
    where c.document_number = '87300002'
  ),
  true
);

-- ------------------------------------------------------------
-- 1. A payment of an open past day is reversed on that day
-- ------------------------------------------------------------

set local role authenticated;
set local request.jwt.claim.sub = 'a7000000-0000-0000-0000-000000000002';

select * from public.register_payment(
  current_setting('cobranzapro_test.payment_loan')::uuid,
  10,
  'cash',
  (current_setting('cobranzapro_test.day_3')::date + time '12:00:00') at time zone 'America/Lima',
  'Open day payment'
);

reset role;

select set_config(
  'cobranzapro_test.today_expected_before',
  private.collector_expected_cash(
    'a7000000-0000-0000-0000-000000000001',
    current_setting('cobranzapro_test.today')::date
  )::text,
  true
);

set local role authenticated;
set local request.jwt.claim.sub = 'a7000000-0000-0000-0000-000000000002';

select * from public.void_payment(
  (select p.id from public.payments p where p.notes = 'Open day payment'),
  'Pago registrado con monto incorrecto'
);

reset role;

select is(
  (
    select reversal.business_date
    from public.cash_movements reversal
    join public.cash_movements original on original.id = reversal.reversal_of_id
    join public.payments p on p.id = original.payment_id
    where p.notes = 'Open day payment'
  ),
  current_setting('cobranzapro_test.day_3')::date,
  'Voiding a payment of an open past day books the reversal on that day'
);

select is(
  private.collector_expected_cash(
    'a7000000-0000-0000-0000-000000000001',
    current_setting('cobranzapro_test.day_3')::date
  ),
  0.00::numeric,
  'The payment day no longer expects the voided cash'
);

select is(
  private.collector_expected_cash(
    'a7000000-0000-0000-0000-000000000001',
    current_setting('cobranzapro_test.today')::date
  ),
  current_setting('cobranzapro_test.today_expected_before')::numeric,
  'Correcting an open past day leaves today''s expected cash unchanged'
);

-- ------------------------------------------------------------
-- 2. A payment of a validated day is reversed on the day of the void
-- ------------------------------------------------------------

set local role authenticated;
set local request.jwt.claim.sub = 'a7000000-0000-0000-0000-000000000002';

select * from public.register_payment(
  current_setting('cobranzapro_test.payment_loan')::uuid,
  15,
  'cash',
  (current_setting('cobranzapro_test.day_2')::date + time '12:00:00') at time zone 'America/Lima',
  'Validated day payment'
);

set local request.jwt.claim.sub = 'a7000000-0000-0000-0000-000000000001';

select * from public.submit_cash_closure(
  current_setting('cobranzapro_test.day_2')::date,
  15,
  null
);

set local request.jwt.claim.sub = 'a7000000-0000-0000-0000-000000000002';

select * from public.validate_cash_closure(
  (
    select cc.id
    from public.cash_closures cc
    where cc.collector_id = 'a7000000-0000-0000-0000-000000000001'
      and cc.business_date = current_setting('cobranzapro_test.day_2')::date
  ),
  null
);

reset role;

select set_config(
  'cobranzapro_test.today_expected_before',
  private.collector_expected_cash(
    'a7000000-0000-0000-0000-000000000001',
    current_setting('cobranzapro_test.today')::date
  )::text,
  true
);

set local role authenticated;
set local request.jwt.claim.sub = 'a7000000-0000-0000-0000-000000000002';

select * from public.void_payment(
  (select p.id from public.payments p where p.notes = 'Validated day payment'),
  'Pago duplicado en un dia ya validado'
);

reset role;

select is(
  (
    select reversal.business_date
    from public.cash_movements reversal
    join public.cash_movements original on original.id = reversal.reversal_of_id
    join public.payments p on p.id = original.payment_id
    where p.notes = 'Validated day payment'
  ),
  current_setting('cobranzapro_test.today')::date,
  'A reversal of a validated day falls back to the day of the void'
);

select is(
  private.collector_expected_cash(
    'a7000000-0000-0000-0000-000000000001',
    current_setting('cobranzapro_test.today')::date
  ),
  current_setting('cobranzapro_test.today_expected_before')::numeric - 15,
  'The validated-day adjustment lowers today''s expected cash'
);

select results_eq(
  $$
    select voided_cash_amount, same_day_voided_cash_amount
    from public.collector_cash_day_breakdown
    where collector_id = 'a7000000-0000-0000-0000-000000000001'
      and business_date = current_setting('cobranzapro_test.today')::date
  $$,
  $$ values (15.00::numeric, 0.00::numeric) $$,
  'The breakdown tells the validated-day adjustment apart from same-day voids'
);

-- ------------------------------------------------------------
-- 3. A voided loan gives its cash back on the day it was disbursed
-- ------------------------------------------------------------

-- As if the loan had been registered four days ago.
update public.cash_movements
set business_date = current_setting('cobranzapro_test.day_4')::date
where loan_id = current_setting('cobranzapro_test.voided_loan')::uuid
  and movement_type = 'loan_disbursement';

set local role authenticated;
set local request.jwt.claim.sub = 'a7000000-0000-0000-0000-000000000001';

select * from public.create_correction_request(
  'void_loan',
  current_setting('cobranzapro_test.voided_loan')::uuid,
  'Prestamo registrado por error'
);

set local request.jwt.claim.sub = 'a7000000-0000-0000-0000-000000000002';

select * from public.resolve_void_loan_request(
  (
    select cr.id
    from public.correction_requests cr
    where cr.loan_id = current_setting('cobranzapro_test.voided_loan')::uuid
  ),
  'Confirmado: prestamo registrado por error'
);

reset role;

select results_eq(
  $$
    select reversal.business_date, reversal.amount
    from public.cash_movements reversal
    where reversal.loan_id = current_setting('cobranzapro_test.voided_loan')::uuid
      and reversal.movement_type = 'loan_void'
  $$,
  $$ values (current_setting('cobranzapro_test.day_4')::date, 50.00::numeric) $$,
  'A voided loan is reversed on the day it was disbursed'
);

select is(
  private.collector_expected_cash(
    'a7000000-0000-0000-0000-000000000001',
    current_setting('cobranzapro_test.day_4')::date
  ),
  0.00::numeric,
  'The voided loan gives back the cash its disbursement took out'
);

select results_eq(
  $$
    select loan_disbursement_amount, loan_void_amount, same_day_loan_void_amount
    from public.collector_cash_day_breakdown
    where collector_id = 'a7000000-0000-0000-0000-000000000001'
      and business_date = current_setting('cobranzapro_test.day_4')::date
  $$,
  $$ values (50.00::numeric, 50.00::numeric, 50.00::numeric) $$,
  'The breakdown reports the voided loan on its own day'
);

-- ------------------------------------------------------------
-- 4. Same-day digital voids are reported for net digital totals
-- ------------------------------------------------------------

set local role authenticated;
set local request.jwt.claim.sub = 'a7000000-0000-0000-0000-000000000001';

select * from public.register_payment(
  current_setting('cobranzapro_test.payment_loan')::uuid,
  5,
  'yape',
  now(),
  'Same day yape payment'
);

set local request.jwt.claim.sub = 'a7000000-0000-0000-0000-000000000002';

select * from public.void_payment(
  (select p.id from public.payments p where p.notes = 'Same day yape payment'),
  'Medio de pago incorrecto'
);

reset role;

select results_eq(
  $$
    select yape_collected_amount, same_day_voided_digital_amount
    from public.collector_cash_day_breakdown
    where collector_id = 'a7000000-0000-0000-0000-000000000001'
      and business_date = current_setting('cobranzapro_test.today')::date
  $$,
  $$ values (5.00::numeric, 5.00::numeric) $$,
  'Same-day digital voids are reported so screens can show net digital collections'
);

select * from finish();

rollback;
