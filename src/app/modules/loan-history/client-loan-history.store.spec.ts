import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { ClientLoanSummary } from '../../core/models/loan.model';
import { LOAN_REPOSITORY, LoanRepository } from '../../core/repositories/loan.repository';
import { ClientLoanHistoryQuery, ClientLoanHistoryStore } from './client-loan-history.store';

const loan = (id: string): ClientLoanSummary => ({
  id,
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
});

describe('ClientLoanHistoryStore', () => {
  const listClientLoans = vi.fn<LoanRepository['listClientLoans']>();
  let store: ClientLoanHistoryStore;
  const query = signal<ClientLoanHistoryQuery | null>(null);

  beforeEach(() => {
    listClientLoans.mockReset();
    query.set(null);
    TestBed.configureTestingModule({
      providers: [
        ClientLoanHistoryStore,
        { provide: LOAN_REPOSITORY, useValue: { listClientLoans } },
      ],
    });
    store = TestBed.inject(ClientLoanHistoryStore);
    store.track(() => query());
  });

  it('does not query until the page knows which client it shows', async () => {
    await TestBed.tick();

    expect(listClientLoans).not.toHaveBeenCalled();
    expect(store.loans()).toEqual([]);
  });

  it('loads the history of the tracked client', async () => {
    listClientLoans.mockResolvedValue([loan('loan-2'), loan('loan-1')]);

    query.set({ clientId: 'customer-1', viewingLoanId: 'loan-2' });

    await vi.waitFor(() =>
      expect(store.loans().map((item) => item.id)).toEqual(['loan-2', 'loan-1']),
    );
    expect(listClientLoans).toHaveBeenCalledWith('customer-1', expect.any(AbortSignal));
  });

  it('reloads when the page opens another loan, so a renewal shows up', async () => {
    listClientLoans.mockResolvedValueOnce([loan('loan-1')]);
    query.set({ clientId: 'customer-1', viewingLoanId: 'loan-1' });
    await vi.waitFor(() => expect(store.loans()).toHaveLength(1));

    listClientLoans.mockResolvedValueOnce([loan('loan-2'), loan('loan-1')]);
    query.set({ clientId: 'customer-1', viewingLoanId: 'loan-2' });

    await vi.waitFor(() => expect(store.loans()).toHaveLength(2));
    expect(listClientLoans).toHaveBeenCalledTimes(2);
  });

  it('exposes a user-facing message when the history fails', async () => {
    listClientLoans.mockRejectedValue(new Error('network down'));

    query.set({ clientId: 'customer-1', viewingLoanId: 'loan-1' });

    await vi.waitFor(() =>
      expect(store.error()).toBe('No se pudo cargar el historial de préstamos del cliente.'),
    );
    expect(store.loans()).toEqual([]);
  });
});
