import { TestBed } from '@angular/core/testing';
import {
  CorrectionRequest,
  CorrectionRequestChange,
} from '../../core/models/correction-request.model';
import {
  CORRECTION_REQUEST_REPOSITORY,
  CorrectionRequestRepository,
} from '../../core/repositories/correction-request.repository';
import { CorrectionRequestsStore } from './correction-requests.store';

const request: CorrectionRequest = {
  id: 'request-1',
  requestType: 'void_payment',
  status: 'pending',
  loanId: 'loan-1',
  paymentId: 'payment-1',
  requestedBy: 'collector-1',
  reason: 'El importe no coincide con lo cobrado.',
  proposedChanges: null,
  handledBy: null,
  handledAt: null,
  resolutionNote: null,
  createdAt: '2026-10-31T12:00:00Z',
  customerId: 'customer-1',
  customerName: 'Cliente Uno',
  customerDocument: '12345678',
  collectorId: 'collector-1',
  collectorName: 'Cobrador Uno',
  loanStatus: 'active',
  loanFrequency: 'daily',
  loanStartedOn: '2026-10-31',
  loanPrincipal: 100,
  loanInterestRate: 20,
  loanInstallmentCount: 30,
  loanTotal: 120,
  paymentAmount: 4,
  paymentDate: '2026-11-02',
  paymentStatus: 'posted',
  paymentMethod: 'cash',
  readAt: null,
};

