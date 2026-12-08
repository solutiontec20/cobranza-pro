begin;

-- Collector access hours are open at this instant, so the collector denial below is about the
-- role and not about the schedule.
select set_config(
  'app.test_business_timestamp',
  ('2026-11-16 12:00:00'::timestamp at time zone 'America/Lima')::text,
  true
);
set local timezone to 'America/Lima';
create extension if not exists pgtap with schema extensions;

select plan(41);

insert into auth.users (id, email) values
  ('ad000000-0000-0000-0000-000000000001', 'audit.admin@test.local'),
  ('ad000000-0000-0000-0000-000000000002', 'audit.supervisor@test.local'),
  ('ad000000-0000-0000-0000-000000000003', 'audit.limited-supervisor@test.local'),
  ('ad000000-0000-0000-0000-000000000004', 'audit.collector-a@test.local'),
  ('ad000000-0000-0000-0000-000000000005', 'audit.collector-b@test.local');

insert into public.profiles (id, dni, full_name, role, active) values
  ('ad000000-0000-0000-0000-000000000001', '93710001', 'Audit Admin', 'admin', true),
  ('ad000000-0000-0000-0000-000000000002', '93710002', 'Audit Supervisor', 'supervisor', true),
  ('ad000000-0000-0000-0000-000000000003', '93710003', 'Audit Limited Supervisor', 'supervisor', true),
  ('ad000000-0000-0000-0000-000000000004', '93710004', 'Audit Collector A', 'collector', true),
  ('ad000000-0000-0000-0000-000000000005', '93710005', 'Audit Collector B', 'collector', true);

-- Business rows carry their author exactly as the RPCs write them.
insert into public.customers (id, document_number, full_name, collector_id, created_by, active)
values
  (
    'ad100000-0000-0000-0000-000000000001', '93720001', 'Audit Fixture Client',
    'ad000000-0000-0000-0000-000000000004', 'ad000000-0000-0000-0000-000000000001', true
  ),
  (
    'ad100000-0000-0000-0000-000000000002', '93720002', 'Audit Other Client',
    'ad000000-0000-0000-0000-000000000005', 'ad000000-0000-0000-0000-000000000001', true
  );

-- A client with accents for the normalized name search.
insert into public.customers (id, document_number, full_name, collector_id, created_by, active)
values (
  'ad100000-0000-0000-0000-000000000003', '93720003', 'Núñez Güimac, Ángel José',
  'ad000000-0000-0000-0000-000000000004', 'ad000000-0000-0000-0000-000000000001', true
);

insert into public.loans (
  id, customer_id, principal_amount, interest_rate_percent, total_amount, disbursed_amount,
  installment_count, frequency, started_on, first_due_on, status, created_by
) values
  (
    'ad200000-0000-0000-0000-000000000001', 'ad100000-0000-0000-0000-000000000001',
    100.00, 20.0000, 120.00, 100.00, 3, 'monthly', '2031-02-01', '2031-03-01', 'active',
    'ad000000-0000-0000-0000-000000000004'
  ),
  (
    'ad200000-0000-0000-0000-000000000002', 'ad100000-0000-0000-0000-000000000002',
    100.00, 20.0000, 120.00, 100.00, 1, 'monthly', '2031-02-01', '2031-03-01', 'active',
    'ad000000-0000-0000-0000-000000000005'
  );

insert into public.installments (id, loan_id, installment_number, due_date, scheduled_amount)
values
  ('ad300000-0000-0000-0000-000000000001', 'ad200000-0000-0000-0000-000000000001', 1, '2031-03-01', 40.00),
  ('ad300000-0000-0000-0000-000000000002', 'ad200000-0000-0000-0000-000000000001', 2, '2031-04-01', 40.00),
  ('ad300000-0000-0000-0000-000000000003', 'ad200000-0000-0000-0000-000000000001', 3, '2031-05-01', 40.00),
  ('ad300000-0000-0000-0000-000000000004', 'ad200000-0000-0000-0000-000000000002', 1, '2031-03-01', 120.00);

