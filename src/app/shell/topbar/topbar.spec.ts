import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MessageService } from 'primeng/api';
import { CorrectionRequestChange } from '../../core/models/correction-request.model';
import { UserRole } from '../../core/models/profile.model';
import {
  CORRECTION_REQUEST_REPOSITORY,
  CorrectionRequestRepository,
} from '../../core/repositories/correction-request.repository';
import { ThemeService } from '../../core/services/theme.service';
import { AuthService } from '../../modules/auth/auth.service';
import { CorrectionRequestsStore } from '../../modules/correction-requests/correction-requests.store';
import { Topbar } from './topbar';

const change = (overrides: Partial<CorrectionRequestChange>): CorrectionRequestChange => ({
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
  ...overrides,
});

describe('Topbar', () => {
  let emitChange: (change: CorrectionRequestChange) => void;
  let messageService: { add: ReturnType<typeof vi.fn<MessageService['add']>> };

  async function renderFor(role: UserRole) {
    messageService = { add: vi.fn<MessageService['add']>() };
    const repository: Partial<CorrectionRequestRepository> = {
      list: vi.fn<CorrectionRequestRepository['list']>().mockResolvedValue([]),
      listMine: vi.fn<CorrectionRequestRepository['listMine']>().mockResolvedValue([]),
      countPending: vi.fn<CorrectionRequestRepository['countPending']>().mockResolvedValue(0),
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
        { provide: MessageService, useValue: messageService },
        { provide: ThemeService, useValue: {} },
        {
          provide: AuthService,
          useValue: {
            currentUser: signal({ id: `${role}-1`, role }),
            isCollector: signal(role === 'collector'),
            isAuthenticated: signal(true),
            mustChangePin: signal(false),
          },
        },
      ],
    });
    TestBed.overrideComponent(Topbar, { set: { template: '', imports: [] } });

    const fixture = TestBed.createComponent(Topbar);
    await fixture.whenStable();
    return fixture;
  }

  it('shows one toast per new request, even when several arrive in the same tick', async () => {
    const fixture = await renderFor('admin');

    emitChange(change({ requestId: 'request-1' }));
    emitChange(change({ requestId: 'request-2' }));
    await fixture.whenStable();

    expect(messageService.add).toHaveBeenCalledTimes(2);
    expect(messageService.add).toHaveBeenCalledWith(
      expect.objectContaining({ severity: 'info', summary: 'Nueva solicitud' }),
    );
  });

  it('tells the collector when one of their requests is approved', async () => {
    const fixture = await renderFor('collector');

    emitChange(
      change({
        eventType: 'UPDATE',
        status: 'resolved',
        handledBy: 'admin-1',
        resolutionNote: 'Pago duplicado confirmado.',
      }),
    );
    await fixture.whenStable();

    expect(messageService.add).toHaveBeenCalledOnce();
    expect(messageService.add).toHaveBeenCalledWith({
      severity: 'success',
      summary: 'Solicitud aprobada',
      detail: 'Pago duplicado confirmado.',
      life: 6000,
    });
  });
});
