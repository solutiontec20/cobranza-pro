import { computed, inject, Injectable, linkedSignal, resource, signal } from '@angular/core';
import { currentLimaDate } from '../../../core/calculations/date-time';
import { AppError } from '../../../core/errors/app-error';
import {
  AuditActor,
  AuditCategoryFilter,
  AuditEvent,
  AuditEventPage,
  AuditEventQuery,
} from '../../../core/models/audit.model';
import { AUDIT_REPOSITORY } from '../../../core/repositories/audit.repository';
import { isValidDate, isValidRange } from '../analytics/analytics-calculations';

export const AUDIT_PAGE_SIZE = 50;
/** Today and the 6 days before it, when the screen opens. */
const DEFAULT_DAYS = 7;
/** Window of a customer's history opened from another screen (e.g. the loan detail). */
const CUSTOMER_HISTORY_DAYS = 365;
const DAY_MS = 86_400_000;

type AuditRange = Pick<AuditEventQuery, 'start' | 'end'>;

const EMPTY_EVENTS: AuditEvent[] = [];
const EMPTY_ACTORS: AuditActor[] = [];

/**
 * State of the Auditoría screen, provided by the lazy `/admin/auditoria` route only.
 *
 * Filters only change through methods that validate them, so a query never reaches Supabase with
 * an impossible range. Events are a `resource()` keyed by the query: a new filter or page aborts
 * the request in flight and a late response never replaces a newer selection.
 */
@Injectable()
export class AuditStore {
  private readonly repository = inject(AUDIT_REPOSITORY);

  readonly pageSize = AUDIT_PAGE_SIZE;

  private readonly rangeState = signal<AuditRange>(lastDays(DEFAULT_DAYS), { equal: sameRange });
  private readonly categoryState = signal<AuditCategoryFilter | null>(null);
  private readonly actorState = signal<string | null>(null);
  private readonly customerSearchState = signal('');
  private readonly pageState = signal(0);
  private readonly rangeErrorState = signal<string | null>(null);

  /** Inclusive Lima dates (`YYYY-MM-DD`). */
  readonly start = computed(() => this.rangeState().start);
  readonly end = computed(() => this.rangeState().end);
  readonly category = this.categoryState.asReadonly();
  readonly actorId = this.actorState.asReadonly();
  /** Applied customer search (DNI or name), not the text being typed. */
  readonly customerSearch = this.customerSearchState.asReadonly();
  /** Zero-based page index. */
  readonly page = this.pageState.asReadonly();
  /** Why the last range was rejected, in Spanish; null once a valid range is accepted. */
  readonly rangeError = this.rangeErrorState.asReadonly();

  private readonly query = computed<AuditEventQuery>(
    () => ({
      ...this.rangeState(),
      category: this.categoryState(),
      actorId: this.actorState(),
      customerSearch: this.customerSearchState() || null,
      limit: AUDIT_PAGE_SIZE,
      offset: this.pageState() * AUDIT_PAGE_SIZE,
    }),
    { equal: sameQuery },
  );

  private readonly eventsResource = resource({
    params: () => this.query(),
    loader: ({ params, abortSignal }) => this.repository.listEvents(params, abortSignal),
  });
  private readonly actorsResource = resource({
    loader: ({ abortSignal }) => this.repository.listActors(abortSignal),
  });

  readonly events = computed<AuditEvent[]>(() =>
    this.eventsResource.hasValue() ? this.eventsResource.value().events : EMPTY_EVENTS,
  );
  /** Kept while the next page loads, so the pager stays in place instead of disappearing. */
  private readonly lastTotal = linkedSignal<AuditEventPage | undefined, number>({
    source: () => (this.eventsResource.hasValue() ? this.eventsResource.value() : undefined),
    computation: (page, previous) => page?.total ?? previous?.value ?? 0,
  });
  readonly total = this.lastTotal.asReadonly();
  readonly actors = computed<AuditActor[]>(() =>
    this.actorsResource.hasValue() ? this.actorsResource.value() : EMPTY_ACTORS,
  );

