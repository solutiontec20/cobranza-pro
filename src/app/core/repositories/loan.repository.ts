import { InjectionToken } from '@angular/core';
import {
  BulkVoidLoanPaymentsInput,
  BulkVoidLoanPaymentsResult,
  ClientLoanSummary,
  CreateLoanInput,
  Loan,
  LoanClientOption,
  LoanCollectorOption,
  LoanDetail,
  LoanInstallment,
  LoanListPage,
  LoanListQuery,
  RegisterLoanPaymentInput,
  RegisterLoanPaymentResult,
  RenewLoanInput,
  RenewLoanResult,
  UpdateLoanInput,
  VoidLoanInput,
  VoidLoanPaymentInput,
  VoidLoanPaymentResult,
  VoidLoanPreview,
  VoidLoanResult,
} from '../models/loan.model';

export interface LoanRepository {
  listPage(query: LoanListQuery): Promise<LoanListPage>;

  listAvailableClients(): Promise<LoanClientOption[]>;

  listCollectorOptions(): Promise<LoanCollectorOption[]>;

  getSchedule(loanId: string): Promise<LoanInstallment[]>;

  getDetail(loanId: string): Promise<LoanDetail>;

  /** Every loan of a client (renewed, paid and voided included), newest first. */
  listClientLoans(clientId: string, abortSignal?: AbortSignal): Promise<ClientLoanSummary[]>;

  create(input: CreateLoanInput): Promise<Loan>;

  update(input: UpdateLoanInput): Promise<Loan>;

  registerPayment(input: RegisterLoanPaymentInput): Promise<RegisterLoanPaymentResult>;

  voidPayment(input: VoidLoanPaymentInput): Promise<VoidLoanPaymentResult>;

  voidPaymentsBulk(input: BulkVoidLoanPaymentsInput): Promise<BulkVoidLoanPaymentsResult>;

  /** What voiding the loan would do, read from the ledger, for the confirmation dialog. */
  getVoidLoanPreview(loanId: string): Promise<VoidLoanPreview>;

  /** Voids an active loan without payments; a renewal also reopens the loan it replaced. */
  voidLoan(input: VoidLoanInput): Promise<VoidLoanResult>;

  renew(input: RenewLoanInput): Promise<RenewLoanResult>;
}

export const LOAN_REPOSITORY = new InjectionToken<LoanRepository>('LOAN_REPOSITORY');
