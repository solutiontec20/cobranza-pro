import { computed, inject, Injectable, signal } from '@angular/core';
import { calculateExpectedCash } from '../../../core/calculations/cash-closure-calculations';
import { currentLimaDate } from '../../../core/calculations/date-time';
import { AppError } from '../../../core/errors/app-error';
import {
  CollectorCashDay,
  RegisterCashOpeningInput,
  ReviewCashAllowanceRequestInput,
  ReviewCashExpenseInput,
} from '../../../core/models/cash-closure.model';
import { CASH_CLOSURE_REPOSITORY } from '../../../core/repositories/cash-closure.repository';

/**
 * Admin/supervisor overview of every active collector's cash closure for a given business date:
 * register opening float, review allowance/expense requests, and validate submitted closures.
 */
@Injectable()
export class CashClosureStore {
  private readonly repository = inject(CASH_CLOSURE_REPOSITORY);
  private loadRequestSequence = 0;

  readonly businessDate = signal(currentLimaDate());
  readonly days = signal<CollectorCashDay[]>([]);
  readonly selectedCollectorId = signal<string | null>(null);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);

  readonly selectedDay = computed(() => {
    const id = this.selectedCollectorId();
    return id ? (this.days().find((day) => day.collectorId === id) ?? null) : null;
  });
  readonly selectedExpectedCash = computed(() => {
    const day = this.selectedDay();
    return day ? calculateExpectedCash(day.breakdown) : 0;
  });
  readonly pendingExpenseCount = computed(() =>
    this.days().reduce(
      (total, day) => total + day.expenses.filter((expense) => expense.status === 'pending').length,
      0,
    ),
  );
  readonly pendingAllowanceCount = computed(() =>
    this.days().reduce(
      (total, day) =>
        total + day.allowanceRequests.filter((request) => request.status === 'pending').length,
      0,
    ),
  );

  async load(): Promise<void> {
    const requestSequence = ++this.loadRequestSequence;
    this.loading.set(true);
    this.error.set(null);

    try {
      const days = await this.repository.listDay(this.businessDate());
      if (requestSequence !== this.loadRequestSequence) return;
      this.days.set(days);
      if (this.selectedCollectorId() === null && days.length > 0) {
        this.selectedCollectorId.set(days[0].collectorId);
      }
    } catch (error) {
      if (requestSequence !== this.loadRequestSequence) return;
      this.error.set(this.messageFrom(error, 'No se pudo cargar el cierre de caja.'));
    } finally {
      if (requestSequence === this.loadRequestSequence) this.loading.set(false);
    }
  }

  setBusinessDate(businessDate: string): void {
    this.businessDate.set(businessDate);
    void this.load();
  }

  selectCollector(collectorId: string): void {
    this.selectedCollectorId.set(collectorId);
    this.clearError();
  }

  async registerOpening(input: Omit<RegisterCashOpeningInput, 'businessDate'>): Promise<boolean> {
    return this.mutate(
      () => this.repository.registerOpening({ ...input, businessDate: this.businessDate() }),
      'La apertura se registró, pero no se pudo actualizar la información.',
    );
  }

  async reviewAllowanceRequest(input: ReviewCashAllowanceRequestInput): Promise<boolean> {
    return this.mutate(
      () => this.repository.reviewAllowanceRequest(input),
      'La revisión del viático se guardó, pero no se pudo actualizar la información.',
    );
  }

  async reviewExpense(input: ReviewCashExpenseInput): Promise<boolean> {
    return this.mutate(
      () => this.repository.reviewExpense(input),
      'La revisión del gasto se guardó, pero no se pudo actualizar la información.',
    );
  }

  async validateClosure(closureId: string, observation: string): Promise<boolean> {
    return this.mutate(
      () => this.repository.validateClosure({ closureId, observation }),
      'El cierre de caja se validó, pero no se pudo actualizar la información.',
    );
  }

  clearError(): void {
    this.error.set(null);
  }

  private async mutate(
    action: () => Promise<unknown>,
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
      this.error.set(this.messageFrom(error, 'No se pudo completar la operación.'));
      return false;
    } finally {
      this.saving.set(false);
    }
  }

  private messageFrom(error: unknown, fallback: string): string {
    return AppError.from(error).message || fallback;
  }
}
