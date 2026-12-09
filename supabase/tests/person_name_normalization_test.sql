begin;

create extension if not exists pgtap with schema extensions;

select plan(16);

-- Rule: every word starts with a capital, particles after the first word stay lowercase,
-- mixed-case words are kept and whitespace collapses (odd/tasks/customer-name-normalization.md, S2).
select is(
  private.normalize_person_name('carlos roque escobar'),
  'Carlos Roque Escobar',
  'Lowercase words get an initial capital'
);

select is(
  private.normalize_person_name('ANGIE LIDA isla gamarra'),
  'Angie Lida Isla Gamarra',
  'Uppercase words keep only their initial capital'
);

select is(
  private.normalize_person_name('Katherine Solorzano De La Cruz'),
  'Katherine Solorzano de la Cruz',
  'de, del, la, las, los and y stay lowercase after the first word'
);

select is(
  private.normalize_person_name('de los rios y del aguila juan'),
  'De los Rios y del Aguila Juan',
  'A particle that opens the name keeps its capital'
);

select is(
  private.normalize_person_name('Ronald McDonald DeLaCruz'),
  'Ronald McDonald DeLaCruz',
  'Mixed-case words that start with a capital are kept as typed'
);

select is(
  private.normalize_person_name('jOSE pEREZ'),
  'Jose Perez',
  'A word that starts in lowercase is rewritten even when it has capitals'
);

select is(
  private.normalize_person_name(E'  rubens \u00a0 reyes\tarakaki  '),
  'Rubens Reyes Arakaki',
  'Repeated, leading and trailing whitespace collapses into single spaces'
);

select is(
  private.normalize_person_name('ÁNGEL ÑIQUE josé-maría'),
  'Ángel Ñique José-María',
  'Accented letters and both parts of a hyphenated name are capitalized'
);

select is(
  private.normalize_person_name('Fernándo bazan'),
  'Fernándo Bazan',
  'Typos and missing accents are not corrected'
);

select is(
  array[private.normalize_person_name(null), private.normalize_person_name('   ')],
  array[null, ''],
  'A missing name stays missing and a blank one stays blank'
);

-- Every write path normalizes the stored name (S3).
insert into auth.users (id, email) values
  ('c7000000-0000-0000-0000-000000000001', 'names.admin@test.local'),
  ('c7000000-0000-0000-0000-000000000002', 'names.collector@test.local'),
  ('c7000000-0000-0000-0000-000000000003', 'names.new-collector@test.local');

insert into public.profiles (id, dni, full_name, role, active) values
  ('c7000000-0000-0000-0000-000000000001', '97100001', 'names admin', 'admin', true),
  ('c7000000-0000-0000-0000-000000000002', '97100002', 'MIGUEL erasmo  nizama', 'collector', true);

select is(
  (select array_agg(full_name order by dni) from public.profiles
   where id in ('c7000000-0000-0000-0000-000000000001', 'c7000000-0000-0000-0000-000000000002')),
  array['Names Admin', 'Miguel Erasmo Nizama'],
  'Inserted profiles store the normalized name'
);

insert into public.customers (id, document_number, full_name, collector_id, created_by, active)
values (
  'c7100000-0000-0000-0000-000000000001', '97200001', 'enrique terrones salazar',
  'c7000000-0000-0000-0000-000000000002', 'c7000000-0000-0000-0000-000000000001', true
);

select is(
  (select full_name from public.customers where id = 'c7100000-0000-0000-0000-000000000001'),
  'Enrique Terrones Salazar',
  'Inserted customers store the normalized name'
);

update public.customers
set full_name = 'ENRIQUE TERRONES   de la puente'
where id = 'c7100000-0000-0000-0000-000000000001';

select is(
  (select full_name from public.customers where id = 'c7100000-0000-0000-0000-000000000001'),
  'Enrique Terrones de la Puente',
  'Renaming a customer stores the normalized name'
);

select set_config(
  'test.names.invalid_before',
  (select coalesce(credentials_invalid_before::text, 'none') from public.profiles
   where id = 'c7000000-0000-0000-0000-000000000002'),
  true
);

update public.profiles
set full_name = 'miguel erasmo nizama cabrera'
where id = 'c7000000-0000-0000-0000-000000000002';

select is(
  (select array[full_name, coalesce(credentials_invalid_before::text, 'none')]
   from public.profiles where id = 'c7000000-0000-0000-0000-000000000002'),
  array['Miguel Erasmo Nizama Cabrera', current_setting('test.names.invalid_before')],
  'Renaming a profile stores the normalized name without invalidating its sessions'
);

set local role authenticated;
set local request.jwt.claim.sub = 'c7000000-0000-0000-0000-000000000001';

select lives_ok(
  $$ select public.admin_create_collector_profile(
       'c7000000-0000-0000-0000-000000000003', '97100003', 'iván chico perez', '987100003') $$,
  'An administrator creates a collector through the RPC'
);

reset role;

select is(
  (select full_name from public.profiles where id = 'c7000000-0000-0000-0000-000000000003'),
  'Iván Chico Perez',
  'Names written through an RPC are normalized too'
);

select * from finish();

rollback;
