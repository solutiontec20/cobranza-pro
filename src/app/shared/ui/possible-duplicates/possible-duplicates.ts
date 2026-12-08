import { Component, computed, input, output } from '@angular/core';
import { ButtonModule } from 'primeng/button';
import { MessageModule } from 'primeng/message';
import { TagModule } from 'primeng/tag';
import { PossibleDuplicateCustomer } from '../../../core/models/possible-duplicate.model';

/** "¿Es este cliente?" warning of the customer forms, listing who may be the same person. */
@Component({
  selector: 'app-possible-duplicates',
  imports: [ButtonModule, MessageModule, TagModule],
  host: { class: 'block' },
  template: `
    <p-message severity="warn" styleClass="w-full" role="status">
      <div class="flex w-full flex-col gap-3">
        <div>
          <p class="m-0 font-semibold">¿Es este cliente?</p>
          <p class="m-0 mt-1 text-sm">{{ hint() }}</p>
        </div>
        <ul class="m-0 flex list-none flex-col gap-2 p-0">
          @for (row of rows(); track row.match.customerId) {
            <li
              class="flex flex-col gap-2 rounded-lg border border-surface bg-surface-0 p-3 text-color sm:flex-row sm:items-center sm:justify-between dark:bg-surface-900"
            >
              <div class="min-w-0">
                <p class="m-0 font-medium">{{ row.match.fullName }}</p>
                <p class="m-0 mt-1 text-sm text-muted-color">
                  DNI {{ row.match.dni }} · {{ row.match.phone || 'Sin teléfono' }}
                  @if (showCollector()) {
                    · {{ row.match.collectorName }}
                  }
                </p>
                <div class="mt-2 flex flex-wrap gap-1">
                  @for (reason of row.reasons; track reason) {
                    <p-tag [value]="reason" severity="warn" />
                  }
                  @if (!row.match.active) {
                    <p-tag value="Inactivo" severity="secondary" />
                  }
                  @if (row.match.hasActiveLoan) {
                    <p-tag value="Préstamo activo" severity="info" />
                  }
                </div>
              </div>
              @if (canOpen()) {
                <button
                  pButton
                  type="button"
                  size="small"
                  severity="secondary"
                  [outlined]="true"
                  class="min-h-11 shrink-0"
                  (click)="open.emit(row.match.customerId)"
                >
                  Ver cliente
                </button>
              }
            </li>
          }
        </ul>
      </div>
    </p-message>
  `,
})
export class PossibleDuplicates {
  readonly matches = input.required<readonly PossibleDuplicateCustomer[]>();
  /** Shows each match's collector (the back office sees every portfolio). */
  readonly showCollector = input(false);
  /** Offers "Ver cliente", so the existing customer is used instead of a new one. */
  readonly canOpen = input(false);
  readonly open = output<string>();

  protected readonly hint = computed(() =>
    this.matches().some((match) => match.sameDocument)
      ? 'Ya existe un cliente con este DNI.'
      : 'Puede ser la misma persona. Si lo es, usá el cliente que ya existe en lugar de registrarlo de nuevo.',
  );
  protected readonly rows = computed(() =>
    this.matches().map((match) => ({ match, reasons: matchReasons(match) })),
  );
}

function matchReasons(match: PossibleDuplicateCustomer): string[] {
  return [
    match.sameDocument ? 'Mismo DNI' : null,
    match.similarDocument ? 'DNI parecido' : null,
    match.sameName ? 'Mismo nombre' : null,
    match.samePhone ? 'Mismo teléfono' : null,
  ].filter((reason): reason is string => reason !== null);
}