describe('CorrectionRequestsStore', () => {
  let store: CorrectionRequestsStore;
  let repository: {
    [K in keyof CorrectionRequestRepository]: ReturnType<
      typeof vi.fn<CorrectionRequestRepository[K]>
    >;
  };
  let emitChange: Parameters<CorrectionRequestRepository['subscribe']>[1];
  let emitStatus: NonNullable<Parameters<CorrectionRequestRepository['subscribe']>[2]>;
  let unsubscribe: () => void;
  let unsubscribeCalls: number;

  beforeEach(() => {
    unsubscribeCalls = 0;
    unsubscribe = () => {
      unsubscribeCalls += 1;
    };
    repository = {
      list: vi.fn<CorrectionRequestRepository['list']>().mockResolvedValue([request]),
      listMine: vi.fn<CorrectionRequestRepository['listMine']>().mockResolvedValue([request]),
      countPending: vi.fn<CorrectionRequestRepository['countPending']>().mockResolvedValue(1),
      countMineUnread: vi
        .fn<CorrectionRequestRepository['countMineUnread']>()
        .mockResolvedValue(0),
      markMineRead: vi.fn<CorrectionRequestRepository['markMineRead']>().mockResolvedValue(0),
      subscribe: vi.fn<CorrectionRequestRepository['subscribe']>().mockImplementation(
        (_subscription, onChange, onStatus) => {
          emitChange = onChange;
          emitStatus = onStatus ?? vi.fn();
          return unsubscribe;
        },
      ),
      create: vi.fn<CorrectionRequestRepository['create']>().mockResolvedValue({
        requestId: 'request-1',
        requestType: 'void_payment',
        requestStatus: 'pending',
        createdAt: '2026-10-31T12:00:00Z',
      }),
      reject: vi.fn<CorrectionRequestRepository['reject']>().mockResolvedValue({
        requestId: 'request-1',
        requestStatus: 'rejected',
        handledAt: '2026-10-31T13:00:00Z',
      }),
      resolveEdit: vi.fn<CorrectionRequestRepository['resolveEdit']>(),
      resolveVoidLoan: vi.fn<CorrectionRequestRepository['resolveVoidLoan']>(),
      resolveVoidPayment: vi
        .fn<CorrectionRequestRepository['resolveVoidPayment']>()
        .mockResolvedValue({
          requestId: 'request-1',
          requestStatus: 'resolved',
          handledAt: '2026-10-31T13:00:00Z',
        }),
    };

    TestBed.configureTestingModule({
      providers: [
        CorrectionRequestsStore,
        { provide: CORRECTION_REQUEST_REPOSITORY, useValue: repository },
      ],
    });
    store = TestBed.inject(CorrectionRequestsStore);
  });

  it('loads requests and the pending count', async () => {
    await Promise.all([store.load('pending', 20), store.refreshPendingCount()]);

    expect(repository.list).toHaveBeenCalledWith('pending', 20);
    expect(store.requests()).toEqual([request]);
    expect(store.pendingCount()).toBe(1);
  });

  it('creates a collector request without calling reviewer-only list endpoints', async () => {
    const receipt = await store.create({
      requestType: 'void_payment',
      loanId: 'loan-1',
      paymentId: 'payment-1',
      reason: 'El importe no coincide.',
    });

    expect(receipt?.requestId).toBe('request-1');
    expect(repository.list).not.toHaveBeenCalled();
    expect(repository.countPending).not.toHaveBeenCalled();
  });

  it('loads collector notifications and subscribes only once for the authenticated profile', async () => {
    // The channel confirms the subscription while the first inbox load is still running.
    repository.listMine.mockImplementationOnce(async () => {
      emitStatus('SUBSCRIBED');
      return [request];
    });

    await store.initializeNotifications('collector-1', 'collector');
    // A later reconnect confirms it again.
    emitStatus('SUBSCRIBED');

    expect(repository.subscribe).toHaveBeenCalledOnce();
    expect(repository.subscribe).toHaveBeenCalledWith(
      { userId: 'collector-1', role: 'collector' },
      expect.any(Function),
      expect.any(Function),
    );
    // One load for the initial sync and one for the reconnect; the early confirmation adds none.
    expect(repository.listMine).toHaveBeenCalledTimes(2);
    expect(repository.listMine).toHaveBeenCalledWith(10);
    expect(repository.countMineUnread).toHaveBeenCalledTimes(2);
    expect(store.myRequests()).toEqual([request]);
  });

  it('marks resolved collector notifications as read locally after the RPC succeeds', async () => {
    repository.listMine.mockResolvedValue([{ ...request, status: 'resolved' }]);
    repository.countMineUnread.mockResolvedValue(1);
    repository.markMineRead.mockResolvedValue(1);
    await store.initializeNotifications('collector-1', 'collector');

    await store.markMineRead();

    expect(repository.markMineRead).toHaveBeenCalled();
    expect(store.unreadCount()).toBe(0);
    expect(store.myRequests()[0]?.readAt).not.toBeNull();
  });

  it('reconciles the collector inbox when their request is resolved in realtime', async () => {
    await store.initializeNotifications('collector-1', 'collector');
    repository.listMine.mockResolvedValue([{ ...request, status: 'resolved' }]);
    repository.countMineUnread.mockResolvedValue(1);
    const changes: CorrectionRequestChange[] = [];
    store.changes$.subscribe((change) => changes.push(change));

    emitChange({
      eventType: 'UPDATE',
      requestId: 'request-1',
      requestType: 'void_payment',
      status: 'resolved',
      loanId: 'loan-1',
      paymentId: 'payment-1',
      requestedBy: 'collector-1',
      handledBy: 'admin-1',
      handledAt: '2026-11-01T13:00:00Z',
      resolutionNote: 'Pago duplicado confirmado.',
    });

    await vi.waitFor(() => expect(store.unreadCount()).toBe(1));
    expect(changes.map((change) => change.status)).toEqual(['resolved']);
    expect(store.myRequests()[0]?.status).toBe('resolved');
  });

  it('emits every realtime change in order without replaying them to late subscribers', async () => {
    await store.initializeNotifications('admin-1', 'admin');
    const received: string[] = [];
    store.changes$.subscribe((change) => received.push(change.requestId));
    const newRequest: CorrectionRequestChange = {
      eventType: 'INSERT',
      requestId: 'request-1',
      requestType: 'void_payment',
      status: 'pending',
      loanId: 'loan-1',
      paymentId: 'payment-1',
      requestedBy: 'collector-1',
      handledBy: null,
      handledAt: null,
      resolutionNote: null,
    };

    emitChange(newRequest);
    emitChange({ ...newRequest, requestId: 'request-2' });
    const lateReceived: CorrectionRequestChange[] = [];
    store.changes$.subscribe((change) => lateReceived.push(change));

    expect(received).toEqual(['request-1', 'request-2']);
    expect(lateReceived).toEqual([]);
  });

  it('reconciles persisted notifications after a realtime reconnect and cleans up the channel', async () => {
    await store.initializeNotifications('collector-1', 'collector');
    repository.listMine.mockClear();

    emitStatus('SUBSCRIBED');
    await vi.waitFor(() => expect(repository.listMine).toHaveBeenCalled());

    store.disconnectNotifications();
    expect(unsubscribeCalls).toBe(1);
    expect(store.realtimeConnected()).toBe(false);
  });

  it('resolves payment voiding and refreshes the inbox', async () => {
    const resolved = await store.resolveVoidPayment({
      requestId: 'request-1',
      resolutionNote: 'Pago duplicado confirmado.',
    });

    expect(resolved).toBe(true);
    expect(repository.resolveVoidPayment).toHaveBeenCalledWith({
      requestId: 'request-1',
      resolutionNote: 'Pago duplicado confirmado.',
    });
    expect(store.error()).toBeNull();
  });

  it('keeps a user-facing error when a mutation fails', async () => {
    repository.reject.mockRejectedValue(new Error('Solicitud ya procesada'));

    expect(await store.reject({ requestId: 'request-1', resolutionNote: 'No corresponde.' })).toBe(
      false,
    );
    expect(store.error()).toBe('Solicitud ya procesada');
  });
});