insert into public.payments (
  id, loan_id, collector_id, amount, payment_method, status, business_date, paid_at, created_by
) values
  ('ad400000-0000-0000-0000-000000000001', 'ad200000-0000-0000-0000-000000000001',
   'ad000000-0000-0000-0000-000000000004', 5.00, 'cash', 'posted', '2031-03-10',
   '2031-03-10 15:00:00+00', 'ad000000-0000-0000-0000-000000000004'),
  ('ad400000-0000-0000-0000-000000000002', 'ad200000-0000-0000-0000-000000000001',
   'ad000000-0000-0000-0000-000000000004', 20.00, 'cash', 'posted', '2031-03-10',
   '2031-03-10 16:00:00+00', 'ad000000-0000-0000-0000-000000000004'),
  ('ad400000-0000-0000-0000-000000000003', 'ad200000-0000-0000-0000-000000000002',
   'ad000000-0000-0000-0000-000000000005', 30.00, 'cash', 'posted', '2031-03-10',
   '2031-03-10 17:00:00+00', 'ad000000-0000-0000-0000-000000000005');

-- Changes recorded with the same audit settings the RPCs use (actor and reason).
select set_config('app.audit_actor_id', 'ad000000-0000-0000-0000-000000000001', true);
select set_config('app.audit_reason', 'Pago duplicado', true);
update public.payments
set
  status = 'voided',
  voided_at = now(),
  voided_by = 'ad000000-0000-0000-0000-000000000001',
  void_reason = 'Pago duplicado'
where id = 'ad400000-0000-0000-0000-000000000002';

select set_config('app.audit_reason', 'Monto mal digitado', true);
update public.loans
set principal_amount = 200.00, total_amount = 240.00, disbursed_amount = 200.00
where id = 'ad200000-0000-0000-0000-000000000001';
update public.installments
set
  superseded_at = now(),
  superseded_by = 'ad000000-0000-0000-0000-000000000001',
  supersession_reason = 'Monto mal digitado'
where loan_id = 'ad200000-0000-0000-0000-000000000001';

select set_config('app.audit_reason', 'Cambio de ruta', true);
update public.customers
set collector_id = 'ad000000-0000-0000-0000-000000000005'
where id = 'ad100000-0000-0000-0000-000000000001';

select set_config('app.audit_actor_id', '', true);
select set_config('app.audit_reason', '', true);

-- Expenses have no audit trigger: the request and the review come from the row itself.
insert into public.cash_expenses (
  id, collector_id, business_date, category, amount, description, status, requested_by
) values (
  'ad500000-0000-0000-0000-000000000001', 'ad000000-0000-0000-0000-000000000004',
  '2031-03-10', 'fuel', 15.00, 'Gasolina', 'pending', 'ad000000-0000-0000-0000-000000000004'
);
update public.cash_expenses
set
  status = 'rejected',
  reviewed_by = 'ad000000-0000-0000-0000-000000000001',
  reviewed_at = now(),
  rejection_reason = 'Sin comprobante'
where id = 'ad500000-0000-0000-0000-000000000001';

-- The system administrator limits a supervisor through the real role-management RPCs.
set local role authenticated;
set local request.jwt.claim.sub = 'ad000000-0000-0000-0000-000000000001';

select lives_ok(
  $$ select set_config('test.audit.limited_role_id',
       public.admin_create_access_role('Audit limited', 'Dashboard only',
         array['dashboard.view'], 'Prueba de auditoría')::text, true) $$,
  'The system administrator creates a role without audit.view'
);
select lives_ok(
  $$ select public.admin_assign_access_role('ad000000-0000-0000-0000-000000000003',
       current_setting('test.audit.limited_role_id')::uuid, 'Prueba de rol') $$,
  'The limited role is assigned to a supervisor'
);

-- What the administrator sees for the client of the reported case.
select is(
  (select count(*)::int
   from public.admin_list_audit_events(current_date - 1, current_date + 1, null, null, '93720001', 200, 0)
   where action = 'payment_registered'),
  2,
  'Every payment registered for the searched client is listed'
);

select is(
  (select actor_name || ' | ' || amount::text
   from public.admin_list_audit_events(current_date - 1, current_date + 1, null, null, '93720001', 200, 0)
   where action = 'payment_registered' and entity_id = 'ad400000-0000-0000-0000-000000000001'),
  'Audit Collector A | 5.00',
  'A registered payment shows who registered it and the amount'
);

select is(
  (select actor_name || ' | ' || reason || ' | ' || amount::text
   from public.admin_list_audit_events(current_date - 1, current_date + 1, null, null, '93720001', 200, 0)
   where action = 'payment_voided'),
  'Audit Admin | Pago duplicado | 20.00',
  'A voided payment shows who voided it, why and the amount'
);

