import '@angular/common/locales/global/es-PE';
import { signal, WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { MessageService } from 'primeng/api';
import { currentLimaDate } from '../../../../core/calculations/date-time';
import {
  LoanDetail,
  RegisterLoanPaymentInput,
  RegisterLoanPaymentResult,
  VoidLoanInput,
  VoidLoanPreview,
  VoidLoanResult,
} from '../../../../core/models/loan.model';
import { AccessControlService } from '../../../../core/services/access-control.service';
import { LOAN_REPOSITORY } from '../../../../core/repositories/loan.repository';
import { formatPen } from '../../../../shared/pipes/pen-currency';
import { LoansStore } from '../loans.store';
import LoanDetailPage from './loan-detail';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('LoanDetailPage', () => {
  const loadDetail = vi.fn<(loanId: string) => Promise<void>>();
  const registerPayment =
    vi.fn<(input: RegisterLoanPaymentInput) => Promise<RegisterLoanPaymentResult | null>>();
  const voidLoan = vi.fn<(input: VoidLoanInput) => Promise<VoidLoanResult | null>>();
  const loadVoidLoanPreview = vi.fn<(loanId: string) => Promise<void>>();
  let selectedDetail: WritableSignal<LoanDetail | null>;
  let voidLoanPreview: WritableSignal<VoidLoanPreview | null>;

  beforeEach(() => {
    loadDetail.mockReset().mockResolvedValue(undefined);
    registerPayment.mockReset();
    voidLoan.mockReset();
    loadVoidLoanPreview.mockReset().mockResolvedValue(undefined);
    selectedDetail = signal<LoanDetail | null>(null);
    voidLoanPreview = signal<VoidLoanPreview | null>(null);
    TestBed.configureTestingModule({
      providers: [
        {
          provide: LoansStore,
          useValue: {
            selectedDetail,
            loadDetail,
            registerPayment,
            voidLoan,
            voidLoanPreview,
            loadVoidLoanPreview,
            loadingVoidLoanPreview: signal(false),
            paying: signal(false),
            voidingLoan: signal(false),
            voidingPayment: signal(false),
            error: signal(null),
            clearError: vi.fn(),
          },
        },
        { provide: AccessControlService, useValue: { can: () => false, canAny: () => false } },
        { provide: Router, useValue: { navigate: vi.fn() } },
        { provide: MessageService, useValue: { add: vi.fn() } },
        { provide: LOAN_REPOSITORY, useValue: { listClientLoans: vi.fn().mockResolvedValue([]) } },
      ],
    });
    TestBed.overrideTemplate(LoanDetailPage, '');
  });

  it('loads the routed loan and resets the per-loan view state when the loan changes', async () => {
    const fixture = TestBed.createComponent(LoanDetailPage);
    const page = fixture.componentInstance;
    fixture.componentRef.setInput('loanId', 'loan-1');
    await fixture.whenStable();

    expect(loadDetail).toHaveBeenCalledExactlyOnceWith('loan-1');

    page['installmentStatusFilter'].set('overdue');
    page['installmentFirst'].set(10);
    page['paymentStatusFilter'].set('voided');
    page['paymentMethodFilter'].set('yape');
    page['paymentFirst'].set(5);
    page['selectedPaymentIds'].set(new Set(['payment-1']));
    page['bulkVoidDialogVisible'].set(true);

    fixture.componentRef.setInput('loanId', 'loan-2');
    await fixture.whenStable();

    expect(loadDetail).toHaveBeenCalledTimes(2);
    expect(loadDetail).toHaveBeenLastCalledWith('loan-2');
    expect(page['installmentStatusFilter']()).toBe('all');
    expect(page['installmentFirst']()).toBe(0);
    expect(page['paymentStatusFilter']()).toBe('all');
    expect(page['paymentMethodFilter']()).toBe('all');
    expect(page['paymentFirst']()).toBe(0);
    expect(page['selectedPaymentIds']().size).toBe(0);
    expect(page['bulkVoidDialogVisible']()).toBe(false);
  });

  it('sends the same operation id when a payment is retried and a new one for the next attempt', async () => {
    selectedDetail.set({
      loan: { id: 'loan-1', status: 'active', totalAmount: 120, installmentAmount: 30 },
      client: { id: 'customer-1' },
      installments: [{ outstandingAmount: 30 }],
      payments: [],
    } as unknown as LoanDetail);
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
    const fixture = TestBed.createComponent(LoanDetailPage);
    const page = fixture.componentInstance;
    fixture.componentRef.setInput('loanId', 'loan-1');
    await fixture.whenStable();

    const submitAndSettle = async (expectedCalls: number) => {
      page['submitPayment']();
      await vi.waitFor(() => expect(registerPayment).toHaveBeenCalledTimes(expectedCalls));
      await new Promise((resolve) => setTimeout(resolve));
    };

    page['openPaymentDialog']();
    await submitAndSettle(1); // lost: the server may or may not have registered it
    await submitAndSettle(2); // retried in the same dialog, succeeds
    await submitAndSettle(3); // the next payment, fails
    page['closePaymentDialog']();
    page['openPaymentDialog']();
    await submitAndSettle(4);

    const [failed, retried, next, reopened] = registerPayment.mock.calls.map(
      ([input]) => input.operationId,
    );
    expect(failed).toMatch(UUID_V4);
    expect(retried).toBe(failed);
    expect(next).not.toBe(retried);
    expect(reopened).not.toBe(next);
    expect(registerPayment).toHaveBeenLastCalledWith(
      expect.objectContaining({ loanId: 'loan-1', amount: 30, paymentMethod: 'cash' }),
    );
  });

  it('dates a payment today and sends the earlier day the administrator chooses', async () => {
    selectedDetail.set({
      loan: {
        id: 'loan-1',
        status: 'active',
        totalAmount: 120,
        installmentAmount: 30,
        startedOn: '2026-01-10',
      },
      client: { id: 'customer-1' },
      installments: [{ outstandingAmount: 30 }],
      payments: [],
    } as unknown as LoanDetail);
    registerPayment.mockResolvedValue({
      paymentId: 'payment-1',
      allocatedAmount: 30,
      remainingBalance: 90,
      resultingLoanStatus: 'active',
    });
    const fixture = TestBed.createComponent(LoanDetailPage);
    const page = fixture.componentInstance;
    fixture.componentRef.setInput('loanId', 'loan-1');
    await fixture.whenStable();

    page['openPaymentDialog']();
    expect(page['paymentModel']().paidOn).toBe(currentLimaDate());

    page['paymentModel'].update((model) => ({ ...model, paidOn: '2026-01-09' }));
    page['submitPayment']();
    await new Promise((resolve) => setTimeout(resolve));
    expect(registerPayment).not.toHaveBeenCalled();

    page['paymentModel'].update((model) => ({ ...model, paidOn: '2026-01-12' }));
    page['submitPayment']();
    await vi.waitFor(() => expect(registerPayment).toHaveBeenCalledTimes(1));
    expect(registerPayment).toHaveBeenLastCalledWith(
      expect.objectContaining({ loanId: 'loan-1', paidOn: '2026-01-12' }),
    );
  });

  describe('voiding the loan', () => {
    const activeLoan = (payments: Array<{ id: string; amount: number; status: string }>) =>
      ({
        loan: { id: 'loan-1', status: 'active', principal: 100, totalAmount: 120 },
        client: { id: 'customer-1', collectorName: 'Rosa Cobradora' },
        installments: [{ outstandingAmount: 20 }],
        payments,
        lifecycle: { previousLoanId: null, closedAt: null, closeReason: null, voidReversal: null },
      }) as unknown as LoanDetail;
    // The portfolio moved to Rosa after Carmen handed out the cash: the cash goes back to Carmen.
    const preview: VoidLoanPreview = {
      loanId: 'loan-1',
      reversedAmount: 1250.5,
      cashCollectorName: 'Carmen Cobradora',
      disbursedOn: '2026-12-09',
      cashBusinessDate: '2026-12-09',
      previousLoanId: null,
      previousLoanOutstanding: null,
      pendingRequestCount: 0,
    };

    async function openPage() {
      const fixture = TestBed.createComponent(LoanDetailPage);
      fixture.componentRef.setInput('loanId', 'loan-1');
      await fixture.whenStable();
      return fixture.componentInstance;
    }

    it('sends the administrator to void every posted payment first', async () => {
      selectedDetail.set(
        activeLoan([
          { id: 'payment-1', amount: 20, status: 'posted' },
          { id: 'payment-2', amount: 10, status: 'voided' },
          { id: 'payment-3', amount: 30, status: 'posted' },
        ]),
      );
      const page = await openPage();

      page['openVoidLoanDialog']();
      page['submitVoidLoan']();
      expect(voidLoan).not.toHaveBeenCalled();
      expect(loadVoidLoanPreview).not.toHaveBeenCalled();

      page['voidPaymentsFirst']();
      expect(page['voidLoanDialogVisible']()).toBe(false);
      expect(page['bulkVoidDialogVisible']()).toBe(true);
      expect([...page['selectedPaymentIds']()]).toEqual(['payment-1', 'payment-3']);
    });

    it('does not void before the database says what the void would do', async () => {
      selectedDetail.set(activeLoan([]));
      const page = await openPage();

      page['openVoidLoanDialog']();
      page['voidLoanModel'].set({ reasonCode: 'loan_created_error', customReason: '' });
      page['submitVoidLoan']();
      await new Promise((resolve) => setTimeout(resolve));

      expect(loadVoidLoanPreview).toHaveBeenCalledExactlyOnceWith('loan-1');
      expect(voidLoan).not.toHaveBeenCalled();
    });

    it('voids a loan without payments with the chosen reason', async () => {
      selectedDetail.set(activeLoan([{ id: 'payment-2', amount: 10, status: 'voided' }]));
      loadVoidLoanPreview.mockImplementation(async () => voidLoanPreview.set(preview));
      voidLoan.mockResolvedValue({
        loanId: 'loan-1',
        reversedAmount: 1250.5,
        reopenedLoanId: null,
        reopenedLoanStatus: null,
        closedRequestCount: 0,
      });
      const page = await openPage();
      const messages = TestBed.inject(MessageService);

      page['openVoidLoanDialog']();
      await vi.waitFor(() => expect(page['voidLoanPreview']()).toEqual(preview));
      page['voidLoanModel'].set({ reasonCode: 'loan_created_error', customReason: '' });
      page['submitVoidLoan']();

      await vi.waitFor(() => expect(page['voidLoanDialogVisible']()).toBe(false));
      expect(voidLoan).toHaveBeenCalledExactlyOnceWith({
        loanId: 'loan-1',
        reason: 'Préstamo registrado por error',
      });
      expect(messages.add).toHaveBeenCalledWith(
        expect.objectContaining({
          summary: 'Préstamo anulado',
          detail: `${formatPen(1250.5)} volvieron a la caja de Carmen Cobradora.`,
        }),
      );
    });
  });
});
