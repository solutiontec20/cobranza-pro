import { inject, Service } from '@angular/core';
import { SupabaseClient } from '@supabase/supabase-js';
import { AppError, AppErrorCode } from '../errors/app-error';
import {
  AuditActor,
  AuditCategory,
  AuditEvent,
  AuditEventPage,
  AuditEventQuery,
  AuditFieldChange,
} from '../models/audit.model';
import { UserRole } from '../models/profile.model';
import { AuditRepository } from '../repositories/audit.repository';
import { Constants, Database, Json } from '../supabase/database.types';
import { SUPABASE } from '../supabase/supabase-client';

type EventRow = Database['public']['Functions']['admin_list_audit_events']['Returns'][number];
type ActorRow = Database['public']['Functions']['admin_list_audit_actors']['Returns'][number];

interface UserFacingError {
  code: AppErrorCode;
  message: string;
}

interface ErrorTranslation {
  /** Used when the message is not one of `messages`. */
  fallback: UserFacingError;
  /** Exact texts raised by the audit RPCs, matched as substrings. */
  messages: ReadonlyArray<readonly [string, UserFacingError]>;
}

const NO_AUDIT_PERMISSION: UserFacingError = {
  code: 'AUTH_UNAUTHORIZED',
  message: 'No tiene permiso para ver la auditoría.',
};

/** Errors raised by `admin_list_audit_events` and `admin_list_audit_actors`, by SQLSTATE. */
const KNOWN_ERRORS: Readonly<Record<string, ErrorTranslation>> = {
  '42501': {
    fallback: {
      code: 'AUTH_UNAUTHORIZED',
      message: 'No tiene permisos para realizar esta acción.',
    },
    messages: [
      ['Required access permission is missing', NO_AUDIT_PERMISSION],
      [
        'Authentication required',
        { code: 'AUTH_SESSION_EXPIRED', message: 'Su sesión expiró. Vuelva a iniciar sesión.' },
      ],
      [
        'Active application profile required',
        {
          code: 'AUTH_UNAUTHORIZED',
          message:
            'Su cuenta no está habilitada para operar. Complete el cambio de PIN o vuelva a iniciar sesión.',
        },
      ],
      [
        'Only administrators or supervisors may view the audit log',
        {
          code: 'AUTH_UNAUTHORIZED',
          message: 'Solo un administrador o supervisor puede ver la auditoría.',
        },
      ],
    ],
  },
  '22023': {
    fallback: { code: 'VALIDATION', message: 'Los filtros seleccionados no son válidos.' },
    messages: [
      [
        'Start and end dates are required',
        { code: 'VALIDATION', message: 'Seleccione la fecha inicial y la fecha final.' },
      ],
      [
        'End date must not precede start date',
        { code: 'VALIDATION', message: 'La fecha final no puede ser anterior a la inicial.' },
      ],
      [
        'Date range is too large',
        { code: 'VALIDATION', message: 'El rango de fechas no puede superar los 10 años.' },
      ],
      [
        'Unsupported audit category',
        { code: 'VALIDATION', message: 'La categoría seleccionada no es válida.' },
      ],
      [
        'Page size must be between 1 and 200',
        { code: 'VALIDATION', message: 'Cada página debe tener entre 1 y 200 eventos.' },
      ],
      [
        'Page offset must not be negative',
        { code: 'VALIDATION', message: 'La página solicitada no es válida.' },
      ],
    ],
  },
};

const CATEGORIES: readonly string[] = [
  'customers',
  'loans',
  'payments',
  'cash',
  'requests',
  'users',
  'access',
  'other',
] satisfies readonly AuditCategory[];
const ROLES: readonly string[] = Constants.public.Enums.app_role;

@Service({ autoProvided: false })
export class SupabaseAuditRepository implements AuditRepository {
  private readonly supabase = inject(SUPABASE) as SupabaseClient<Database>;