select ok(
  exists (
    select 1
    from public.admin_list_audit_events(current_date - 1, current_date + 1, null, null, '93720001', 200, 0) e
    cross join lateral jsonb_array_elements(e.changes) c
    where e.action = 'payment_voided'
      and c ->> 'field' = 'status' and c ->> 'before' = 'posted' and c ->> 'after' = 'voided'
  )
  and exists (
    select 1
    from public.admin_list_audit_events(current_date - 1, current_date + 1, null, null, '93720001', 200, 0) e
    cross join lateral jsonb_array_elements(e.changes) c
    where e.action = 'payment_voided'
      and c ->> 'field' = 'voided_by' and c ->> 'after' = 'Audit Admin'
  ),
  'A void lists the status change and names the person in voided_by'
);

select is(
  (select e.reason || ' | ' || (c ->> 'before') || ' -> ' || (c ->> 'after')
   from public.admin_list_audit_events(current_date - 1, current_date + 1, null, null, '93720001', 200, 0) e
   cross join lateral jsonb_array_elements(e.changes) c
   where e.action = 'loan_updated' and c ->> 'field' = 'principal_amount'),
  'Monto mal digitado | 100.00 -> 200.00',
  'A loan edit shows the reason and each value before and after'
);

select is(
  (select affected_rows::text || ' | ' || actor_name
   from public.admin_list_audit_events(current_date - 1, current_date + 1, null, null, '93720001', 200, 0)
   where action = 'schedule_updated' and loan_id = 'ad200000-0000-0000-0000-000000000001'),
  '3 | Audit Admin',
  'Replacing a schedule is one event that counts the replaced installments'
);

select is(
  (select (c ->> 'before') || ' -> ' || (c ->> 'after') || ' | ' || e.reason
   from public.admin_list_audit_events(current_date - 1, current_date + 1, null, null, '93720001', 200, 0) e
   cross join lateral jsonb_array_elements(e.changes) c
   where e.action = 'customer_reassigned' and c ->> 'field' = 'collector_id'),
  'Audit Collector A -> Audit Collector B | Cambio de ruta',
  'A reassignment names both collectors and keeps the reason'
);

select is(
  (select e.actor_name || ' | ' || (c ->> 'after') || ' | ' || coalesce(c ->> 'before', 'null')
   from public.admin_list_audit_events(current_date - 1, current_date + 1, null, null, '93720001', 200, 0) e
   cross join lateral jsonb_array_elements(e.changes) c
   where e.action = 'customer_created' and c ->> 'field' = 'full_name'),
  'Audit Admin | Audit Fixture Client | null',
  'A client creation names its author and the values it was created with'
);

-- Creations show the values a record was created with, even after later changes.
select is(
  (select e.amount::text || ' | ' || (c ->> 'after')
   from public.admin_list_audit_events(current_date - 1, current_date + 1, 'loans', null, '93720001', 200, 0) e
   cross join lateral jsonb_array_elements(e.changes) c
   where e.action = 'loan_created' and c ->> 'field' = 'principal_amount'),
  '100.00 | 100.00',
  'A loan creation shows the amount it was created with, not the edited one'
);

select is(
  (select c ->> 'after'
   from public.admin_list_audit_events(current_date - 1, current_date + 1, 'customers', null, '93720001', 200, 0) e
   cross join lateral jsonb_array_elements(e.changes) c
   where e.action = 'customer_created' and c ->> 'field' = 'collector_id'),
  'Audit Collector A',
  'A client creation shows the collector it was created with, not the current one'
);

select ok(
  not exists (
    select 1
    from public.admin_list_audit_events(current_date - 1, current_date + 1, null, null, null, 200, 0) e
    cross join lateral jsonb_array_elements(e.changes) c
    where e.action in ('customer_created', 'loan_created', 'payment_registered', 'user_created', 'role_created')
      and coalesce(c -> 'before', 'null'::jsonb) = 'null'::jsonb
      and coalesce(c -> 'after', 'null'::jsonb) = 'null'::jsonb
  ),
  'A creation lists only the fields that have a value'
);

-- Filters and paging.
select is(
  (select string_agg(distinct customer_document, ',')
   from public.admin_list_audit_events(current_date - 1, current_date + 1, null, null, 'fixture CLIENT', 200, 0)),
  '93720001',
  'The client search matches the name regardless of case'
);

