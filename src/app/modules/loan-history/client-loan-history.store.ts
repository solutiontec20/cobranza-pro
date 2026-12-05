import { computed, inject, Injectable, resource, signal } from '@angular/core';

import { AppError } from '../../core/errors/app-error';
import { ClientLoanSummary } from '../../core/models/loan.model';
import { LOAN_REPOSITORY } from '../../core/repositories/loan.repository';

export interface ClientLoanHistoryQuery {
  clientId: string;
  /** Part of the query so opening another loan (for example right after a renewal) reloads it. */
  viewingLoanId: string;
}

const NO_LOANS: ClientLoanSummary[] = [];

/**
 * Every loan of the client shown on a loan page. The page hands over a reactive query with
 * `track()`; the history follows it without an `effect()`, and a late response can never replace
 * the history of a newer selection.
 */
@Injectable()
export class ClientLoanHistoryStore {
  private readonly repository = inject(LOAN_REPOSITORY);
  private readonly source = signal<() => ClientLoanHistoryQuery | null>(() => null);

  private readonly history = resource({
    params: () => this.source()() ?? undefined,
    loader: ({ params, abortSignal }) =>
      this.repository.listClientLoans(params.clientId, abortSignal),
  });

  readonly loans = computed(() => (this.history.hasValue() ? this.history.value() : NO_LOANS));
  readonly loading = computed(() => this.history.isLoading());
  readonly error = computed(() => {
    const error = this.history.error();
    if (!error) return null;
    // Adapters translate every Supabase failure into a Spanish AppError; anything else stays generic.
    return error instanceof AppError
      ? error.message
      : 'No se pudo cargar el historial de préstamos del cliente.';
  });

  track(query: () => ClientLoanHistoryQuery | null): void {
    this.source.set(query);
  }

  reload(): void {
    this.history.reload();
  }
}
