begin;

create extension if not exists pgtap with schema extensions;

select plan(6);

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
  'cobranzapro_test.started_on',
  (current_setting('cobranzapro_test.today')::date - 5)::text,
  true
);

insert into auth.users (id, email)
values
  ('a8000000-0000-0000-0000-000000000001', 'backdate.collector@test.local'),
  ('a8000000-0000-0000-0000-000000000002', 'backdate.admin@test.local');

insert into public.profiles (id, dni, full_name, role, active)
values
  ('a8000000-0000-0000-0000-000000000001', '88100001', 'Backdate Collector', 'collector', true),
  ('a8000000-0000-0000-0000-000000000002', '88100002', 'Backdate Administrator', 'admin', true);

set local role authenticated;
set local request.jwt.claim.sub = 'a8000000-0000-0000-0000-000000000001';

select * from public.collector_create_customer_loan(
  '88200001', 'Cliente Pago Atrasado', null, 'Calle Tres 789', null,
  300, 10, 'daily', 10, current_setting('cobranzapro_test.started_on')::date
);

reset role;

select set_config(
  'cobranzapro_test.loan',
  (
    select l.id::text
    from public.loans l
    join public.customers c on c.id = l.customer_id
    where c.document_number = '88200001'
  ),
  true
);

set local role authenticated;
set local request.jwt.claim.sub = 'a8000000-0000-0000-0000-000000000002';

select lives_ok(
  $$
    select * from public.register_payment(
      current_setting('cobranzapro_test.loan')::uuid,
      30,
      'cash',
      (current_setting('cobranzapro_test.today')::date - 2 + time '12:00:00')
        at time zone 'America/Lima',
      'Backdated payment'
    )
  $$,
  'An administrator registers a payment on the day it was actually received'
);

select results_eq(
  $$
    select p.business_date, cm.business_date
    from public.payments p
    join public.cash_movements cm on cm.payment_id = p.id
    where p.notes = 'Backdated payment'
  $$,
  $$
    values (
      current_setting('cobranzapro_test.today')::date - 2,
      current_setting('cobranzapro_test.today')::date - 2
    )
  $$,
  'The payment and its cash movement belong to the chosen day'
);

select throws_ok(
  $$
    select * from public.register_payment(
      current_setting('cobranzapro_test.loan')::uuid,
      30,
      'cash',
      (current_setting('cobranzapro_test.today')::date + 1 + time '12:00:00')
        at time zone 'America/Lima'
    )
  $$,
  '22023',
  'Payment date cannot be in the future',
  'A payment date in the future is rejected'
);

select throws_ok(
  $$
    select * from public.register_payment(
      current_setting('cobranzapro_test.loan')::uuid,
      30,
      'cash',
      (current_setting('cobranzapro_test.started_on')::date - 1 + time '12:00:00')
        at time zone 'America/Lima'
    )
  $$,
  '22023',
  'Payment date cannot be before the loan start date',
  'A payment date before the loan started is rejected'
);

select lives_ok(
  $$
    select * from public.register_payment(
      current_setting('cobranzapro_test.loan')::uuid,
      30,
      'cash',
      (current_setting('cobranzapro_test.today')::date - 1 + time '12:00:00')
        at time zone 'America/Lima',
      null,
      'a8000000-0000-0000-0000-0000000000aa'
    )
  $$,
  'A backdated payment can carry an operation id'
);

select throws_ok(
  $$
    select * from public.register_payment(
      current_setting('cobranzapro_test.loan')::uuid,
      30,
      'cash',
      (current_setting('cobranzapro_test.today')::date - 3 + time '12:00:00')
        at time zone 'America/Lima',
      null,
      'a8000000-0000-0000-0000-0000000000aa'
    )
  $$,
  '22023',
  'Operation id was already used for a different payment',
  'Repeating an operation id with another payment date is rejected'
);

select * from finish();

rollback;
