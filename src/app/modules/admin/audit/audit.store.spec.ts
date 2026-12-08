import { TestBed } from '@angular/core/testing';
import { AppError } from '../../../core/errors/app-error';
import { AuditActor, AuditEvent, AuditEventPage } from '../../../core/models/audit.model';
import { AUDIT_REPOSITORY, AuditRepository } from '../../../core/repositories/audit.repository';
import { AuditStore } from './audit.store';

const paymentVoided: AuditEvent = {
  id: 'audit_log:42',
  occurredAt: '2026-12-07T14:05:00+00:00',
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
};

const firstPage: AuditEventPage = { events: [paymentVoided], total: 120 };

const actors: AuditActor[] = [
  { id: 'admin-1', fullName: 'Rosa Díaz', role: 'admin', active: true },
  { id: 'collector-1', fullName: 'Marco Ruiz', role: 'collector', active: false },
];

const lastSevenDays = {
  start: '2026-12-01',
  end: '2026-12-07',
  category: null,
  actorId: null,
  customerSearch: null,
  limit: 50,
  offset: 0,
};

describe('AuditStore', () => {
  let store: AuditStore;
  let repository: {
    listEvents: ReturnType<typeof vi.fn<AuditRepository['listEvents']>>;
    listActors: ReturnType<typeof vi.fn<AuditRepository['listActors']>>;
  };

  beforeEach(() => {
    // 22:30 on 7 December in Lima is already 8 December in UTC.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-08T03:30:00Z'));
    repository = {
      listEvents: vi.fn<AuditRepository['listEvents']>().mockResolvedValue(firstPage),
      listActors: vi.fn<AuditRepository['listActors']>().mockResolvedValue(actors),
    };
    TestBed.configureTestingModule({
      providers: [AuditStore, { provide: AUDIT_REPOSITORY, useValue: repository }],
    });
    store = TestBed.inject(AuditStore);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('asks for the first 50 events of the last 7 Lima days, forwarding the abort signal', async () => {
    await load();

    expect(repository.listEvents).toHaveBeenCalledExactlyOnceWith(
      lastSevenDays,
      expect.any(AbortSignal),
    );
    expect(store.events()).toEqual([paymentVoided]);
    expect(store.total()).toBe(120);
    expect(store.error()).toBeNull();
  });

  it('loads every user for the user filter', async () => {
    TestBed.tick();

    await vi.waitFor(() => expect(store.actors()).toEqual(actors));
    expect(repository.listActors).toHaveBeenCalledWith(expect.any(AbortSignal));
  });

  it('asks for the page the user moves to', async () => {
    await load();

    store.setPage(2);
    TestBed.tick();

    await vi.waitFor(() =>
      expect(repository.listEvents).toHaveBeenLastCalledWith(
        { ...lastSevenDays, offset: 100 },
        expect.any(AbortSignal),
      ),
    );
    expect(store.page()).toBe(2);
  });

  it('goes back to the first page when the category or the user changes', async () => {
    await load();

    store.setPage(3);
    store.setCategory('payments');
    TestBed.tick();
    await vi.waitFor(() =>
      expect(repository.listEvents).toHaveBeenLastCalledWith(
        { ...lastSevenDays, category: 'payments' },
        expect.any(AbortSignal),
      ),
    );

    store.setPage(1);
    store.setActor('admin-1');
    TestBed.tick();
    await vi.waitFor(() =>
      expect(repository.listEvents).toHaveBeenLastCalledWith(
        { ...lastSevenDays, category: 'payments', actorId: 'admin-1' },
        expect.any(AbortSignal),
      ),
    );
    expect(store.page()).toBe(0);
  });

  it('searches a customer by the trimmed text and treats a blank text as every customer', async () => {
    await load();

    store.setPage(2);
    store.setCustomerSearch('  12345678 ');
    TestBed.tick();
    await vi.waitFor(() =>
      expect(repository.listEvents).toHaveBeenLastCalledWith(
        { ...lastSevenDays, customerSearch: '12345678' },
        expect.any(AbortSignal),
      ),
    );

    store.setCustomerSearch('   ');
    TestBed.tick();
    await vi.waitFor(() =>
      expect(repository.listEvents).toHaveBeenLastCalledWith(
        lastSevenDays,
        expect.any(AbortSignal),
      ),
    );
  });

  it('rejects an invalid range before querying and explains why', async () => {
    await load();
    repository.listEvents.mockClear();

    expect(store.setRange('2026-12-07', '2026-12-01')).toBe(false);
    expect(store.rangeError()).toBe('La fecha final no puede ser anterior a la inicial.');
    expect(store.setRange('2026-02-31', '2026-03-01')).toBe(false);
    expect(store.rangeError()).toBe('Ingrese una fecha válida.');
    expect(store.setRange('2016-01-01', '2026-12-07')).toBe(false);
    expect(store.rangeError()).toBe('El rango de fechas no puede superar los 10 años.');
    TestBed.tick();
    await Promise.resolve();

    expect(store.start()).toBe('2026-12-01');
    expect(store.end()).toBe('2026-12-07');
    expect(repository.listEvents).not.toHaveBeenCalled();
  });

  it('accepts a valid range, clears the warning and returns to the first page', async () => {
    await load();

    store.setPage(4);
    store.setRange('2026-12-07', '2026-12-01');
    expect(store.setRange('2026-11-01', '2026-11-30')).toBe(true);
    TestBed.tick();

    await vi.waitFor(() =>
      expect(repository.listEvents).toHaveBeenLastCalledWith(
        { ...lastSevenDays, start: '2026-11-01', end: '2026-11-30' },
        expect.any(AbortSignal),
      ),
    );
    expect(store.rangeError()).toBeNull();
  });

  it('opens the history of a customer for the last 365 days without other filters', async () => {
    await load();

    store.setCategory('cash');
    store.setActor('admin-1');
    store.setPage(2);
    store.showCustomerHistory(' 12345678 ');
    TestBed.tick();

    await vi.waitFor(() =>
      expect(repository.listEvents).toHaveBeenLastCalledWith(
        { ...lastSevenDays, start: '2025-12-08', customerSearch: '12345678' },
        expect.any(AbortSignal),
      ),
    );
    expect(store.customerSearch()).toBe('12345678');
  });

  it('clears every filter back to the last 7 days', async () => {
    await load();

    store.showCustomerHistory('12345678');
    store.setCategory('loans');
    store.setActor('admin-1');
    store.setPage(1);
    store.clearFilters();
    TestBed.tick();

    await vi.waitFor(() =>
      expect(repository.listEvents).toHaveBeenLastCalledWith(
        lastSevenDays,
        expect.any(AbortSignal),
      ),
    );
    expect(store.customerSearch()).toBe('');
  });

  it('keeps the shown total while the next page loads, so the pager stays in place', async () => {
    await load();
    expect(store.total()).toBe(120);
    repository.listEvents.mockImplementation(() => new Promise<AuditEventPage>(() => undefined));

    store.setPage(1);
    TestBed.tick();

    await vi.waitFor(() => expect(store.loading()).toBe(true));
    expect(store.events()).toEqual([]);
    expect(store.total()).toBe(120);
  });

  it('exposes a user-facing message when loading fails and recovers on retry', async () => {
    repository.listEvents.mockRejectedValueOnce(
      new AppError('AUTH_UNAUTHORIZED', 'No tiene permiso para ver la auditoría.'),
    );

    TestBed.tick();
    await vi.waitFor(() => expect(store.error()).toBe('No tiene permiso para ver la auditoría.'));
    expect(store.events()).toEqual([]);

    store.retry();
    TestBed.tick();

    await vi.waitFor(() => expect(store.events()).toEqual([paymentVoided]));
    expect(store.error()).toBeNull();
  });

  it('reports when the users cannot be loaded without blocking the events', async () => {
    repository.listActors.mockRejectedValueOnce(
      new AppError('SUPABASE_RPC', 'No se pudo cargar la lista de usuarios.'),
    );

    await load();

    await vi.waitFor(() =>
      expect(store.actorsError()).toBe('No se pudo cargar la lista de usuarios.'),
    );
    expect(store.actors()).toEqual([]);
    expect(store.error()).toBeNull();
  });

  async function load(): Promise<void> {
    TestBed.tick();
    await vi.waitFor(() => expect(store.events()).toEqual([paymentVoided]));
  }
});
