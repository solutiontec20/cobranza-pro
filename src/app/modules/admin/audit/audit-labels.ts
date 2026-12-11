import { formatEsDate, parseDateValue } from '../../../core/calculations/date-time';
import { AuditActor, AuditCategory, AuditEvent } from '../../../core/models/audit.model';
import { Database } from '../../../core/supabase/database.types';
import { formatPen } from '../../../shared/pipes/pen-currency';
import { EXPENSE_CATEGORY_LABELS, isValidDate } from '../analytics/analytics-calculations';

type Enums = Database['public']['Enums'];
type Labels = Readonly<Record<string, string>>;

const EMPTY_VALUE = '—';
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/;
const NUMBER_FORMAT = new Intl.NumberFormat('es-PE', { maximumFractionDigits: 4 });

export const AUDIT_CATEGORY_LABELS: Record<AuditCategory, string> = {
  customers: 'Clientes',
  loans: 'Préstamos',
  payments: 'Pagos',
  cash: 'Caja',
  requests: 'Solicitudes',
  users: 'Usuarios',
  access: 'Roles y permisos',
  other: 'Otros',
};

export const AUDIT_ROLE_LABELS: Record<Enums['app_role'], string> = {
  admin: 'Administrador',
  supervisor: 'Supervisor',
  collector: 'Cobrador',
};

const ACTION_LABELS: Labels = {
  customer_created: 'Cliente registrado',
  customer_updated: 'Cliente actualizado',
  customer_reassigned: 'Cliente reasignado',
  customer_deactivated: 'Cliente desactivado',
  customer_reactivated: 'Cliente reactivado',
  loan_created: 'Préstamo registrado',
  loan_renewal_created: 'Préstamo creado por renovación',
  loan_updated: 'Préstamo editado',
  loan_renewed: 'Préstamo renovado',
  loan_paid: 'Préstamo pagado',
  loan_voided: 'Préstamo anulado',
  loan_reopened: 'Préstamo reabierto',
  schedule_updated: 'Cronograma actualizado',
  payment_registered: 'Pago registrado',
  payment_voided: 'Pago anulado',
  payment_updated: 'Pago actualizado',
  allocations_updated: 'Aplicación de pagos actualizada',
  cash_closure_created: 'Cierre de caja registrado',
  cash_closure_submitted: 'Cierre de caja enviado',
  cash_closure_validated: 'Cierre de caja validado',
  cash_closure_updated: 'Cierre de caja actualizado',
  cash_movement_updated: 'Movimiento de caja actualizado',
  expense_requested: 'Gasto solicitado',
  expense_approved: 'Gasto aprobado',
  expense_rejected: 'Gasto rechazado',
  allowance_requested: 'Viático solicitado',
  allowance_approved: 'Viático aprobado',
  allowance_rejected: 'Viático rechazado',
  correction_requested: 'Corrección solicitada',
  correction_resolved: 'Solicitud de corrección resuelta',
  correction_rejected: 'Solicitud de corrección rechazada',
  correction_updated: 'Solicitud de corrección actualizada',
  user_created: 'Usuario creado',
  user_updated: 'Usuario actualizado',
  user_deactivated: 'Usuario desactivado',
  user_reactivated: 'Usuario reactivado',
  user_role_changed: 'Rol del usuario cambiado',
  user_pin_reset: 'PIN restablecido',
  user_pin_changed: 'PIN cambiado',
  user_login_failed: 'Intento de ingreso fallido',
  user_access_restored: 'Acceso restablecido',
  role_created: 'Rol creado',
  role_updated: 'Rol actualizado',
  role_active_changed: 'Estado del rol cambiado',
  assignment_changed: 'Asignación de rol cambiada',
  collector_access_schedule_updated: 'Horario de cobradores actualizado',
  record_updated: 'Registro actualizado',
};

