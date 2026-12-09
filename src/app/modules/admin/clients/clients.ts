import { Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import {
  form,
  FormField,
  maxLength,
  pattern,
  required,
  submit,
  validate,
} from '@angular/forms/signals';
import { MessageService } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { MessageModule } from 'primeng/message';
import { PaginatorModule } from 'primeng/paginator';
import { SelectModule } from 'primeng/select';
import { SkeletonModule } from 'primeng/skeleton';
import { TableModule } from 'primeng/table';
import { TagModule } from 'primeng/tag';
import { Subject, debounceTime, distinctUntilChanged, map, startWith } from 'rxjs';
import { ClientListItem } from '../../../core/models/client.model';
import { AccessControlService } from '../../../core/services/access-control.service';
import { DigitsOnly } from '../../../shared/directives/digits-only';
import { PenCurrency } from '../../../shared/pipes/pen-currency';
import { PossibleDuplicates } from '../../../shared/ui/possible-duplicates/possible-duplicates';
import { injectPossibleDuplicateLookup } from '../../customer-duplicates/possible-duplicate-lookup';
import { ClientsStore } from './clients.store';
import { PossibleDuplicatesReport } from './possible-duplicates-report/possible-duplicates-report';

interface ClientFormModel {
  dni: string;
  fullName: string;
  phone: string;
  collectorId: string;
  address: string;
  notes: string;
  active: boolean;
  /** Why a client that looks like an existing one is registered anyway. */
  duplicateReason: string;
}

const emptyModel = (): ClientFormModel => ({
  dni: '',
  fullName: '',
  phone: '',
  collectorId: '',
  address: '',
  notes: '',
  active: true,
  duplicateReason: '',
});

@Component({
  selector: 'app-admin-clients',
  imports: [
    ButtonModule,
    DigitsOnly,
    DialogModule,
    FormField,
    InputTextModule,
    MessageModule,
    PaginatorModule,
    PenCurrency,
    PossibleDuplicates,
    PossibleDuplicatesReport,
    SelectModule,
    SkeletonModule,
    TableModule,
    TagModule,
  ],
  templateUrl: `./clients.html`,
})
export default class Clients {
  protected readonly store = inject(ClientsStore);
  protected readonly access = inject(AccessControlService);
  protected readonly canEditClients = computed(() =>
    this.access.canAny(['clients.update', 'clients.reassign', 'clients.deactivate']),
  );
  private readonly messageService = inject(MessageService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  private readonly collectorIdInUrl$ = this.route.queryParamMap.pipe(
    map((params) => params.get('collectorId') ?? ''),
  );
  private readonly collectorIdFromUrl = toSignal(this.collectorIdInUrl$, {
    initialValue: this.route.snapshot.queryParamMap.get('collectorId') ?? '',
  });
  private readonly searchInput = new Subject<string>();

  protected readonly loadingRows = [1, 2, 3];
  protected readonly searchQuery = signal('');
  protected readonly selectedCollector = linkedSignal(() => this.collectorIdFromUrl());
  protected readonly dialogVisible = signal(false);
  protected readonly reportVisible = signal(false);
  protected readonly dialogMode = signal<'create' | 'edit'>('create');
  protected readonly editingClientId = signal('');
  private readonly editBaseline = signal<ClientFormModel | null>(null);
  protected readonly clientModel = signal<ClientFormModel>(emptyModel());
  protected readonly possibleDuplicates = injectPossibleDuplicateLookup(() => {
    if (!this.dialogVisible() || this.dialogMode() !== 'create') return null;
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
    required(path.collectorId, { message: 'Seleccioná un cobrador.' });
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
  });

  protected readonly hasClientChanges = computed(() => {
    if (this.dialogMode() === 'create') return true;
    const baseline = this.editBaseline();
    if (!baseline) return false;
    return !sameClientModel(baseline, this.clientModel());
  });
  protected readonly editingClient = computed(() =>
    this.store.clients().find((client) => client.id === this.editingClientId()),
  );

  constructor() {
    void this.store.initialize(this.collectorIdFromUrl() || null);

    this.collectorIdInUrl$
      .pipe(distinctUntilChanged(), takeUntilDestroyed())
      .subscribe((collectorId) => void this.store.setCollectorFilter(collectorId || null));

    // Start from the (empty) search box: the route-level store keeps the previous visit's search.
    this.searchInput
      .pipe(startWith(this.searchQuery()), debounceTime(300), takeUntilDestroyed())
      .subscribe((search) => void this.store.setSearch(search));
  }

  protected updateSearch(event: Event): void {
    const search = (event.target as HTMLInputElement).value;
    this.searchQuery.set(search);
    this.searchInput.next(search);
  }

  protected updateCollector(event: Event): void {
    const collectorId = (event.target as HTMLSelectElement).value;
    this.selectedCollector.set(collectorId);
    void this.store.setCollectorFilter(collectorId || null);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { collectorId: collectorId || null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  protected openCreateDialog(): void {
    this.store.clearError();
    this.dialogMode.set('create');
    this.editingClientId.set('');
    this.editBaseline.set(null);
    this.clientForm().reset();
    this.clientModel.set(emptyModel());
    this.dialogVisible.set(true);
  }

  protected openEditDialog(client: ClientListItem): void {
    this.store.clearError();
    this.dialogMode.set('edit');
    this.editingClientId.set(client.id);
    this.clientForm().reset();
    const model = {
      dni: client.dni,
      fullName: client.fullName,
      phone: client.phone,
      collectorId: client.collectorId,
      address: client.address,
      notes: client.notes,
      active: client.active,
      duplicateReason: '',
    };
    this.editBaseline.set(model);
    this.clientModel.set(model);
    this.dialogVisible.set(true);
  }

  protected saveClient(): void {
    if (this.dialogMode() === 'edit' && !this.hasClientChanges()) return;

    void submit(this.clientForm, async () => {
      const model = this.clientModel();
      const isCreate = this.dialogMode() === 'create';
      const saved = isCreate
        ? await this.store.create({
          ...model,
          duplicateReason: this.requiresDuplicateReason() ? model.duplicateReason : '',
        })
        : await this.store.update({
          ...model,
          id: this.editingClientId(),
        });

      if (saved) {
        this.dialogVisible.set(false);
        this.messageService.add({
          severity: 'success',
          summary: isCreate ? 'Cliente registrado' : 'Cliente actualizado',
          detail: isCreate
            ? 'El cliente ya está disponible para crear un préstamo.'
            : 'Los datos y la asignación del cliente fueron actualizados.',
        });
      } else if (isCreate) {
        // The database may have found a match the typing pause had not shown yet.
        this.possibleDuplicates.refresh();
      }
    });
  }

  /** Looks for a client of the possible duplicates report in the list. */
  protected searchFromReport(dni: string): void {
    this.reportVisible.set(false);
    this.searchQuery.set(dni);
    this.searchInput.next(dni);
  }

  protected changePage(event: { first?: number; rows?: number }): void {
    void this.store.setPage(event.first ?? 0, event.rows ?? this.store.pageSize());
  }

  protected riskLabel(client: ClientListItem): string {
    if (client.isBlacklisted) return `Moroso (${client.overdueDays} d)`;
    if (client.overdueDays > 0) return `Atraso (${client.overdueDays} d)`;
    if (client.outstandingAmount > 0) return 'Al día';
    return 'Sin préstamo';
  }

  protected riskSeverity(client: ClientListItem): 'success' | 'warn' | 'danger' | 'secondary' {
    if (client.isBlacklisted) return 'danger';
    if (client.overdueDays > 0) return 'warn';
    if (client.outstandingAmount > 0) return 'success';
    return 'secondary';
  }
}

function sameClientModel(left: ClientFormModel, right: ClientFormModel): boolean {
  return (
    left.dni.trim() === right.dni.trim() &&
    left.fullName.trim() === right.fullName.trim() &&
    left.phone.trim() === right.phone.trim() &&
    left.collectorId === right.collectorId &&
    left.address.trim() === right.address.trim() &&
    left.notes.trim() === right.notes.trim() &&
    left.active === right.active
  );
}
