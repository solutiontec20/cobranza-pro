-- Customer duplicate prevention and contact format
-- (odd/tasks/customer-duplicate-prevention.md, S1-S4).
--
-- Contact format (S3). For every write made by an application user:
--   * the DNI must have exactly 8 digits (Peru only, no other document types);
--   * the phone is optional; when present it is a mobile with 9 digits that starts with 9.
-- Both are checked when a customer is created and when that field changes, so historical rows
-- (a 9-digit DNI, phones saved with the 51 prefix) never block an unrelated edit.
--
-- Possible duplicates (S1). Creating a customer stops when another customer has:
--   * the same name: the same words ignoring case, accents, extra spaces and word order, with at
--     least two words (the same normalization as the searches);
--   * the same mobile: the same 9 digits, also when the existing one was saved with 51;
--   * a DNI one digit away: same length and exactly one different position.
-- Inactive customers count too. The creation goes through when it carries a confirmation reason
-- (5 to 500 characters), stored in customers.duplicate_confirmation_reason next to created_by and
-- created_at; Auditoría shows it among the values of "Cliente registrado". An exact DNI keeps
-- failing with the unique constraint as before. Only the creation is checked.
--
-- Collectors are compared only with their own portfolio, so the check never reveals customers of
-- another collector (AGENTS.md: "Collector A must never be able to access Collector B's
-- portfolio"); the report below shows the cases across portfolios to the back office.
-- Back-office users the row-level policies reject (no profile, deactivated, revoked session,
-- pending PIN change) are not checked at all, so they always get the policy error and learn
-- nothing about existing customers. Any active collector is checked against the own portfolio,
-- even outside working hours or with a pending PIN change, because collector_create_customer_loan
-- does not enforce those rules (it never did); at most such a collector learns about the own
-- portfolio.
--
-- Trusted server code is not checked: writes without an authenticated user (auth.uid() is null),
-- such as migrations and the service role, keep loading data as it is (the DEV-to-PROD copy tool
-- runs with session_replication_role = replica, so no trigger fires there). Collectors are
-- recognized from their active profile, because collector_create_customer_loan does not call
-- private.current_app_role().
--
-- find_possible_duplicate_customers feeds the "¿Es este cliente?" warning of both forms (S2) and
-- admin_list_possible_duplicate_customers is the back-office report (S4). Both use the same rules
-- through private.possible_duplicate_customers and the same key functions.
--
-- collector_create_customer_loan gains p_duplicate_reason. A new parameter would create an
-- overload that PostgREST cannot choose from, so the old signature is dropped and the function is
-- created again from its current definition (20261022114539_collector_portfolio_rpcs.sql). The
-- only other changes are the DNI and phone rules, which now match the table.
--
-- Rollback: drop both triggers and their functions, the two RPCs and the private helpers,
-- re-create the 10-argument collector_create_customer_loan from 20261022114539 with the same
-- grants, then drop the column and its constraint.

alter table public.customers
  add column if not exists duplicate_confirmation_reason text;

alter table public.customers
  drop constraint if exists customers_duplicate_confirmation_reason_length;

alter table public.customers
  add constraint customers_duplicate_confirmation_reason_length
  check (
    duplicate_confirmation_reason is null
    or char_length(duplicate_confirmation_reason) between 5 and 500
  );

comment on column public.customers.duplicate_confirmation_reason is
  'Why the customer was registered although another customer looked like the same person.';

-- ------------------------------------------------------------
-- Matching rules
-- ------------------------------------------------------------

-- Words of a name in alphabetical order, normalized like the searches; null below two words.
create or replace function private.customer_name_key(p_full_name text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case when count(*) >= 2 then string_agg(words.word, ' ' order by words.word) end
  from unnest(
    string_to_array(nullif(private.normalize_search_text(p_full_name), ''), ' ')
  ) as words(word);
$$;

-- The 9 digits of a Peruvian mobile, with or without the 51 prefix; null for anything else.
create or replace function private.customer_phone_key(p_phone text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case when phone.digits ~ '^(51)?9[0-9]{8}$' then right(phone.digits, 9) end
  from (select regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g') as digits) as phone;
$$;

-- True when both documents have the same length and differ in exactly one position.
create or replace function private.document_numbers_one_digit_apart(p_left text, p_right text)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select coalesce(
    length(p_left) = length(p_right)
      and (
        select count(*)
        from generate_series(1, length(p_left)) as digits(digit_position)
        where substr(p_left, digits.digit_position, 1) <> substr(p_right, digits.digit_position, 1)
      ) = 1,
    false
  );
$$;

-- Customers that may be the candidate person. p_collector_id limits the search to one portfolio.
create or replace function private.possible_duplicate_customers(
  p_document_number text,
  p_full_name text,
  p_phone text,
  p_collector_id uuid
)
returns table (
  customer_id uuid,
  same_document boolean,
  same_name boolean,
  same_phone boolean,
  similar_document boolean
)
language sql
stable
set search_path = ''
as $$
  with candidate as (
    select
      nullif(btrim(p_document_number), '') as document_number,
      private.customer_name_key(p_full_name) as name_key,
      private.customer_phone_key(p_phone) as phone_key
  ),
  compared as (
    select
      c.id,
      coalesce(c.document_number = k.document_number, false) as same_document,
      coalesce(private.customer_name_key(c.full_name) = k.name_key, false) as same_name,
      coalesce(private.customer_phone_key(c.phone) = k.phone_key, false) as same_phone,
      private.document_numbers_one_digit_apart(c.document_number, k.document_number)
        as similar_document
    from public.customers c
    cross join candidate k
    where p_collector_id is null or c.collector_id = p_collector_id
  )
  select compared.id, compared.same_document, compared.same_name, compared.same_phone,
    compared.similar_document
  from compared
  where compared.same_document or compared.same_name or compared.same_phone
    or compared.similar_document;
$$;

revoke all on function
  private.customer_name_key(text),
  private.customer_phone_key(text),
  private.document_numbers_one_digit_apart(text, text),
  private.possible_duplicate_customers(text, text, text, uuid)
from public, anon, authenticated;

-- ------------------------------------------------------------
-- Contact format (S3)
-- ------------------------------------------------------------

create or replace function private.enforce_customer_contact_format()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Trusted server code (migrations, data copies) loads historical values as they are.
  if auth.uid() is null then
    return new;
  end if;

  if tg_op = 'INSERT' or new.document_number is distinct from old.document_number then
    new.document_number := btrim(new.document_number);

    if new.document_number is null or new.document_number !~ '^[0-9]{8}$' then
      raise exception 'Customer document must contain 8 digits'
        using errcode = '22023';
    end if;
  end if;

  if tg_op = 'INSERT' or new.phone is distinct from old.phone then
    new.phone := nullif(btrim(new.phone), '');

    if new.phone is not null and new.phone !~ '^9[0-9]{8}$' then
      raise exception 'Customer phone must contain 9 digits and start with 9'
        using errcode = '22023';
    end if;
  end if;

  return new;
end;
$$;

-- ------------------------------------------------------------
-- Possible duplicates at creation (S1)
-- ------------------------------------------------------------

create or replace function private.flag_customer_possible_duplicates()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_role public.app_role;
  v_scope uuid;
begin
  -- Trusted server code (migrations, data copies) loads historical rows as they are.
  if v_actor is null then
    return new;
  end if;

  -- BEFORE triggers run before the row-level policies, so only users those policies accept are
  -- checked: an error for anyone else (no profile, deactivated, revoked session) would reveal
  -- whether a matching customer exists. Collectors are recognized from their active profile,
  -- because collector_create_customer_loan does not call private.current_app_role(); such a
  -- collector can only ever learn about the own portfolio.
  v_role := private.current_app_role();

  if v_role in ('admin'::public.app_role, 'supervisor'::public.app_role) then
    v_scope := null;
  elsif exists (
    select 1
    from public.profiles p
    where p.id = v_actor
      and p.role = 'collector'::public.app_role
      and p.active
  ) then
    v_scope := v_actor;
  else
    return new;
  end if;

  -- Same whitespace set as private.normalize_search_text, so a blank reason never counts.
  new.duplicate_confirmation_reason := nullif(
    regexp_replace(
      new.duplicate_confirmation_reason,
      '^[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+|[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$',
      '',
      'g'
    ),
    ''
  );

  -- The unique DNI constraint keeps reporting an exact match the way it always did.
  if exists (
    select 1 from public.customers c where c.document_number = btrim(new.document_number)
  ) then
    new.duplicate_confirmation_reason := null;
    return new;
  end if;

  if not exists (
    select 1
    from private.possible_duplicate_customers(
      new.document_number,
      new.full_name,
      new.phone,
      v_scope
    )
  ) then
    new.duplicate_confirmation_reason := null;
    return new;
  end if;

  if new.duplicate_confirmation_reason is null then
    raise exception 'Possible duplicate customer requires a confirmation reason'
      using errcode = '22023';
  end if;

  if char_length(new.duplicate_confirmation_reason) not between 5 and 500 then
    raise exception 'Duplicate confirmation reason must contain between 5 and 500 characters'
      using errcode = '22023';
  end if;

  return new;
end;
$$;

revoke all on function
  private.enforce_customer_contact_format(),
  private.flag_customer_possible_duplicates()
from public, anon, authenticated;

-- BEFORE triggers run in name order: permissions, then format, then duplicates, then the name.
drop trigger if exists customers_enforce_contact_format on public.customers;
create trigger customers_enforce_contact_format
before insert or update of document_number, phone on public.customers
for each row execute function private.enforce_customer_contact_format();

drop trigger if exists customers_flag_possible_duplicates on public.customers;
create trigger customers_flag_possible_duplicates
before insert on public.customers
for each row execute function private.flag_customer_possible_duplicates();

-- ------------------------------------------------------------
-- "¿Es este cliente?" lookup for both forms (S2)
-- ------------------------------------------------------------

create or replace function public.find_possible_duplicate_customers(
  p_document_number text default null,
  p_full_name text default null,
  p_phone text default null
)
returns table (
  customer_id uuid,
  document_number text,
  full_name text,
  phone text,
  collector_name text,
  active boolean,
  has_active_loan boolean,
  same_document boolean,
  same_name boolean,
  same_phone boolean,
  similar_document boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_actor uuid := auth.uid();
  v_role public.app_role;
begin
  perform private.require_back_office_permission('clients.create');

  if v_actor is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select private.current_app_role() into v_role;

  if v_role is null then
    raise exception 'Active application profile required' using errcode = '42501';
  end if;

  return query
  select
    c.id,
    c.document_number,
    c.full_name,
    c.phone,
    collector.full_name,
    c.active,
    exists (
      select 1
      from public.loans l
      where l.customer_id = c.id
        and l.status = 'active'::public.loan_status
    ),
    m.same_document,
    m.same_name,
    m.same_phone,
    m.similar_document
  from private.possible_duplicate_customers(
    p_document_number,
    p_full_name,
    p_phone,
    case when v_role = 'collector'::public.app_role then v_actor end
  ) m
  join public.customers c on c.id = m.customer_id
  join public.profiles collector on collector.id = c.collector_id
  order by m.same_document desc, c.active desc, c.full_name, c.id
  limit 10;
end;
$$;

revoke all on function public.find_possible_duplicate_customers(text, text, text)
  from public, anon, service_role;
grant execute on function public.find_possible_duplicate_customers(text, text, text)
  to authenticated;

-- ------------------------------------------------------------
-- "Posibles duplicados" report (S4)
-- ------------------------------------------------------------

-- One row per pair: customer_* is the newer customer and match_* the older one.
create or replace function public.admin_list_possible_duplicate_customers()
returns table (
  customer_id uuid,
  document_number text,
  full_name text,
  phone text,
  collector_name text,
  active boolean,
  has_active_loan boolean,
  created_at timestamptz,
  confirmation_reason text,
  match_customer_id uuid,
  match_document_number text,
  match_full_name text,
  match_phone text,
  match_collector_name text,
  match_active boolean,
  match_has_active_loan boolean,
  match_created_at timestamptz,
  same_name boolean,
  same_phone boolean,
  similar_document boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_role public.app_role;
begin
  perform private.require_back_office_permission('clients.view');

  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select private.current_app_role() into v_role;

  if v_role is null then
    raise exception 'Active application profile required' using errcode = '42501';
  end if;

  if v_role not in ('admin'::public.app_role, 'supervisor'::public.app_role) then
    raise exception 'Only administrators or supervisors may review possible duplicate customers'
      using errcode = '42501';
  end if;

  return query
  with keyed as (
    select
      c.id,
      c.document_number,
      c.full_name,
      c.phone,
      c.active,
      c.created_at,
      c.duplicate_confirmation_reason,
      collector.full_name as collector_name,
      private.customer_name_key(c.full_name) as name_key,
      private.customer_phone_key(c.phone) as phone_key,
      exists (
        select 1
        from public.loans l
        where l.customer_id = c.id
          and l.status = 'active'::public.loan_status
      ) as has_active_loan
    from public.customers c
    join public.profiles collector on collector.id = c.collector_id
  ),
  -- Two documents one digit apart share the mask that hides that digit.
  document_masks as (
    select
      k.id,
      digits.digit_position,
      overlay(k.document_number placing '_' from digits.digit_position for 1) as mask
    from keyed k
    cross join generate_series(1, length(k.document_number)) as digits(digit_position)
  ),
  matches as (
    select a.id as left_id, b.id as right_id, 'name'::text as rule
    from keyed a
    join keyed b on b.name_key = a.name_key and b.id <> a.id

    union all

    select a.id, b.id, 'phone'::text
    from keyed a
    join keyed b on b.phone_key = a.phone_key and b.id <> a.id

    union all

    select a.id, b.id, 'document'::text
    from document_masks a
    join document_masks b
      on b.digit_position = a.digit_position
      and b.mask = a.mask
      and b.id <> a.id
  ),
  pairs as (
    select
      m.left_id as newer_id,
      m.right_id as older_id,
      bool_or(m.rule = 'name') as same_name,
      bool_or(m.rule = 'phone') as same_phone,
      bool_or(m.rule = 'document') as similar_document
    from matches m
    join keyed newer on newer.id = m.left_id
    join keyed older on older.id = m.right_id
    where (newer.created_at, newer.id) > (older.created_at, older.id)
    group by m.left_id, m.right_id
  )
  select
    newer.id,
    newer.document_number,
    newer.full_name,
    newer.phone,
    newer.collector_name,
    newer.active,
    newer.has_active_loan,
    newer.created_at,
    newer.duplicate_confirmation_reason,
    older.id,
    older.document_number,
    older.full_name,
    older.phone,
    older.collector_name,
    older.active,
    older.has_active_loan,
    older.created_at,
    p.same_name,
    p.same_phone,
    p.similar_document
  from pairs p
  join keyed newer on newer.id = p.newer_id
  join keyed older on older.id = p.older_id
  order by newer.created_at desc, newer.id, older.created_at desc, older.id;
end;
$$;

revoke all on function public.admin_list_possible_duplicate_customers()
  from public, anon, service_role;
grant execute on function public.admin_list_possible_duplicate_customers()
  to authenticated;

-- ------------------------------------------------------------
-- Collector onboarding with the confirmation reason
-- ------------------------------------------------------------

drop function if exists public.collector_create_customer_loan(
  text, text, text, text, text, numeric, numeric, public.loan_frequency, integer, date
);

create function public.collector_create_customer_loan(
  p_document_number text,
  p_full_name text,
  p_phone text,
  p_address text,
  p_notes text,
  p_principal numeric,
  p_interest_rate numeric,
  p_frequency public.loan_frequency,
  p_installment_count integer,
  p_started_on date,
  p_duplicate_reason text default null
)
returns table (
  customer_id uuid,
  loan_id uuid,
  total_amount numeric,
  base_installment_amount numeric,
  last_installment_amount numeric,
  first_due_on date
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_customer_id uuid;
  v_loan_id uuid;
  v_total numeric(12,2);
  v_base_installment numeric(12,2);
  v_installment_amount numeric(12,2);
  v_first_due_on date;
  v_due_date date;
begin
  if v_actor is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  perform 1
  from public.profiles p
  where p.id = v_actor
    and p.role = 'collector'::public.app_role
    and p.active = true
  for share;

  if not found then
    raise exception 'Only active collectors may create customers and loans'
      using errcode = '42501';
  end if;

  if p_document_number is null
    or btrim(p_document_number) !~ '^[0-9]{8}$'
  then
    raise exception 'Customer document must contain 8 digits'
      using errcode = '22023';
  end if;

  if p_full_name is null
    or nullif(btrim(p_full_name), '') is null
    or char_length(btrim(p_full_name)) > 160
  then
    raise exception 'Invalid customer name' using errcode = '22023';
  end if;

  if p_phone is not null
    and nullif(btrim(p_phone), '') is not null
    and btrim(p_phone) !~ '^9[0-9]{8}$'
  then
    raise exception 'Customer phone must contain 9 digits and start with 9'
      using errcode = '22023';
  end if;

  if p_address is null or nullif(btrim(p_address), '') is null then
    raise exception 'Customer address is required' using errcode = '22023';
  end if;

  if p_notes is not null and char_length(btrim(p_notes)) > 500 then
    raise exception 'Customer notes may contain at most 500 characters'
      using errcode = '22023';
  end if;

  if p_principal is null or p_principal <= 0 then
    raise exception 'Principal must be greater than zero' using errcode = '22023';
  end if;

  if p_principal <> round(p_principal, 2) then
    raise exception 'Principal may contain at most two decimals'
      using errcode = '22023';
  end if;

  if p_interest_rate is null or p_interest_rate < 0 then
    raise exception 'Interest rate cannot be negative' using errcode = '22023';
  end if;

  if p_interest_rate <> round(p_interest_rate, 4) then
    raise exception 'Interest rate may contain at most four decimals'
      using errcode = '22023';
  end if;

  if p_frequency is null then
    raise exception 'Loan frequency is required' using errcode = '22023';
  end if;

  if p_installment_count is null
    or p_installment_count <= 0
    or p_installment_count > 32767
  then
    raise exception 'Invalid installment count' using errcode = '22023';
  end if;

  if p_started_on is null then
    raise exception 'Loan start date is required' using errcode = '22023';
  end if;

  v_first_due_on := p_started_on;

  if p_frequency = 'daily'::public.loan_frequency then
    while extract(isodow from v_first_due_on) = 7 loop
      v_first_due_on := v_first_due_on + 1;
    end loop;
  end if;

  v_total := round(
    p_principal + (p_principal * p_interest_rate / 100),
    2
  )::numeric(12,2);
  v_base_installment := round(v_total / p_installment_count, 2)::numeric(12,2);
  v_installment_amount := (
    v_total - (v_base_installment * (p_installment_count - 1))
  )::numeric(12,2);

  if v_base_installment <= 0 or v_installment_amount <= 0 then
    raise exception 'Installment amounts must be greater than zero'
      using errcode = '22023';
  end if;

  insert into public.customers (
    document_number,
    full_name,
    phone,
    address,
    notes,
    collector_id,
    active,
    created_by,
    duplicate_confirmation_reason
  )
  values (
    btrim(p_document_number),
    btrim(p_full_name),
    nullif(btrim(p_phone), ''),
    btrim(p_address),
    nullif(btrim(p_notes), ''),
    v_actor,
    true,
    v_actor,
    nullif(btrim(p_duplicate_reason), '')
  )
  returning public.customers.id into v_customer_id;

  insert into public.loans (
    customer_id,
    principal_amount,
    interest_rate_percent,
    total_amount,
    disbursed_amount,
    installment_count,
    frequency,
    started_on,
    first_due_on,
    status,
    created_by
  )
  values (
    v_customer_id,
    p_principal::numeric(12,2),
    p_interest_rate::numeric(7,4),
    v_total,
    p_principal::numeric(12,2),
    p_installment_count::smallint,
    p_frequency,
    p_started_on,
    v_first_due_on,
    'active'::public.loan_status,
    v_actor
  )
  returning public.loans.id into v_loan_id;

  v_due_date := v_first_due_on;

  for v_installment_number in 1..p_installment_count loop
    if v_installment_number = p_installment_count then
      v_installment_amount := (
        v_total - (v_base_installment * (p_installment_count - 1))
      )::numeric(12,2);
    else
      v_installment_amount := v_base_installment;
    end if;

    insert into public.installments (
      loan_id,
      installment_number,
      due_date,
      scheduled_amount
    )
    values (
      v_loan_id,
      v_installment_number::smallint,
      v_due_date,
      v_installment_amount
    );

    if p_frequency = 'daily'::public.loan_frequency then
      v_due_date := v_due_date + 1;
      while extract(isodow from v_due_date) = 7 loop
        v_due_date := v_due_date + 1;
      end loop;
    elsif p_frequency = 'weekly'::public.loan_frequency then
      v_due_date := v_due_date + 7;
    elsif p_frequency = 'monthly'::public.loan_frequency then
      v_due_date := (
        v_first_due_on + make_interval(months => v_installment_number)
      )::date;
    end if;
  end loop;

  insert into public.cash_movements (
    collector_id,
    customer_id,
    loan_id,
    direction,
    movement_type,
    amount,
    occurred_at,
    business_date,
    notes,
    created_by
  )
  values (
    v_actor,
    v_customer_id,
    v_loan_id,
    'outflow'::public.cash_direction,
    'loan_disbursement',
    p_principal::numeric(12,2),
    now(),
    (now() at time zone 'America/Lima')::date,
    'Desembolso de préstamo',
    v_actor
  );

  return query
  select
    v_customer_id,
    v_loan_id,
    v_total,
    v_base_installment,
    v_installment_amount,
    v_first_due_on;
end;
$function$;

revoke all on function public.collector_create_customer_loan(
  text, text, text, text, text, numeric, numeric, public.loan_frequency, integer, date, text
) from public, anon, service_role;
grant execute on function public.collector_create_customer_loan(
  text, text, text, text, text, numeric, numeric, public.loan_frequency, integer, date, text
) to authenticated;
