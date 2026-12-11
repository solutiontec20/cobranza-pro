import { Component, computed, input, output } from '@angular/core';
import { ButtonDirective } from 'primeng/button';
import { TagModule } from 'primeng/tag';
import { CollectionClient } from '../../../modules/collector/collection.model';
import { PenCurrency } from '../../pipes/pen-currency';

@Component({
  selector: 'app-collection-client-card',
  imports: [ButtonDirective, PenCurrency, TagModule],
  host: { class: 'block min-w-0' },
  template: `
    <article
      class="@container overflow-hidden rounded-xl border border-surface-200 bg-surface-0 shadow-sm dark:border-surface-700 dark:bg-surface-900"
      [class.border-l-4]="client().risk !== 'current' && client().risk !== 'paid'"
      [class.border-l-yellow-500]="client().risk === 'warning'"
      [class.border-l-orange-500]="client().risk === 'late'"
      [class.border-l-red-600]="client().risk === 'defaulted'"
    >
      <div class="p-4 sm:p-5">
        <header class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <h3 class="m-0 line-clamp-2 text-lg font-semibold break-words text-surface-950 dark:text-surface-0">
              {{ client().fullName }}
            </h3>
            <p class="mt-1 mb-0 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-surface-500 dark:text-surface-400">
              <span>DNI {{ client().dni }}</span>
              <span aria-hidden="true">·</span>
              <span class="truncate"><i class="pi pi-map-marker mr-1" aria-hidden="true"></i>{{ shortAddress() }}</span>
            </p>
          </div>
          <div class="flex shrink-0 flex-col items-end gap-1.5">
            <p-tag [severity]="severity()" [value]="riskLabel()" />
            @if (client().paidToday) {
              <span class="text-xs font-medium text-green-700 dark:text-green-400">
                <i class="pi pi-check-circle mr-1" aria-hidden="true"></i>Pagó hoy
              </span>
            }
          </div>
        </header>

        <!--
          Rows until the three amounts fit side by side. ch is the width of a digit in the font the
          device actually uses (Inter is not loaded), so wide fonts switch later. 48ch fits a
          five-digit balance in Roboto, Segoe UI, Arial, Inter, Noto Sans, DejaVu Sans and Verdana.
        -->
        <dl class="mt-4 grid grid-cols-1 divide-y divide-surface-200 rounded-lg bg-surface-50 py-1 @min-[48ch]:grid-cols-3 @min-[48ch]:divide-x @min-[48ch]:divide-y-0 @min-[48ch]:py-3 dark:divide-surface-700 dark:bg-surface-800/70">
          <div class="flex items-baseline justify-between gap-3 px-3 py-2 @min-[48ch]:block @min-[48ch]:py-0">
            <dt class="text-xs text-surface-500 dark:text-surface-400">Cuota</dt>
            <dd class="m-0 font-semibold tabular-nums text-surface-950 @min-[48ch]:mt-1 dark:text-surface-0">
              {{ client().installmentAmount | penCurrency }}
            </dd>
          </div>
          <div class="flex items-baseline justify-between gap-3 px-3 py-2 @min-[48ch]:block @min-[48ch]:py-0">
            <dt class="text-xs text-surface-500 dark:text-surface-400">Saldo</dt>
            <dd class="m-0 font-semibold tabular-nums text-surface-950 @min-[48ch]:mt-1 dark:text-surface-0">
              {{ client().balance | penCurrency }}
            </dd>
          </div>
          <div class="flex items-baseline justify-between gap-3 px-3 py-2 @min-[48ch]:block @min-[48ch]:py-0">
            <dt class="text-xs text-surface-500 dark:text-surface-400">Atraso</dt>
            <dd
              class="m-0 font-semibold tabular-nums @min-[48ch]:mt-1"
              [class.text-red-600]="client().risk === 'defaulted'"
              [class.text-orange-600]="client().risk === 'late'"
              [class.text-yellow-700]="client().risk === 'warning'"
              [class.text-green-700]="client().overdueDays === 0"
            >
              {{ client().overdueDays }} días
            </dd>
          </div>
        </dl>

        <footer class="mt-4 flex items-center gap-2">
          <a
            class="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-surface-300 text-surface-600 hover:bg-surface-100 focus-visible:ring-2 focus-visible:ring-primary-500 dark:border-surface-600 dark:text-surface-300 dark:hover:bg-surface-800"
            [href]="'tel:+51' + client().phone"
            [attr.aria-label]="'Llamar a ' + client().fullName"
          >
            <i class="pi pi-phone" aria-hidden="true"></i>
          </a>
          <a
            class="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-surface-300 text-surface-600 hover:bg-surface-100 focus-visible:ring-2 focus-visible:ring-primary-500 dark:border-surface-600 dark:text-surface-300 dark:hover:bg-surface-800"
            [href]="mapUrl()"
            target="_blank"
            rel="noreferrer"
            [attr.aria-label]="'Abrir ubicación de ' + client().fullName"
          >
            <i class="pi pi-map-marker" aria-hidden="true"></i>
          </a>
          <button
            pButton
            type="button"
            class="ml-auto min-h-10 flex-1 sm:flex-none"
            (click)="paymentRequested.emit(client())"
          >
            <i [class]="actionIcon()" aria-hidden="true"></i>
            {{ actionLabel() }}
          </button>
        </footer>
      </div>
    </article>
  `,
})
export class CollectionClientCard {
  readonly client = input.required<CollectionClient>();
  readonly paymentRequested = output<CollectionClient>();

  readonly shortAddress = computed(() => this.client().address.split(',')[0]);
  readonly mapUrl = computed(
    () =>
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(this.client().address)}`,
  );
  readonly severity = computed(() => {
    switch (this.client().risk) {
      case 'current':
      case 'paid':
        return 'success' as const;
      case 'warning':
        return 'warn' as const;
      case 'late':
        return 'warn' as const;
      case 'defaulted':
        return 'danger' as const;
    }
  });
  readonly riskLabel = computed(() => {
    const client = this.client();
    switch (client.risk) {
      case 'current':
        return 'Al día';
      case 'paid':
        return 'Préstamo pagado';
      case 'warning':
      case 'late':
        return `Atraso: ${client.overdueDays} d`;
      case 'defaulted':
        return `Moroso: ${client.overdueDays} d`;
    }
  });
  /**
   * The card's single action always navigates to the client detail screen (see
   * `CollectorDashboard.requestPayment` / `CollectorClients.goToDetail`) — it must never be
   * disabled, because clients without an active loan with balance are exactly the ones who need
   * to reach the detail screen to renew or create a loan.
   */
  readonly actionLabel = computed(() =>
    this.client().loanStatus === 'ACTIVE' && this.client().balance > 0 ? 'Cobrar' : 'Ver detalle',
  );
  readonly actionIcon = computed(() =>
    this.client().loanStatus === 'ACTIVE' && this.client().balance > 0
      ? 'pi pi-wallet'
      : 'pi pi-arrow-right',
  );
}