  readonly loading = computed(() => this.eventsResource.isLoading());
  readonly error = computed<string | null>(() => {
    const failure = this.eventsResource.error();
    if (!failure) return null;
    return AppError.from(failure).message || 'No se pudo cargar la auditoría.';
  });
  readonly actorsError = computed<string | null>(() => {
    const failure = this.actorsResource.error();
    if (!failure) return null;
    return AppError.from(failure).message || 'No se pudo cargar la lista de usuarios.';
  });

  /** Accepts two real dates, the end not before the start, at most ten years apart. */
  setRange(start: string, end: string): boolean {
    const problem = rangeProblem(start, end);
    this.rangeErrorState.set(problem);
    if (problem) return false;

    if (!sameRange(this.rangeState(), { start, end })) {
      this.rangeState.set({ start, end });
      this.pageState.set(0);
    }
    return true;
  }

  setCategory(category: AuditCategoryFilter | null): void {
    if (category === this.categoryState()) return;
    this.categoryState.set(category);
    this.pageState.set(0);
  }

  setActor(actorId: string | null): void {
    if (actorId === this.actorState()) return;
    this.actorState.set(actorId);
    this.pageState.set(0);
  }

  /** DNI or name of the customer; a blank text means every customer. */
  setCustomerSearch(search: string): void {
    const text = search.trim();
    if (text === this.customerSearchState()) return;
    this.customerSearchState.set(text);
    this.pageState.set(0);
  }

  setPage(page: number): void {
    if (Number.isInteger(page) && page >= 0) this.pageState.set(page);
  }

  /** Everything recorded about one customer during the last 365 days, with no other filter. */
  showCustomerHistory(search: string): void {
    const text = search.trim();
    if (text) this.resetFilters(lastDays(CUSTOMER_HISTORY_DAYS), text);
  }

  clearFilters(): void {
    this.resetFilters(lastDays(DEFAULT_DAYS), '');
  }

  /** Runs the current queries again, e.g. after a failure. */
  retry(): void {
    this.eventsResource.reload();
    if (this.actorsResource.error()) this.actorsResource.reload();
  }

  private resetFilters(range: AuditRange, customerSearch: string): void {
    this.rangeState.set(range);
    this.categoryState.set(null);
    this.actorState.set(null);
    this.customerSearchState.set(customerSearch);
    this.pageState.set(0);
    this.rangeErrorState.set(null);
  }
}

function rangeProblem(start: string, end: string): string | null {
  if (!isValidDate(start) || !isValidDate(end)) return 'Ingrese una fecha válida.';
  if (end < start) return 'La fecha final no puede ser anterior a la inicial.';
  if (!isValidRange(start, end)) return 'El rango de fechas no puede superar los 10 años.';
  return null;
}

/** The last `days` Lima calendar days, today included. */
function lastDays(days: number): AuditRange {
  const end = currentLimaDate();
  return { start: addDays(end, 1 - days), end };
}

/** Calendar arithmetic on a `YYYY-MM-DD` date; never depends on the browser's timezone. */
function addDays(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day) + days * DAY_MS);
  return [
    shifted.getUTCFullYear(),
    String(shifted.getUTCMonth() + 1).padStart(2, '0'),
    String(shifted.getUTCDate()).padStart(2, '0'),
  ].join('-');
}

function sameRange(a: AuditRange, b: AuditRange): boolean {
  return a.start === b.start && a.end === b.end;
}

function sameQuery(a: AuditEventQuery, b: AuditEventQuery): boolean {
  return (
    sameRange(a, b) &&
    a.category === b.category &&
    a.actorId === b.actorId &&
    a.customerSearch === b.customerSearch &&
    a.limit === b.limit &&
    a.offset === b.offset
  );
}
