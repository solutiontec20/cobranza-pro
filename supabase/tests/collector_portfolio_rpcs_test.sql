begin;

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
  (current_setting('cobranzapro_test.today')::date - 3)::text,
  true
);

select set_config(
  'cobranzapro_test.due_1',
  (
    case
      when extract(
        isodow from current_setting('cobranzapro_test.started_on')::date + 1
      ) = 7
        then current_setting('cobranzapro_test.started_on')::date + 2
      else current_setting('cobranzapro_test.started_on')::date + 1
    end
  )::text,
  true
);

select set_config(
  'cobranzapro_test.due_2',
  (
    case
      when extract(isodow from current_setting('cobranzapro_test.due_1')::date + 1) = 7
        then current_setting('cobranzapro_test.due_1')::date + 2
      else current_setting('cobranzapro_test.due_1')::date + 1
    end
  )::text,
  true
);

select set_config(
  'cobranzapro_test.due_3',
  (
    case
      when extract(isodow from current_setting('cobranzapro_test.due_2')::date + 1) = 7
        then current_setting('cobranzapro_test.due_2')::date + 2
      else current_setting('cobranzapro_test.due_2')::date + 1
    end
  )::text,
  true
);

create extension if not exists pgtap with schema extensions;

select plan(26);

insert into auth.users (id, email)
values
  ('71000000-0000-0000-0000-000000000001', 'collector-a-portfolio@test.local'),
  ('71000000-0000-0000-0000-000000000002', 'collector-b-portfolio@test.local'),
  ('71000000-0000-0000-0000-000000000003', 'inactive-collector-portfolio@test.local'),
  ('71000000-0000-0000-0000-000000000004', 'admin-portfolio@test.local');

insert into public.profiles (id, dni, full_name, role, active)
values
  ('71000000-0000-0000-0000-000000000001', '81000001', 'Collector A', 'collector', true),
  ('71000000-0000-0000-0000-000000000002', '81000002', 'Collector B', 'collector', true),
  ('71000000-0000-0000-0000-000000000003', '81000003', 'Inactive Collector', 'collector', false),
  ('71000000-0000-0000-0000-000000000004', '81000004', 'Administrator', 'admin', true);

insert into public.customers (
  id,
  document_number,
  full_name,
  address,
  collector_id,
  created_by
)
values
  (
    '72000000-0000-0000-0000-000000000001',
    '82000001',
    'Collector A Without Loan',
    'Test address A',
    '71000000-0000-0000-0000-000000000001',
    '71000000-0000-0000-0000-000000000004'
  ),
  (
    '72000000-0000-0000-0000-000000000002',
    '82000002',
    'Collector B Customer',
    'Test address B',
    '71000000-0000-0000-0000-000000000002',
    '71000000-0000-0000-0000-000000000004'
  );

select has_function(
  'public',
  'collector_create_customer_loan',
  array[
    'text', 'text', 'text', 'text', 'text', 'numeric', 'numeric',
    'loan_frequency', 'integer', 'date', 'text'
  ],
  'Collector customer and loan creation RPC exists'
);

select has_function(
  'public',
  'collector_list_portfolio',
  array['date'],
  'Collector portfolio RPC exists'
);

select ok(
  has_function_privilege(
    'authenticated',
    'public.collector_create_customer_loan(text,text,text,text,text,numeric,numeric,public.loan_frequency,integer,date,text)',
    'EXECUTE'
  ),
  'Authenticated callers can execute collector creation'
);

select ok(
  not has_function_privilege(
    'anon',
    'public.collector_create_customer_loan(text,text,text,text,text,numeric,numeric,public.loan_frequency,integer,date,text)',
    'EXECUTE'
  ),
  'Anonymous callers cannot execute collector creation'
);

select ok(
  has_function_privilege(
    'authenticated',
    'public.collector_list_portfolio(date)',
    'EXECUTE'
  ),
  'Authenticated callers can execute collector portfolio'
);

select ok(
  not has_function_privilege(
    'anon',
    'public.collector_list_portfolio(date)',
    'EXECUTE'
  ),
  'Anonymous callers cannot execute collector portfolio'
);

set local role authenticated;
set local request.jwt.claim.sub = '71000000-0000-0000-0000-000000000004';

select throws_ok(
  $$
    select * from public.collector_create_customer_loan(
      '82000033', 'Admin Attempt', null, 'Test address', null,
      100, 10, 'daily', 3, current_setting('cobranzapro_test.started_on')::date
    )
  $$,
  '42501',
  'Only active collectors may create customers and loans',
  'Administrators cannot call the collector creation RPC'
);

set local request.jwt.claim.sub = '71000000-0000-0000-0000-000000000003';

