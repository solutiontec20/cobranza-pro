import { TestBed } from '@angular/core/testing';
import { MessageService } from 'primeng/api';
import {
  CorrectionRequest,
  CorrectionRequestChange,
} from '../../../core/models/correction-request.model';
import {
  CORRECTION_REQUEST_REPOSITORY,
  CorrectionRequestRepository,
} from '../../../core/repositories/correction-request.repository';
import { AccessControlService } from '../../../core/services/access-control.service';
import { CorrectionRequestsStore } from '../../correction-requests/correction-requests.store';
import CorrectionRequests from './correction-requests';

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

function correctionRequest(overrides: Partial<CorrectionRequest>): CorrectionRequest {
  return {
    id: 'request-1',
    requestType: 'void_payment',
    status: 'pending',
    loanId: 'loan-1',
    paymentId: 'payment-1',
    requestedBy: 'collector-1',
    reason: 'Pago registrado dos veces',
    proposedChanges: null,
    handledBy: null,
    handledAt: null,
    resolutionNote: null,
    createdAt: '2026-12-01T15:00:00Z',
    customerId: 'customer-1',
    customerName: 'Ana Núñez Torres',
    customerDocument: '45678901',
    collectorId: 'collector-1',
    collectorName: 'José Pérez',
    loanStatus: 'active',
    loanFrequency: 'daily',
    loanStartedOn: '2026-11-02',
    loanPrincipal: 300,
    loanInterestRate: 20,
    loanInstallmentCount: 24,
    loanTotal: 360,
    paymentAmount: 15,
    paymentDate: '2026-12-01',
    paymentStatus: 'posted',
    paymentMethod: 'cash',
    readAt: null,
    ...overrides,
  };
}

describe('CorrectionRequests page', () => {
  let emitChange: (change: CorrectionRequestChange) => void;
  let repository: {
    list: ReturnType<typeof vi.fn<CorrectionRequestRepository['list']>>;
    countPending: ReturnType<typeof vi.fn<CorrectionRequestRepository['countPending']>>;
    subscribe: ReturnType<typeof vi.fn<CorrectionRequestRepository['subscribe']>>;
  };
  let store: CorrectionRequestsStore;

  beforeEach(async () => {
    repository = {
      list: vi.fn<CorrectionRequestRepository['list']>().mockResolvedValue([]),
      countPending: vi.fn<CorrectionRequestRepository['countPending']>().mockResolvedValue(0),
      subscribe: vi
        .fn<CorrectionRequestRepository['subscribe']>()
        .mockImplementation((_subscription, onChange) => {
          emitChange = onChange;
          return () => undefined;
        }),
    };

    TestBed.configureTestingModule({
      providers: [
        CorrectionRequestsStore,
        MessageService,
        { provide: CORRECTION_REQUEST_REPOSITORY, useValue: repository },
        { provide: AccessControlService, useValue: { can: () => true } },
      ],
    });
    TestBed.overrideComponent(CorrectionRequests, { set: { template: '', imports: [] } });

    store = TestBed.inject(CorrectionRequestsStore);
    await store.initializeNotifications('admin-1', 'admin');
  });

  async function openPage() {
    const fixture = TestBed.createComponent(CorrectionRequests);
    await fixture.whenStable();
    return fixture;
  }

  it('loads the list once on entry even when a realtime change arrived earlier', async () => {
    emitChange(newRequest);
    repository.list.mockClear();

    await openPage();

    expect(repository.list).toHaveBeenCalledTimes(1);
    expect(repository.list).toHaveBeenCalledWith('pending', 100);
  });

  it('reloads the list when a realtime change arrives while the page is open', async () => {
    const fixture = await openPage();
    repository.list.mockClear();

    emitChange(newRequest);
    await fixture.whenStable();

    expect(repository.list).toHaveBeenCalledWith('pending', 100);
  });

  it('finds a request by several accent-free words in any order', async () => {
    repository.list.mockResolvedValue([
      correctionRequest({ id: 'request-1' }),
      correctionRequest({
        id: 'request-2',
        customerId: 'customer-2',
        customerName: 'Carlos Rojas',
        customerDocument: '41234567',
      }),
    ]);
    const page = (await openPage()).componentInstance;
    await vi.waitFor(() => expect(store.requests()).toHaveLength(2));

    page['query'].set('torres nunez');

    expect(page['filteredRequests']().map((request) => request.id)).toEqual(['request-1']);
  });
});
