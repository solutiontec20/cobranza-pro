import { signal, WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { CorrectionRequestChange } from '../../../core/models/correction-request.model';
import {
  LoanDetail,
  RegisterLoanPaymentInput,
  RegisterLoanPaymentResult,
} from '../../../core/models/loan.model';
import {
  CORRECTION_REQUEST_REPOSITORY,
  CorrectionRequestRepository,
} from '../../../core/repositories/correction-request.repository';
import { CorrectionRequestsStore } from '../../correction-requests/correction-requests.store';
import { LOAN_REPOSITORY } from '../../../core/repositories/loan.repository';
import { CollectionDashboardStore } from '../collection-dashboard.store';
import ClientDetail from './client-detail';
import { CollectorLoanStore } from './collector-loan.store';

const loanIdByCustomer: Record<string, string> = { 'customer-1': 'loan-1', 'customer-2': 'loan-2' };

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

describe('ClientDetail', () => {
  let emitChange: (change: CorrectionRequestChange) => void;
  let portfolio: {
    clients: WritableSignal<Array<{ id: string }>>;
    loading: WritableSignal<boolean>;
    load: ReturnType<typeof vi.fn<CollectionDashboardStore['load']>>;
    findLoanId: ReturnType<typeof vi.fn<CollectionDashboardStore['findLoanId']>>;
  };
  let loanStore: {
    detail: WritableSignal<LoanDetail | null>;
    loadingDetail: WritableSignal<boolean>;
    loadDetail: ReturnType<typeof vi.fn<CollectorLoanStore['loadDetail']>>;
  };

  beforeEach(async () => {
    portfolio = {
      clients: signal([{ id: 'customer-1' }, { id: 'customer-2' }]),
      loading: signal(false),
      load: vi.fn<CollectionDashboardStore['load']>().mockResolvedValue(undefined),
      findLoanId: vi
        .fn<CollectionDashboardStore['findLoanId']>()
        .mockImplementation(async (customerId) => loanIdByCustomer[customerId] ?? null),
    };
    loanStore = {
      detail: signal<LoanDetail | null>(null),
      loadingDetail: signal(false),
      loadDetail: vi.fn<CollectorLoanStore['loadDetail']>(),
    };
    loanStore.loadDetail.mockImplementation(async (loanId) => {
      const customerId = Object.keys(loanIdByCustomer).find(
        (id) => loanIdByCustomer[id] === loanId,
      );
      loanStore.detail.set({
        loan: { id: loanId },
        client: { id: customerId },
        installments: [],
        payments: [],
      } as unknown as LoanDetail);
    });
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
        { provide: CollectorLoanStore, useValue: loanStore },
        { provide: LOAN_REPOSITORY, useValue: { listClientLoans: vi.fn().mockResolvedValue([]) } },
        { provide: Router, useValue: { navigate: vi.fn() } },
      ],
    });
    TestBed.overrideComponent(ClientDetail, { set: { template: '', imports: [] } });
    await TestBed.inject(CorrectionRequestsStore).initializeNotifications(
      'collector-1',
      'collector',
    );
  });

  async function openClient(customerId: string) {
    const fixture = TestBed.createComponent(ClientDetail);
    fixture.componentRef.setInput('id', customerId);
    await fixture.whenStable();
    await vi.waitFor(() =>
      expect(loanStore.loadDetail).toHaveBeenCalledWith(loanIdByCustomer[customerId]),
    );
    return fixture;
  }

  it('resets the list filters and loads the new client when the id changes', async () => {
    const fixture = await openClient('customer-1');
    const page = fixture.componentInstance;
    page.changeInstallmentStatus('paid');
    page.changeInstallmentPage({ first: 25, rows: 25 });
    page.changePaymentStatus('voided');
    page.changePaymentMethod('yape');
    page.changePaymentPage({ first: 25, rows: 25 });

    fixture.componentRef.setInput('id', 'customer-2');
    await fixture.whenStable();

    expect(page.installmentStatusFilter()).toBe('all');
    expect(page.installmentFirst()).toBe(0);
    expect(page.paymentStatusFilter()).toBe('all');
    expect(page.paymentMethodFilter()).toBe('all');
    expect(page.paymentFirst()).toBe(0);
    expect(page.installmentRows()).toBe(25);
    expect(page.paymentRows()).toBe(25);
    expect(portfolio.findLoanId).toHaveBeenLastCalledWith('customer-2');
    await vi.waitFor(() => expect(loanStore.loadDetail).toHaveBeenLastCalledWith('loan-2'));
  });

  it('reloads the loan and portfolio only when a payment void of the open loan is approved', async () => {
    const fixture = await openClient('customer-1');
    loanStore.loadDetail.mockClear();
    portfolio.load.mockClear();

    emitChange(resolvedChange({ loanId: 'loan-2' }));
    await fixture.whenStable();
    emitChange(resolvedChange({ requestType: 'void_loan' }));
    await fixture.whenStable();
    expect(loanStore.loadDetail).not.toHaveBeenCalled();
    expect(portfolio.load).not.toHaveBeenCalled();

    emitChange(resolvedChange({}));
    await fixture.whenStable();
    expect(loanStore.loadDetail).toHaveBeenCalledExactlyOnceWith('loan-1');
    expect(portfolio.load).toHaveBeenCalledOnce();
  });

  it('opens a previous loan read-only, without resolving the current one or offering actions', async () => {
    loanStore.loadDetail.mockImplementation(async (loanId) => {
      loanStore.detail.set({
        loan: { id: loanId, status: 'paid', balance: 0 },
        client: { id: 'customer-1' },
        installments: [],
        payments: [{ id: 'payment-1', status: 'posted' }],
      } as unknown as LoanDetail);
    });
    const fixture = TestBed.createComponent(ClientDetail);
    fixture.componentRef.setInput('id', 'customer-1');
    fixture.componentRef.setInput('loanId', 'loan-old');
    await fixture.whenStable();
    const page = fixture.componentInstance;

    await vi.waitFor(() =>
      expect(loanStore.loadDetail).toHaveBeenCalledExactlyOnceWith('loan-old'),
    );
    expect(portfolio.findLoanId).not.toHaveBeenCalled();
    expect(page.readOnly()).toBe(true);
    expect(page.canRenew()).toBe(false);
    expect(page.canCreateLoan()).toBe(false);
    expect(page.canRequestPaymentVoid()).toBe(false);
    expect(page.pastLoanNotFound()).toBe(false);
  });

  it('keeps the current loan page fully operational', async () => {
    const fixture = await openClient('customer-1');
    const page = fixture.componentInstance;

    expect(page.readOnly()).toBe(false);
    expect(page.canRequestPaymentVoid()).toBe(true);
  });

  it('reports a previous loan that does not belong to the client', async () => {
    loanStore.loadDetail.mockImplementation(async (loanId) => {
      loanStore.detail.set({
        loan: { id: loanId, status: 'renewed', balance: 0 },
        client: { id: 'customer-2' },
        installments: [],
        payments: [],
      } as unknown as LoanDetail);
    });
    const fixture = TestBed.createComponent(ClientDetail);
    fixture.componentRef.setInput('id', 'customer-1');
    fixture.componentRef.setInput('loanId', 'loan-of-customer-2');
    await fixture.whenStable();
    const page = fixture.componentInstance;

    await vi.waitFor(() => expect(page.pastLoanNotFound()).toBe(true));
    expect(page.canCreateLoan()).toBe(false);
  });

  it('resets the list filters when moving between previous loans of the same client', async () => {
    const fixture = TestBed.createComponent(ClientDetail);
    fixture.componentRef.setInput('id', 'customer-1');
    fixture.componentRef.setInput('loanId', 'loan-1');
    await fixture.whenStable();
    const page = fixture.componentInstance;
    page.changeInstallmentStatus('paid');
    page.changePaymentPage({ first: 10, rows: 10 });

    fixture.componentRef.setInput('loanId', 'loan-2');
    await fixture.whenStable();

    expect(page.installmentStatusFilter()).toBe('all');
    expect(page.paymentFirst()).toBe(0);
    await vi.waitFor(() => expect(loanStore.loadDetail).toHaveBeenLastCalledWith('loan-2'));
  });

  it('sends the same operation id when a payment is retried and a new one for the next attempt', async () => {
    const registerPayment =
      vi.fn<(input: RegisterLoanPaymentInput) => Promise<RegisterLoanPaymentResult | null>>();
    const confirmation: RegisterLoanPaymentResult = {
      paymentId: 'payment-1',
      allocatedAmount: 30,
      remainingBalance: 90,
      resultingLoanStatus: 'active',
    };
    registerPayment
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(confirmation)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(confirmation);
    Object.assign(loanStore, {
      paying: signal(false),
      error: signal<string | null>(null),
      clearError: vi.fn(),
      registerPayment,
    });
    loanStore.loadDetail.mockImplementation(async (loanId) => {
      loanStore.detail.set({
        loan: { id: loanId, status: 'active', balance: 120, installmentAmount: 30 },
        client: { id: 'customer-1' },
        installments: [{ outstandingAmount: 30 }],
        payments: [],
      } as unknown as LoanDetail);
    });
    const fixture = await openClient('customer-1');
    const page = fixture.componentInstance;
    await vi.waitFor(() => expect(page.canRegisterPayment()).toBe(true));

    const submitAndSettle = async (expectedCalls: number) => {
      page.submitPayment();
      await vi.waitFor(() => expect(registerPayment).toHaveBeenCalledTimes(expectedCalls));
      await new Promise((resolve) => setTimeout(resolve));
    };

    page.openPaymentModal();
    await submitAndSettle(1); // lost: the server may or may not have registered it
    await submitAndSettle(2); // retried in the same dialog, succeeds
    await submitAndSettle(3); // the next payment, fails
    page.closePaymentModal();
    page.openPaymentModal();
    await submitAndSettle(4);

    const [failed, retried, next, reopened] = registerPayment.mock.calls.map(
      ([input]) => input.operationId,
    );
    expect(failed).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(retried).toBe(failed);
    expect(next).not.toBe(retried);
    expect(reopened).not.toBe(next);
    expect(registerPayment).toHaveBeenLastCalledWith(
      expect.objectContaining({ loanId: 'loan-1', amount: 30, paymentMethod: 'cash' }),
    );
  });
});
