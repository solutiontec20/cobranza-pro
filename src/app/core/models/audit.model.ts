import { UserRole } from './profile.model';

/** Area of the application an audit event belongs to. `other` is for tables audited in the future. */
export type AuditCategory =
  'customers' | 'loans' | 'payments' | 'cash' | 'requests' | 'users' | 'access' | 'other';

/** Categories the audit filter accepts: `other` is never a filter value. */
export type AuditCategoryFilter = Exclude<AuditCategory, 'other'>;

/** One changed column. Columns that point to a profile already hold the person's name. */
export interface AuditFieldChange {
  field: string;
  /** JSON value before the change; null when the record was created. */
  before: unknown;
  after: unknown;
}

export interface AuditEvent {
  id: string;
  occurredAt: string;
  category: AuditCategory;
  action: string;
  entityType: string | null;
  entityId: string | null;
  /** Null when the system made the change (migrations or processes without a user). */
  actorId: string | null;
  actorName: string | null;
  actorRole: UserRole | null;
  customerId: string | null;
  customerName: string | null;
  customerDocument: string | null;
  loanId: string | null;
  /** Who the event is about when it is not a customer: the affected user, collector or role. */
  subjectName: string | null;
  amount: number | null;
  reason: string | null;
  /** Empty for grouped events and for expense and allowance reviews. */
  changes: AuditFieldChange[];
  /** Installments or allocations grouped into this event; 1 for every other event. */
  affectedRows: number;
}

/** Inclusive Lima dates (`YYYY-MM-DD`) and filters of one page of the audit log. */
export interface AuditEventQuery {
  start: string;
  end: string;
  category: AuditCategoryFilter | null;
  actorId: string | null;
  /** DNI or part of the customer's name; null for every customer. */
  customerSearch: string | null;
  limit: number;
  offset: number;
}

export interface AuditEventPage {
  events: AuditEvent[];
  /** Every event that matches the filters, not only the ones in this page. */
  total: number;
}

export interface AuditActor {
  id: string;
  fullName: string;
  role: UserRole;
  active: boolean;
}