select throws_ok(
  $$
    select * from public.collector_create_customer_loan(
      '82000033', 'Inactive Attempt', null, 'Test address', null,
      100, 10, 'daily', 3, current_setting('cobranzapro_test.started_on')::date
    )
  $$,
  '42501',
  'Only active collectors may create customers and loans',
  'Inactive collectors cannot create customers and loans'
);

set local request.jwt.claim.sub = '71000000-0000-0000-0000-000000000001';

select throws_ok(
  $$
    select * from public.collector_create_customer_loan(
      'invalid', 'Invalid Customer', null, 'Test address', null,
      100, 10, 'daily', 3, current_setting('cobranzapro_test.started_on')::date
    )
  $$,
  '22023',
  'Customer document must contain 8 digits',
  'Invalid input aborts collector onboarding'
);

reset role;

select is(
  (select count(*) from public.customers where full_name = 'Invalid Customer'),
  0::bigint,
  'Failed onboarding leaves no customer behind'
);

set local role authenticated;
set local request.jwt.claim.sub = '71000000-0000-0000-0000-000000000001';

select lives_ok(
  $$
    select * from public.collector_create_customer_loan(
      '82000033', 'Collector A New Customer', '999888777', 'Test address', 'Created in field',
      100, 10, 'daily', 3, current_setting('cobranzapro_test.started_on')::date
    )
  $$,
  'An active collector creates a customer and first loan atomically'
);

reset role;

select results_eq(
  $$
    select collector_id, created_by
    from public.customers
    where document_number = '82000033'
  $$,
  $$ values (
    '71000000-0000-0000-0000-000000000001'::uuid,
    '71000000-0000-0000-0000-000000000001'::uuid
  ) $$,
  'The authenticated collector is assigned as collector and creator'
);

select results_eq(
  $$
    select l.created_by, l.total_amount, l.first_due_on
    from public.loans l
    join public.customers c on c.id = l.customer_id
    where c.document_number = '82000033'
  $$,
  $$ values (
    '71000000-0000-0000-0000-000000000001'::uuid,
    110.00::numeric,
    current_setting('cobranzapro_test.due_1')::date
  ) $$,
  'The loan uses the collector identity and admin-aligned calculation'
);

select results_eq(
  $$
    select i.due_date
    from public.installments i
    join public.loans l on l.id = i.loan_id
    join public.customers c on c.id = l.customer_id
    where c.document_number = '82000033'
    order by i.installment_number
  $$,
  array[
    current_setting('cobranzapro_test.due_1')::date,
    current_setting('cobranzapro_test.due_2')::date,
    current_setting('cobranzapro_test.due_3')::date
  ],
  'Daily schedules start after disbursement and skip Sunday only'
);

select results_eq(
  $$
    select i.scheduled_amount
    from public.installments i
    join public.loans l on l.id = i.loan_id
    join public.customers c on c.id = l.customer_id
    where c.document_number = '82000033'
    order by i.installment_number
  $$,
  array[36.67::numeric, 36.67::numeric, 36.66::numeric],
  'The final installment absorbs the rounding difference'
);

select is(
  (
    select cm.amount
    from public.cash_movements cm
    join public.customers c on c.id = cm.customer_id
    where c.document_number = '82000033'
      and cm.direction = 'outflow'
      and cm.movement_type = 'loan_disbursement'
  ),
  100.00::numeric,
  'Atomic onboarding records the cash outflow'
);

insert into public.payments (
  loan_id,
  collector_id,
  amount,
  payment_method,
  paid_at,
  business_date,
  status,
  created_by
)
select
  l.id,
  c.collector_id,
  10.00,
  'cash',
  (
    (
      current_setting('cobranzapro_test.due_1')::date::text || ' 15:00:00'
    )::timestamp at time zone 'America/Lima'
  ),
  current_setting('cobranzapro_test.due_1')::date,
  'posted',
  c.collector_id
from public.loans l
join public.customers c on c.id = l.customer_id
where c.document_number = '82000033';

set local role authenticated;
set local request.jwt.claim.sub = '71000000-0000-0000-0000-000000000001';

select is(
  (
    select count(*)
    from public.collector_list_portfolio(current_setting('cobranzapro_test.today')::date)
  ),
  2::bigint,
  'Collector A portfolio includes active customers with and without loans'
);

select results_eq(
  $$
    select remaining_balance, today_scheduled_amount, today_outstanding_amount,
      today_collected_amount
    from public.collector_list_portfolio(current_setting('cobranzapro_test.due_1')::date)
    where document_number = '82000033'
  $$,
  $$ values (100.00::numeric, 36.67::numeric, 36.67::numeric, 10.00::numeric) $$,
  'Portfolio derives real balance from posted payments and daily amounts from the requested date'
);

select results_eq(
  $$
    select loan_id, remaining_balance, today_scheduled_amount, today_collected_amount
    from public.collector_list_portfolio(current_setting('cobranzapro_test.due_1')::date)
    where document_number = '82000001'
  $$,
  $$ values (null::uuid, 0.00::numeric, 0.00::numeric, 0.00::numeric) $$,
  'Portfolio returns zero financial values for an active customer without a loan'
);