select is(
  (select string_agg(distinct customer_document, ',')
   from public.admin_list_audit_events(current_date - 1, current_date + 1, null, null, 'guimac', 200, 0)),
  '93720003',
  'An accent-free lowercase query finds an accented client name'
);

select is(
  (select string_agg(distinct customer_document, ',')
   from public.admin_list_audit_events(current_date - 1, current_date + 1, null, null, 'jose GUIMAC', 200, 0)),
  '93720003',
  'Client name words match in any order'
);

select is(
  (select string_agg(distinct customer_document, ',')
   from public.admin_list_audit_events(
     current_date - 1, current_date + 1, null, null, '  ángel    guimac  ', 200, 0)),
  '93720003',
  'Extra spaces in the client search are ignored'
);

select is(
  (select count(*)::int
   from public.admin_list_audit_events(current_date - 1, current_date + 1, null, null, '%', 200, 0)),
  0,
  'A typed % is literal and does not list every event'
);

select is(
  (select max(total_count)
   from public.admin_list_audit_events(current_date - 1, current_date + 1, null, null, E' \t\u00a0 ', 1, 0)),
  (select max(total_count)
   from public.admin_list_audit_events(current_date - 1, current_date + 1, null, null, null, 1, 0)),
  'A whitespace-only client search shows every event, like an empty one'
);

select is(
  (select string_agg(distinct customer_document, ',' order by customer_document)
   from public.admin_list_audit_events(current_date - 1, current_date + 1, null, null, '9372000', 200, 0))
  || ' | ' ||
  (select count(*)::text
   from public.admin_list_audit_events(current_date - 1, current_date + 1, null, null, '3720001', 200, 0)),
  '93720001,93720002,93720003 | 0',
  'The DNI search still matches documents that start with the digits, not ones that contain them'
);

select is(
  (select count(*)::int
   from public.admin_list_audit_events(current_date - 1, current_date + 1, null, null, '93720001', 200, 0)
   where customer_id is distinct from 'ad100000-0000-0000-0000-000000000001'),
  0,
  'Searching one client returns no events of other clients'
);

select ok(
  (select count(*) > 0 and bool_and(category = 'payments')
   from public.admin_list_audit_events(current_date - 1, current_date + 1, 'payments', null, '93720001', 200, 0)),
  'The category filter returns only that category'
);

select ok(
  (select count(*) >= 4 and bool_and(actor_id = 'ad000000-0000-0000-0000-000000000004')
   from public.admin_list_audit_events(
     current_date - 1, current_date + 1, null, 'ad000000-0000-0000-0000-000000000004', null, 200, 0)),
  'The user filter returns only what that user did'
);

select is(
  (select count(*)::text || '/' || max(total_count)::text
   from public.admin_list_audit_events(current_date - 1, current_date + 1, null, null, '93720001', 1, 0)),
  '1/' || (
    select count(*)::text
    from public.admin_list_audit_events(current_date - 1, current_date + 1, null, null, '93720001', 200, 0)
  ),
  'A one-row page returns one event and the total of every matching event'
);

-- Cash, users and access events.
select is(
  (select string_agg(
     action || ':' || coalesce(actor_name, 'Sistema') || ':' || coalesce(subject_name, '-') || ':'
       || coalesce(reason, '-'),
     ' | ' order by action)
   from public.admin_list_audit_events(current_date - 1, current_date + 1, 'cash', null, null, 200, 0)
   where entity_id = 'ad500000-0000-0000-0000-000000000001'),
  'expense_rejected:Audit Admin:Audit Collector A:Sin comprobante | expense_requested:Audit Collector A:Audit Collector A:-',
  'An expense shows who requested it and who rejected it, and why'
);

select is(
  (select coalesce(actor_name, 'Sistema') || ' | ' || subject_name
   from public.admin_list_audit_events(current_date - 1, current_date + 1, 'users', null, null, 200, 0)
   where action = 'user_created' and entity_id = 'ad000000-0000-0000-0000-000000000003'),
  'Sistema | Audit Limited Supervisor',
  'A user creation names the user it is about'
);

