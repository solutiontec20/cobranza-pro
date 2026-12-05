import { TestBed } from '@angular/core/testing';
import { MessageService } from 'primeng/api';
import { CorrectionRequestChange } from '../../../core/models/correction-request.model';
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
});
