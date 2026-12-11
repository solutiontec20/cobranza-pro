import { describe, expect, it } from 'vitest';

import { ClientLoanSummary } from '../models/loan.model';
import { buildClientLoanHistory, currentClientLoanId } from './client-loan-history';

const summary = (overrides: Partial<ClientLoanSummary>): ClientLoanSummary => ({
  id: 'loan',
  status: 'active',
  startedOn: '2026-12-01',
  principal: 400,
  totalAmount: 480,
  installmentCount: 4,
  frequency: 'weekly',
  paidAmount: 0,
  remainingAmount: 480,
  previousLoanId: null,
  createdAt: '2026-12-01T15:00:00Z',
  ...overrides,
});

// Newest first, the order the repository returns.
const loans: ClientLoanSummary[] = [
  summary({ id: 'loan-3', previousLoanId: 'loan-2', createdAt: '2026-12-04T15:00:00Z' }),
  summary({
    id: 'loan-2',
    status: 'renewed',
    paidAmount: 380,
    remainingAmount: 100,
    previousLoanId: 'loan-1',
    createdAt: '2026-11-01T15:00:00Z',
  }),
  summary({
    id: 'loan-1',
    status: 'paid',
    paidAmount: 480,
    remainingAmount: 0,
    createdAt: '2026-10-01T15:00:00Z',
  }),
];

describe('buildClientLoanHistory', () => {
  it('numbers the loans from the oldest one and keeps the newest first', () => {
    const rows = buildClientLoanHistory(loans, null);

    expect(rows.map((row) => [row.id, row.sequence])).toEqual([
      ['loan-3', 3],
      ['loan-2', 2],
      ['loan-1', 1],
    ]);
  });

  it('marks only the loan being viewed', () => {
    const rows = buildClientLoanHistory(loans, {
      id: 'loan-2',
      status: 'renewed',
      totalAmount: 480,
      balance: 100,
    });

    expect(rows.map((row) => row.viewing)).toEqual([false, true, false]);
  });

  it('shows a renewed balance as carried to the renewal, never as a pending debt', () => {
    const rows = buildClientLoanHistory(loans, null);

    expect(rows.map((row) => row.balanceKind)).toEqual(['pending', 'carried', 'settled']);
    expect(rows.map((row) => row.statusLabel)).toEqual(['Activo', 'Renovado', 'Pagado']);
  });

  it('treats a renewal made after full payment as settled', () => {
    const [row] = buildClientLoanHistory(
      [summary({ status: 'renewed', paidAmount: 480, remainingAmount: 0 })],
      null,
    );

    expect(row.balanceKind).toBe('settled');
  });

  it('shows no balance for voided loans', () => {
    const [row] = buildClientLoanHistory([summary({ status: 'voided' })], null);

    expect(row.balanceKind).toBe('voided');
    expect(row.statusSeverity).toBe('danger');
  });

  it('uses the live figures of the loan being viewed after a new payment', () => {
    const [current] = buildClientLoanHistory(loans, {
      id: 'loan-3',
      status: 'active',
      totalAmount: 480,
      balance: 360,
    });

    expect(current.paidAmount).toBe(120);
    expect(current.remainingAmount).toBe(360);
  });

  it('reflects a loan that became paid on this page', () => {
    const [current] = buildClientLoanHistory(loans, {
      id: 'loan-3',
      status: 'paid',
      totalAmount: 480,
      balance: 0,
    });

    expect(current.status).toBe('paid');
    expect(current.balanceKind).toBe('settled');
  });

  it('never shows a loan voided on this page as paid', () => {
    const [current] = buildClientLoanHistory(loans, {
      id: 'loan-3',
      status: 'voided',
      totalAmount: 480,
      balance: 0,
    });

    expect(current.status).toBe('voided');
    expect(current.paidAmount).toBe(0);
    expect(current.balanceKind).toBe('voided');
  });
});

describe('currentClientLoanId', () => {
  it('is the newest loan that is not voided', () => {
    const history = [
      summary({ id: 'voided-renewal', status: 'voided', previousLoanId: 'reopened' }),
      summary({ id: 'reopened', status: 'active' }),
      summary({ id: 'oldest', status: 'paid' }),
    ];

    expect(currentClientLoanId(history)).toBe('reopened');
    expect(currentClientLoanId([summary({ id: 'only', status: 'voided' })])).toBeNull();
  });
});