const FIELD_LABELS: Labels = {
  // Columns shared by several tables.
  id: 'Identificador',
  active: 'Activo',
  amount: 'Monto',
  business_date: 'Día de caja',
  collector_id: 'Cobrador',
  created_at: 'Fecha de registro',
  created_by: 'Registrado por',
  customer_id: 'Cliente',
  loan_id: 'Préstamo',
  payment_id: 'Pago',
  notes: 'Observaciones',
  status: 'Estado',
  updated_at: 'Última actualización',
  // customers
  address: 'Dirección',
  document_number: 'DNI',
  duplicate_confirmation_reason: 'Motivo para registrarlo pese a coincidencias',
  full_name: 'Nombre completo',
  phone: 'Teléfono',
  // loans
  close_reason: 'Motivo de cierre',
  closed_at: 'Fecha de cierre',
  disbursed_amount: 'Monto desembolsado',
  first_due_on: 'Primer vencimiento',
  frequency: 'Frecuencia',
  installment_count: 'Cantidad de cuotas',
  interest_rate_percent: 'Tasa de interés',
  previous_loan_id: 'Préstamo anterior',
  principal_amount: 'Capital',
  started_on: 'Fecha del préstamo',
  total_amount: 'Total a pagar',
  // installments
  due_date: 'Vencimiento',
  installment_number: 'N.° de cuota',
  scheduled_amount: 'Monto de la cuota',
  superseded_at: 'Reemplazada el',
  superseded_by: 'Reemplazada por',
  supersession_reason: 'Motivo del reemplazo',
  // payments and their allocations
  corrected_from_payment_id: 'Corrige el pago',
  paid_at: 'Fecha y hora del pago',
  payment_method: 'Medio de pago',
  void_reason: 'Motivo de anulación',
  voided_at: 'Fecha de anulación',
  voided_by: 'Anulado por',
  installment_id: 'Cuota',
  // cash closures and movements
  delivered_amount: 'Monto entregado',
  difference_amount: 'Diferencia',
  expected_amount: 'Monto esperado',
  observation: 'Observación',
  submitted_at: 'Fecha de envío',
  validated_at: 'Fecha de validación',
  validated_by: 'Validado por',
  direction: 'Sentido del movimiento',
  movement_type: 'Tipo de movimiento',
  occurred_at: 'Fecha y hora del movimiento',
  reversal_of_id: 'Revierte el movimiento',
  // cash expenses and allowance requests
  cash_movement_id: 'Movimiento de caja',
  category: 'Categoría',
  description: 'Descripción',
  rejection_reason: 'Motivo de rechazo',
  requested_by: 'Solicitado por',
  reviewed_at: 'Fecha de revisión',
  reviewed_by: 'Revisado por',
  // correction requests
  handled_at: 'Fecha de atención',
  handled_by: 'Atendido por',
  proposed_changes: 'Cambios propuestos',
  reason: 'Motivo',
  request_type: 'Tipo de solicitud',
  resolution_note: 'Nota de resolución',
  // profiles
  credentials_invalid_before: 'Sesiones válidas desde',
  dni: 'DNI',
  failed_pin_attempts: 'Intentos fallidos de PIN',
  must_change_pin: 'Debe cambiar el PIN',
  pin_changed_at: 'Último cambio de PIN',
  pin_locked_at: 'PIN bloqueado el',
  pin_locked_until: 'PIN bloqueado hasta',
  role: 'Rol',
  // Roles, assignments and collector schedule (access control log).
  roleId: 'Identificador del rol',
  slug: 'Código del rol',
  name: 'Nombre',
  isSystem: 'Rol reservado',
  permissions: 'Permisos',
  profileId: 'Usuario',
  baseRole: 'Rol base',
  accessRoleId: 'Identificador del rol de acceso',
  accessRoleSlug: 'Rol de acceso',
  startTime: 'Hora de inicio',
  endTime: 'Hora de fin',
  timezone: 'Zona horaria',
};

const MONEY_FIELDS = new Set([
  'amount',
  'principal_amount',
  'total_amount',
  'disbursed_amount',
  'scheduled_amount',
  'delivered_amount',
  'expected_amount',
  'difference_amount',
]);
const PERCENT_FIELD = 'interest_rate_percent';

