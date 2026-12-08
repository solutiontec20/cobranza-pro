-- Read-only audit timeline for the back office (permission audit.view).
--
-- Every event is rebuilt from data the system already keeps, so the history starts with the
-- first record and no write path changes:
--   * creations come from each row's own author column (created_by, requested_by) and show the
--     values the row had before its first audited change, so later edits never rewrite them;
--   * expense and allowance reviews come from reviewed_by / reviewed_at (those tables have no
--     audit trigger, so only their latest review exists);
--   * every other change comes from private.audit_log (before/after, actor and reason);
--   * role, assignment and collector-schedule changes come from private.access_control_audit_log.
-- Installment and allocation rows changed by one operation are grouped into a single event.

create index if not exists payments_created_at_idx
  on public.payments (created_at desc);

-- Profile references inside an audited row are shown with the person's name.
create or replace function private.audit_display_value(p_field text, p_value jsonb)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select case
    when p_value is null or jsonb_typeof(p_value) <> 'string' then p_value
    when p_field in (
      'collector_id', 'created_by', 'requested_by', 'reviewed_by',
      'validated_by', 'voided_by', 'handled_by', 'superseded_by'
    )
    and (p_value #>> '{}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then coalesce(
        (
          select to_jsonb(profile.full_name)
          from public.profiles profile
          where profile.id = (p_value #>> '{}')::uuid
        ),
        p_value
      )
    else p_value
  end;
$$;

-- Field-by-field difference between two row snapshots, where a missing key and a JSON null both
-- mean "no value"; with no old snapshot it lists the values a row was created with.
create or replace function private.audit_changes(p_old jsonb, p_new jsonb)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'field', keys.field,
        'before', private.audit_display_value(keys.field, p_old -> keys.field),
        'after', private.audit_display_value(keys.field, p_new -> keys.field)
      )
      order by keys.field
    ),
    '[]'::jsonb
  )
  from (
    select jsonb_object_keys(coalesce(p_old, '{}'::jsonb)) as field
    union
    select jsonb_object_keys(coalesce(p_new, '{}'::jsonb))
  ) as keys
  where keys.field <> 'updated_at'
    and coalesce(p_old -> keys.field, 'null'::jsonb)
      is distinct from coalesce(p_new -> keys.field, 'null'::jsonb);
$$;

revoke all on function private.audit_display_value(text, jsonb) from public, anon, authenticated;
revoke all on function private.audit_changes(jsonb, jsonb) from public, anon, authenticated;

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
  v_search text := nullif(btrim(p_customer_search), '');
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
      or strpos(lower(customer.full_name), lower(v_search)) > 0;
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

comment on function public.admin_list_audit_events(date, date, text, uuid, text, integer, integer) is
  'Back-office audit timeline (audit.view): who created or changed what, when and why.';

revoke all on function public.admin_list_audit_events(date, date, text, uuid, text, integer, integer)
  from public, anon;
grant execute on function public.admin_list_audit_events(date, date, text, uuid, text, integer, integer)
  to authenticated;

-- Options for the user filter of the audit screen.
create or replace function public.admin_list_audit_actors()
returns table (
  id uuid,
  full_name text,
  role public.app_role,
  active boolean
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

  return query
  select profile.id, profile.full_name, profile.role, profile.active
  from public.profiles profile
  order by profile.full_name, profile.id;
end;
$$;

revoke all on function public.admin_list_audit_actors() from public, anon;
grant execute on function public.admin_list_audit_actors() to authenticated;
