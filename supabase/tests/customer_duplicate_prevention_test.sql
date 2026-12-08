begin;

select set_config(
  'app.test_business_timestamp',
  ((current_date + time '12:00:00') at time zone 'America/Lima')::text,
  true
);

create extension if not exists pgtap with schema extensions;

select plan(34);

-- Customer duplicate prevention and contact format (odd/tasks/customer-duplicate-prevention.md).

insert into auth.users (id, email) values
  ('e2000000-0000-0000-0000-000000000001', 'dup.admin@test.local'),
  ('e2000000-0000-0000-0000-000000000002', 'dup.collector-a@test.local'),
  ('e2000000-0000-0000-0000-000000000003', 'dup.collector-b@test.local'),
  ('e2000000-0000-0000-0000-000000000004', 'dup.inactive-supervisor@test.local'),
  ('e2000000-0000-0000-0000-000000000009', 'dup.no-profile@test.local');

insert into public.profiles (id, dni, full_name, role, active) values
  ('e2000000-0000-0000-0000-000000000001', '95000001', 'Admin Duplicados', 'admin', true),
  ('e2000000-0000-0000-0000-000000000002', '95000002', 'Cobrador Dup A', 'collector', true),
  ('e2000000-0000-0000-0000-000000000003', '95000003', 'Cobrador Dup B', 'collector', true),
  ('e2000000-0000-0000-0000-000000000004', '95000004', 'Supervisor Inactivo', 'supervisor', false);

-- Existing customers, written by trusted server code (no app role), legacy data included.
insert into public.customers (id, document_number, full_name, phone, address, collector_id, created_by, active)
values
  ('e2100000-0000-0000-0000-000000000001', '45211011', 'Moises Elias Verastegui Santacruz', '918845314',
   'Jr. Uno 1', 'e2000000-0000-0000-0000-000000000002', 'e2000000-0000-0000-0000-000000000001', true),
  ('e2100000-0000-0000-0000-000000000002', '19256120', 'Wilder Frias Ruiz', '51987654321',
   'Jr. Dos 2', 'e2000000-0000-0000-0000-000000000003', 'e2000000-0000-0000-0000-000000000001', true),
  ('e2100000-0000-0000-0000-000000000003', '76968360', 'Carlos Roque Escobar', null,
   'Jr. Tres 3', 'e2000000-0000-0000-0000-000000000002', 'e2000000-0000-0000-0000-000000000001', false),
  ('e2100000-0000-0000-0000-000000000004', '604201374', 'Cliente Legado', '45544192',
   'Jr. Cuatro 4', 'e2000000-0000-0000-0000-000000000002', 'e2000000-0000-0000-0000-000000000001', true);

-- S3: trusted server writes keep working with legacy data.
select lives_ok(
  $$ insert into public.customers (document_number, full_name, phone, address, collector_id, created_by)
     values ('123456789', 'Copia de Datos', '51912345678', 'Jr. Cinco 5',
             'e2000000-0000-0000-0000-000000000002', 'e2000000-0000-0000-0000-000000000001') $$,
  'Writes without an application user (migrations, data copies) are not validated'
);

set local role authenticated;
set local request.jwt.claim.sub = 'e2000000-0000-0000-0000-000000000001';

-- S3: format of new data.
select throws_ok(
  $$ insert into public.customers (document_number, full_name, address, collector_id, created_by)
     values ('1234567', 'Ana Siete Digitos', 'Jr. A', 'e2000000-0000-0000-0000-000000000002',
             'e2000000-0000-0000-0000-000000000001') $$,
  '22023',
  'Customer document must contain 8 digits',
  'A DNI with fewer than 8 digits is rejected'
);

select throws_ok(
  $$ insert into public.customers (document_number, full_name, address, collector_id, created_by)
     values ('123456780', 'Ana Nueve Digitos', 'Jr. A', 'e2000000-0000-0000-0000-000000000002',
             'e2000000-0000-0000-0000-000000000001') $$,
  '22023',
  'Customer document must contain 8 digits',
  'A DNI with more than 8 digits is rejected'
);

select throws_ok(
  $$ insert into public.customers (document_number, full_name, phone, address, collector_id, created_by)
     values ('70000801', 'Ana Fijo', '812345678', 'Jr. A', 'e2000000-0000-0000-0000-000000000002',
             'e2000000-0000-0000-0000-000000000001') $$,
  '22023',
  'Customer phone must contain 9 digits and start with 9',
  'A phone that does not start with 9 is rejected'
);