/** Masculine forms: loans, payments, cash closures, expenses and allowances. */
const STATUS_LABELS: Record<
  | Enums['loan_status']
  | Enums['payment_status']
  | Enums['cash_closure_status']
  | Enums['cash_expense_status']
  | Enums['cash_allowance_request_status'],
  string
> = {
  active: 'Activo',
  paid: 'Pagado',
  renewed: 'Renovado',
  voided: 'Anulado',
  posted: 'Registrado',
  draft: 'Borrador',
  submitted: 'Enviado',
  validated: 'Validado',
  pending: 'Pendiente',
  approved: 'Aprobado',
  rejected: 'Rechazado',
};

/** A correction request ("solicitud") takes feminine forms. */
const REQUEST_STATUS_LABELS: Record<Enums['correction_request_status'], string> = {
  pending: 'Pendiente',
  resolved: 'Resuelta',
  rejected: 'Rechazada',
};

const FREQUENCY_LABELS: Record<Enums['loan_frequency'], string> = {
  daily: 'Diario',
  weekly: 'Semanal',
  monthly: 'Mensual',
};

const DIRECTION_LABELS: Record<Enums['cash_direction'], string> = {
  inflow: 'Ingreso',
  outflow: 'Egreso',
};

const REQUEST_TYPE_LABELS: Record<Enums['correction_request_type'], string> = {
  edit_loan: 'Edición de préstamo',
  void_loan: 'Anulación de préstamo',
  void_payment: 'Anulación de pago',
};

const PAYMENT_METHOD_LABELS: Labels = {
  cash: 'Efectivo',
  yape: 'Yape',
  plin: 'Plin',
  transfer: 'Transferencia',
};

const RESERVED_ROLE_LABELS: Labels = {
  system_administrator: 'Administrador del sistema',
  supervisor_default: 'Supervisor predeterminado',
};

/** Reasons the database stores by itself, in English, when no user wrote one. */
const SYSTEM_REASON_LABELS: Labels = {
  'successful login': 'Ingreso exitoso',
  'failed login attempt': 'Intento de ingreso fallido',
  'successful PIN verification': 'Verificación de PIN correcta',
  'failed PIN verification': 'Verificación de PIN fallida',
  'collector PIN changed': 'PIN del cobrador cambiado',
  'PIN changed': 'PIN cambiado',
  'collector profile created': 'Perfil de cobrador creado',
  'Cash closure validated': 'Cierre de caja validado',
  'Cash closure resubmitted': 'Cierre de caja reenviado',
  'Name capitalization normalized': 'Normalización de mayúsculas en nombres',
  'Void reversal moved to the original cash day': 'Anulación trasladada al día original de caja',
};

/** System reasons that wrap the reason a user wrote: only the prefix is translated. */
const SYSTEM_REASON_PREFIXES: ReadonlyArray<readonly [string, string]> = [
  [
    'Loan reopened because its renewal was voided: ',
    'Préstamo reactivado porque se anuló su renovación: ',
  ],
];

