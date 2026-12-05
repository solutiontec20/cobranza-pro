import { computed, inject, Injectable, signal } from '@angular/core';
import { calculateExpectedCash } from '../../../core/calculations/cash-closure-calculations';
import { currentLimaDate } from '../../../core/calculations/date-time';
import { AppError } from '../../../core/errors/app-error';
import {
  CollectorCashDay,
  RequestCashAllowanceInput,
  RequestCashExpenseInput,
} from '../../../core/models/cash-closure.model';
import { CASH_CLOSURE_REPOSITORY } from '../../../core/repositories/cash-closure.repository';

/**
 * The collector's own daily cash closure screen: view today's breakdown, request allowances or
 * expenses, and submit the closure. Registering the opening float and reviewing requests are
 * admin/supervisor-only actions (see `modules/admin/cash-closure/cash-closure.store.ts`).
 */
@Injectable()
export class CollectorCashClosureStore {
  private readonly repository = inject(CASH_CLOSURE_REPOSITORY);

  readonly businessDate = signal(currentLimaDate());
  readonly day = signal<CollectorCashDay | null>(null);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);

  readonly expectedCash = computed(() => {
    const day = this.day();
    return day ? calculateExpectedCash(day.breakdown) : 0;
  });

  async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);

    try {
      this.day.set(await this.repository.getOwnDay(this.businessDate()));
    } catch (error) {
      this.error.set(this.messageFrom(error, 'No se pudo cargar el cierre de caja.'));
    } finally {
      this.loading.set(false);
    }
  }

  async requestExpense(
    input: Omit<RequestCashExpenseInput, 'collectorId' | 'businessDate'>,
  ): Promise<boolean> {
    return this.mutate(
      () => this.repository.requestExpense({ ...input, businessDate: this.businessDate() }),
      'No se pudo registrar el gasto.',
      'El gasto se registró, pero no se pudo actualizar la información.',
    );
  }

  async requestAllowance(input: Omit<RequestCashAllowanceInput, 'businessDate'>): Promise<boolean> {
    return this.mutate(
      () => this.repository.requestAllowance({ ...input, businessDate: this.businessDate() }),
      'No se pudo solicitar el viático.',
      'El viático se solicitó, pero no se pudo actualizar la información.',
    );
  }

  async submitClosure(deliveredAmount: number, observation: string): Promise<boolean> {
    return this.mutate(
      () =>
        this.repository.submitClosure({
          businessDate: this.businessDate(),
          deliveredAmount,
          observation,
        }),
      'No se pudo enviar el cierre de caja.',
      'El cierre de caja se envió, pero no se pudo actualizar la información.',
    );
  }

  clearError(): void {
    this.error.set(null);
  }

  private async mutate(
    action: () => Promise<unknown>,
    failureMessage: string,
    refreshFailedMessage: string,
  ): Promise<boolean> {
    this.saving.set(true);
    this.error.set(null);

    try {
      await action();
      // load() never throws: a failed refresh only sets error(), and the write already happened.
      await this.load();
      const refreshError = this.error();
      if (refreshError !== null) this.error.set(`${refreshFailedMessage} ${refreshError}`);
      return true;
    } catch (error) {
      this.error.set(this.messageFrom(error, failureMessage));
      return false;
    } finally {
      this.saving.set(false);
    }
  }

  private messageFrom(error: unknown, fallback: string): string {
    return AppError.from(error).message || fallback;
  }
}
