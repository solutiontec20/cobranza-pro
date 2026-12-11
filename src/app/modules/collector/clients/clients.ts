import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  form,
  FormField,
  max,
  maxLength,
  min,
  pattern,
  required,
  submit,
  validate,
} from '@angular/forms/signals';
import { Router } from '@angular/router';
import { MessageService } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { IconFieldModule } from 'primeng/iconfield';
import { InputIconModule } from 'primeng/inputicon';
import { InputNumberModule } from 'primeng/inputnumber';
import { InputTextModule } from 'primeng/inputtext';
import { MessageModule } from 'primeng/message';
import { PaginatorModule } from 'primeng/paginator';
import { SelectModule } from 'primeng/select';
import { SkeletonModule } from 'primeng/skeleton';
import { TagModule } from 'primeng/tag';
import {
  calculateLoanSummary,
  firstDueOn,
  toDateInput,
} from '../../../core/calculations/loan-calculations';
import { pageItems } from '../../../core/calculations/loan-detail-filtering';
import { LoanFrequency } from '../../../core/models/loan.model';
import { EsDate } from '../../../shared/pipes/es-date';
import { PenCurrency } from '../../../shared/pipes/pen-currency';
import { DigitsOnly } from '../../../shared/directives/digits-only';
import { CollectionClientCard } from '../../../shared/ui/collection-client-card/collection-client-card';
import { PossibleDuplicates } from '../../../shared/ui/possible-duplicates/possible-duplicates';
import { injectPossibleDuplicateLookup } from '../../customer-duplicates/possible-duplicate-lookup';
import { CollectionDashboardStore } from '../collection-dashboard.store';
import { CollectionFilter, CollectionSort } from '../collection.model';

interface NewClientFormModel {
  dni: string;
  fullName: string;
  phone: string;
  address: string;
  notes: string;
  /** Why a client that looks like one of the portfolio is registered anyway. */
  duplicateReason: string;
  principal: number;
  interestRate: number;
  frequency: LoanFrequency;
  installmentCount: number;
  startedOn: string;
}

const emptyModel = (): NewClientFormModel => ({
  dni: '',
  fullName: '',
  phone: '',
  address: '',
  notes: '',
  duplicateReason: '',
  principal: 100,
  interestRate: 20,
  frequency: 'daily',
  installmentCount: 24,
  startedOn: toDateInput(new Date()),
});

