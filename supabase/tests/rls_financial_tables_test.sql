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

insert into auth.users (id, email)
values
  ('a9000000-0000-0000-0000-000000000001', 'rls-financial.collector-a@test.local'),
  ('a9000000-0000-0000-0000-000000000002', 'rls-financial.collector-b@test.local'),
  ('a9000000-0000-0000-0000-000000000003', 'rls-financial.admin@test.local'),
  ('a9000000-0000-0000-0000-000000000004', 'rls-financial.supervisor@test.local');

insert into public.profiles (id, dni, full_name, role, active)
values
  ('a9000000-0000-0000-0000-000000000001', '89100001', 'Rls Collector A', 'collector', true),
  ('a9000000-0000-0000-0000-000000000002', '89100002', 'Rls Collector B', 'collector', true),
  ('a9000000-0000-0000-0000-000000000003', '89100003', 'Rls Administrator', 'admin', true),
  ('a9000000-0000-0000-0000-000000000004', '89100004', 'Rls Supervisor', 'supervisor', true);

-- Each collector creates a customer, a loan of 4 installments and one payment.
set local role authenticated;
set local request.jwt.claim.sub = 'a9000000-0000-0000-0000-000000000001';

select * from public.collector_create_customer_loan(
  '89200001', 'Cliente Rls Alfa', null, 'Calle Alfa 1', null,
  100, 10, 'daily', 4, (now() at time zone 'America/Lima')::date - 3
);

select * from public.register_payment(
  (
    select l.id
    from public.loans l
    join public.customers c on c.id = l.customer_id
    where c.document_number = '89200001'
  ),
  20,
  'cash'
);

set local request.jwt.claim.sub = 'a9000000-0000-0000-0000-000000000002';

select * from public.collector_create_customer_loan(
  '89300002', 'Cliente Rls Beta', null, 'Calle Beta 2', null,
  100, 10, 'daily', 4, (now() at time zone 'America/Lima')::date - 3
);

select * from public.register_payment(
  (
    select l.id
    from public.loans l
    join public.customers c on c.id = l.customer_id
    where c.document_number = '89300002'
  ),
  20,
  'cash'
);

reset role;

select set_config(
  'cobranzapro_test.loan_a',
  (
    select l.id::text
    from public.loans l
    join public.customers c on c.id = l.customer_id
    where c.document_number = '89200001'
  ),
  true
);

select set_config(
  'cobranzapro_test.loan_b',
  (
    select l.id::text
    from public.loans l
    join public.customers c on c.id = l.customer_id
    where c.document_number = '89300002'
  ),
  true
);

select set_config(
  'cobranzapro_test.payment_a',
  (
    select p.id::text
    from public.payments p
    where p.loan_id = current_setting('cobranzapro_test.loan_a')::uuid
  ),
  true
);

select set_config(
  'cobranzapro_test.payment_b',
  (
    select p.id::text
    from public.payments p
    where p.loan_id = current_setting('cobranzapro_test.loan_b')::uuid
  ),
  true
);

-- Rows of each portfolio visible to the current role, per table. The view
-- runs with the caller's privileges so RLS applies; it is rolled back with
-- the test.
create view public.rls_test_visible_financial_rows
with (security_invoker = true)
as
select
  f.owner,
  (select count(*) from public.loans l where l.id = f.loan_id) as loans,
  (select count(*) from public.installments i where i.loan_id = f.loan_id) as installments,
  (select count(*) from public.payments p where p.loan_id = f.loan_id) as payments,
  (select count(*) from public.payment_allocations pa where pa.payment_id = f.payment_id) as allocations
from (
  values
    (
      'a',
      current_setting('cobranzapro_test.loan_a')::uuid,
      current_setting('cobranzapro_test.payment_a')::uuid
    ),
    (
      'b',
      current_setting('cobranzapro_test.loan_b')::uuid,
      current_setting('cobranzapro_test.payment_b')::uuid
    )
) as f(owner, loan_id, payment_id);

grant select on public.rls_test_visible_financial_rows to authenticated;

set local role authenticated;
set local request.jwt.claim.sub = 'a9000000-0000-0000-0000-000000000001';

select results_eq(
  $$ select owner, loans, installments, payments, allocations from public.rls_test_visible_financial_rows order by owner $$,
  $$ values ('a', 1::bigint, 4::bigint, 1::bigint, 1::bigint), ('b', 0::bigint, 0::bigint, 0::bigint, 0::bigint) $$,
  'Collector A sees only the loans, installments, payments and allocations of their portfolio'
);

set local request.jwt.claim.sub = 'a9000000-0000-0000-0000-000000000002';

select results_eq(
  $$ select owner, loans, installments, payments, allocations from public.rls_test_visible_financial_rows order by owner $$,
  $$ values ('a', 0::bigint, 0::bigint, 0::bigint, 0::bigint), ('b', 1::bigint, 4::bigint, 1::bigint, 1::bigint) $$,
  'Collector B cannot read Collector A financial rows'
);

set local request.jwt.claim.sub = 'a9000000-0000-0000-0000-000000000003';

select results_eq(
  $$ select owner, loans, installments, payments, allocations from public.rls_test_visible_financial_rows order by owner $$,
  $$ values ('a', 1::bigint, 4::bigint, 1::bigint, 1::bigint), ('b', 1::bigint, 4::bigint, 1::bigint, 1::bigint) $$,
  'An administrator sees every portfolio'
);

set local request.jwt.claim.sub = 'a9000000-0000-0000-0000-000000000004';

select results_eq(
  $$ select owner, loans, installments, payments, allocations from public.rls_test_visible_financial_rows order by owner $$,
  $$ values ('a', 1::bigint, 4::bigint, 1::bigint, 1::bigint), ('b', 1::bigint, 4::bigint, 1::bigint, 1::bigint) $$,
  'A supervisor sees every portfolio'
);

-- Outside working hours current_app_role() is null for collectors.
select set_config(
  'app.test_business_timestamp',
  (
    (
      (now() at time zone 'America/Lima')::date + time '21:00:00'
    ) at time zone 'America/Lima'
  )::text,
  true
);

set local request.jwt.claim.sub = 'a9000000-0000-0000-0000-000000000001';

select results_eq(
  $$ select owner, loans, installments, payments, allocations from public.rls_test_visible_financial_rows order by owner $$,
  $$ values ('a', 0::bigint, 0::bigint, 0::bigint, 0::bigint), ('b', 0::bigint, 0::bigint, 0::bigint, 0::bigint) $$,
  'A collector outside working hours sees no financial rows'
);

reset role;

select is(
  (
    select count(*)
    from pg_policies
    where schemaname = 'public'
      and qual like '%can_access_%'
  ),
  0::bigint,
  'No public policy calls a per-row can_access helper'
);

select * from finish();

rollback;