select throws_ok(
  $$ insert into public.customers (document_number, full_name, phone, address, collector_id, created_by)
     values ('70000802', 'Ana Prefijo', '51987000111', 'Jr. A', 'e2000000-0000-0000-0000-000000000002',
             'e2000000-0000-0000-0000-000000000001') $$,
  '22023',
  'Customer phone must contain 9 digits and start with 9',
  'A new phone with the 51 prefix is rejected'
);

select lives_ok(
  $$ insert into public.customers (id, document_number, full_name, phone, address, collector_id, created_by)
     values ('e2100000-0000-0000-0000-000000000010', '70000803', 'Ana Sin Celular', '  ', 'Jr. A',
             'e2000000-0000-0000-0000-000000000002', 'e2000000-0000-0000-0000-000000000001') $$,
  'The phone is optional'
);

select lives_ok(
  $$ update public.customers
     set address = 'Jr. Cuatro 44', document_number = '604201374', phone = '45544192'
     where id = 'e2100000-0000-0000-0000-000000000004' $$,
  'Editing other fields of a legacy customer keeps working'
);

select throws_ok(
  $$ update public.customers set phone = '4554419'
     where id = 'e2100000-0000-0000-0000-000000000004' $$,
  '22023',
  'Customer phone must contain 9 digits and start with 9',
  'Changing a phone validates the new value'
);

-- S1: possible duplicates stop the creation until a reason is given.
select throws_ok(
  $$ insert into public.customers (document_number, full_name, address, collector_id, created_by)
     values ('45689523', 'ruiz FRÍAS   wilder', 'Jr. B', 'e2000000-0000-0000-0000-000000000003',
             'e2000000-0000-0000-0000-000000000001') $$,
  '22023',
  'Possible duplicate customer requires a confirmation reason',
  'The same name, ignoring case, accents, spaces and word order, needs a reason'
);

select throws_ok(
  $$ insert into public.customers (document_number, full_name, phone, address, collector_id, created_by)
     values ('45689524', 'Rosa Otra Persona', '987654321', 'Jr. B', 'e2000000-0000-0000-0000-000000000003',
             'e2000000-0000-0000-0000-000000000001') $$,
  '22023',
  'Possible duplicate customer requires a confirmation reason',
  'The same mobile, even when the existing one was saved with 51, needs a reason'
);

select throws_ok(
  $$ insert into public.customers (document_number, full_name, address, collector_id, created_by)
     values ('40211011', 'Luis Distinto Nombre', 'Jr. B', 'e2000000-0000-0000-0000-000000000002',
             'e2000000-0000-0000-0000-000000000001') $$,
  '22023',
  'Possible duplicate customer requires a confirmation reason',
  'A DNI one digit away needs a reason'
);

select throws_ok(
  $$ insert into public.customers (document_number, full_name, address, collector_id, created_by)
     values ('45613287', 'carlos roque escobar', 'Jr. B', 'e2000000-0000-0000-0000-000000000002',
             'e2000000-0000-0000-0000-000000000001') $$,
  '22023',
  'Possible duplicate customer requires a confirmation reason',
  'Inactive customers count as possible duplicates too'
);

select throws_ok(
  $$ insert into public.customers (document_number, full_name, address, collector_id, created_by,
       duplicate_confirmation_reason)
     values ('45689523', 'Wilder Frias Ruiz', 'Jr. B', 'e2000000-0000-0000-0000-000000000003',
             'e2000000-0000-0000-0000-000000000001', ' abc ') $$,
  '22023',
  'Duplicate confirmation reason must contain between 5 and 500 characters',
  'A confirmation reason needs at least 5 characters'
);

select throws_ok(
  $$ insert into public.customers (document_number, full_name, address, collector_id, created_by,
       duplicate_confirmation_reason)
     values ('45689523', 'Wilder Frias Ruiz', 'Jr. B', 'e2000000-0000-0000-0000-000000000003',
             'e2000000-0000-0000-0000-000000000001', E'\n\t\u00a0  \u3000\n') $$,
  '22023',
  'Possible duplicate customer requires a confirmation reason',
  'A reason made only of line breaks, tabs or other spaces counts as missing'
);

select lives_ok(
  $$ insert into public.customers (id, document_number, full_name, phone, address, collector_id, created_by,
       duplicate_confirmation_reason)
     values ('e2100000-0000-0000-0000-000000000011', '45689523', 'Wilder Frías Ruiz', '918000111', 'Jr. B',
             'e2000000-0000-0000-0000-000000000003', 'e2000000-0000-0000-0000-000000000001',
             '  Es su padre, otra persona  ') $$,
  'With a reason the possible duplicate is registered'
);

