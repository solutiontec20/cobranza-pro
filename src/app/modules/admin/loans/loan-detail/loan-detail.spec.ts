import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { MessageService } from 'primeng/api';
import { AccessControlService } from '../../../../core/services/access-control.service';
import { LOAN_REPOSITORY } from '../../../../core/repositories/loan.repository';
import { LoansStore } from '../loans.store';
import LoanDetailPage from './loan-detail';

describe('LoanDetailPage', () => {
  const loadDetail = vi.fn<(loanId: string) => Promise<void>>();

  beforeEach(() => {
    loadDetail.mockReset().mockResolvedValue(undefined);
    TestBed.configureTestingModule({
      providers: [
        { provide: LoansStore, useValue: { selectedDetail: signal(null), loadDetail } },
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
});
