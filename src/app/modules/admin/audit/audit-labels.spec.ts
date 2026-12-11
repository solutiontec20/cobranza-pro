// The app registers this locale in main.ts; formatPen needs it.
import '@angular/common/locales/global/es-PE';
import { formatEsDate } from '../../../core/calculations/date-time';
import { formatPen } from '../../../shared/pipes/pen-currency';
import {
  auditActionLabel,
  auditActorLabel,
  auditActorOptionLabel,
  auditAffectedRowsLabel,
  auditFieldLabel,
  auditReasonLabel,
  auditSubjectLabel,
  formatAuditValue,
} from './audit-labels';

/** Every `action` code listed in the contract of `admin_list_audit_events`. */
const CONTRACT_ACTIONS = [
  'customer_created',
  'customer_updated',
  'customer_reassigned',
  'customer_deactivated',
  'customer_reactivated',
  'loan_created',
  'loan_renewal_created',
  'loan_updated',
  'loan_renewed',
  'loan_paid',
  'loan_voided',
  'loan_reopened',
  'schedule_updated',
  'payment_registered',
  'payment_voided',
  'payment_updated',
  'allocations_updated',
  'cash_closure_created',
  'cash_closure_submitted',
  'cash_closure_validated',
  'cash_closure_updated',
  'cash_movement_updated',
  'expense_requested',
  'expense_approved',
  'expense_rejected',
  'allowance_requested',
  'allowance_approved',
  'allowance_rejected',
  'correction_requested',
  'correction_resolved',
  'correction_rejected',
  'correction_updated',
  'user_created',
  'user_updated',
  'user_deactivated',
  'user_reactivated',
  'user_role_changed',
  'user_pin_reset',
  'user_pin_changed',
  'user_login_failed',
  'user_access_restored',
  'role_created',
  'role_updated',
  'role_active_changed',
  'assignment_changed',
  'collector_access_schedule_updated',
  'record_updated',
];

/** Reasons the system stores by itself, listed in the contract. */
const SYSTEM_REASONS = [
  'successful login',
  'failed login attempt',
  'successful PIN verification',
  'failed PIN verification',
  'collector PIN changed',
  'PIN changed',
  'collector profile created',
  'Cash closure validated',
  'Cash closure resubmitted',
  'Name capitalization normalized',
  'Void reversal moved to the original cash day',
];