@Component({
  selector: 'app-collector-clients',
  imports: [
    ButtonModule,
    DigitsOnly,
    CollectionClientCard,
    DialogModule,
    EsDate,
    FormField,
    FormsModule,
    IconFieldModule,
    InputIconModule,
    InputNumberModule,
    InputTextModule,
    MessageModule,
    PaginatorModule,
    PenCurrency,
    PossibleDuplicates,
    SelectModule,
    SkeletonModule,
    TagModule,
  ],
  template: `
    <div class="mx-auto flex w-full max-w-6xl flex-col gap-6 py-4 sm:p-6 lg:p-8">
      <header class="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1
            class="m-0 text-2xl font-semibold tracking-tight text-surface-950 sm:text-3xl dark:text-surface-0"
          >
            Mis Clientes
          </h1>
          <p class="mt-1 mb-0 text-sm text-surface-500 dark:text-surface-400">
            Tenés {{ store.clients().length }} clientes en tu cartera de cobranza.
          </p>
        </div>
        <button
          pButton
          type="button"
          class="min-h-11 w-full sm:w-auto"
          (click)="openCreateDialog()"
        >
          <i class="pi pi-user-plus"></i> Nuevo cliente
        </button>
      </header>

      @if (store.error()) {
        <p-message severity="error" styleClass="w-full" role="alert">{{ store.error() }}</p-message>
      }

      <div class="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_12rem_12rem]">
        <label
          class="flex flex-col gap-1 text-sm font-medium text-surface-700 dark:text-surface-200"
        >
          Buscar
          <p-iconfield class="w-full">
            <p-inputicon class="pi pi-search" />
            <input
              id="clients-search"
              pInputText
              type="search"
              autocomplete="off"
              placeholder="Nombre, DNI o teléfono…"
              class="w-full"
              [value]="store.query()"
              (input)="updateQuery($event)"
            />
          </p-iconfield>
        </label>
        <label
          class="flex flex-col gap-1 text-sm font-medium text-surface-700 dark:text-surface-200"
        >
          Cartera
          <p-select
            [options]="portfolioFilterOptions"
            optionLabel="label"
            optionValue="value"
            [ngModel]="store.activeFilter()"
            (ngModelChange)="changeFilter($event)"
            styleClass="w-full"
          />
        </label>
        <label
          class="flex flex-col gap-1 text-sm font-medium text-surface-700 dark:text-surface-200"
        >
          Ordenar
          <p-select
            [options]="sortOptions"
            optionLabel="label"
            optionValue="value"
            [ngModel]="store.sortOrder()"
            (ngModelChange)="changeSort($event)"
            styleClass="w-full"
          />
        </label>
      </div>

      @if (store.loading()) {
        <div
          class="grid grid-cols-1 gap-3 lg:grid-cols-2"
          aria-label="Cargando clientes"
          aria-live="polite"
        >
          @for (row of loadingRows; track row) {
            <p-skeleton height="11rem" borderRadius="0.75rem" />
          }
        </div>
      } @else if (store.filteredClients().length > 0) {
        <div class="grid grid-cols-1 gap-3 lg:grid-cols-2">
          @for (client of visibleClients(); track client.id) {
            <app-collection-client-card
              [client]="client"
              (paymentRequested)="goToDetail($event.id)"
            />
          }
        </div>
        <p-paginator
          [first]="pageFirst()"
          [rows]="pageRows()"
          [totalRecords]="store.filteredClients().length"
          [rowsPerPageOptions]="pageSizeOptions"
          [showCurrentPageReport]="true"
          currentPageReportTemplate="{first}–{last} de {totalRecords} clientes"
          (onPageChange)="changePage($event)"
        />
      } @else {
        <div
          class="rounded-xl border border-dashed border-surface-300 bg-surface-0 px-6 py-12 text-center dark:border-surface-700 dark:bg-surface-900"
        >
          <div
            class="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-surface-100 text-surface-500 dark:bg-surface-800 dark:text-surface-300"
          >
            <i class="pi pi-users" aria-hidden="true"></i>
          </div>
          <h3 class="mt-4 mb-1 text-lg font-semibold text-surface-950 dark:text-surface-0">
            No hay clientes
          </h3>
          <p class="mt-0 mb-4 text-sm text-surface-500 dark:text-surface-400">
            No se encontraron clientes con esa búsqueda.
          </p>
          <button
            pButton
            type="button"
            severity="secondary"
            variant="outlined"
            (click)="clearFilters()"
          >
            Limpiar filtros
          </button>
        </div>
      }
    </div>

    @defer (when dialogVisible()) {
      <p-dialog
        header="Nuevo cliente"
        [modal]="true"
        [visible]="dialogVisible()"
        (visibleChange)="dialogVisible.set($event)"
        [breakpoints]="{ '640px': '100vw' }"
        styleClass="w-[calc(100vw-1.5rem)] max-w-2xl"
      >
        <form class="flex flex-col gap-5" (submit)="saveClient(); $event.preventDefault()">
          <p class="m-0 text-sm text-surface-500 dark:text-surface-400">
            Registrá al cliente y su primer préstamo en un solo paso: así queda disponible de
            inmediato en tu ruta de cobranza.
          </p>

          @if (store.error()) {
            <p-message severity="error" styleClass="w-full" role="alert">{{
              store.error()
            }}</p-message>
          }

          <div class="grid gap-4 sm:grid-cols-2">
            <div>
              <label
                for="new-client-dni"
                class="mb-2 block text-sm font-medium text-surface-700 dark:text-surface-200"
                >DNI</label
              >
              <input
                pInputText
                appDigitsOnly
                id="new-client-dni"
                [formField]="clientForm.dni"
                class="w-full"
                inputmode="numeric"
              />
              @if (clientForm.dni().touched() && clientForm.dni().invalid()) {
                <small class="mt-1 block text-red-600">{{
                  clientForm.dni().errors()[0]?.message
                }}</small>
              }
            </div>
            <div>
              <label
                for="new-client-name"
                class="mb-2 block text-sm font-medium text-surface-700 dark:text-surface-200"
                >Nombre completo</label
              >
              <input
                pInputText
                id="new-client-name"
                [formField]="clientForm.fullName"
                class="w-full"
              />
              @if (clientForm.fullName().touched() && clientForm.fullName().invalid()) {
                <small class="mt-1 block text-red-600">{{
                  clientForm.fullName().errors()[0]?.message
                }}</small>
              }
            </div>
          </div>

          <div>
            <label
              for="new-client-phone"
              class="mb-2 block text-sm font-medium text-surface-700 dark:text-surface-200"
              >Teléfono</label
            >
            <input
              pInputText
              appDigitsOnly
              id="new-client-phone"
              [formField]="clientForm.phone"
              class="w-full"
              inputmode="tel"
            />
            @if (clientForm.phone().touched() && clientForm.phone().invalid()) {
              <small class="mt-1 block text-red-600">{{
                clientForm.phone().errors()[0]?.message
              }}</small>
            }
          </div>

          @if (possibleDuplicates.matches().length > 0) {
            <app-possible-duplicates
              [matches]="possibleDuplicates.matches()"
              [canOpen]="true"
              (open)="openExistingClient($event)"
            />
            @if (requiresDuplicateReason()) {
              <div>
                <label
                  for="new-client-duplicate-reason"
                  class="mb-2 block text-sm font-medium text-surface-700 dark:text-surface-200"
                  >Motivo para registrarlo igual</label
                >
                <textarea
                  id="new-client-duplicate-reason"
                  [formField]="clientForm.duplicateReason"
                  rows="2"
                  aria-describedby="new-client-duplicate-reason-help"
                  class="w-full resize-none rounded-md border border-surface-300 bg-surface-0 px-3 py-2 text-surface-950 outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 dark:border-surface-600 dark:bg-surface-950 dark:text-surface-0"
                ></textarea>
                <small
                  id="new-client-duplicate-reason-help"
                  class="mt-1 block text-surface-500 dark:text-surface-400"
                >
                  Si es otra persona, explicá por qué (por ejemplo, es su hermano o comparten el
                  teléfono).
                </small>
                @if (
                  clientForm.duplicateReason().touched() && clientForm.duplicateReason().invalid()
                ) {
                  <small class="mt-1 block text-red-600">{{
                    clientForm.duplicateReason().errors()[0]?.message
                  }}</small>
                }
              </div>
            }
          }

          <div>
            <label
              for="new-client-address"
              class="mb-2 block text-sm font-medium text-surface-700 dark:text-surface-200"
              >Dirección</label
            >
            <input
              pInputText
              id="new-client-address"
              [formField]="clientForm.address"
              class="w-full"
            />
            @if (clientForm.address().touched() && clientForm.address().invalid()) {
              <small class="mt-1 block text-red-600">{{
                clientForm.address().errors()[0]?.message
              }}</small>
            }
          </div>

          <div>
            <label
              for="new-client-notes"
              class="mb-2 block text-sm font-medium text-surface-700 dark:text-surface-200"
              >Observaciones</label
            >
            <textarea
              id="new-client-notes"
              [formField]="clientForm.notes"
              rows="2"
              class="w-full resize-none rounded-md border border-surface-300 bg-surface-0 px-3 py-2 text-surface-950 outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 dark:border-surface-600 dark:bg-surface-950 dark:text-surface-0"
            ></textarea>
            @if (clientForm.notes().touched() && clientForm.notes().invalid()) {
              <small class="mt-1 block text-red-600">{{
                clientForm.notes().errors()[0]?.message
              }}</small>
            }
          </div>

          <hr class="border-surface-200 dark:border-surface-700" />

          <div class="grid gap-4 sm:grid-cols-2">
            <div>
              <label
                for="new-client-principal"
                class="mb-2 block text-sm font-medium text-surface-700 dark:text-surface-200"
                >Capital</label
              >
              <p-inputnumber
                inputId="new-client-principal"
                [formField]="clientForm.principal"
                mode="currency"
                currency="PEN"
                locale="es-PE"
                styleClass="w-full"
              />
              @if (clientForm.principal().touched() && clientForm.principal().invalid()) {
                <small class="mt-1 block text-red-600">{{
                  clientForm.principal().errors()[0]?.message
                }}</small>
              }
            </div>
            <div>
              <label
                for="new-client-rate"
                class="mb-2 block text-sm font-medium text-surface-700 dark:text-surface-200"
                >Tasa de interés</label
              >
              <p-inputnumber
                inputId="new-client-rate"
                [formField]="clientForm.interestRate"
                suffix="%"
                [maxFractionDigits]="4"
                styleClass="w-full"
              />
              @if (clientForm.interestRate().touched() && clientForm.interestRate().invalid()) {
                <small class="mt-1 block text-red-600">{{
                  clientForm.interestRate().errors()[0]?.message
                }}</small>
              }
            </div>
          </div>

          <div class="grid gap-4 sm:grid-cols-2">
            <div>
              <label
                for="new-client-frequency"
                class="mb-2 block text-sm font-medium text-surface-700 dark:text-surface-200"
                >Frecuencia</label
              >
              <p-select
                inputId="new-client-frequency"
                [formField]="clientForm.frequency"
                [options]="frequencyOptions"
                optionLabel="label"
                optionValue="value"
                appendTo="body"
                styleClass="w-full"
              />
            </div>
            <div>
              <label
                for="new-client-count"
                class="mb-2 block text-sm font-medium text-surface-700 dark:text-surface-200"
                >Cantidad de cuotas</label
              >
              <p-inputnumber
                inputId="new-client-count"
                [formField]="clientForm.installmentCount"
                [useGrouping]="false"
                styleClass="w-full"
              />
              @if (
                clientForm.installmentCount().touched() && clientForm.installmentCount().invalid()
              ) {
                <small class="mt-1 block text-red-600">{{
                  clientForm.installmentCount().errors()[0]?.message
                }}</small>
              }
            </div>
          </div>

          <div>
            <label
              for="new-client-start"
              class="mb-2 block text-sm font-medium text-surface-700 dark:text-surface-200"
              >Fecha del préstamo</label
            >
            <input
              id="new-client-start"
              type="date"
              [formField]="clientForm.startedOn"
              class="w-full rounded-md border border-surface-300 px-3 py-2.5 text-surface-950 outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 dark:border-surface-600 dark:bg-surface-950 dark:text-surface-0"
            />
            @if (clientForm.startedOn().touched() && clientForm.startedOn().invalid()) {
              <small class="mt-1 block text-red-600">{{
                clientForm.startedOn().errors()[0]?.message
              }}</small>
            }
          </div>

          <section
            class="grid grid-cols-2 gap-3 rounded-xl border border-surface-200 bg-surface-50 p-4 text-sm dark:border-surface-700 dark:bg-surface-800 sm:grid-cols-3"
            aria-label="Resumen del préstamo"
          >
            <div>
              <p class="m-0 text-surface-500 dark:text-surface-400">Total a pagar</p>
              <p class="mt-1 mb-0 font-semibold">{{ summary().totalAmount | penCurrency }}</p>
            </div>
            <div>
              <p class="m-0 text-surface-500 dark:text-surface-400">Cuota base</p>
              <p class="mt-1 mb-0 font-semibold text-primary-600 dark:text-primary-400">
                {{ summary().baseInstallmentAmount | penCurrency }}
              </p>
            </div>
            <div class="col-span-2 sm:col-span-1">
              <p class="m-0 text-surface-500 dark:text-surface-400">Primer pago</p>
              <p class="mt-1 mb-0 font-semibold">{{ firstDueDate() | esDate }}</p>
            </div>
          </section>

          <div class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button
              pButton
              type="button"
              severity="secondary"
              variant="text"
              class="min-h-11 w-full sm:w-auto"
              (click)="dialogVisible.set(false)"
            >
              Cancelar
            </button>
            <button
              pButton
              type="submit"
              class="min-h-11 w-full sm:w-auto"
              [disabled]="store.saving() || clientForm().invalid()"
            >
              @if (store.saving()) {
                <i class="pi pi-spin pi-spinner"></i>
              } @else {
                <i class="pi pi-check"></i>
              }
              Registrar cliente
            </button>
          </div>
        </form>
      </p-dialog>
    } @error {
      <p-message severity="error" styleClass="w-full"
        >No se pudo cargar el formulario de nuevo cliente.</p-message
      >
    }
  `,
})
export default class CollectorClients {
  private readonly router = inject(Router);
  private readonly messageService = inject(MessageService);
  readonly store = inject(CollectionDashboardStore);

