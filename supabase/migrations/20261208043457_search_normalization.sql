-- Search normalization for the back-office searches that run on the server
-- (odd/tasks/search-normalization.md, S1, S2 and S4).
--
-- A search now ignores case, accents and extra spaces and finds several words in any order:
--   * text is compared after Unicode NFD, removing combining marks U+0300-U+036F, lowercasing,
--     collapsing whitespace runs into one space and trimming ("Núñez" -> "nunez"). The browser
--     applies the same steps in src/app/core/calculations/text.ts (normalizeSearchText);
--   * a row matches when ONE searched field contains EVERY word of the query, so "juan perez"
--     finds "Pérez Quispe, Juan";
--   * typed characters are literal: % and _ never act as wildcards;
--   * a blank query shows everything, the searched fields stay the same and the DNI rules do not
--     change (clients and loans: the DNI contains the digits; audit: it starts with them).
--
-- The three RPCs are re-created from their current definitions; only the search predicate and the
-- variable it needs change. Signatures, return types, SECURITY DEFINER, search_path, the
-- permission check (still the first statement), the other guards, ordering, pagination and grants
-- stay as they were. The query is normalized once per call and each searched field once per row.
--
-- No extension and no index: every search already scans the filtered rows, and a trigram index
-- would not help multi-word matching in any order. Revisit above ~20,000 customers or ~100 ms per
-- search with a stored normalized column and a pg_trgm GIN index.
--
-- Rollback: re-create admin_list_clients_page from 20261123153531_access_control_rbac.sql,
-- admin_list_loans_page from 20261120205034_fix_admin_list_loans_page_return_type.sql plus its
-- loans.view check (20261123190000_apply_access_permissions.sql) and admin_list_audit_events from
-- 20261208025219_fix_audit_creation_values.sql, then drop the three helpers.

-- Shared helpers. Only the SECURITY DEFINER RPCs below call them, so no API role may execute them.
--
-- normalize_search_text and matches_search_words run once per searched field and row, so they use
-- a SQL-standard body without SET search_path, which lets the planner inline them into the calling
-- query. Names in such a body are resolved when the function is created, so the caller's
-- search_path cannot redirect them. With SET search_path they are not inlined: a 5,000-client
-- search took ~165 ms instead of ~32 ms (PostgreSQL 17.5). The Security Advisor still lists them
-- as "Function Search Path Mutable"; keep them without SET (search_normalization_test.sql checks
-- that they are inlined).

-- Normalized form of a text for searching ("  Núñez   Güimac, ÁNGEL " -> "nunez guimac, angel").
-- Whitespace is the explicit set that JavaScript's \s matches: PostgreSQL's \s depends on the
-- collation provider, and the browser must normalize exactly the same way.
create or replace function private.normalize_search_text(p_value text)
returns text
language sql
immutable
parallel safe
return pg_catalog.btrim(
  pg_catalog.regexp_replace(
    pg_catalog.lower(
      pg_catalog.regexp_replace(pg_catalog.normalize(p_value, 'NFD'), '[\u0300-\u036f]', '', 'g')
    ),
    '[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+',
    ' ',
    'g'
  )
);