select lives_ok(
  $$ insert into public.customers (id, document_number, full_name, phone, address, collector_id, created_by,
       duplicate_confirmation_reason)
     values ('e2100000-0000-0000-0000-000000000012', '70112233', 'Ana Torres Vega', '934567812', 'Jr. C',
             'e2000000-0000-0000-0000-000000000002', 'e2000000-0000-0000-0000-000000000001',
             'Motivo sin coincidencias') $$,
  'A customer without matches is registered as before'
);

select throws_ok(
  $$ insert into public.customers (document_number, full_name, address, collector_id, created_by,
       duplicate_confirmation_reason)
     values ('19256120', 'Wilder Frias Ruiz', 'Jr. B', 'e2000000-0000-0000-0000-000000000003',
             'e2000000-0000-0000-0000-000000000001', 'abc') $$,
  '23505',
  null,
  'The exact same DNI keeps failing with the unique constraint, whatever the reason'
);

reset role;

select is(
  (select array_agg(coalesce(duplicate_confirmation_reason, '(none)') order by document_number)
   from public.customers
   where id in ('e2100000-0000-0000-0000-000000000011', 'e2100000-0000-0000-0000-000000000012')),
  array['Es su padre, otra persona', '(none)'],
  'The reason is stored trimmed with the customer, and dropped when there was no match'
);

select is(
  (select phone from public.customers where id = 'e2100000-0000-0000-0000-000000000010'),
  null,
  'A blank phone is stored as missing'
);

-- S1: collectors are checked only against their own portfolio.
set local role authenticated;
set local request.jwt.claim.sub = 'e2000000-0000-0000-0000-000000000003';

select set_config(
  'test.dup.cross_portfolio',
  (select customer_id::text from public.collector_create_customer_loan(
    p_document_number => '31415926', p_full_name => 'Moises Elias Verastegui Santacruz',
    p_phone => '955555555', p_address => 'Av. Cobrador B', p_notes => null, p_principal => 100,
    p_interest_rate => 20, p_frequency => 'daily', p_installment_count => 10,
    p_started_on => current_date)),
  true
);

select ok(
  current_setting('test.dup.cross_portfolio') <> '',
  'A collector is not stopped by a customer of another portfolio'
);

select is(
  (select count(*) from public.find_possible_duplicate_customers(p_phone => '918845314')),
  0::bigint,
  'A collector never sees matches from another portfolio'
);

set local request.jwt.claim.sub = 'e2000000-0000-0000-0000-000000000002';

select throws_ok(
  $$ select * from public.collector_create_customer_loan(
       p_document_number => '27182818', p_full_name => 'Pedro Nuevo Cliente', p_phone => '918845314',
       p_address => 'Av. Cobrador A', p_notes => null, p_principal => 100, p_interest_rate => 20,
       p_frequency => 'daily', p_installment_count => 10, p_started_on => current_date) $$,
  '22023',
  'Possible duplicate customer requires a confirmation reason',
  'A collector is stopped by a match in the own portfolio'
);

select is(
  (select row(customer_id, document_number, same_phone, same_name, similar_document, same_document,
              collector_name, has_active_loan)::text
   from public.find_possible_duplicate_customers(p_phone => '918845314')),
  row('e2100000-0000-0000-0000-000000000001'::uuid, '45211011', true, false, false, false,
      'Cobrador Dup A', false)::text,
  'A collector sees the match from the own portfolio with its reasons'
);

select set_config(
  'test.dup.confirmed_by_collector',
  (select customer_id::text from public.collector_create_customer_loan(
    p_document_number => '27182818', p_full_name => 'Pedro Nuevo Cliente', p_phone => '918845314',
    p_address => 'Av. Cobrador A', p_notes => null, p_principal => 100, p_interest_rate => 20,
    p_frequency => 'daily', p_installment_count => 10, p_started_on => current_date,
    p_duplicate_reason => 'Comparten el celular de la familia')),
  true
);

select ok(
  current_setting('test.dup.confirmed_by_collector') <> '',
  'A collector registers a possible duplicate with a reason'
);

select throws_ok(
  $$ select * from public.collector_create_customer_loan(
       p_document_number => '1234567890', p_full_name => 'Diez Digitos', p_phone => null,
       p_address => 'Av. Cobrador A', p_notes => null, p_principal => 100, p_interest_rate => 20,
       p_frequency => 'daily', p_installment_count => 10, p_started_on => current_date) $$,
  '22023',
  'Customer document must contain 8 digits',
  'The collector RPC no longer accepts documents of 9 to 12 digits'
);