  protected readonly loadingRows = [1, 2];
  protected readonly pageSizeOptions = [6, 12, 24];
  protected readonly pageFirst = signal(0);
  protected readonly pageRows = signal(6);
  protected readonly portfolioFilterOptions: Array<{ label: string; value: CollectionFilter }> = [
    { label: 'Todos', value: 'ALL' },
    { label: 'Préstamos activos', value: 'ACTIVE_LOANS' },
    { label: 'Préstamos pagados', value: 'PAID_LOANS' },
    { label: 'Con atraso', value: 'OVERDUE' },
    { label: 'Morosos', value: 'DEFAULTED' },
  ];
  protected readonly sortOptions: Array<{ label: string; value: CollectionSort }> = [
    { label: 'Mayor atraso', value: 'MOST_OVERDUE' },
    { label: 'Mayor saldo', value: 'HIGHEST_BALANCE' },
    { label: 'Nombre (A–Z)', value: 'NAME' },
  ];
  protected readonly dialogVisible = signal(false);
  protected readonly frequencyOptions: Array<{ label: string; value: LoanFrequency }> = [
    { label: 'Diario', value: 'daily' },
    { label: 'Semanal', value: 'weekly' },
    { label: 'Mensual', value: 'monthly' },
  ];

  protected readonly clientModel = signal<NewClientFormModel>(emptyModel());
  protected readonly possibleDuplicates = injectPossibleDuplicateLookup(() => {
    if (!this.dialogVisible()) return null;
    const { dni, fullName, phone } = this.clientModel();
    return { dni, fullName, phone };
  });
  /** An exact DNI fails on save anyway; any other match needs a reason to go ahead. */
  protected readonly requiresDuplicateReason = computed(() =>
    this.possibleDuplicates.matches().some((match) => !match.sameDocument),
  );
  protected readonly clientForm = form(this.clientModel, (path) => {
    required(path.dni, { message: 'Ingresá el DNI.' });
    pattern(path.dni, /^\d{8}$/, { message: 'El DNI debe contener 8 dígitos.' });
    required(path.fullName, { message: 'Ingresá el nombre completo.' });
    pattern(path.fullName, /.*\S.*/, { message: 'Ingresá un nombre válido.' });
    maxLength(path.fullName, 160, { message: 'El nombre es demasiado largo.' });
    pattern(path.phone, /^(?:9\d{8})?$/, {
      message: 'El teléfono debe contener 9 dígitos e iniciar en 9.',
    });
    required(path.address, { message: 'Ingresá la dirección.' });
    pattern(path.address, /.*\S.*/, { message: 'Ingresá una dirección válida.' });
    maxLength(path.notes, 500, { message: 'Las observaciones no pueden superar 500 caracteres.' });
    validate(path.duplicateReason, ({ value }) =>
      this.requiresDuplicateReason() && value().trim().length < 5
        ? {
            kind: 'duplicateReason',
            message: 'Indicá por qué es otra persona (mínimo 5 caracteres).',
          }
        : undefined,
    );
    maxLength(path.duplicateReason, 500, { message: 'El motivo no puede superar 500 caracteres.' });
    min(path.principal, 0.01, { message: 'El capital debe ser mayor que cero.' });
    min(path.interestRate, 0, { message: 'La tasa no puede ser negativa.' });
    min(path.installmentCount, 1, { message: 'Debe existir al menos una cuota.' });
    max(path.installmentCount, 32767, { message: 'La cantidad de cuotas es demasiado alta.' });
    required(path.startedOn, { message: 'Seleccioná la fecha del préstamo.' });
    validate(path.installmentCount, ({ valueOf }) => {
      const summary = calculateLoanSummary(
        valueOf(path.principal),
        valueOf(path.interestRate),
        valueOf(path.installmentCount),
      );
      return summary.baseInstallmentAmount > 0 && summary.lastInstallmentAmount > 0
        ? undefined
        : { kind: 'invalidSchedule', message: 'La cantidad de cuotas genera importes inválidos.' };
    });
  });

