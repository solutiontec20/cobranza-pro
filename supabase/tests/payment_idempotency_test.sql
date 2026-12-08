begin;

select set_config(
  'app.test_business_timestamp',
  ((current_date + time '12:00:00') at time zone 'America/Lima')::text,
  true
);

create extension if not exists pgtap with schema extensions;

select plan(14);

-- Idempotent payments (odd/tasks/payment-idempotency.md, S2-S5).

insert into auth.users (id, email) values
  ('d1000000-0000-0000-0000-000000000001', 'idem.collector@test.local'),
  ('d1000000-0000-0000-0000-000000000004', 'idem.admin@test.local');

insert into public.profiles (id, dni, full_name, role, active) values
  ('d1000000-0000-0000-0000-000000000001', '96000001', 'Cobrador Idempotente', 'collector', true),
  ('d1000000-0000-0000-0000-000000000004', '96000004', 'Admin Idempotente', 'admin', true);

insert into public.customers (id, document_number, full_name, collector_id, created_by)
values (
  'd1100000-0000-0000-0000-000000000001', '96100001', 'Cliente Idempotente',
  'd1000000-0000-0000-0000-000000000001', 'd1000000-0000-0000-0000-000000000004'
);

insert into public.loans (
  id, customer_id, principal_amount, interest_rate_percent, total_amount, disbursed_amount,
  installment_count, frequency, started_on, first_due_on, status, created_by
)
values (
  'd1200000-0000-0000-0000-000000000001', 'd1100000-0000-0000-0000-000000000001',
  100.00, 20.0000, 120.00, 100.00, 4, 'weekly', current_date, current_date + 7, 'active',
  'd1000000-0000-0000-0000-000000000004'
);

insert into public.installments (loan_id, installment_number, due_date, scheduled_amount)
select 'd1200000-0000-0000-0000-000000000001', n, current_date + 7 * n, 30.00
from generate_series(1, 4) as n;

set local role authenticated;
set local request.jwt.claim.sub = 'd1000000-0000-0000-0000-000000000001';

select set_config(
  'test.idem.first',
  (select payment_id::text from public.register_payment(
    'd1200000-0000-0000-0000-000000000001', 10.00, 'cash', now(), 'Cuota 1',
    'e1000000-0000-0000-0000-00000000000a')),
  true
);

select ok(
  current_setting('test.idem.first') <> '',
  'The first call with an operation id registers the payment'
);

select is(
  (select row(payment_id, allocated_amount, remaining_balance, resulting_loan_status)::text
   from public.register_payment(
     'd1200000-0000-0000-0000-000000000001', 10.00, 'cash', now(), 'Reintento con otra nota',
     'e1000000-0000-0000-0000-00000000000a')),
  row(current_setting('test.idem.first')::uuid, 10.00::numeric(12,2), 110.00::numeric(12,2),
      'active'::public.loan_status)::text,
  'Repeating the operation returns the original payment and the current balance, even with other notes'
);

select throws_ok(
  $$ select * from public.register_payment(
       'd1200000-0000-0000-0000-000000000001', 20.00, 'cash', now(), null,
       'e1000000-0000-0000-0000-00000000000a') $$,
  '22023',
  'Operation id was already used for a different payment',
  'Repeating the operation with another amount is rejected'
);

select throws_ok(
  $$ select * from public.register_payment(
       'd1200000-0000-0000-0000-000000000001', 10.00, 'yape', now(), null,
       'e1000000-0000-0000-0000-00000000000a') $$,
  '22023',
  'Operation id was already used for a different payment',
  'Repeating the operation with another payment method is rejected'
);

set local request.jwt.claim.sub = 'd1000000-0000-0000-0000-000000000004';

select throws_ok(
  $$ select * from public.register_payment(
       'd1200000-0000-0000-0000-000000000001', 10.00, 'cash', now(), null,
       'e1000000-0000-0000-0000-00000000000a') $$,
  '22023',
  'Operation id was already used for a different payment',
  'Another user cannot reuse the operation id'
);

set local request.jwt.claim.sub = 'd1000000-0000-0000-0000-000000000001';

select isnt(
  (select payment_id::text from public.register_payment(
    'd1200000-0000-0000-0000-000000000001', 10.00, 'cash', now(), 'Cuota 2',
    'e1000000-0000-0000-0000-00000000000b')),
  current_setting('test.idem.first'),
  'A new operation id with the same data registers a second payment'
);

select lives_ok(
  $$ select count(*) from (
       select * from public.register_payment('d1200000-0000-0000-0000-000000000001', 10.00, 'cash')
       union all
       select * from public.register_payment('d1200000-0000-0000-0000-000000000001', 10.00, 'cash')
     ) as unkeyed $$,
  'Calls without an operation id keep working'
);

select set_config(
  'test.idem.settling',
  (select payment_id::text from public.register_payment(
    'd1200000-0000-0000-0000-000000000001', 80.00, 'cash', now(), null,
    'e1000000-0000-0000-0000-00000000000c')),
  true
);

select is(
  (select row(payment_id, allocated_amount, remaining_balance, resulting_loan_status)::text
   from public.register_payment(
     'd1200000-0000-0000-0000-000000000001', 80.00, 'cash', now(), null,
     'e1000000-0000-0000-0000-00000000000c')),
  row(current_setting('test.idem.settling')::uuid, 80.00::numeric(12,2), 0.00::numeric(12,2),
      'paid'::public.loan_status)::text,
  'Repeating the payment that settled the loan returns it instead of rejecting a paid loan'
);

reset role;

select is(
  (select array[
     (select count(*) from public.payments where operation_id = 'e1000000-0000-0000-0000-00000000000a'),
     (select count(*) from public.cash_movements where payment_id = current_setting('test.idem.first')::uuid)
   ]),
  array[1::bigint, 1::bigint],
  'The repeated operation left one payment and one cash movement'
);

select is(
  (select array[
     count(*),
     count(*) filter (where operation_id is null)
   ] from public.payments
   where loan_id = 'd1200000-0000-0000-0000-000000000001' and status = 'posted'),
  array[5::bigint, 2::bigint],
  'Only distinct operations created payments: three with an id and two without one'
);

select is(
  (select status::text from public.loans where id = 'd1200000-0000-0000-0000-000000000001'),
  'paid',
  'The loan is paid exactly once'
);

select hasnt_function(
  'public',
  'register_payment',
  array['uuid', 'numeric', 'text', 'timestamp with time zone', 'text'],
  'The previous signature is gone, so API calls cannot hit an ambiguous overload'
);

select has_function(
  'public',
  'register_payment',
  array['uuid', 'numeric', 'text', 'timestamp with time zone', 'text', 'uuid'],
  'register_payment accepts an optional operation id'
);

select ok(
  has_function_privilege('authenticated', 'public.register_payment(uuid,numeric,text,timestamptz,text,uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.register_payment(uuid,numeric,text,timestamptz,text,uuid)', 'EXECUTE')
  and not has_function_privilege('public', 'public.register_payment(uuid,numeric,text,timestamptz,text,uuid)', 'EXECUTE'),
  'Only authenticated callers may register payments'
);

select * from finish();

rollback;
