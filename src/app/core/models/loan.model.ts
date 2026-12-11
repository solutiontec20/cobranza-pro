export type LoanStatus = 'active' | 'paid' | 'renewed' | 'voided';

export type LoanFrequency = 'daily' | 'weekly' | 'monthly';

export type LoanInstallmentStatus = 'pending' | 'partial' | 'overdue' | 'paid';

export type LoanPaymentMethod = 'cash' | 'yape' | 'plin' | 'transfer';

export interface Loan {
  id: string;
  clientId: string;

  principal: number;
  interestRate: number;
  totalAmount: number;
  disbursedAmount: number;

  installmentCount: number;
  frequency: LoanFrequency;

  startedOn: string;
  firstDueOn: string;

  status: LoanStatus;
  createdAt: string;
}

export interface LoanListItem {
  id: string;

  clientId: string;
  clientName: string;
  clientDni: string;

  collectorId: string;
  collectorName: string;

  principal: number;
  interestRate: number;
  totalAmount: number;

  installmentAmount: number;
  installmentCount: number;

  frequency: LoanFrequency;

  balance: number;
  status: LoanStatus;

  startedOn: string;
  endDate: string;
  createdAt: string;
}

export interface LoanListQuery {
  pageIndex: number;
  pageSize: number;
  search: string;
  status: LoanStatus | null;
  collectorId: string | null;
  frequency: LoanFrequency | null;
}

export interface LoanListPage {
  items: LoanListItem[];
  total: number;
}

export interface LoanCollectorOption {
  id: string;
  fullName: string;
}

export interface LoanClientOption {
  id: string;
  dni: string;
  fullName: string;

  collectorId: string;
  collectorName: string;
}

export interface LoanInstallment {
  id: string;
  loanId: string;
  installmentNumber: number;
  dueDate: string;
  scheduledAmount: number;
  paidAmount: number;
  outstandingAmount: number;
  status: LoanInstallmentStatus;
  overdueDays: number;
}

export interface LoanDetailClient {
  id: string;
  dni: string;
  fullName: string;
  phone: string | null;
  address: string | null;
  notes: string | null;
  collectorId: string;
  collectorName: string;
}

export interface LoanPaymentRecord {
  id: string;
  amount: number;
  paymentMethod: string;
  paidAt: string;
  businessDate: string;
  status: 'posted' | 'voided';
  notes: string | null;
  collectorId: string;
  collectorName: string;
  voidReason: string | null;
}

export interface LoanDetail {
  loan: LoanListItem;
  client: LoanDetailClient;
  installments: LoanInstallment[];
  payments: LoanPaymentRecord[];
  lifecycle: LoanLifecycle;
}

/** How the loan ended. */
export interface LoanLifecycle {
  /** The loan this one renewed. */
  previousLoanId: string | null;
  /** Set once the loan is paid, renewed or voided. */
  closedAt: string | null;
  closeReason: string | null;
  /** Cash a void gave back, from the ledger. Null unless the voided loan had a disbursement. */
  voidReversal: LoanVoidReversal | null;
}

export interface LoanVoidReversal {
  amount: number;
  /** Cash day (`YYYY-MM-DD`) the reversal counts on. */
  businessDate: string;
  collectorName: string;
}

/** One loan of a client, with the amounts paid by posted payments (voided ones never count). */
export interface ClientLoanSummary {
  id: string;
  status: LoanStatus;
  startedOn: string;
  principal: number;
  totalAmount: number;
  installmentCount: number;
  frequency: LoanFrequency;
  paidAmount: number;
  remainingAmount: number;
  previousLoanId: string | null;
  createdAt: string;
}

export interface CreateLoanInput {
  clientId: string;
  principal: number;
  interestRate: number;

  frequency: LoanFrequency;
  installmentCount: number;

  startedOn: string;
  firstDueOn: string;
}

export interface UpdateLoanInput {
  loanId: string;
  principal: number;
  interestRate: number;

  frequency: LoanFrequency;
  installmentCount: number;

  startedOn: string;
  reason: string;
}

export interface RenewLoanInput {
  loanId: string;
  principal: number;
  interestRate: number;

  frequency: LoanFrequency;
  installmentCount: number;

  startedOn: string;
}

export interface RenewLoanResult {
  loanId: string;
  clientId: string;
  previousLoanId: string;
  totalAmount: number;
  disbursedAmount: number;
  baseInstallmentAmount: number;
  lastInstallmentAmount: number;
  firstDueOn: string;
}

export interface RegisterLoanPaymentInput {
  loanId: string;
  amount: number;
  paymentMethod: LoanPaymentMethod;
  /**
   * Lima business date the money was received (`YYYY-MM-DD`). Omitted or today means now. Only
   * administrators and supervisors can backdate: the database ignores it for collectors.
   */
  paidOn?: string;
  notes: string;
  /** Id of this payment attempt: repeating it returns the payment it registered. */
  operationId: string;
}

export interface RegisterLoanPaymentResult {
  paymentId: string;
  allocatedAmount: number;
  remainingBalance: number;
  resultingLoanStatus: LoanStatus;
}

export interface VoidLoanPaymentInput {
  paymentId: string;
  loanId: string;
  reason: string;
}

export interface VoidLoanPaymentResult {
  paymentId: string;
  loanId: string;
  remainingBalance: number;
}

export interface BulkVoidLoanPaymentsInput {
  loanId: string;
  paymentIds: string[];
  reason: string;
}

export interface BulkVoidLoanPaymentsResult {
  loanId: string;
  voidedCount: number;
  voidedAmount: number;
  remainingBalance: number;
}

export interface VoidLoanInput {
  loanId: string;
  reason: string;
}

/** What voiding the loan would do, computed by the database from the ledger. */
export interface VoidLoanPreview {
  loanId: string;
  /** Disbursed cash that goes back; 0 when the ledger has no disbursement for the loan. */
  reversedAmount: number;
  /** Collector who received the disbursement, whose cash gets it back. */
  cashCollectorName: string | null;
  /** Cash day of the disbursement (`YYYY-MM-DD`). */
  disbursedOn: string | null;
  /** Cash day the reversal will count on: today when the disbursement day is already validated. */
  cashBusinessDate: string | null;
  /** When the loan is a renewal: the loan it replaced and what that loan still owes. */
  previousLoanId: string | null;
  previousLoanOutstanding: number | null;
  /** Pending correction requests the void will close. */
  pendingRequestCount: number;
}

export interface VoidLoanResult {
  loanId: string;
  /** Disbursed cash that went back to the collector's cash day. */
  reversedAmount: number;
  /** When the voided loan was a renewal: the loan it had replaced, reopened with its balance. */
  reopenedLoanId: string | null;
  reopenedLoanStatus: LoanStatus | null;
  /** Pending correction requests of the loan that the void closed. */
  closedRequestCount: number;
}