  protected readonly summary = computed(() => {
    const model = this.clientModel();
    return calculateLoanSummary(model.principal, model.interestRate, model.installmentCount);
  });
  protected readonly firstDueDate = computed(() => {
    const model = this.clientModel();
    return firstDueOn(model.startedOn, model.frequency);
  });
  protected readonly visibleClients = computed(() =>
    pageItems(this.store.filteredClients(), this.pageFirst(), this.pageRows()),
  );

  constructor() {
    void this.store.load();
  }

  updateQuery(event: Event) {
    this.store.setQuery((event.target as HTMLInputElement).value);
    this.pageFirst.set(0);
  }

  changeFilter(filter: CollectionFilter): void {
    this.store.setFilter(filter);
    this.pageFirst.set(0);
  }

  changeSort(sort: CollectionSort): void {
    this.store.setSortOrder(sort);
    this.pageFirst.set(0);
  }

  clearFilters(): void {
    this.store.clearFilters();
    this.pageFirst.set(0);
  }

  changePage(event: { first?: number; rows?: number }): void {
    this.pageFirst.set(event.first ?? 0);
    this.pageRows.set(event.rows ?? 6);
  }

  goToDetail(clientId: string) {
    this.router.navigate(['/cobrador/cliente', clientId]);
  }

  protected openCreateDialog(): void {
    this.store.clearError();
    this.clientModel.set(emptyModel());
    this.clientForm().reset();
    this.dialogVisible.set(true);
  }

  protected saveClient(): void {
    void submit(this.clientForm, async () => {
      const model = this.clientModel();
      const created = await this.store.create({
        dni: model.dni,
        fullName: model.fullName,
        phone: model.phone,
        address: model.address,
        notes: model.notes,
        duplicateReason: this.requiresDuplicateReason() ? model.duplicateReason : '',
        principal: model.principal,
        interestRate: model.interestRate,
        frequency: model.frequency,
        installmentCount: model.installmentCount,
        startedOn: model.startedOn,
      });

      if (created) {
        this.dialogVisible.set(false);
        this.messageService.add({
          severity: 'success',
          summary: 'Cliente registrado',
          detail: 'El cliente y su primer préstamo ya están disponibles en tu cartera.',
        });
      } else {
        // The database may have found a match the typing pause had not shown yet.
        this.possibleDuplicates.refresh();
      }
    });
  }

  /** Goes to a client of the portfolio that may be this person, instead of registering it again. */
  protected openExistingClient(clientId: string): void {
    this.dialogVisible.set(false);
    this.goToDetail(clientId);
  }
}
