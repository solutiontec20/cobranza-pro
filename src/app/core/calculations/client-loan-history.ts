import { ClientLoanSummary, LoanStatus } from '../models/loan.model';
import { roundMoney } from './money';

/**
 * - `pending`: still owed on this loan.
 * - `carried`: `renew_loan` moved the unpaid amount into the principal of the next loan, so it is
 *   not a debt of this loan anymore (showing it as pending would count it twice).
 * - `settled`: nothing left.
 * - `voided`: the loan was voided; it has no balance.
 */
export type ClientLoanBalanceKind = 'pending' | 'carried' | 'settled' | 'voided';

export type ClientLoanStatusSeverity = 'success' | 'secondary' | 'danger';

export interface ClientLoanHistoryRow extends ClientLoanSummary {
  /** 1 is the client's first loan. */
  sequence: number;
  viewing: boolean;
  balanceKind: ClientLoanBalanceKind;
  statusLabel: string;
  statusSeverity: ClientLoanStatusSeverity;
}

/** Figures of the loan open on the page, which are fresher than the loaded history. */
export interface ViewedLoanFigures {
  id: string;
  status: LoanStatus;
  totalAmount: number;
  balance: number;
}

const STATUS_LABELS: Record<LoanStatus, string> = {
  active: 'Activo',
  paid: 'Pagado',
  renewed: 'Renovado',
  voided: 'Anulado',
};

function balanceKind(status: LoanStatus, remainingAmount: number): ClientLoanBalanceKind {
  if (status === 'voided') return 'voided';
  if (remainingAmount <= 0) return 'settled';
  return status === 'renewed' ? 'carried' : 'pending';
}

function statusSeverity(status: LoanStatus): ClientLoanStatusSeverity {
  if (status === 'active') return 'success';
  return status === 'voided' ? 'danger' : 'secondary';
}

/** Rows for the client's loan history, newest first, as returned by the repository. */
export function buildClientLoanHistory(
  loans: readonly ClientLoanSummary[],
  viewed: ViewedLoanFigures | null,
): ClientLoanHistoryRow[] {
  return loans.map((loan, index) => {
    const live = viewed && viewed.id === loan.id ? liveFigures(viewed) : {};
    const row = { ...loan, ...live };

    return {
      ...row,
      sequence: loans.length - index,
      viewing: viewed?.id === loan.id,
      balanceKind: balanceKind(row.status, row.remainingAmount),
      statusLabel: STATUS_LABELS[row.status],
      statusSeverity: statusSeverity(row.status),
    };
  });
}

function liveFigures(viewed: ViewedLoanFigures): Partial<ClientLoanSummary> {
  // A voided loan shows no balance, but nothing was paid either: keep the history's amounts.
  if (viewed.status === 'voided') return { status: viewed.status };

  return {
    status: viewed.status,
    totalAmount: viewed.totalAmount,
    paidAmount: roundMoney(Math.max(0, viewed.totalAmount - viewed.balance)),
    remainingAmount: viewed.balance,
  };
}

/**
 * The loan the collector's client page works with: the newest one that is not voided, the same
 * rule the repository applies when it opens that page.
 */
export function currentClientLoanId(loans: readonly ClientLoanSummary[]): string | null {
  return loans.find((loan) => loan.status !== 'voided')?.id ?? null;
}