select is(
  (select actor_name || ' | ' || subject_name || ' | ' || reason
   from public.admin_list_audit_events(
     current_date - 1, current_date + 1, 'access', 'ad000000-0000-0000-0000-000000000001', null, 200, 0)
   where action = 'assignment_changed' and entity_id = 'ad000000-0000-0000-0000-000000000003'),
  'Audit Admin | Audit Limited Supervisor | Prueba de rol',
  'A role assignment shows who changed it, for whom and why'
);

select ok(
  exists (
    select 1
    from public.admin_list_audit_events(
      current_date - 1, current_date + 1, 'access', 'ad000000-0000-0000-0000-000000000001', null, 200, 0)
    where action = 'role_created' and subject_name = 'Audit limited'
  ),
  'A role creation names the role'
);

select ok(
  exists (
    select 1 from public.admin_list_audit_actors()
    where id = 'ad000000-0000-0000-0000-000000000004'
      and full_name = 'Audit Collector A' and role = 'collector' and active
  ),
  'The user filter lists every profile with its role'
);

-- Input validation.
select throws_ok(
  $$ select * from public.admin_list_audit_events(null, current_date) $$,
  '22023', 'Start and end dates are required',
  'Both dates are required'
);
select throws_ok(
  $$ select * from public.admin_list_audit_events(current_date, current_date - 1) $$,
  '22023', 'End date must not precede start date',
  'The end date cannot precede the start date'
);
select throws_ok(
  $$ select * from public.admin_list_audit_events(current_date - 3661, current_date) $$,
  '22023', 'Date range is too large',
  'The range is limited'
);
select throws_ok(
  $$ select * from public.admin_list_audit_events(current_date, current_date, 'loan') $$,
  '22023', 'Unsupported audit category',
  'Only known categories are accepted'
);
select throws_ok(
  $$ select * from public.admin_list_audit_events(current_date, current_date, null, null, null, 0, 0) $$,
  '22023', 'Page size must be between 1 and 200',
  'The page size is bounded'
);
select throws_ok(
  $$ select * from public.admin_list_audit_events(current_date, current_date, null, null, null, 50, -1) $$,
  '22023', 'Page offset must not be negative',
  'The page offset cannot be negative'
);

-- Access control.
select set_config('request.jwt.claims', jsonb_build_object('sub', 'ad000000-0000-0000-0000-000000000002')::text, true);
set local request.jwt.claim.sub = 'ad000000-0000-0000-0000-000000000002';

select ok(
  (select count(*) > 0
   from public.admin_list_audit_events(current_date - 1, current_date + 1, null, null, '93720001', 200, 0)),
  'A supervisor with the default role can read the audit'
);

select set_config('request.jwt.claims', jsonb_build_object('sub', 'ad000000-0000-0000-0000-000000000003',
  'iat', floor(extract(epoch from statement_timestamp()))::bigint + 3600)::text, true);
set local request.jwt.claim.sub = 'ad000000-0000-0000-0000-000000000003';

select throws_ok(
  $$ select * from public.admin_list_audit_events(current_date, current_date) $$,
  '42501', 'Required access permission is missing',
  'A supervisor whose role lacks audit.view cannot read the audit'
);
select throws_ok(
  $$ select * from public.admin_list_audit_actors() $$,
  '42501', 'Required access permission is missing',
  'Nor list the users of the audit filter'
);

select set_config('request.jwt.claims', jsonb_build_object('sub', 'ad000000-0000-0000-0000-000000000004')::text, true);
set local request.jwt.claim.sub = 'ad000000-0000-0000-0000-000000000004';

select throws_ok(
  $$ select * from public.admin_list_audit_events(current_date, current_date) $$,
  '42501', 'Only administrators or supervisors may view the audit log',
  'A collector cannot read the audit'
);

select set_config('request.jwt.claims', '', true);
set local request.jwt.claim.sub = '';

select throws_ok(
  $$ select * from public.admin_list_audit_events(current_date, current_date) $$,
  '42501', 'Authentication required',
  'A request without a session is rejected'
);

select ok(
  not has_function_privilege('anon',
    'public.admin_list_audit_events(date,date,text,uuid,text,integer,integer)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.admin_list_audit_actors()', 'EXECUTE')
  and has_function_privilege('authenticated',
    'public.admin_list_audit_events(date,date,text,uuid,text,integer,integer)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.admin_list_audit_actors()', 'EXECUTE'),
  'Only signed-in clients can call the audit functions'
);

select * from finish();

rollback;