/** Spanish label of an action code; an unknown code reads as plain words. */
export function auditActionLabel(action: string): string {
  const known = lookup(ACTION_LABELS, action);
  if (known) return known;

  const words = action.replaceAll('_', ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Acción sin nombre';
}

/** Spanish label of a changed column; an unknown column keeps its own name. */
export function auditFieldLabel(field: string): string {
  return lookup(FIELD_LABELS, field) ?? field;
}

/**
 * Readable text of a value before or after a change. `category` picks the grammatical gender of
 * statuses (a correction request is "Resuelta", a loan is "Anulado").
 */
export function formatAuditValue(field: string, value: unknown, category?: AuditCategory): string {
  if (value === null || value === undefined) return EMPTY_VALUE;
  if (typeof value === 'boolean') return value ? 'Sí' : 'No';

  const number = MONEY_FIELDS.has(field) || field === PERCENT_FIELD ? toNumber(value) : null;
  if (number !== null) {
    return field === PERCENT_FIELD ? `${NUMBER_FORMAT.format(number)}%` : formatPen(number);
  }

  if (typeof value === 'string') return formatText(field, value, category);
  if (typeof value === 'number') return NUMBER_FORMAT.format(value);
  return JSON.stringify(value) ?? String(value);
}

/** Translates the reasons stored by the system; any other reason is shown as written. */
export function auditReasonLabel(reason: string | null): string {
  const text = reason?.trim();
  if (!text) return EMPTY_VALUE;

  const known = lookup(SYSTEM_REASON_LABELS, text);
  if (known) return known;

  const prefix = SYSTEM_REASON_PREFIXES.find(([english]) => text.startsWith(english));
  return prefix ? prefix[1] + text.slice(prefix[0].length) : text;
}

/** Who made the change: a null actor means the system (migrations or processes without a user). */
export function auditActorLabel(event: Pick<AuditEvent, 'actorId' | 'actorName'>): string {
  if (!event.actorId) return 'Sistema';
  return event.actorName?.trim() || 'Usuario desconocido';
}

/** Who the event is about: the customer with the DNI, else the affected user, collector or role. */
export function auditSubjectLabel(
  event: Pick<AuditEvent, 'customerName' | 'customerDocument' | 'subjectName'>,
): string {
  const name = event.customerName?.trim();
  const document = event.customerDocument?.trim();
  if (name || document) {
    return [name, document ? `DNI ${document}` : ''].filter(Boolean).join(' · ');
  }
  return event.subjectName?.trim() || EMPTY_VALUE;
}

/** How many installments or allocations a grouped event changed; null for any other event. */
export function auditAffectedRowsLabel(
  event: Pick<AuditEvent, 'action' | 'affectedRows'>,
): string | null {
  const count = event.affectedRows;
  if (event.action === 'schedule_updated') {
    return count === 1 ? '1 cuota actualizada' : `${count} cuotas actualizadas`;
  }
  if (event.action === 'allocations_updated') {
    return count === 1
      ? '1 aplicación de pago actualizada'
      : `${count} aplicaciones de pago actualizadas`;
  }
  return null;
}

/** "Nombre (Rol)" for the user filter, marking users that are no longer active. */
export function auditActorOptionLabel(actor: AuditActor): string {
  const label = `${actor.fullName} (${AUDIT_ROLE_LABELS[actor.role]})`;
  return actor.active ? label : `${label} · Inactivo`;
}

function formatText(field: string, value: string, category?: AuditCategory): string {
  const labels = enumLabels(field, category);
  const known = labels ? lookup(labels, value) : undefined;
  if (known) return known;

  if (DATE_TIME_PATTERN.test(value)) {
    return Number.isNaN(parseDateValue(value).getTime()) ? value : formatEsDate(value, 'datetime');
  }
  if (DATE_PATTERN.test(value)) return isValidDate(value) ? formatEsDate(value) : value;
  return value;
}

function enumLabels(field: string, category?: AuditCategory): Labels | null {
  switch (field) {
    case 'status':
      return category === 'requests' ? REQUEST_STATUS_LABELS : STATUS_LABELS;
    case 'frequency':
      return FREQUENCY_LABELS;
    case 'role':
    case 'baseRole':
      return AUDIT_ROLE_LABELS;
    case 'category':
      return EXPENSE_CATEGORY_LABELS;
    case 'direction':
      return DIRECTION_LABELS;
    case 'request_type':
      return REQUEST_TYPE_LABELS;
    case 'payment_method':
      return PAYMENT_METHOD_LABELS;
    case 'slug':
    case 'accessRoleSlug':
      return RESERVED_ROLE_LABELS;
    default:
      return null;
  }
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Own keys only, so codes such as `constructor` never resolve to inherited members. */
function lookup(labels: Labels, key: string): string | undefined {
  return Object.hasOwn(labels, key) ? labels[key] : undefined;
}