select throws_ok(
  $$ select * from public.admin_list_possible_duplicate_customers() $$,
  '42501',
  'Only administrators or supervisors may review possible duplicate customers',
  'Collectors cannot open the report'
);

-- S2 and S4: lookups and the report for the back office.
set local request.jwt.claim.sub = 'e2000000-0000-0000-0000-000000000001';

select is(
  (select row(customer_id, same_name, same_phone, similar_document, collector_name)::text
   from public.find_possible_duplicate_customers(p_full_name => 'wilder frias ruiz')
   where customer_id = 'e2100000-0000-0000-0000-000000000002'),
  row('e2100000-0000-0000-0000-000000000002'::uuid, true, false, false, 'Cobrador Dup B')::text,
  'An administrator finds matches in every portfolio'
);

select is(
  (select count(*) from public.find_possible_duplicate_customers(p_full_name => 'wilder', p_phone => '91',
     p_document_number => '1925')),
  0::bigint,
  'Partial input that the rules cannot compare finds nothing'
);

select is(
  (select row(same_name, same_phone, similar_document, confirmation_reason)::text
   from public.admin_list_possible_duplicate_customers()
   where customer_id = 'e2100000-0000-0000-0000-000000000011'
     and match_customer_id = 'e2100000-0000-0000-0000-000000000002'),
  row(true, false, false, 'Es su padre, otra persona')::text,
  'The report pairs the newer customer with the older one and shows the confirmation reason'
);

-- Rows created in one transaction share created_at, so the pair may come in either orientation.
select ok(
  exists (
    select 1 from public.admin_list_possible_duplicate_customers() r
    where r.same_name
      and (
        (r.customer_id = current_setting('test.dup.cross_portfolio')::uuid
          and r.match_customer_id = 'e2100000-0000-0000-0000-000000000001'
          and r.has_active_loan
          and r.collector_name = 'Cobrador Dup B'
          and r.match_collector_name = 'Cobrador Dup A')
        or (r.customer_id = 'e2100000-0000-0000-0000-000000000001'
          and r.match_customer_id = current_setting('test.dup.cross_portfolio')::uuid
          and r.match_has_active_loan
          and r.collector_name = 'Cobrador Dup A'
          and r.match_collector_name = 'Cobrador Dup B')
      )
  ),
  'The report shows possible duplicates across portfolios'
);

select ok(
  exists (
    select 1 from public.admin_list_possible_duplicate_customers()
    where customer_id = 'e2100000-0000-0000-0000-000000000003'
      and match_customer_id = 'e2100000-0000-0000-0000-000000000001'
  ) = false
  and exists (
    select 1 from public.admin_list_possible_duplicate_customers()
    where similar_document
      and customer_id = 'e2100000-0000-0000-0000-000000000004'
  ) = false,
  'Customers without any rule in common are not paired'
);

-- Users the row-level policies reject get the policy error, whatever the data: the duplicate check
-- runs before those policies and must not reveal whether a matching customer exists.
set local request.jwt.claim.sub = 'e2000000-0000-0000-0000-000000000009';

select throws_ok(
  $$ insert into public.customers (document_number, full_name, phone, address, collector_id, created_by)
     values ('58000001', 'Nombre Prueba Uno', '918845314', 'Av. Uno',
             'e2000000-0000-0000-0000-000000000002', 'e2000000-0000-0000-0000-000000000002') $$,
  '42501',
  null,
  'A user without a profile cannot learn that the phone belongs to a customer'
);

set local request.jwt.claim.sub = 'e2000000-0000-0000-0000-000000000004';

select throws_ok(
  $$ insert into public.customers (document_number, full_name, address, collector_id, created_by)
     values ('40211012', 'Wilder Frias Ruiz', 'Av. Uno',
             'e2000000-0000-0000-0000-000000000002', 'e2000000-0000-0000-0000-000000000004') $$,
  '42501',
  null,
  'A deactivated back-office user cannot learn that the name belongs to a customer'
);

reset role;

select ok(
  has_function_privilege('authenticated', 'public.find_possible_duplicate_customers(text,text,text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.find_possible_duplicate_customers(text,text,text)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.admin_list_possible_duplicate_customers()', 'EXECUTE')
  and not has_function_privilege('anon', 'public.admin_list_possible_duplicate_customers()', 'EXECUTE')
  and not has_function_privilege('anon',
    'public.collector_create_customer_loan(text,text,text,text,text,numeric,numeric,public.loan_frequency,integer,date,text)',
    'EXECUTE'),
  'Only authenticated users may call the lookup, the report and the collector creation'
);

select * from finish();

rollback;