  async listEvents(query: AuditEventQuery, abortSignal?: AbortSignal): Promise<AuditEventPage> {
    let request = this.supabase.rpc('admin_list_audit_events', {
      p_start: query.start,
      p_end: query.end,
      p_category: query.category ?? undefined,
      p_actor_id: query.actorId ?? undefined,
      p_customer_search: query.customerSearch ?? undefined,
      p_limit: query.limit,
      p_offset: query.offset,
    });
    if (abortSignal) request = request.abortSignal(abortSignal);

    const { data, error } = await request;
    if (error) throw toAppError(error, 'No se pudo cargar la auditoría.');

    const rows = data ?? [];
    return {
      events: rows.map(toEvent),
      total: rows.length > 0 ? toCount(rows[0].total_count, 0) : 0,
    };
  }

  async listActors(abortSignal?: AbortSignal): Promise<AuditActor[]> {
    let request = this.supabase.rpc('admin_list_audit_actors');
    if (abortSignal) request = request.abortSignal(abortSignal);

    const { data, error } = await request;
    if (error) throw toAppError(error, 'No se pudo cargar la lista de usuarios.');

    return (data ?? []).map(toActor);
  }
}

function toEvent(row: EventRow): AuditEvent {
  return {
    id: String(row.event_id),
    occurredAt: row.occurred_at,
    category: CATEGORIES.includes(row.category) ? (row.category as AuditCategory) : 'other',
    action: row.action ?? '',
    entityType: text(row.entity_type),
    entityId: text(row.entity_id),
    actorId: text(row.actor_id),
    actorName: text(row.actor_name),
    actorRole: toRole(row.actor_role),
    customerId: text(row.customer_id),
    customerName: text(row.customer_name),
    customerDocument: text(row.customer_document),
    loanId: text(row.loan_id),
    subjectName: text(row.subject_name),
    amount: toAmount(row.amount),
    reason: text(row.reason),
    changes: toChanges(row.changes),
    affectedRows: toCount(row.affected_rows, 1),
  };
}

function toActor(row: ActorRow): AuditActor {
  return {
    id: row.id,
    fullName: row.full_name,
    role: row.role,
    active: row.active,
  };
}

/** Keeps only well-formed `{ field, before, after }` entries; anything else becomes `[]`. */
function toChanges(value: Json): AuditFieldChange[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((item) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return [];
    const field = item['field'];
    if (typeof field !== 'string') return [];
    return [{ field, before: item['before'] ?? null, after: item['after'] ?? null }];
  });
}

/** Generated types mark every returned column as non-null, but the RPC returns nulls. */
function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function toRole(value: unknown): UserRole | null {
  return typeof value === 'string' && ROLES.includes(value) ? (value as UserRole) : null;
}

function toAmount(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : null;
}

function toCount(value: unknown, fallback: number): number {
  const count = Number(value);
  return Number.isInteger(count) && count >= 0 && value !== null ? count : fallback;
}

function toAppError(error: unknown, fallbackMessage: string): AppError {
  const code = errorField(error, 'code');
  const message = errorField(error, 'message');

  const translation = Object.hasOwn(KNOWN_ERRORS, code) ? KNOWN_ERRORS[code] : undefined;
  if (translation) {
    const known =
      translation.messages.find(([text]) => message.includes(text))?.[1] ?? translation.fallback;
    return new AppError(known.code, known.message, error);
  }

  if (code.startsWith('08') || /fetch|network|load failed/i.test(message)) {
    return new AppError(
      'SUPABASE_CONNECTION',
      'No se pudo conectar con el servidor. Revise su conexión e intente nuevamente.',
      error,
    );
  }

  return new AppError('SUPABASE_RPC', fallbackMessage, error);
}

function errorField(error: unknown, field: 'code' | 'message'): string {
  if (typeof error !== 'object' || error === null) return '';
  const value = (error as Record<string, unknown>)[field];
  return typeof value === 'string' ? value : '';
}
