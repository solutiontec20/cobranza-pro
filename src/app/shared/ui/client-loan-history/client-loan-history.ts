import { NgTemplateOutlet } from '@angular/common';
import { Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ButtonModule } from 'primeng/button';
import { TagModule } from 'primeng/tag';

import { ClientLoanHistoryRow } from '../../../core/calculations/client-loan-history';
import { LoanFrequency } from '../../../core/models/loan.model';
import { EsDate } from '../../pipes/es-date';
import { PenCurrency } from '../../pipes/pen-currency';

const FREQUENCY_LABELS: Record<LoanFrequency, string> = {
  daily: 'diarias',
  weekly: 'semanales',
  monthly: 'mensuales',
};

/** Link to a loan's page, or `null` for the loan already open. */
export type ClientLoanLink = (row: ClientLoanHistoryRow) => string[] | null;

@Component({
  selector: 'app-client-loan-history',
  imports: [ButtonModule, EsDate, NgTemplateOutlet, PenCurrency, RouterLink, TagModule],
  host: { class: 'block' },
  template: `
    <section
      aria-labelledby="client-loan-history-title"
      class="rounded-xl border border-surface-200 bg-surface-0 p-4 shadow-sm sm:p-5 dark:border-surface-700 dark:bg-surface-900"
    >
      <h2
        id="client-loan-history-title"
        class="m-0 text-lg font-semibold text-surface-950 dark:text-surface-0"
      >
        Historial de préstamos
      </h2>
      <p class="mt-1 mb-4 text-sm text-surface-500 dark:text-surface-400">
        @if (rows().length === 1) {
          Este es el único préstamo del cliente.
        } @else if (rows().length > 1) {
          {{ rows().length }} préstamos del cliente, del más reciente al más antiguo. Abra uno para
          ver su cronograma y sus pagos.
        } @else {
          Préstamos anteriores y actuales del cliente.
        }
      </p>

      @if (error(); as message) {
        <div
          role="alert"
          class="flex flex-col gap-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700 sm:flex-row sm:items-center sm:justify-between dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
        >
          <span>{{ message }}</span>
          <button
            pButton
            type="button"
            size="small"
            severity="secondary"
            variant="outlined"
            (click)="retry.emit()"
          >
            <i class="pi pi-refresh" aria-hidden="true"></i> Reintentar
          </button>
        </div>
      } @else if (loading() && rows().length === 0) {
        <p class="m-0 text-sm text-surface-500 dark:text-surface-400" aria-live="polite">
          <i class="pi pi-spin pi-spinner mr-2" aria-hidden="true"></i>Cargando historial…
        </p>
      } @else {
        <ol class="m-0 flex list-none flex-col gap-2 p-0">
          @for (row of rows(); track row.id) {
            <li>
              @if (linkFor()(row); as link) {
                <a
                  [routerLink]="link"
                  class="block rounded-lg border border-surface-200 p-3 text-inherit no-underline transition-colors hover:border-primary-400 hover:bg-surface-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-500 dark:border-surface-700 dark:hover:bg-surface-800"
                >
                  <ng-container
                    [ngTemplateOutlet]="loanContent"
                    [ngTemplateOutletContext]="{ $implicit: row }"
                  />
                </a>
              } @else {
                <div
                  aria-current="page"
                  class="rounded-lg border-2 border-primary-500 bg-primary-50/40 p-3 dark:bg-primary-950/30"
                >
                  <ng-container
                    [ngTemplateOutlet]="loanContent"
                    [ngTemplateOutletContext]="{ $implicit: row }"
                  />
                </div>
              }
            </li>
          }
        </ol>
      }
    </section>

    <ng-template #loanContent let-row>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="m-0 font-semibold text-surface-950 dark:text-surface-0">
          Préstamo {{ row.sequence }}
          <span class="font-normal text-surface-500 dark:text-surface-400">
            · {{ row.startedOn | esDate }}
          </span>
        </p>
        <span class="flex items-center gap-2">
          @if (row.viewing) {
            <span class="text-xs font-semibold text-primary-700 dark:text-primary-300">Viendo</span>
          }
          <p-tag [severity]="row.statusSeverity" [value]="row.statusLabel" />
          @if (!row.viewing) {
            <i class="pi pi-angle-right text-surface-400" aria-hidden="true"></i>
          }
        </span>
      </div>
      <dl class="mt-3 mb-0 grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
        <div>
          <dt class="text-xs text-surface-500 dark:text-surface-400">Prestado</dt>
          <dd class="m-0 font-semibold tabular-nums">{{ row.principal | penCurrency }}</dd>
        </div>
        <div>
          <dt class="text-xs text-surface-500 dark:text-surface-400">Total</dt>
          <dd class="m-0 font-semibold tabular-nums">
            {{ row.totalAmount | penCurrency }}
            <span class="block text-xs font-normal text-surface-500 dark:text-surface-400">
              {{ row.installmentCount }} cuotas {{ frequencyLabel(row.frequency) }}
            </span>
          </dd>
        </div>
        <div>
          <dt class="text-xs text-surface-500 dark:text-surface-400">Pagado</dt>
          <dd class="m-0 font-semibold text-green-700 tabular-nums dark:text-green-400">
            {{ row.paidAmount | penCurrency }}
          </dd>
        </div>
        <div>
          @switch (row.balanceKind) {
            @case ('carried') {
              <dt class="text-xs text-surface-500 dark:text-surface-400">
                Trasladado a la renovación
              </dt>
              <dd class="m-0 font-semibold tabular-nums">
                {{ row.remainingAmount | penCurrency }}
              </dd>
            }
            @case ('voided') {
              <dt class="text-xs text-surface-500 dark:text-surface-400">Saldo</dt>
              <dd class="m-0 font-semibold">—</dd>
            }
            @default {
              <dt class="text-xs text-surface-500 dark:text-surface-400">Saldo pendiente</dt>
              <dd
                class="m-0 font-semibold tabular-nums"
                [class.text-red-600]="row.balanceKind === 'pending'"
                [class.dark:text-red-400]="row.balanceKind === 'pending'"
              >
                {{ row.remainingAmount | penCurrency }}
              </dd>
            }
          }
        </div>
      </dl>
    </ng-template>
  `,
})
export class ClientLoanHistory {
  readonly rows = input.required<ClientLoanHistoryRow[]>();
  readonly linkFor = input.required<ClientLoanLink>();
  readonly loading = input(false);
  readonly error = input<string | null>(null);
  readonly retry = output<void>();

  protected frequencyLabel(frequency: LoanFrequency): string {
    return FREQUENCY_LABELS[frequency];
  }
}
