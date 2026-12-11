begin;

create extension if not exists pgtap with schema extensions;

select plan(54);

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

insert into auth.users (id, email)
values
  ('c5000000-0000-0000-0000-000000000001', 'loan-void.admin@test.local'),
  ('c5000000-0000-0000-0000-000000000002', 'loan-void.supervisor@test.local'),
  ('c5000000-0000-0000-0000-000000000003', 'loan-void.collector@test.local');

insert into public.profiles (id, dni, full_name, role, active)
values
  ('c5000000-0000-0000-0000-000000000001', '86500001', 'Loan Void Administrator', 'admin', true),
  ('c5000000-0000-0000-0000-000000000002', '86500002', 'Loan Void Supervisor', 'supervisor', true),
  ('c5000000-0000-0000-0000-000000000003', '86500003', 'Loan Void Collector', 'collector', true);

insert into public.customers (id, document_number, full_name, collector_id, created_by)
values
  ('c5100000-0000-0000-0000-000000000001', '86510001', 'Cliente Anulacion Directa',
    'c5000000-0000-0000-0000-000000000003', 'c5000000-0000-0000-0000-000000000001'),
  ('c5100000-0000-0000-0000-000000000002', '86520002', 'Cliente Con Pago Vigente',
    'c5000000-0000-0000-0000-000000000003', 'c5000000-0000-0000-0000-000000000001'),
  ('c5100000-0000-0000-0000-000000000003', '86530003', 'Cliente Renovacion Anulada',
    'c5000000-0000-0000-0000-000000000003', 'c5000000-0000-0000-0000-000000000001'),
  ('c5100000-0000-0000-0000-000000000004', '86540004', 'Cliente Solicitud Renovacion',
    'c5000000-0000-0000-0000-000000000003', 'c5000000-0000-0000-0000-000000000001'),
  ('c5100000-0000-0000-0000-000000000005', '86550005', 'Cliente Prestamo Pagado',
    'c5000000-0000-0000-0000-000000000003', 'c5000000-0000-0000-0000-000000000001'),
  ('c5100000-0000-0000-0000-000000000006', '86560066', 'Cliente Refinanciacion Sin Efectivo',
    'c5000000-0000-0000-0000-000000000003', 'c5000000-0000-0000-0000-000000000001');

-- ------------------------------------------------------------
-- 1. Who may void
-- ------------------------------------------------------------

select has_function(
  'public', 'admin_void_loan', array['uuid', 'text'],
  'The direct loan void exists'
);

select ok(
  has_function_privilege('authenticated', 'public.admin_void_loan(uuid,text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.admin_void_loan(uuid,text)', 'EXECUTE'),
  'Only authenticated callers can execute the direct loan void'
);