-- One LIKE pattern per normalized word of a query ('%word%'), with \, % and _ escaped so every
-- typed character is literal. A null or blank query yields no patterns. Called once per RPC call.
create or replace function private.search_word_patterns(p_query text)
returns text[]
language sql
immutable
parallel safe
set search_path = ''
as $$
  select coalesce(
    array_agg(
      '%' || replace(replace(replace(words.word, '\', '\\'), '%', '\%'), '_', '\_') || '%'
      order by words.ordinal
    ),
    '{}'::text[]
  )
  from unnest(string_to_array(nullif(private.normalize_search_text(p_query), ''), ' '))
    with ordinality as words(word, ordinal);
$$;

-- True when the normalized value contains every word of the query, in any order. A query without
-- words matches every value.
create or replace function private.matches_search_words(p_value text, p_word_patterns text[])
returns boolean
language sql
immutable
parallel safe
return coalesce(private.normalize_search_text(p_value) like all (p_word_patterns), false);

revoke all on function
  private.normalize_search_text(text),
  private.search_word_patterns(text),
  private.matches_search_words(text, text[])
from public, anon, authenticated;

-- Clients: a non-numeric query matches every word in the full name instead of one ILIKE phrase.
-- A digits-only query keeps the DNI predicate.
create or replace function public.admin_list_clients_page(
  p_page_index integer default 0,
  p_page_size integer default 10,
  p_search text default null,
  p_collector_id uuid default null
)
returns table (
  id uuid, document_number text, full_name text, phone text, address text, notes text,
  collector_id uuid, collector_name text, active boolean, created_at timestamptz,
  outstanding_amount numeric, max_overdue_days integer, is_blacklisted boolean, total_count bigint
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_search text := nullif(btrim(coalesce(p_search, '')), '');
  v_search_is_document boolean := coalesce(v_search ~ '^[0-9]+$', false);
  v_search_patterns text[] := private.search_word_patterns(p_search);
begin
  perform private.require_permission('clients.view');
  if p_page_index < 0 then
    raise exception using errcode = '22023', message = 'Page index must be non-negative';
  end if;
  if p_page_size < 1 or p_page_size > 100 then
    raise exception using errcode = '22023', message = 'Page size must be between 1 and 100';
  end if;
  return query
  with filtered_customers as (
    select c.id, c.document_number, c.full_name, c.phone, c.address, c.notes,
      c.collector_id, collector.full_name as collector_name, c.active, c.created_at
    from public.customers c join public.profiles collector on collector.id = c.collector_id
    where (p_collector_id is null or c.collector_id = p_collector_id)
      and (v_search is null or (v_search_is_document and c.document_number ilike '%' || v_search || '%')
        or (not v_search_is_document
          and private.matches_search_words(c.full_name, v_search_patterns)))
  ), customer_count as (
    select count(*)::bigint as total_count from filtered_customers
  ), paged_customers as (
    select filtered_customers.* from filtered_customers
    order by created_at desc, id desc limit p_page_size offset p_page_index * p_page_size
  ), page_loans as (
    select l.id, l.customer_id from public.loans l join paged_customers pc on pc.id = l.customer_id
    where l.status = 'active'
  ), page_installments as (
    select i.id, pl.customer_id, i.due_date, i.scheduled_amount
    from public.installments i join page_loans pl on pl.id = i.loan_id where i.superseded_at is null
  ), allocation_totals as (
    select pi.id as installment_id,
      coalesce(sum(pa.amount) filter (where p.status = 'posted'), 0::numeric)::numeric(12,2) as paid_amount
    from page_installments pi left join public.payment_allocations pa
      on pa.installment_id = pi.id and pa.superseded_at is null
    left join public.payments p on p.id = pa.payment_id group by pi.id
  ), installment_amounts as (
    select pi.customer_id, pi.due_date,
      greatest(pi.scheduled_amount - coalesce(at.paid_amount, 0::numeric), 0::numeric)::numeric(12,2) as outstanding_amount
    from page_installments pi left join allocation_totals at on at.installment_id = pi.id
  ), financial_summary as (
    select ia.customer_id,
      coalesce(sum(ia.outstanding_amount), 0::numeric)::numeric(12,2) as outstanding_amount,
      coalesce(max(case when ia.outstanding_amount > 0
        and ia.due_date < ((now() at time zone 'America/Lima')::date)
        then ((now() at time zone 'America/Lima')::date - ia.due_date) else 0 end), 0)::integer as max_overdue_days
    from installment_amounts ia group by ia.customer_id
  )
  select pc.id, pc.document_number, pc.full_name, pc.phone, pc.address, pc.notes,
    pc.collector_id, pc.collector_name, pc.active, pc.created_at,
    coalesce(fs.outstanding_amount, 0::numeric)::numeric(12,2), coalesce(fs.max_overdue_days, 0)::integer,
    (coalesce(fs.max_overdue_days, 0) > 5), cc.total_count
  from paged_customers pc cross join customer_count cc left join financial_summary fs on fs.customer_id = pc.id
  union all
  select null::uuid, null::text, null::text, null::text, null::text, null::text, null::uuid,
    null::text, null::boolean, null::timestamptz, null::numeric, null::integer, null::boolean, cc.total_count
  from customer_count cc where not exists (select 1 from paged_customers)
  order by 10 desc nulls last, 1 desc nulls last;
end;
$$;

revoke execute on function public.admin_list_clients_page(integer, integer, text, uuid) from public, anon;
grant execute on function public.admin_list_clients_page(integer, integer, text, uuid) to authenticated;

-- Loans: the customer name and the collector name each match every word. The DNI keeps matching
-- when it contains the query, now as literal text (strpos instead of LIKE).
create or replace function public.admin_list_loans_page(
  p_page_index integer default 0,
  p_page_size integer default 10,
  p_search text default null,
  p_status public.loan_status default null,
  p_collector_id uuid default null,
  p_frequency public.loan_frequency default null
)
returns table (
  id uuid,
  customer_id uuid,
  client_name text,
  client_dni text,
  collector_id uuid,
  collector_name text,
  principal_amount numeric,
  interest_rate_percent numeric,
  total_amount numeric,
  installment_amount numeric,
  installment_count integer,
  frequency public.loan_frequency,
  balance numeric,
  status public.loan_status,
  started_on date,
  end_date date,
  created_at timestamptz,
  total_count bigint
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role public.app_role := private.current_app_role();
  v_search text := nullif(
    translate(lower(btrim(coalesce(p_search, ''))), 'áéíóúüñ', 'aeiouun'),
    ''
  );
  v_search_patterns text[] := private.search_word_patterns(p_search);
begin
  perform private.require_back_office_permission('loans.view');
  if v_role is null or v_role not in ('admin'::public.app_role, 'supervisor'::public.app_role) then
    raise exception using
      errcode = '42501',
      message = 'Only administrators or supervisors may list loans';
  end if;

  if p_page_index < 0 then
    raise exception using errcode = '22023', message = 'Page index must be non-negative';
  end if;

  if p_page_size < 1 or p_page_size > 100 then
    raise exception using errcode = '22023', message = 'Page size must be between 1 and 100';
  end if;

  return query
  with filtered_loans as (
    select
      l.id,
      l.customer_id,
      c.full_name as client_name,
      c.document_number as client_dni,
      c.collector_id,
      collector.full_name as collector_name,
      l.principal_amount,
      l.interest_rate_percent,
      l.total_amount,
      l.installment_count,
      l.frequency,
      l.status,
      l.started_on,
      l.created_at
    from public.loans l
    join public.customers c on c.id = l.customer_id
    join public.profiles collector on collector.id = c.collector_id
    where (p_status is null or l.status = p_status)
      and (p_collector_id is null or c.collector_id = p_collector_id)
      and (p_frequency is null or l.frequency = p_frequency)
      and (
        v_search is null
        or private.matches_search_words(c.full_name, v_search_patterns)
        or strpos(c.document_number, v_search) > 0
        or private.matches_search_words(collector.full_name, v_search_patterns)
      )
  ),
  paged_loans as (
    select filtered_loans.*, count(*) over () as total_count
    from filtered_loans
    order by created_at desc, id desc
    limit p_page_size
    offset p_page_index * p_page_size
  ),
  schedule_summary as (
    select
      ib.loan_id,
      max(ib.scheduled_amount) filter (where ib.installment_number = 1) as installment_amount,
      max(ib.due_date) as end_date
    from public.installment_balances ib
    where ib.loan_id in (select paged_loans.id from paged_loans)
    group by ib.loan_id
  ),
  payment_summary as (
    select
      p.loan_id,
      coalesce(sum(p.amount) filter (where p.status = 'posted'), 0::numeric) as paid_amount
    from public.payments p
    where p.loan_id in (select paged_loans.id from paged_loans)
    group by p.loan_id
  )
  select
    pl.id,
    pl.customer_id,
    pl.client_name,
    pl.client_dni,
    pl.collector_id,
    pl.collector_name,
    pl.principal_amount,
    pl.interest_rate_percent,
    pl.total_amount,
    ss.installment_amount,
    pl.installment_count::integer,
    pl.frequency,
    round(greatest(pl.total_amount - coalesce(ps.paid_amount, 0::numeric), 0::numeric), 2),
    pl.status,
    pl.started_on,
    ss.end_date,
    pl.created_at,
    pl.total_count
  from paged_loans pl
  left join schedule_summary ss on ss.loan_id = pl.id
  left join payment_summary ps on ps.loan_id = pl.id
  order by pl.created_at desc, pl.id desc;
end;
$$;

revoke execute on function public.admin_list_loans_page(
  integer,
  integer,
  text,
  public.loan_status,
  uuid,
  public.loan_frequency
) from public, anon;

grant execute on function public.admin_list_loans_page(
  integer,
  integer,
  text,
  public.loan_status,
  uuid,
  public.loan_frequency
) to authenticated;

-- Audit: the client search matches every word in the client name; the DNI keeps matching when it
-- starts with the query.
create or replace function public.admin_list_audit_events(
  p_start date,
  p_end date,
  p_category text default null,
  p_actor_id uuid default null,
  p_customer_search text default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  event_id text,
  occurred_at timestamptz,
  category text,
  action text,
  entity_type text,
  entity_id uuid,
  actor_id uuid,
  actor_name text,
  actor_role public.app_role,
  customer_id uuid,
  customer_name text,
  customer_document text,
  loan_id uuid,
  subject_name text,
  amount numeric(12,2),
  reason text,
  changes jsonb,
  affected_rows integer,
  total_count bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_role public.app_role;
  v_category text := nullif(btrim(p_category), '');
  v_search_patterns text[] := private.search_word_patterns(p_customer_search);
  -- A query without words (blank or only whitespace) shows every event, like an empty one.
  v_search text := case when cardinality(v_search_patterns) > 0 then btrim(p_customer_search) end;
  v_customer_ids uuid[];
  v_from timestamptz;
  v_to timestamptz;
begin
  perform private.require_back_office_permission('audit.view');
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select private.current_app_role() into v_role;
  if v_role is null then
    raise exception 'Active application profile required' using errcode = '42501';
  end if;

  if v_role not in ('admin'::public.app_role, 'supervisor'::public.app_role) then
    raise exception 'Only administrators or supervisors may view the audit log'
      using errcode = '42501';
  end if;

  if p_start is null or p_end is null then
    raise exception 'Start and end dates are required' using errcode = '22023';
  end if;

  if p_end < p_start then
    raise exception 'End date must not precede start date' using errcode = '22023';
  end if;

  if p_end - p_start > 3660 then
    raise exception 'Date range is too large' using errcode = '22023';
  end if;

  if v_category is not null and v_category not in (
    'customers', 'loans', 'payments', 'cash', 'requests', 'users', 'access'
  ) then
    raise exception 'Unsupported audit category' using errcode = '22023';
  end if;

  if p_limit is null or p_limit < 1 or p_limit > 200 then
    raise exception 'Page size must be between 1 and 200' using errcode = '22023';
  end if;

  if p_offset is null or p_offset < 0 then
    raise exception 'Page offset must not be negative' using errcode = '22023';
  end if;

  v_from := p_start::timestamp at time zone 'America/Lima';
  v_to := (p_end + 1)::timestamp at time zone 'America/Lima';

  -- Resolved once so the filter is a plain parameter that reaches every branch below.
  if v_search is not null then
    select coalesce(array_agg(customer.id), array[]::uuid[])
    into v_customer_ids
    from public.customers customer
    where starts_with(customer.document_number, v_search)
      or private.matches_search_words(customer.full_name, v_search_patterns);
  end if;

  return query
  with events as (
    select
      'customers:' || c.id::text || ':created' as event_id,
      c.created_at as occurred_at,
      'customers'::text as category,
      'customer_created'::text as action,
      'customers'::text as entity_type,
      c.id as entity_id,
      c.created_by as actor_id,
      c.id as customer_id,
      null::uuid as loan_id,
      null::text as subject_name,
      null::numeric as amount,
      null::text as reason,
      null::jsonb as old_data,
      jsonb_strip_nulls(coalesce(first_change.old_data, to_jsonb(c)))
        - array['id', 'created_at', 'updated_at', 'created_by'] as new_data,
      1 as affected_rows
    from public.customers c
    left join lateral (
      select a.old_data
      from private.audit_log a
      where a.table_name = 'customers' and a.row_id = c.id and a.action = 'UPDATE'
      order by a.id
      limit 1
    ) first_change on true
    where c.created_at >= v_from and c.created_at < v_to

    union all
    select
      'loans:' || l.id::text || ':created',
      l.created_at,
      'loans',
      case when l.previous_loan_id is null then 'loan_created' else 'loan_renewal_created' end,
      'loans',
      l.id,
      l.created_by,
      l.customer_id,
      l.id,
      null,
      coalesce((first_change.old_data ->> 'principal_amount')::numeric, l.principal_amount),
      null,
      null,
      jsonb_strip_nulls(coalesce(first_change.old_data, to_jsonb(l))) - array[
        'id', 'created_at', 'updated_at', 'created_by', 'customer_id', 'status',
        'closed_at', 'close_reason'
      ],
      1
    from public.loans l
    left join lateral (
      select a.old_data
      from private.audit_log a
      where a.table_name = 'loans' and a.row_id = l.id and a.action = 'UPDATE'
      order by a.id
      limit 1
    ) first_change on true
    where l.created_at >= v_from and l.created_at < v_to

    union all
    select
      'payments:' || p.id::text || ':created',
      p.created_at,
      'payments',
      'payment_registered',
      'payments',
      p.id,
      p.created_by,
      l.customer_id,
      p.loan_id,
      null,
      coalesce((first_change.old_data ->> 'amount')::numeric, p.amount),
      null,
      null,
      jsonb_strip_nulls(coalesce(first_change.old_data, to_jsonb(p))) - array[
        'id', 'created_at', 'updated_at', 'created_by', 'loan_id', 'status',
        'voided_at', 'voided_by', 'void_reason'
      ],
      1
    from public.payments p
    join public.loans l on l.id = p.loan_id
    left join lateral (
      select a.old_data
      from private.audit_log a
      where a.table_name = 'payments' and a.row_id = p.id and a.action = 'UPDATE'
      order by a.id
      limit 1
    ) first_change on true
    where p.created_at >= v_from and p.created_at < v_to

    union all
    select
      'cash_closures:' || cc.id::text || ':created',
      cc.created_at,
      'cash',
      'cash_closure_created',
      'cash_closures',
      cc.id,
      cc.created_by,
      null,
      null,
      collector.full_name,
      coalesce((first_change.old_data ->> 'delivered_amount')::numeric, cc.delivered_amount),
      null,
      null,
      jsonb_strip_nulls(coalesce(first_change.old_data, to_jsonb(cc)))
        - array['id', 'created_at', 'updated_at', 'created_by'],
      1
    from public.cash_closures cc
    left join public.profiles collector on collector.id = cc.collector_id
    left join lateral (
      select a.old_data
      from private.audit_log a
      where a.table_name = 'cash_closures' and a.row_id = cc.id and a.action = 'UPDATE'
      order by a.id
      limit 1
    ) first_change on true
    where cc.created_at >= v_from and cc.created_at < v_to

    union all
    select
      'cash_expenses:' || ce.id::text || ':requested',
      ce.created_at,
      'cash',
      'expense_requested',
      'cash_expenses',
      ce.id,
      ce.requested_by,
      null,
      null,
      collector.full_name,
      ce.amount,
      null,
      null,
      jsonb_strip_nulls(jsonb_build_object(
        'amount', ce.amount,
        'business_date', ce.business_date,
        'category', ce.category,
        'collector_id', ce.collector_id,
        'description', ce.description
      )),
      1
    from public.cash_expenses ce
    left join public.profiles collector on collector.id = ce.collector_id
    where ce.created_at >= v_from and ce.created_at < v_to

    union all
    select
      'cash_expenses:' || ce.id::text || ':reviewed',
      ce.reviewed_at,
      'cash',
      case when ce.status = 'approved' then 'expense_approved' else 'expense_rejected' end,
      'cash_expenses',
      ce.id,
      ce.reviewed_by,
      null,
      null,
      collector.full_name,
      ce.amount,
      ce.rejection_reason,
      null,
      null,
      1
    from public.cash_expenses ce
    left join public.profiles collector on collector.id = ce.collector_id
    where ce.reviewed_at is not null
      and ce.status in ('approved', 'rejected')
      and ce.reviewed_at >= v_from and ce.reviewed_at < v_to

    union all
    select
      'cash_allowance_requests:' || ar.id::text || ':requested',
      ar.created_at,
      'cash',
      'allowance_requested',
      'cash_allowance_requests',
      ar.id,
      ar.requested_by,
      null,
      null,
      collector.full_name,
      ar.amount,
      null,
      null,
      jsonb_strip_nulls(jsonb_build_object(
        'amount', ar.amount,
        'business_date', ar.business_date,
        'collector_id', ar.collector_id,
        'notes', ar.notes
      )),
      1
    from public.cash_allowance_requests ar
    left join public.profiles collector on collector.id = ar.collector_id
    where ar.created_at >= v_from and ar.created_at < v_to

    union all
    select
      'cash_allowance_requests:' || ar.id::text || ':reviewed',
      ar.reviewed_at,
      'cash',
      case when ar.status = 'approved' then 'allowance_approved' else 'allowance_rejected' end,
      'cash_allowance_requests',
      ar.id,
      ar.reviewed_by,
      null,
      null,
      collector.full_name,
      ar.amount,
      ar.rejection_reason,
      null,
      null,
      1
    from public.cash_allowance_requests ar
    left join public.profiles collector on collector.id = ar.collector_id
    where ar.reviewed_at is not null
      and ar.status in ('approved', 'rejected')
      and ar.reviewed_at >= v_from and ar.reviewed_at < v_to

    union all
    select
      'correction_requests:' || cr.id::text || ':created',
      cr.created_at,
      'requests',
      'correction_requested',
      'correction_requests',
      cr.id,
      cr.requested_by,
      l.customer_id,
      cr.loan_id,
      null,
      p.amount,
      cr.reason,
      null,
      jsonb_strip_nulls(jsonb_build_object(
        'request_type', cr.request_type,
        'payment_id', cr.payment_id,
        'proposed_changes', cr.proposed_changes
      )),
      1
    from public.correction_requests cr
    join public.loans l on l.id = cr.loan_id
    left join public.payments p on p.id = cr.payment_id
    where cr.created_at >= v_from and cr.created_at < v_to

    union all
    select
      'audit:' || a.id::text,
      a.created_at,
      case a.table_name
        when 'customers' then 'customers'
        when 'loans' then 'loans'
        when 'payments' then 'payments'
        when 'cash_closures' then 'cash'
        when 'cash_movements' then 'cash'
        when 'correction_requests' then 'requests'
        when 'profiles' then 'users'
        else 'other'
      end,
      case a.table_name
        when 'customers' then case
          when a.old_data -> 'collector_id' is distinct from a.new_data -> 'collector_id'
            then 'customer_reassigned'
          when a.old_data -> 'active' = 'true'::jsonb and a.new_data -> 'active' = 'false'::jsonb
            then 'customer_deactivated'
          when a.old_data -> 'active' = 'false'::jsonb and a.new_data -> 'active' = 'true'::jsonb
            then 'customer_reactivated'
          else 'customer_updated'
        end
        when 'loans' then case
          when a.old_data ->> 'status' is not distinct from a.new_data ->> 'status'
            then 'loan_updated'
          when a.new_data ->> 'status' = 'voided' then 'loan_voided'
          when a.new_data ->> 'status' = 'renewed' then 'loan_renewed'
          when a.new_data ->> 'status' = 'paid' then 'loan_paid'
          when a.new_data ->> 'status' = 'active' then 'loan_reopened'
          else 'loan_updated'
        end
        when 'payments' then case
          when a.old_data ->> 'status' = 'posted' and a.new_data ->> 'status' = 'voided'
            then 'payment_voided'
          else 'payment_updated'
        end
        when 'cash_closures' then case
          when a.old_data ->> 'status' is not distinct from a.new_data ->> 'status'
            then 'cash_closure_updated'
          when a.new_data ->> 'status' = 'submitted' then 'cash_closure_submitted'
          when a.new_data ->> 'status' = 'validated' then 'cash_closure_validated'
          else 'cash_closure_updated'
        end
        when 'cash_movements' then 'cash_movement_updated'
        when 'correction_requests' then case
          when a.old_data ->> 'status' is not distinct from a.new_data ->> 'status'
            then 'correction_updated'
          when a.new_data ->> 'status' = 'resolved' then 'correction_resolved'
          when a.new_data ->> 'status' = 'rejected' then 'correction_rejected'
          else 'correction_updated'
        end
        when 'profiles' then case
          when a.action = 'INSERT' then 'user_created'
          when a.old_data -> 'active' is distinct from a.new_data -> 'active' then
            case when a.new_data -> 'active' = 'true'::jsonb
              then 'user_reactivated' else 'user_deactivated' end
          when a.old_data -> 'role' is distinct from a.new_data -> 'role' then 'user_role_changed'
          when a.new_data -> 'must_change_pin' = 'true'::jsonb
            and a.old_data -> 'must_change_pin' is distinct from 'true'::jsonb
            then 'user_pin_reset'
          when a.old_data -> 'pin_changed_at' is distinct from a.new_data -> 'pin_changed_at'
            then 'user_pin_changed'
          when coalesce((a.new_data ->> 'failed_pin_attempts')::integer, 0)
            > coalesce((a.old_data ->> 'failed_pin_attempts')::integer, 0)
            then 'user_login_failed'
          when a.old_data -> 'failed_pin_attempts' is distinct from a.new_data -> 'failed_pin_attempts'
            or a.old_data -> 'pin_locked_until' is distinct from a.new_data -> 'pin_locked_until'
            then 'user_access_restored'
          else 'user_updated'
        end
        else 'record_updated'
      end,
      a.table_name,
      a.row_id,
      a.actor_user_id,
      case a.table_name
        when 'customers' then a.row_id
        when 'cash_movements'
          then coalesce((a.new_data ->> 'customer_id')::uuid, audit_loan.customer_id)
        else audit_loan.customer_id
      end,
      audit_loan.id,
      case
        when a.table_name = 'profiles' then a.new_data ->> 'full_name'
        when a.table_name in ('cash_closures', 'cash_movements') then audit_collector.full_name
      end,
      case a.table_name
        when 'loans' then (a.new_data ->> 'principal_amount')::numeric
        when 'payments' then (a.new_data ->> 'amount')::numeric
        when 'cash_movements' then (a.new_data ->> 'amount')::numeric
        when 'cash_closures' then (a.new_data ->> 'delivered_amount')::numeric
      end,
      a.reason,
      a.old_data,
      a.new_data,
      1
    from private.audit_log a
    left join public.loans audit_loan on audit_loan.id = case a.table_name
      when 'loans' then a.row_id
      when 'payments' then (a.new_data ->> 'loan_id')::uuid
      when 'correction_requests' then (a.new_data ->> 'loan_id')::uuid
      when 'cash_movements' then (a.new_data ->> 'loan_id')::uuid
    end
    left join public.profiles audit_collector on audit_collector.id = case
      when a.table_name in ('cash_closures', 'cash_movements')
        then (a.new_data ->> 'collector_id')::uuid
    end
    where a.table_name not in ('installments', 'payment_allocations')
      and a.created_at >= v_from and a.created_at < v_to

    union all
    select
      'schedule:' || grouped.first_id::text,
      grouped.changed_at,
      'loans',
      'schedule_updated',
      'installments',
      grouped.loan_ref,
      grouped.actor_ref,
      schedule_loan.customer_id,
      grouped.loan_ref,
      null,
      null,
      grouped.change_reason,
      null,
      null,
      grouped.row_count
    from (
      select
        min(a.id) as first_id,
        a.created_at as changed_at,
        a.actor_user_id as actor_ref,
        (a.new_data ->> 'loan_id')::uuid as loan_ref,
        max(a.reason) as change_reason,
        count(*)::integer as row_count
      from private.audit_log a
      where a.table_name = 'installments'
        and a.created_at >= v_from and a.created_at < v_to
      group by a.created_at, a.actor_user_id, (a.new_data ->> 'loan_id')::uuid
    ) as grouped
    left join public.loans schedule_loan on schedule_loan.id = grouped.loan_ref

    union all
    select
      'allocations:' || grouped.first_id::text,
      grouped.changed_at,
      'payments',
      'allocations_updated',
      'payment_allocations',
      grouped.payment_ref,
      grouped.actor_ref,
      allocation_loan.customer_id,
      allocation_loan.id,
      null,
      allocation_payment.amount,
      grouped.change_reason,
      null,
      null,
      grouped.row_count
    from (
      select
        min(a.id) as first_id,
        a.created_at as changed_at,
        a.actor_user_id as actor_ref,
        (a.new_data ->> 'payment_id')::uuid as payment_ref,
        max(a.reason) as change_reason,
        count(*)::integer as row_count
      from private.audit_log a
      where a.table_name = 'payment_allocations'
        and a.created_at >= v_from and a.created_at < v_to
      group by a.created_at, a.actor_user_id, (a.new_data ->> 'payment_id')::uuid
    ) as grouped
    left join public.payments allocation_payment on allocation_payment.id = grouped.payment_ref
    left join public.loans allocation_loan on allocation_loan.id = allocation_payment.loan_id

    union all
    select
      'access:' || ac.id::text,
      ac.created_at,
      'access',
      ac.action,
      ac.target_type,
      ac.target_id,
      ac.actor_id,
      null,
      null,
      case ac.target_type
        when 'profile_assignment' then target_profile.full_name
        when 'role' then coalesce(ac.after_data ->> 'name', ac.before_data ->> 'name', target_role.name)
      end,
      null,
      ac.reason,
      ac.before_data,
      ac.after_data,
      1
    from private.access_control_audit_log ac
    left join public.profiles target_profile on target_profile.id = ac.target_id
    left join private.access_roles target_role on target_role.id = ac.target_id
    where ac.created_at >= v_from and ac.created_at < v_to
  ),
  page as (
    select
      e.*,
      count(*) over () as matching_events
    from events e
    where (v_category is null or e.category = v_category)
      and (p_actor_id is null or e.actor_id = p_actor_id)
      and (v_search is null or e.customer_id = any(v_customer_ids))
    order by e.occurred_at desc, e.event_id desc
    limit p_limit
    offset p_offset
  )
  select
    page.event_id,
    page.occurred_at,
    page.category,
    page.action,
    page.entity_type,
    page.entity_id,
    page.actor_id,
    actor.full_name,
    actor.role,
    page.customer_id,
    customer.full_name,
    customer.document_number,
    page.loan_id,
    page.subject_name,
    round(page.amount, 2)::numeric(12,2),
    page.reason,
    private.audit_changes(page.old_data, page.new_data),
    page.affected_rows,
    page.matching_events
  from page
  left join public.profiles actor on actor.id = page.actor_id
  left join public.customers customer on customer.id = page.customer_id
  order by page.occurred_at desc, page.event_id desc;
end;
$$;

revoke all on function public.admin_list_audit_events(date, date, text, uuid, text, integer, integer)
  from public, anon;
grant execute on function public.admin_list_audit_events(date, date, text, uuid, text, integer, integer)
  to authenticated;