describe('audit labels', () => {
  it('translates every action code of the contract into its own Spanish label', () => {
    const labels = CONTRACT_ACTIONS.map(auditActionLabel);

    labels.forEach((label, index) => {
      const code = CONTRACT_ACTIONS[index];
      expect(label, code).not.toContain('_');
      expect(label.toLowerCase(), code).not.toBe(code.replaceAll('_', ' '));
    });
    expect(new Set(labels).size).toBe(CONTRACT_ACTIONS.length);
    expect(auditActionLabel('payment_voided')).toBe('Pago anulado');
    expect(auditActionLabel('schedule_updated')).toBe('Cronograma actualizado');
  });

  it('gives an unknown action code a readable fallback', () => {
    expect(auditActionLabel('loan_restructured')).toBe('Loan restructured');
  });

  it('labels known fields in Spanish and keeps the name of unknown fields', () => {
    expect(auditFieldLabel('principal_amount')).toBe('Capital');
    expect(auditFieldLabel('collector_id')).toBe('Cobrador');
    expect(auditFieldLabel('duplicate_confirmation_reason')).toBe(
      'Motivo para registrarlo pese a coincidencias',
    );
    expect(auditFieldLabel('accessRoleSlug')).toBe('Rol de acceso');
    expect(auditFieldLabel('brand_new_column')).toBe('brand_new_column');
  });

  describe('formatAuditValue', () => {
    it('shows a dash for a missing value', () => {
      expect(formatAuditValue('notes', null)).toBe('—');
      expect(formatAuditValue('notes', undefined)).toBe('—');
    });

    it('shows booleans as Sí or No', () => {
      expect(formatAuditValue('active', true)).toBe('Sí');
      expect(formatAuditValue('must_change_pin', false)).toBe('No');
    });

    it('formats money fields in soles, also when they arrive as text', () => {
      expect(formatAuditValue('amount', 1234.5)).toBe(formatPen(1234.5));
      expect(formatAuditValue('principal_amount', '80.00')).toBe(formatPen(80));
      expect(formatAuditValue('difference_amount', -2.5)).toBe(formatPen(-2.5));
    });

    it('shows the interest rate as a percentage', () => {
      expect(formatAuditValue('interest_rate_percent', 20)).toBe('20%');
      expect(formatAuditValue('interest_rate_percent', '12.5')).toBe('12.5%');
    });

    it('translates known enum values and keeps unknown ones', () => {
      expect(formatAuditValue('status', 'voided', 'loans')).toBe('Anulado');
      expect(formatAuditValue('status', 'posted', 'payments')).toBe('Registrado');
      expect(formatAuditValue('status', 'resolved', 'requests')).toBe('Resuelta');
      expect(formatAuditValue('status', 'approved', 'cash')).toBe('Aprobado');
      expect(formatAuditValue('frequency', 'daily')).toBe('Diario');
      expect(formatAuditValue('role', 'collector')).toBe('Cobrador');
      expect(formatAuditValue('baseRole', 'supervisor')).toBe('Supervisor');
      expect(formatAuditValue('category', 'fuel')).toBe('Combustible');
      expect(formatAuditValue('direction', 'outflow')).toBe('Egreso');
      expect(formatAuditValue('request_type', 'void_payment')).toBe('Anulación de pago');
      expect(formatAuditValue('payment_method', 'yape')).toBe('Yape');
      expect(formatAuditValue('status', 'archived', 'loans')).toBe('archived');
    });

    it('shows timestamps in Lima time', () => {
      // 03:30 UTC on 8 December is still 22:30 on 7 December in Lima.
      const value = '2026-12-08T03:30:00.123456+00:00';

      expect(formatAuditValue('paid_at', value)).toBe(formatEsDate(value, 'datetime'));
      expect(formatAuditValue('paid_at', value)).toMatch(/^7 dic/);
    });

    it('shows dates with the Spanish date format', () => {
      expect(formatAuditValue('due_date', '2026-12-07')).toBe(formatEsDate('2026-12-07'));
    });

    it('shows objects and arrays as compact JSON', () => {
      expect(formatAuditValue('permissions', ['audit.view', 'loans.view'])).toBe(
        '["audit.view","loans.view"]',
      );
      expect(formatAuditValue('proposed_changes', { principal: 100 })).toBe('{"principal":100}');
    });

    it('keeps any other text and number readable', () => {
      expect(formatAuditValue('address', 'Jr. Lima 123')).toBe('Jr. Lima 123');
      expect(formatAuditValue('installment_count', 24)).toBe('24');
    });
  });

  it('translates the reasons stored by the system and keeps the rest as written', () => {
    for (const reason of SYSTEM_REASONS) {
      expect(auditReasonLabel(reason), reason).not.toBe(reason);
    }
    expect(auditReasonLabel('failed login attempt')).toBe('Intento de ingreso fallido');
    expect(auditReasonLabel('Cash closure resubmitted')).toBe('Cierre de caja reenviado');
    expect(auditReasonLabel('Name capitalization normalized')).toBe(
      'Normalización de mayúsculas en nombres',
    );
    expect(auditReasonLabel('El cliente pagó en Yape')).toBe('El cliente pagó en Yape');
    expect(auditReasonLabel(null)).toBe('—');
    expect(auditReasonLabel('   ')).toBe('—');
  });

  it('translates the system prefix of a reopened loan and keeps the reason the user wrote', () => {
    expect(
      auditReasonLabel(
        'Loan reopened because its renewal was voided: Renovación registrada por error',
      ),
    ).toBe('Préstamo reactivado porque se anuló su renovación: Renovación registrada por error');
  });

  it('names the system when no user made the change', () => {
    expect(auditActorLabel({ actorId: null, actorName: null })).toBe('Sistema');
    expect(auditActorLabel({ actorId: 'admin-1', actorName: 'Rosa Díaz' })).toBe('Rosa Díaz');
  });

  it('describes who the event is about: the customer, else the subject', () => {
    expect(
      auditSubjectLabel({
        customerName: 'Ana Torres',
        customerDocument: '12345678',
        subjectName: null,
      }),
    ).toBe('Ana Torres · DNI 12345678');
    expect(
      auditSubjectLabel({ customerName: null, customerDocument: null, subjectName: 'Luis Pérez' }),
    ).toBe('Luis Pérez');
    expect(
      auditSubjectLabel({ customerName: null, customerDocument: null, subjectName: null }),
    ).toBe('—');
  });

  it('counts the rows grouped into schedule and allocation events', () => {
    expect(auditAffectedRowsLabel({ action: 'schedule_updated', affectedRows: 24 })).toBe(
      '24 cuotas actualizadas',
    );
    expect(auditAffectedRowsLabel({ action: 'schedule_updated', affectedRows: 1 })).toBe(
      '1 cuota actualizada',
    );
    expect(auditAffectedRowsLabel({ action: 'allocations_updated', affectedRows: 3 })).toBe(
      '3 aplicaciones de pago actualizadas',
    );
    expect(auditAffectedRowsLabel({ action: 'payment_voided', affectedRows: 1 })).toBeNull();
  });

  it('labels each user option with the role and marks inactive users', () => {
    expect(
      auditActorOptionLabel({ id: 'c-1', fullName: 'Ana Torres', role: 'collector', active: true }),
    ).toBe('Ana Torres (Cobrador)');
    expect(
      auditActorOptionLabel({
        id: 's-1',
        fullName: 'Luis Pérez',
        role: 'supervisor',
        active: false,
      }),
    ).toBe('Luis Pérez (Supervisor) · Inactivo');
  });
});