select ok(
  (
    select overdue_days > 0
    from public.collector_list_portfolio(current_setting('cobranzapro_test.today')::date)
    where document_number = '82000033'
  ),
  'Portfolio exposes overdue days for outstanding past installments'
);

select is(
  (
    select count(*)
    from public.collector_list_portfolio(current_setting('cobranzapro_test.today')::date)
    where document_number = '82000002'
  ),
  0::bigint,
  'Collector A cannot read Collector B portfolio rows'
);

set local request.jwt.claim.sub = '71000000-0000-0000-0000-000000000002';

select results_eq(
  $$
    select document_number
    from public.collector_list_portfolio(current_setting('cobranzapro_test.today')::date)
  $$,
  array['82000002'::text],
  'Collector B receives only their own portfolio'
);

set local request.jwt.claim.sub = '71000000-0000-0000-0000-000000000004';

select throws_ok(
  $$
    select *
    from public.collector_list_portfolio(current_setting('cobranzapro_test.today')::date)
  $$,
  '42501',
  'Only active collectors may list a portfolio',
  'Non-collectors cannot call the collector portfolio RPC'
);

-- The portfolio computes installment balances itself, scoped to the caller's
-- loans. Its figures must stay equal to installment_balances read under RLS.
set local request.jwt.claim.sub = '71000000-0000-0000-0000-000000000001';

select lives_ok(
  $$
    select *
    from public.register_payment(
      (
        select l.id
        from public.loans l
        join public.customers c on c.id = l.customer_id
        where c.document_number = '82000033'
      ),
      20,
      'cash'
    )
  $$,
  'Collector A registers a payment allocated to the oldest installment'
);

-- A second payment is allocated too and then voided: its allocation stays in
-- place and must not count.
select *
from public.register_payment(
  (
    select l.id
    from public.loans l
    join public.customers c on c.id = l.customer_id
    where c.document_number = '82000033'
  ),
  15,
  'cash',
  now(),
  'Voided portfolio payment'
);

set local request.jwt.claim.sub = '71000000-0000-0000-0000-000000000004';

select *
from public.void_payment(
  (select p.id from public.payments p where p.notes = 'Voided portfolio payment'),
  'Pago registrado por error'
);

set local request.jwt.claim.sub = '71000000-0000-0000-0000-000000000001';

select results_eq(
  $$
    select remaining_balance, today_outstanding_amount
    from public.collector_list_portfolio(current_setting('cobranzapro_test.due_1')::date)
    where document_number = '82000033'
  $$,
  $$ values (80.00::numeric, 16.67::numeric) $$,
  'Allocated posted payments lower balances while voided allocations are ignored'
);

select results_eq(
  $$
    select
      customer_id,
      loan_id,
      remaining_balance,
      installment_amount,
      today_scheduled_amount,
      today_outstanding_amount,
      today_collected_amount,
      overdue_days
    from public.collector_list_portfolio(current_setting('cobranzapro_test.due_1')::date)
    order by customer_id
  $$,
  $$
    select
      c.id,
      l.id,
      (
        case
          when l.id is null then 0
          else greatest(
            l.total_amount - coalesce((
              select sum(p.amount)
              from public.payments p
              where p.loan_id = l.id
                and p.status = 'posted'
            ), 0),
            0
          )
        end
      )::numeric(12,2),
      coalesce((
        select min(ib.scheduled_amount)
        from public.installment_balances ib
        where ib.loan_id = l.id
          and ib.installment_number = 1
      ), 0)::numeric(12,2),
      coalesce((
        select sum(ib.scheduled_amount)
        from public.installment_balances ib
        where ib.loan_id = l.id
          and ib.due_date = current_setting('cobranzapro_test.due_1')::date
      ), 0)::numeric(12,2),
      coalesce((
        select sum(ib.outstanding_amount)
        from public.installment_balances ib
        where ib.loan_id = l.id
          and ib.due_date = current_setting('cobranzapro_test.due_1')::date
      ), 0)::numeric(12,2),
      coalesce((
        select sum(p.amount)
        from public.payments p
        where p.loan_id = l.id
          and p.status = 'posted'
          and p.business_date = current_setting('cobranzapro_test.due_1')::date
      ), 0)::numeric(12,2),
      coalesce((
        select max(ib.overdue_days)
        from public.installment_balances ib
        where ib.loan_id = l.id
      ), 0)::integer
    from public.customers c
    left join public.loans l
      on l.customer_id = c.id
      and l.status = 'active'
    where c.collector_id = '71000000-0000-0000-0000-000000000001'
      and c.active
    order by c.id
  $$,
  'Portfolio figures match installment_balances for every customer of the caller'
);

select * from finish();

rollback;
