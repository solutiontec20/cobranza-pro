import { InjectionToken } from '@angular/core';
import { AuditActor, AuditEventPage, AuditEventQuery } from '../models/audit.model';

export interface AuditRepository {
  /** One page of events, newest first, with the total that matches the filters. */
  listEvents(query: AuditEventQuery, abortSignal?: AbortSignal): Promise<AuditEventPage>;
  /** Every profile ordered by name, for the user filter. */
  listActors(abortSignal?: AbortSignal): Promise<AuditActor[]>;
}

export const AUDIT_REPOSITORY = new InjectionToken<AuditRepository>('AUDIT_REPOSITORY');
