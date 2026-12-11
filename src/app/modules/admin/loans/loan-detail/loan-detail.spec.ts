import { signal, WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { MessageService } from 'primeng/api';
import { currentLimaDate } from '../../../../core/calculations/date-time';
import {
  LoanDetail,
  RegisterLoanPaymentInput,
  RegisterLoanPaymentResult,
} from '../../../../core/models/loan.model';
import { AccessControlService } from '../../../../core/services/access-control.service';
import { LOAN_REPOSITORY } from '../../../../core/repositories/loan.repository';
import { LoansStore } from '../loans.store';
import LoanDetailPage from './loan-detail';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('LoanDetailPage', () => {
  const loadDetail = vi.fn<(loanId: string) => Promise<void>>();
  const registerPayment =
    vi.fn<(input: RegisterLoanPaymentInput) => Promise<RegisterLoanPaymentResult | null>>();
  let selectedDetail: WritableSignal<LoanDetail | null>;

  beforeEach(() => {
    loadDetail.mockReset().mockResolvedValue(undefined);
    registerPayment.mockReset();
    selectedDetail = signal<LoanDetail | null>(null);
    TestBed.configureTestingModule({
      providers: [
        {
          provide: LoansStore,
          useValue: {
            selectedDetail,
            loadDetail,
            registerPayment,
            paying: signal(false),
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
});