select ok(
  not has_function_privilege('authenticated', 'private.void_loan(uuid,uuid,text,uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'private.void_loan(uuid,uuid,text,uuid)', 'EXECUTE'),
  'The shared void is not reachable through the API'
);

select ok(
  (
    select p.prosrc ~ 'require_back_office_permission\(''loans\.void''\)'
    from pg_proc p
    where p.oid = 'public.admin_void_loan(uuid,text)'::regprocedure
  )
  and (
    select p.prosrc ~ 'require_back_office_permission\(''correction_requests\.resolve''\)'
      and p.prosrc ~ 'require_back_office_permission\(''loans\.void''\)'
    from pg_proc p
    where p.oid = 'public.resolve_void_loan_request(uuid,text)'::regprocedure
  ),
  'Voiding directly and approving a void request both require loans.void'
);

select ok(
  has_function_privilege('authenticated', 'public.admin_void_loan_preview(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.admin_void_loan_preview(uuid)', 'EXECUTE')
  and (
    select p.prosrc ~ 'require_back_office_permission\(''loans\.void''\)'
    from pg_proc p
    where p.oid = 'public.admin_void_loan_preview(uuid)'::regprocedure
  ),
  'The void preview requires loans.void and an authenticated caller'
);

select results_eq(
  $$
    select r.slug
    from private.access_role_permissions rp
    join private.access_roles r on r.id = rp.role_id
    where rp.permission_code = 'loans.void'
    order by r.slug
  $$,
  $$ values ('system_administrator'::text) $$,
  'Only the system administrator role holds loans.void'
);

-- ------------------------------------------------------------
-- Fixtures, created through the production RPCs
-- ------------------------------------------------------------

set local role authenticated;
set local request.jwt.claim.sub = 'c5000000-0000-0000-0000-000000000001';

select lives_ok(
  $$
    select * from public.admin_create_loan(
      'c5100000-0000-0000-0000-000000000001', 100, 20, 'daily', 6,
      current_setting('cobranzapro_test.today')::date,
      current_setting('cobranzapro_test.today')::date
    )
  $$,
  'Loan to void directly is created'
);

select lives_ok(
  $$
    select * from public.admin_create_loan(
      'c5100000-0000-0000-0000-000000000002', 100, 20, 'daily', 6,
      current_setting('cobranzapro_test.today')::date,
      current_setting('cobranzapro_test.today')::date
    )
  $$,
  'Loan with a posted payment is created'
);

-- Started three days ago, so some of its installments fall due before its renewal.
select lives_ok(
  $$
    select * from public.admin_create_loan(
      'c5100000-0000-0000-0000-000000000003', 100, 20, 'daily', 6,
      current_setting('cobranzapro_test.today')::date - 3,
      current_setting('cobranzapro_test.today')::date - 3
    )
  $$,
  'Loan to renew and then void the renewal is created'
);

select lives_ok(
  $$
    select * from public.admin_create_loan(
      'c5100000-0000-0000-0000-000000000004', 100, 20, 'daily', 6,
      current_setting('cobranzapro_test.today')::date,
      current_setting('cobranzapro_test.today')::date
    )
  $$,
  'Loan whose renewal a collector asks to void is created'
);

select lives_ok(
  $$
    select * from public.admin_create_loan(
      'c5100000-0000-0000-0000-000000000005', 100, 20, 'daily', 6,
      current_setting('cobranzapro_test.today')::date,
      current_setting('cobranzapro_test.today')::date
    )
  $$,
  'Loan to pay off and renew is created'
);

select lives_ok(
  $$
    select * from public.admin_create_loan(
      'c5100000-0000-0000-0000-000000000006', 100, 20, 'daily', 6,
      current_setting('cobranzapro_test.today')::date,
      current_setting('cobranzapro_test.today')::date
    )
  $$,
  'Loan to refinance without new cash is created'
);

reset role;

select set_config('cobranzapro_test.loan_1',
  (select id::text from public.loans where customer_id = 'c5100000-0000-0000-0000-000000000001'), true);
select set_config('cobranzapro_test.loan_2',
  (select id::text from public.loans where customer_id = 'c5100000-0000-0000-0000-000000000002'), true);
select set_config('cobranzapro_test.loan_3',
  (select id::text from public.loans where customer_id = 'c5100000-0000-0000-0000-000000000003'), true);
select set_config('cobranzapro_test.loan_4',
  (select id::text from public.loans where customer_id = 'c5100000-0000-0000-0000-000000000004'), true);
select set_config('cobranzapro_test.loan_5',
  (select id::text from public.loans where customer_id = 'c5100000-0000-0000-0000-000000000005'), true);
select set_config('cobranzapro_test.loan_6',
  (select id::text from public.loans where customer_id = 'c5100000-0000-0000-0000-000000000006'), true);

set local role authenticated;
set local request.jwt.claim.sub = 'c5000000-0000-0000-0000-000000000001';

select lives_ok(
  $$
    select * from public.register_payment(
      current_setting('cobranzapro_test.loan_2')::uuid, 20, 'cash', now(), 'Pago que bloquea la anulacion'
    )
  $$,
  'A posted payment is registered on the second loan'
);

-- Covers every installment already due, so the customer can renew.
select lives_ok(
  $$
    select * from public.register_payment(
      current_setting('cobranzapro_test.loan_3')::uuid, 60, 'cash', now(), 'Pago antes de renovar'
    )
  $$,
  'The loan to renew receives 60 of its 120'
);

select lives_ok(
  $$
    select * from public.renew_loan(
      current_setting('cobranzapro_test.loan_3')::uuid, 200, 20, 'daily', 6,
      current_setting('cobranzapro_test.today')::date
    )
  $$,
  'The loan is renewed: 60 carried, 140 of new cash'
);

select lives_ok(
  $$
    select * from public.renew_loan(
      current_setting('cobranzapro_test.loan_4')::uuid, 200, 20, 'daily', 6,
      current_setting('cobranzapro_test.today')::date
    )
  $$,
  'The fourth loan is renewed: 120 carried, 80 of new cash'
);

select lives_ok(
  $$
    select * from public.register_payment(
      current_setting('cobranzapro_test.loan_5')::uuid, 120, 'cash', now(), 'Pago total'
    )
  $$,
  'The fifth loan is paid off'
);

select lives_ok(
  $$
    select * from public.renew_loan(
      current_setting('cobranzapro_test.loan_5')::uuid, 100, 20, 'daily', 6,
      current_setting('cobranzapro_test.today')::date
    )
  $$,
  'The paid-off loan is renewed with 100 of new cash'
);

select lives_ok(
  $$
    select * from public.renew_loan(
      current_setting('cobranzapro_test.loan_6')::uuid, 120, 20, 'daily', 6,
      current_setting('cobranzapro_test.today')::date
    )
  $$,
  'The sixth loan is refinanced: its 120 carried, no new cash'
);

reset role;

select set_config('cobranzapro_test.renewal_3',
  (select id::text from public.loans
   where previous_loan_id = current_setting('cobranzapro_test.loan_3')::uuid), true);
select set_config('cobranzapro_test.renewal_4',
  (select id::text from public.loans
   where previous_loan_id = current_setting('cobranzapro_test.loan_4')::uuid), true);
select set_config('cobranzapro_test.renewal_5',
  (select id::text from public.loans
   where previous_loan_id = current_setting('cobranzapro_test.loan_5')::uuid), true);
select set_config('cobranzapro_test.renewal_6',
  (select id::text from public.loans
   where previous_loan_id = current_setting('cobranzapro_test.loan_6')::uuid), true);

set local role authenticated;
set local request.jwt.claim.sub = 'c5000000-0000-0000-0000-000000000003';

select lives_ok(
  $$
    select * from public.create_correction_request(
      'edit_loan',
      current_setting('cobranzapro_test.loan_1')::uuid,
      'La cantidad de cuotas es otra'
    )
  $$,
  'The collector asks to edit the first loan'
);

select lives_ok(
  $$
    select * from public.create_correction_request(
      'void_loan',
      current_setting('cobranzapro_test.loan_1')::uuid,
      'El prestamo se registro por error'
    )
  $$,
  'The collector asks to void the first loan'
);

-- ------------------------------------------------------------
-- 2. Denied attempts change nothing
-- ------------------------------------------------------------

set local request.jwt.claim.sub = 'c5000000-0000-0000-0000-000000000002';

select throws_ok(
  $$ select * from public.admin_void_loan(current_setting('cobranzapro_test.loan_1')::uuid, 'Prestamo registrado por error') $$,
  '42501',
  'Required access permission is missing',
  'A supervisor without loans.void cannot void a loan'
);

select throws_ok(
  $$ select * from public.admin_void_loan_preview(current_setting('cobranzapro_test.loan_1')::uuid) $$,
  '42501',
  'Required access permission is missing',
  'A supervisor without loans.void cannot preview a loan void'
);

set local request.jwt.claim.sub = 'c5000000-0000-0000-0000-000000000003';

select throws_ok(
  $$ select * from public.admin_void_loan(current_setting('cobranzapro_test.loan_1')::uuid, 'Prestamo registrado por error') $$,
  '42501',
  'Only back-office users may void loans',
  'A collector cannot void a loan directly'
);

select throws_ok(
  $$ select * from public.admin_void_loan_preview(current_setting('cobranzapro_test.loan_1')::uuid) $$,
  '42501',
  'Only back-office users may void loans',
  'A collector cannot preview a loan void'
);

set local request.jwt.claim.sub = 'c5000000-0000-0000-0000-000000000001';

select throws_ok(
  $$ select * from public.admin_void_loan(current_setting('cobranzapro_test.loan_1')::uuid, '  no ') $$,
  '22023',
  'Void reason must contain between 5 and 1000 characters',
  'The reason is mandatory'
);

select throws_ok(
  $$ select * from public.admin_void_loan(current_setting('cobranzapro_test.loan_2')::uuid, 'Prestamo registrado por error') $$,
  '22023',
  'Loans with posted payments cannot be voided',
  'A loan with posted payments is not voided: its payments go first'
);

-- ------------------------------------------------------------
-- 3. Direct void of a loan
-- ------------------------------------------------------------

select results_eq(
  $$
    select
      reversed_amount,
      cash_collector_name,
      disbursed_on,
      cash_business_date,
      previous_loan_id,
      previous_loan_outstanding,
      pending_request_count
    from public.admin_void_loan_preview(current_setting('cobranzapro_test.loan_1')::uuid)
  $$,
  $$
    values (
      100.00::numeric,
      'Loan Void Collector'::text,
      current_setting('cobranzapro_test.today')::date,
      current_setting('cobranzapro_test.today')::date,
      null::uuid,
      null::numeric,
      2
    )
  $$,
  'The preview shows the cash that returns, to whom, on which day, and the requests it closes'
);

select results_eq(
  $$
    select reversed_amount, reopened_loan_id is null, reopened_loan_status is null, closed_request_count
    from public.admin_void_loan(current_setting('cobranzapro_test.loan_1')::uuid, 'Préstamo registrado por error')
  $$,
  $$ values (100.00::numeric, true, true, 2) $$,
  'The administrator voids the loan: its 100 return and its two pending requests close'
);

reset role;

select results_eq(
  $$
    select status::text, close_reason
    from public.loans
    where id = current_setting('cobranzapro_test.loan_1')::uuid
  $$,
  $$ values ('voided'::text, 'Préstamo registrado por error'::text) $$,
  'The loan is voided, not deleted, with its reason'
);

select is(
  (
    select count(*)
    from public.installments
    where loan_id = current_setting('cobranzapro_test.loan_1')::uuid
      and superseded_at is null
  ),
  0::bigint,
  'Its schedule is superseded'
);

select ok(
  exists (
    select 1
    from public.cash_movements reversal
    join public.cash_movements original on original.id = reversal.reversal_of_id
    where original.loan_id = current_setting('cobranzapro_test.loan_1')::uuid
      and original.movement_type = 'loan_disbursement'
      and reversal.movement_type = 'loan_void'
      and reversal.direction = 'inflow'
      and reversal.amount = original.amount
      and reversal.business_date = original.business_date
  ),
  'The disbursement is reversed on its own cash day'
);

select results_eq(
  $$
    select request_type::text, status::text, handled_by
    from public.correction_requests
    where loan_id = current_setting('cobranzapro_test.loan_1')::uuid
    order by request_type::text
  $$,
  $$
    values
      ('edit_loan'::text, 'rejected'::text, 'c5000000-0000-0000-0000-000000000001'::uuid),
      ('void_loan'::text, 'resolved'::text, 'c5000000-0000-0000-0000-000000000001'::uuid)
  $$,
  'Pending requests of the voided loan are closed by the administrator'
);

select ok(
  exists (
    select 1
    from private.audit_log al
    where al.table_name = 'loans'
      and al.row_id = current_setting('cobranzapro_test.loan_1')::uuid
      and al.actor_user_id = 'c5000000-0000-0000-0000-000000000001'
      and al.reason = 'Préstamo registrado por error'
      and al.old_data ->> 'status' = 'active'
      and al.new_data ->> 'status' = 'voided'
  ),
  'The void is audited with its actor and reason'
);

set local role authenticated;
set local request.jwt.claim.sub = 'c5000000-0000-0000-0000-000000000001';

select throws_ok(
  $$ select * from public.admin_void_loan(current_setting('cobranzapro_test.loan_1')::uuid, 'Prestamo registrado por error') $$,
  '22023',
  'Only active loans may be voided',
  'A voided loan cannot be voided twice'
);

-- ------------------------------------------------------------
-- 4. Voiding a renewal reopens the loan it renewed
-- ------------------------------------------------------------

-- Editing a renewal rewrites disbursed_amount to its principal (200); the ledger keeps the 140
-- that actually left the cash box.
select lives_ok(
  $$
    select * from public.admin_update_loan(
      current_setting('cobranzapro_test.renewal_3')::uuid, 200, 10, 'daily', 6,
      current_setting('cobranzapro_test.today')::date, 'Tasa corregida'
    )
  $$,
  'The renewal is edited before being voided'
);

select results_eq(
  $$
    select
      preview.reversed_amount,
      preview.previous_loan_id,
      preview.previous_loan_outstanding,
      (select l.disbursed_amount from public.loans l where l.id = preview.loan_id)
    from public.admin_void_loan_preview(current_setting('cobranzapro_test.renewal_3')::uuid) preview
  $$,
  $$ values (140.00::numeric, current_setting('cobranzapro_test.loan_3')::uuid, 60.00::numeric, 200.00::numeric) $$,
  'The preview of an edited renewal reads the ledger, not disbursed_amount'
);

select results_eq(
  $$
    select reversed_amount, reopened_loan_id, reopened_loan_status::text
    from public.admin_void_loan(current_setting('cobranzapro_test.renewal_3')::uuid, 'Renovación registrada por error')
  $$,
  $$ values (140.00::numeric, current_setting('cobranzapro_test.loan_3')::uuid, 'active'::text) $$,
  'Voiding a renewal returns only its new cash and reopens the renewed loan'
);

reset role;

select results_eq(
  $$
    select status::text, closed_at is null, close_reason is null
    from public.loans
    where id = current_setting('cobranzapro_test.loan_3')::uuid
  $$,
  $$ values ('active'::text, true, true) $$,
  'The renewed loan is active again'
);

select is(
  (
    select outstanding_amount
    from public.customer_financial_status
    where customer_id = 'c5100000-0000-0000-0000-000000000003'
  ),
  60.00::numeric,
  'The customer still owes the balance the renewal had carried'
);

select ok(
  exists (
    select 1
    from private.audit_log al
    where al.table_name = 'loans'
      and al.row_id = current_setting('cobranzapro_test.loan_3')::uuid
      and al.reason = 'Loan reopened because its renewal was voided: Renovación registrada por error'
      and al.old_data ->> 'status' = 'renewed'
      and al.new_data ->> 'status' = 'active'
  ),
  'The reopening is audited with the reason of the void'
);

set local role authenticated;
set local request.jwt.claim.sub = 'c5000000-0000-0000-0000-000000000001';

select lives_ok(
  $$
    select * from public.renew_loan(
      current_setting('cobranzapro_test.loan_3')::uuid, 150, 20, 'daily', 6,
      current_setting('cobranzapro_test.today')::date
    )
  $$,
  'The reopened loan can be renewed again'
);

reset role;

-- Same rules as the analytics function, with the live successor looked up as a scalar subquery:
-- it fails if a loan had two live renewals.
select set_config(
  'cobranzapro_test.expected_scheduled',
  (
    select coalesce(sum(i.scheduled_amount), 0)::text
    from public.installments i
    join public.loans l on l.id = i.loan_id
    join public.customers c on c.id = l.customer_id
    where c.collector_id = 'c5000000-0000-0000-0000-000000000003'
      and i.superseded_at is null
      and i.due_date between current_setting('cobranzapro_test.today')::date - 5
        and current_setting('cobranzapro_test.today')::date + 30
      and l.status <> 'voided'::public.loan_status
      and (
        l.status <> 'renewed'::public.loan_status
        or i.due_date <= (
          select s.started_on
          from public.loans s
          where s.previous_loan_id = l.id
            and s.status <> 'voided'::public.loan_status
        )
      )
  ),
  true
);

set local role authenticated;
set local request.jwt.claim.sub = 'c5000000-0000-0000-0000-000000000001';

select is(
  (
    select sum(scheduled_amount)
    from public.admin_analytics_series(
      current_setting('cobranzapro_test.today')::date - 5,
      current_setting('cobranzapro_test.today')::date + 30,
      'day',
      'c5000000-0000-0000-0000-000000000003'
    )
  ),
  current_setting('cobranzapro_test.expected_scheduled')::numeric,
  'Por cobrar counts a loan renewed twice once, ignoring its voided renewal'
);

-- ------------------------------------------------------------
-- 5. Voiding the renewal of a paid-off loan leaves it paid
-- ------------------------------------------------------------

select results_eq(
  $$
    select reversed_amount, reopened_loan_status::text
    from public.admin_void_loan(current_setting('cobranzapro_test.renewal_5')::uuid, 'Renovación registrada por error')
  $$,
  $$ values (100.00::numeric, 'paid'::text) $$,
  'Voiding the renewal of a paid-off loan reopens it as paid'
);

reset role;

select results_eq(
  $$
    select
      l.status::text,
      l.close_reason,
      l.closed_at = (
        select max(p.paid_at)
        from public.payments p
        where p.loan_id = l.id
          and p.status = 'posted'::public.payment_status
      )
    from public.loans l
    where l.id = current_setting('cobranzapro_test.loan_5')::uuid
  $$,
  $$ values ('paid'::text, 'paid'::text, true) $$,
  'The paid-off loan keeps the date of its last payment as closing date'
);

-- ------------------------------------------------------------
-- 6. Approving a collector's request needs the same permission
-- ------------------------------------------------------------

set local role authenticated;
set local request.jwt.claim.sub = 'c5000000-0000-0000-0000-000000000003';

select lives_ok(
  $$
    select * from public.create_correction_request(
      'void_loan',
      current_setting('cobranzapro_test.renewal_4')::uuid,
      'La renovacion se registro por error'
    )
  $$,
  'The collector asks to void the renewal'
);

set local request.jwt.claim.sub = 'c5000000-0000-0000-0000-000000000002';

select throws_ok(
  $$
    select * from public.resolve_void_loan_request(
      (select cr.id from public.correction_requests cr
       where cr.loan_id = current_setting('cobranzapro_test.renewal_4')::uuid),
      'Confirmado por el supervisor'
    )
  $$,
  '42501',
  'Required access permission is missing',
  'A supervisor without loans.void cannot approve a void request'
);

set local request.jwt.claim.sub = 'c5000000-0000-0000-0000-000000000001';

select lives_ok(
  $$
    select * from public.resolve_void_loan_request(
      (select cr.id from public.correction_requests cr
       where cr.loan_id = current_setting('cobranzapro_test.renewal_4')::uuid),
      'Confirmado: renovación registrada por error'
    )
  $$,
  'The administrator approves the void request'
);

reset role;

select results_eq(
  $$
    select
      (select status::text from public.loans where id = current_setting('cobranzapro_test.loan_4')::uuid),
      (select status::text from public.loans where id = current_setting('cobranzapro_test.renewal_4')::uuid)
  $$,
  $$ values ('active'::text, 'voided'::text) $$,
  'An approved request also reopens the loan the renewal replaced'
);

select results_eq(
  $$
    select status::text, handled_by, resolution_note
    from public.correction_requests
    where loan_id = current_setting('cobranzapro_test.renewal_4')::uuid
  $$,
  $$
    values (
      'resolved'::text,
      'c5000000-0000-0000-0000-000000000001'::uuid,
      'Confirmado: renovación registrada por error'::text
    )
  $$,
  'The approved request keeps its own resolution note'
);

-- ------------------------------------------------------------
-- 7. A refinancing without new cash returns nothing, even after an edit
-- ------------------------------------------------------------

set local role authenticated;
set local request.jwt.claim.sub = 'c5000000-0000-0000-0000-000000000001';

select lives_ok(
  $$
    select * from public.admin_update_loan(
      current_setting('cobranzapro_test.renewal_6')::uuid, 120, 10, 'daily', 6,
      current_setting('cobranzapro_test.today')::date, 'Tasa corregida'
    )
  $$,
  'The refinancing is edited, which sets its disbursed_amount to the principal'
);

select results_eq(
  $$
    select
      preview.reversed_amount,
      preview.cash_collector_name,
      preview.cash_business_date,
      preview.previous_loan_outstanding,
      (select l.disbursed_amount from public.loans l where l.id = preview.loan_id)
    from public.admin_void_loan_preview(current_setting('cobranzapro_test.renewal_6')::uuid) preview
  $$,
  $$ values (0.00::numeric, null::text, null::date, 120.00::numeric, 120.00::numeric) $$,
  'The preview shows no cash to return for a loan the ledger never paid out'
);

select results_eq(
  $$
    select reversed_amount, reopened_loan_id, reopened_loan_status::text
    from public.admin_void_loan(current_setting('cobranzapro_test.renewal_6')::uuid, 'Refinanciación registrada por error')
  $$,
  $$ values (0.00::numeric, current_setting('cobranzapro_test.loan_6')::uuid, 'active'::text) $$,
  'The edited refinancing can be voided and its previous loan reopens'
);

reset role;

select is(
  (
    select count(*)
    from public.cash_movements
    where loan_id = current_setting('cobranzapro_test.renewal_6')::uuid
  ),
  0::bigint,
  'No cash movement is invented for a loan without disbursement'
);

select * from finish();

rollback;
