import { Component, computed, inject, output, resource } from '@angular/core';
import { ButtonModule } from 'primeng/button';
import { MessageModule } from 'primeng/message';
import { SkeletonModule } from 'primeng/skeleton';
import { TagModule } from 'primeng/tag';
import { AppError } from '../../../../core/errors/app-error';
import { PossibleDuplicatePair } from '../../../../core/models/possible-duplicate.model';
import { POSSIBLE_DUPLICATE_REPOSITORY } from '../../../../core/repositories/possible-duplicate.repository';
import { EsDate } from '../../../../shared/pipes/es-date';

/** Back-office report of customers that may be the same person, loaded when it is shown. */
@Component({
  selector: 'app-possible-duplicates-report',
  imports: [ButtonModule, EsDate, MessageModule, SkeletonModule, TagModule],
  template: `
    <div class="flex flex-col gap-4">
      <p class="m-0 text-sm text-muted-color">
        Clientes que podrían ser la misma persona: mismo nombre, mismo teléfono o un DNI con un
        dígito distinto. Revisá cada caso y, si es la misma persona, corregilo.
      </p>

      @if (pairs.isLoading()) {
        @for (row of loadingRows; track row) {
          <p-skeleton height="8rem" />
        }
      } @else if (pairs.error()) {
        <p-message severity="error" styleClass="w-full" role="alert">
          <div class="flex w-full flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <span>{{ errorMessage() }}</span>
            <button
              pButton
              type="button"
              size="small"
              severity="secondary"
              class="min-h-11"
              (click)="pairs.reload()"
            >
              Reintentar
            </button>
          </div>
        </p-message>
      } @else if (rows().length === 0) {
        <p
          class="m-0 rounded-lg border border-dashed border-surface p-6 text-center text-muted-color"
        >
          No hay posibles duplicados.
        </p>
      } @else {
        <p class="m-0 text-sm font-medium text-color">
          {{ rows().length }} {{ rows().length === 1 ? 'caso para revisar' : 'casos para revisar' }}
        </p>
        <ul class="m-0 flex list-none flex-col gap-3 p-0">
          @for (row of rows(); track row.key) {
            <li class="rounded-xl border border-surface p-4">
              <div class="mb-3 flex flex-wrap gap-1">
                @for (reason of row.reasons; track reason) {
                  <p-tag [value]="reason" severity="warn" />
                }
              </div>
              <div class="grid gap-3 sm:grid-cols-2">
                @for (side of row.sides; track side.customer.customerId) {
                  <section
                    class="flex min-w-0 flex-col gap-1 rounded-lg bg-surface-50 p-3 dark:bg-surface-800"
                    [attr.aria-label]="side.label + ': ' + side.customer.fullName"
                  >
                    <p class="m-0 text-xs font-medium text-muted-color">
                      {{ side.label }} · {{ side.customer.createdAt | esDate }}
                    </p>
                    <p class="m-0 font-semibold text-color">{{ side.customer.fullName }}</p>
                    <p class="m-0 text-sm text-muted-color">
                      DNI {{ side.customer.dni }} · {{ side.customer.phone || 'Sin teléfono' }}
                    </p>
                    <p class="m-0 text-sm text-muted-color">
                      Cobrador: {{ side.customer.collectorName }}
                    </p>
                    <div class="mt-1 flex flex-wrap gap-1">
                      @if (side.customer.hasActiveLoan) {
                        <p-tag value="Préstamo activo" severity="info" />
                      } @else {
                        <p-tag value="Sin préstamo activo" severity="secondary" />
                      }
                      @if (!side.customer.active) {
                        <p-tag value="Inactivo" severity="secondary" />
                      }
                    </div>
                    <button
                      pButton
                      type="button"
                      size="small"
                      [text]="true"
                      class="min-h-11 self-start"
                      (click)="searchClient.emit(side.customer.dni)"
                    >
                      <i class="pi pi-search"></i> Buscar en Clientes
                    </button>
                  </section>
                }
              </div>
              @if (row.pair.confirmationReason) {
                <p class="m-0 mt-3 text-sm text-color">
                  <span class="font-medium">Registrado igual porque:</span>
                  {{ row.pair.confirmationReason }}
                </p>
              }
            </li>
          }
        </ul>
      }
    </div>
  `,
})
export class PossibleDuplicatesReport {
  private readonly repository = inject(POSSIBLE_DUPLICATE_REPOSITORY);
  /** DNI to look for in the clients list. */
  readonly searchClient = output<string>();

  protected readonly loadingRows = [1, 2];
  protected readonly pairs = resource({
    loader: ({ abortSignal }) => this.repository.listPairs(abortSignal),
  });
  protected readonly rows = computed(() =>
    (this.pairs.hasValue() ? this.pairs.value() : []).map((pair) => ({
      key: `${pair.customer.customerId}|${pair.match.customerId}`,
      pair,
      reasons: pairReasons(pair),
      sides: [
        { label: 'Registrado después', customer: pair.customer },
        { label: 'Registrado antes', customer: pair.match },
      ],
    })),
  );
  protected readonly errorMessage = computed(
    () =>
      AppError.from(this.pairs.error()).message ||
      'No se pudo cargar el reporte de posibles duplicados.',
  );
}

function pairReasons(pair: PossibleDuplicatePair): string[] {
  return [
    pair.sameName ? 'Mismo nombre' : null,
    pair.samePhone ? 'Mismo teléfono' : null,
    pair.similarDocument ? 'DNI parecido' : null,
  ].filter((reason): reason is string => reason !== null);
}
