import {
  Component,
  computed,
  ElementRef,
  inject,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { MessageModule } from 'primeng/message';
import { PaginatorModule } from 'primeng/paginator';
import { SelectModule } from 'primeng/select';
import { SkeletonModule } from 'primeng/skeleton';
import { TableModule } from 'primeng/table';
import { distinctUntilChanged, map } from 'rxjs';
import { AuditCategoryFilter, AuditEvent } from '../../../core/models/audit.model';
import { AccessControlService } from '../../../core/services/access-control.service';
import { PenCurrency } from '../../../shared/pipes/pen-currency';
import {
  AUDIT_CATEGORY_LABELS,
  AUDIT_ROLE_LABELS,
  auditActionLabel,
  auditActorLabel,
  auditActorOptionLabel,
  auditAffectedRowsLabel,
  auditFieldLabel,
  auditReasonLabel,
  auditSubjectLabel,
  formatAuditValue,
} from './audit-labels';
import { AuditStore } from './audit.store';

/** One event, with every text the list and the detail show already resolved. */
interface AuditRow {
  event: AuditEvent;
  occurredAt: string;
  actor: string;
  actorRole: string | null;
  action: string;
  category: string;
  subject: string;
  reason: string;
  /** Accessible name of the detail button: the action and when it happened. */
  detailLabel: string;
}

interface AuditChangeRow {
  field: string;
  before: string;
  after: string;
}

const CATEGORY_FILTERS: readonly AuditCategoryFilter[] = [
  'customers',
  'loans',
  'payments',
  'cash',
  'requests',
  'users',
  'access',
];

const COUNT_FORMAT = new Intl.NumberFormat('es-PE');

@Component({
  selector: 'app-audit',
  imports: [
    ButtonModule,
    DialogModule,
    FormsModule,
    InputTextModule,
    MessageModule,
    PaginatorModule,
    PenCurrency,
    RouterLink,
    SelectModule,
    SkeletonModule,
    TableModule,
  ],
  templateUrl: './audit.html',
})
export default class Audit {
  protected readonly store = inject(AuditStore);
  protected readonly access = inject(AccessControlService);
  private readonly route = inject(ActivatedRoute);
  private readonly resultsHeading = viewChild<ElementRef<HTMLElement>>('resultsHeading');
  private readonly detailHeading = viewChild<ElementRef<HTMLElement>>('detailHeading');
  private detailTrigger: HTMLElement | null = null;

  protected readonly loadingRows = [1, 2, 3, 4];
  protected readonly categoryOptions: Array<{ label: string; value: AuditCategoryFilter | null }> =
    [
      { label: 'Todas las categorías', value: null },
      ...CATEGORY_FILTERS.map((value) => ({ label: AUDIT_CATEGORY_LABELS[value], value })),
    ];
  protected readonly actorOptions = computed<Array<{ label: string; value: string | null }>>(() => [
    { label: 'Todos los usuarios', value: null },
    ...this.store
      .actors()
      .map((actor) => ({ label: auditActorOptionLabel(actor), value: actor.id })),
  ]);

  /** Text being typed; the store only receives it when the user searches. */
  protected readonly customerDraft = linkedSignal(() => this.store.customerSearch());
  protected readonly rows = computed(() => this.store.events().map(toRow));
  protected readonly pageFirst = computed(() => this.store.page() * this.store.pageSize);
  protected readonly resultSummary = computed(() => {
    if (this.store.loading()) return 'Buscando eventos…';
    const total = this.store.total();
    const count = total === 1 ? '1 evento' : `${COUNT_FORMAT.format(total)} eventos`;
    const pages = Math.ceil(total / this.store.pageSize);
    return pages > 1 ? `${count} · página ${this.store.page() + 1} de ${pages}` : count;
  });

  protected readonly selected = signal<AuditRow | null>(null);
  protected readonly detailVisible = signal(false);
  protected readonly selectedChanges = computed<AuditChangeRow[]>(() => {
    const event = this.selected()?.event;
    if (!event) return [];
    return event.changes.map((change) => ({
      field: auditFieldLabel(change.field),
      before: formatAuditValue(change.field, change.before, event.category),
      after: formatAuditValue(change.field, change.after, event.category),
    }));
  });
  protected readonly selectedAffectedRows = computed(() => {
    const event = this.selected()?.event;
    return event ? auditAffectedRowsLabel(event) : null;
  });

  constructor() {
    // A link such as the loan detail's "Ver historial" opens one customer's history.
    this.route.queryParamMap
      .pipe(
        map((params) => params.get('cliente')?.trim() ?? ''),
        distinctUntilChanged(),
        takeUntilDestroyed(),
      )
      .subscribe((customer) => {
        if (customer) this.store.showCustomerHistory(customer);
      });
  }

  protected changeStart(event: Event): void {
    const input = event.target as HTMLInputElement;
    // An empty or impossible range never reaches Supabase; put the last valid date back.
    if (!this.store.setRange(input.value, this.store.end())) input.value = this.store.start();
  }

  protected changeEnd(event: Event): void {
    const input = event.target as HTMLInputElement;
    if (!this.store.setRange(this.store.start(), input.value)) input.value = this.store.end();
  }

  protected updateCustomerDraft(event: Event): void {
    this.customerDraft.set((event.target as HTMLInputElement).value);
  }

  protected searchCustomer(): void {
    this.store.setCustomerSearch(this.customerDraft());
  }

  protected clearFilters(): void {
    this.customerDraft.set('');
    this.store.clearFilters();
  }

  protected changePage(event: { first?: number }): void {
    this.store.setPage(Math.floor((event.first ?? 0) / this.store.pageSize));
    // Start reading the new page from the top instead of staying at the pager.
    this.resultsHeading()?.nativeElement.focus();
  }

  protected openDetail(row: AuditRow, trigger: HTMLElement): void {
    this.detailTrigger = trigger;
    this.selected.set(row);
    this.detailVisible.set(true);
  }

  /**
   * PrimeNG would focus the first link of the content, scrolling past the summary; start reading
   * the event from the top instead.
   */
  protected focusDetailHeading(): void {
    this.detailHeading()?.nativeElement.focus();
  }

  /** PrimeNG does not return the focus to the button that opened the dialog. */
  protected restoreFocus(): void {
    this.detailTrigger?.focus();
    this.detailTrigger = null;
  }
}

function toRow(event: AuditEvent): AuditRow {
  const occurredAt = formatAuditValue('occurred_at', event.occurredAt);
  const action = auditActionLabel(event.action);
  return {
    event,
    occurredAt,
    actor: auditActorLabel(event),
    actorRole: event.actorId && event.actorRole ? AUDIT_ROLE_LABELS[event.actorRole] : null,
    action,
    category: AUDIT_CATEGORY_LABELS[event.category],
    subject: auditSubjectLabel(event),
    reason: auditReasonLabel(event.reason),
    detailLabel: `Ver detalle: ${action}, ${occurredAt}`,
  };
}
