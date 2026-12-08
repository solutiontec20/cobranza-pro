import { TestBed } from '@angular/core/testing';
import { AuditEventQuery } from '../models/audit.model';
import { SUPABASE } from '../supabase/supabase-client';
import { SupabaseAuditRepository } from './supabase-audit.repository';

const query: AuditEventQuery = {
  start: '2026-12-01',
  end: '2026-12-07',
  category: null,
  actorId: null,
  customerSearch: null,
  limit: 50,
  offset: 0,
};

const paymentVoidedRow = {
  event_id: 'audit_log:42',
  occurred_at: '2026-12-07T14:05:00.123456+00:00',
  category: 'payments',
  action: 'payment_voided',
  entity_type: 'payments',
  entity_id: 'payment-1',
  actor_id: 'admin-1',
  actor_name: 'Rosa Díaz',
  actor_role: 'admin',
  customer_id: 'customer-1',
  customer_name: 'Ana Torres',
  customer_document: '12345678',
  loan_id: 'loan-1',
  subject_name: null,
  amount: '5.00',
  reason: 'Pago duplicado',
  changes: [{ field: 'status', before: 'posted', after: 'voided' }],
  affected_rows: 1,
  total_count: 120,
};

describe('SupabaseAuditRepository', () => {
  const rpc = vi.fn();
  let repository: SupabaseAuditRepository;

  beforeEach(() => {
    vi.clearAllMocks();
    TestBed.configureTestingModule({
      providers: [SupabaseAuditRepository, { provide: SUPABASE, useValue: { rpc } }],
    });
    repository = TestBed.inject(SupabaseAuditRepository);
  });

  it('asks for one page with every filter and maps each column of the event', async () => {
    rpc.mockResolvedValueOnce({ data: [paymentVoidedRow], error: null });

    const page = await repository.listEvents({
      ...query,
      category: 'payments',
      actorId: 'admin-1',
      customerSearch: '12345678',
      offset: 50,
    });

    expect(rpc).toHaveBeenCalledExactlyOnceWith('admin_list_audit_events', {
      p_start: '2026-12-01',
      p_end: '2026-12-07',
      p_category: 'payments',
      p_actor_id: 'admin-1',
      p_customer_search: '12345678',
      p_limit: 50,
      p_offset: 50,
    });
    expect(page).toEqual({
      total: 120,
      events: [
        {
          id: 'audit_log:42',
          occurredAt: '2026-12-07T14:05:00.123456+00:00',
          category: 'payments',
          action: 'payment_voided',
          entityType: 'payments',
          entityId: 'payment-1',
          actorId: 'admin-1',
          actorName: 'Rosa Díaz',
          actorRole: 'admin',
          customerId: 'customer-1',
          customerName: 'Ana Torres',
          customerDocument: '12345678',
          loanId: 'loan-1',
          subjectName: null,
          amount: 5,
          reason: 'Pago duplicado',
          changes: [{ field: 'status', before: 'posted', after: 'voided' }],
          affectedRows: 1,
        },
      ],
    });
  });

  it('does not send the filters that are not set', async () => {
    rpc.mockResolvedValueOnce({ data: [], error: null });

    await repository.listEvents(query);

    const [, args] = rpc.mock.calls[0];
    expect(JSON.parse(JSON.stringify(args))).toEqual({
      p_start: '2026-12-01',
      p_end: '2026-12-07',
      p_limit: 50,
      p_offset: 0,
    });
  });

  it('maps a system event defensively: nulls, invalid changes and unknown values', async () => {
    rpc.mockResolvedValueOnce({
      data: [
        {
          ...paymentVoidedRow,
          category: 'future_table',
          actor_id: null,
          actor_name: null,
          actor_role: 'auditor',
          customer_id: null,
          customer_name: null,
          customer_document: null,
          loan_id: null,
          subject_name: 'Marco Ruiz',
          amount: null,
          reason: null,
          changes: [{ field: 'notes', before: null }, 'broken', { before: 1, after: 2 }],
          affected_rows: null,
        },
        { ...paymentVoidedRow, event_id: 'audit_log:43', changes: null },
      ],
      error: null,
    });

    const { events } = await repository.listEvents(query);

    expect(events[0]).toMatchObject({
      category: 'other',
      actorId: null,
      actorName: null,
      actorRole: null,
      customerId: null,
      customerName: null,
      customerDocument: null,
      loanId: null,
      subjectName: 'Marco Ruiz',
      amount: null,
      reason: null,
      changes: [{ field: 'notes', before: null, after: null }],
      affectedRows: 1,
    });
    expect(events[1].changes).toEqual([]);
  });

  it('reports no events and a zero total for an empty page', async () => {
    rpc.mockResolvedValueOnce({ data: [], error: null });
    await expect(repository.listEvents(query)).resolves.toEqual({ events: [], total: 0 });

    rpc.mockResolvedValueOnce({ data: null, error: null });
    await expect(repository.listEvents(query)).resolves.toEqual({ events: [], total: 0 });
  });

  it('lists every user for the user filter', async () => {
    rpc.mockResolvedValueOnce({
      data: [
        { id: 'admin-1', full_name: 'Rosa Díaz', role: 'admin', active: true },
        { id: 'collector-1', full_name: 'Marco Ruiz', role: 'collector', active: false },
      ],
      error: null,
    });

    await expect(repository.listActors()).resolves.toEqual([
      { id: 'admin-1', fullName: 'Rosa Díaz', role: 'admin', active: true },
      { id: 'collector-1', fullName: 'Marco Ruiz', role: 'collector', active: false },
    ]);
    expect(rpc).toHaveBeenCalledExactlyOnceWith('admin_list_audit_actors');
  });

  it('forwards the AbortSignal to both requests', async () => {
    const abortSignal = new AbortController().signal;
    const abortEvents = vi.fn().mockResolvedValue({ data: [], error: null });
    const abortActors = vi.fn().mockResolvedValue({ data: [], error: null });
    rpc
      .mockReturnValueOnce({ abortSignal: abortEvents })
      .mockReturnValueOnce({ abortSignal: abortActors });

    await repository.listEvents(query, abortSignal);
    await repository.listActors(abortSignal);

    expect(abortEvents).toHaveBeenCalledWith(abortSignal);
    expect(abortActors).toHaveBeenCalledWith(abortSignal);
  });

  it.each([
    [
      'Required access permission is missing',
      'AUTH_UNAUTHORIZED',
      'No tiene permiso para ver la auditoría.',
    ],
    [
      'Authentication required',
      'AUTH_SESSION_EXPIRED',
      'Su sesión expiró. Vuelva a iniciar sesión.',
    ],
    [
      'Active application profile required',
      'AUTH_UNAUTHORIZED',
      'Su cuenta no está habilitada para operar. Complete el cambio de PIN o vuelva a iniciar sesión.',
    ],
    [
      'Only administrators or supervisors may view the audit log',
      'AUTH_UNAUTHORIZED',
      'Solo un administrador o supervisor puede ver la auditoría.',
    ],
    [
      'permission denied for function',
      'AUTH_UNAUTHORIZED',
      'No tiene permisos para realizar esta acción.',
    ],
  ])('translates the permission error "%s"', async (raw, code, message) => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: raw } });

    await expect(repository.listEvents(query)).rejects.toMatchObject({ code, message });
  });

  it.each([
    ['Start and end dates are required', 'Seleccione la fecha inicial y la fecha final.'],
    ['End date must not precede start date', 'La fecha final no puede ser anterior a la inicial.'],
    ['Date range is too large', 'El rango de fechas no puede superar los 10 años.'],
    ['Unsupported audit category', 'La categoría seleccionada no es válida.'],
    ['Page size must be between 1 and 200', 'Cada página debe tener entre 1 y 200 eventos.'],
    ['Page offset must not be negative', 'La página solicitada no es válida.'],
    ['invalid input value', 'Los filtros seleccionados no son válidos.'],
  ])('translates the validation error "%s"', async (raw, message) => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: '22023', message: raw } });

    await expect(repository.listEvents(query)).rejects.toMatchObject({
      code: 'VALIDATION',
      message,
    });
  });

  it('translates a network failure into a connection error', async () => {
    rpc.mockResolvedValueOnce({
      data: null,
      error: { code: '', message: 'TypeError: Failed to fetch' },
    });

    await expect(repository.listActors()).rejects.toMatchObject({
      code: 'SUPABASE_CONNECTION',
      message: 'No se pudo conectar con el servidor. Revise su conexión e intente nuevamente.',
    });
  });

  it('falls back to a safe Spanish message without leaking the raw database error', async () => {
    const timeout = { code: '57014', message: 'canceling statement due to statement timeout' };
    rpc.mockResolvedValueOnce({ data: null, error: timeout });
    await expect(repository.listEvents(query)).rejects.toMatchObject({
      code: 'SUPABASE_RPC',
      message: 'No se pudo cargar la auditoría.',
    });

    rpc.mockResolvedValueOnce({ data: null, error: timeout });
    await expect(repository.listActors()).rejects.toMatchObject({
      code: 'SUPABASE_RPC',
      message: 'No se pudo cargar la lista de usuarios.',
    });
  });
});
