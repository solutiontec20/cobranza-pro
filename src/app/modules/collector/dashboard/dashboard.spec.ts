import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { CorrectionRequestChange } from '../../../core/models/correction-request.model';
import {
  CORRECTION_REQUEST_REPOSITORY,
  CorrectionRequestRepository,
} from '../../../core/repositories/correction-request.repository';
import { AuthService } from '../../auth/auth.service';
import { CorrectionRequestsStore } from '../../correction-requests/correction-requests.store';
import { CollectionDashboardStore } from '../collection-dashboard.store';
import CollectorDashboard from './dashboard';

const resolvedChange = (overrides: Partial<CorrectionRequestChange>): CorrectionRequestChange => ({
  eventType: 'UPDATE',
  requestId: 'request-1',
  requestType: 'void_payment',
  status: 'resolved',
  loanId: 'loan-1',
  paymentId: 'payment-1',
  requestedBy: 'collector-1',
  handledBy: 'admin-1',
  handledAt: '2026-12-04T15:00:00Z',
  resolutionNote: 'Pago duplicado confirmado.',
  ...overrides,
});

describe('CollectorDashboard', () => {
  let emitChange: (change: CorrectionRequestChange) => void;
  let portfolio: { load: ReturnType<typeof vi.fn<CollectionDashboardStore['load']>> };

  beforeEach(async () => {
    portfolio = { load: vi.fn<CollectionDashboardStore['load']>().mockResolvedValue(undefined) };
    const repository: Partial<CorrectionRequestRepository> = {
      listMine: vi.fn<CorrectionRequestRepository['listMine']>().mockResolvedValue([]),
      countMineUnread: vi.fn<CorrectionRequestRepository['countMineUnread']>().mockResolvedValue(0),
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
        { provide: CORRECTION_REQUEST_REPOSITORY, useValue: repository },
        { provide: CollectionDashboardStore, useValue: portfolio },
        { provide: AuthService, useValue: { currentUser: signal(null) } },
        { provide: Router, useValue: { navigate: vi.fn() } },
      ],
    });
    TestBed.overrideComponent(CollectorDashboard, { set: { template: '', imports: [] } });
    await TestBed.inject(CorrectionRequestsStore).initializeNotifications(
      'collector-1',
      'collector',
    );
  });

  it('reloads the portfolio only when a payment void request is approved', async () => {
    const fixture = TestBed.createComponent(CollectorDashboard);
    await fixture.whenStable();
    portfolio.load.mockClear();

    emitChange(resolvedChange({ requestType: 'void_loan' }));
    await fixture.whenStable();
    emitChange(resolvedChange({ status: 'rejected' }));
    await fixture.whenStable();
    expect(portfolio.load).not.toHaveBeenCalled();

    emitChange(resolvedChange({}));
    await fixture.whenStable();
    expect(portfolio.load).toHaveBeenCalledOnce();
  });
});
