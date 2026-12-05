import {
  LoanDetail,
  LoanFrequency,
  LoanInstallment,
  LoanInstallmentStatus,
  LoanStatus,
} from '../models/loan.model';
import { formatEsDate, parseDateValue, toIsoDateLima } from './date-time';
import { calculateLoanPaymentSummary } from './loan-payment-calculations';
import { roundMoney } from './money';

const SEPARATOR = '-'.repeat(32);
const MONEY = new Intl.NumberFormat('es-PE', { style: 'currency', currency: 'PEN' });

const FREQUENCY_LABELS: Record<LoanFrequency, string> = {
  daily: 'Diario',
  weekly: 'Semanal',
  monthly: 'Mensual',
};

const STATUS_LABELS: Record<LoanStatus, string> = {
  active: 'Activo',
  paid: 'Pagado',
  renewed: 'Renovado',
  voided: 'Anulado',
};

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: 'Efectivo',
  yape: 'Yape',
  plin: 'Plin',
  transfer: 'Transferencia',
};

export type LoanStatementFileExtension = 'txt' | 'pdf' | 'png';

export interface LoanStatementInstallment {
  number: number;
  dueDate: string;
  scheduledAmount: number;
  paidAmount: number;
  outstandingAmount: number;
  status: LoanInstallmentStatus;
  overdueDays: number;
  /** Past due and not fully paid, including partially paid installments. */
  overdue: boolean;
  statusLabel: string;
}

export interface LoanStatementPayment {
  number: number;
  paidAt: string;
  amount: number;
  methodLabel: string;
}

/**
 * Everything the customer may see about a loan. The text, PDF, image and WhatsApp versions are all
 * rendered from this model, so they always show the same figures. It intentionally leaves out the
 * phone, address, notes, collector and every voided payment: voided records stay in the audited
 * history but must not confuse the customer.
 */
export interface LoanStatement {
  issuedAt: Date;
  client: { fullName: string; dni: string };
  loan: {
    statusLabel: string;
    frequencyLabel: string;
    principal: number;
    interestRate: number;
    interestAmount: number;
    totalAmount: number;
    installmentAmount: number;
    installmentCount: number;
    startedOn: string;
    endDate: string;
  };
  summary: {
    paidAmount: number;
    remainingBalance: number;
    paidInstallments: number;
    totalInstallments: number;
    overdueAmount: number;
    overdueInstallments: number;
    nextInstallment: LoanStatementInstallment | null;
  };
  installments: LoanStatementInstallment[];
  payments: LoanStatementPayment[];
}

// Non-breaking spaces from Intl would render as odd characters in some SMS/email clients.
export const formatStatementMoney = (value: number): string =>
  MONEY.format(value).replace(/\u00a0/g, ' ');

function installmentStatusLabel(installment: LoanInstallment): string {
  switch (installment.status) {
    case 'paid':
      return 'Pagada';
    case 'partial':
      return 'Pago parcial';
    case 'overdue':
      return installment.overdueDays > 0
        ? `Vencida hace ${installment.overdueDays} ${installment.overdueDays === 1 ? 'día' : 'días'}`
        : 'Vencida';
    default:
      return 'Pendiente';
  }
}

function toStatementInstallment(installment: LoanInstallment): LoanStatementInstallment {
  return {
    number: installment.installmentNumber,
    dueDate: installment.dueDate,
    scheduledAmount: installment.scheduledAmount,
    paidAmount: installment.paidAmount,
    outstandingAmount: installment.outstandingAmount,
    status: installment.status,
    overdueDays: installment.overdueDays,
    overdue: installment.outstandingAmount > 0 && installment.overdueDays > 0,
    statusLabel: installmentStatusLabel(installment),
  };
}

export function buildLoanStatement(detail: LoanDetail, issuedAt: Date): LoanStatement {
  const { loan, client } = detail;
  const installments = [...detail.installments]
    .sort((a, b) => a.installmentNumber - b.installmentNumber)
    .map(toStatementInstallment);
  const postedPayments = detail.payments
    .filter((payment) => payment.status === 'posted')
    .sort((a, b) => parseDateValue(a.paidAt).getTime() - parseDateValue(b.paidAt).getTime());

  const totals = calculateLoanPaymentSummary(loan.totalAmount, postedPayments);
  const overdue = installments.filter((installment) => installment.overdue);

  return {
    issuedAt,
    client: { fullName: client.fullName, dni: client.dni },
    loan: {
      statusLabel: STATUS_LABELS[loan.status],
      frequencyLabel: FREQUENCY_LABELS[loan.frequency],
      principal: loan.principal,
      interestRate: loan.interestRate,
      interestAmount: roundMoney(loan.totalAmount - loan.principal),
      totalAmount: loan.totalAmount,
      installmentAmount: loan.installmentAmount,
      installmentCount: loan.installmentCount,
      startedOn: loan.startedOn,
      endDate: loan.endDate,
    },
    summary: {
      paidAmount: totals.paidAmount,
      remainingBalance: totals.remainingBalance,
      paidInstallments: installments.filter((installment) => installment.status === 'paid').length,
      totalInstallments: installments.length,
      overdueAmount: roundMoney(
        overdue.reduce((total, installment) => total + installment.outstandingAmount, 0),
      ),
      overdueInstallments: overdue.length,
      nextInstallment:
        installments.find(
          (installment) => installment.outstandingAmount > 0 && installment.overdueDays === 0,
        ) ?? null,
    },
    installments,
    payments: postedPayments.map((payment, index) => ({
      number: index + 1,
      paidAt: payment.paidAt,
      amount: payment.amount,
      methodLabel: PAYMENT_METHOD_LABELS[payment.paymentMethod] ?? payment.paymentMethod,
    })),
  };
}

function installmentLines(installment: LoanStatementInstallment, numberWidth: number): string[] {
  const number = String(installment.number).padStart(numberWidth, '0');
  const lines = [
    `${number}) ${formatEsDate(installment.dueDate, 'short')} - ${formatStatementMoney(installment.scheduledAmount)} - ${installment.statusLabel}`,
  ];

  if (installment.paidAmount > 0 && installment.outstandingAmount > 0) {
    lines.push(
      `    Pagado ${formatStatementMoney(installment.paidAmount)} | Falta ${formatStatementMoney(installment.outstandingAmount)}`,
    );
  }

  return lines;
}

/** Plain-text account statement meant to be shared with the customer or saved as a `.txt` file. */
export function buildLoanStatementText(detail: LoanDetail, issuedAt: Date): string {
  const { client, loan, summary, installments, payments } = buildLoanStatement(detail, issuedAt);
  const numberWidth = Math.max(2, String(installments.length).length);

  const lines: string[] = [
    'ESTADO DE CUENTA DEL PRÉSTAMO',
    'CobranzaPro',
    `Emitido: ${formatEsDate(issuedAt, 'short-datetime')} (hora de Lima)`,
    '',
    SEPARATOR,
    'CLIENTE',
    `Nombre: ${client.fullName}`,
    `DNI: ${client.dni}`,
    '',
    SEPARATOR,
    'PRÉSTAMO',
    `Estado: ${loan.statusLabel}`,
    `Frecuencia: ${loan.frequencyLabel}`,
    `Monto prestado: ${formatStatementMoney(loan.principal)}`,
    `Interés (${loan.interestRate}%): ${formatStatementMoney(loan.interestAmount)}`,
    `Total a pagar: ${formatStatementMoney(loan.totalAmount)}`,
    `Valor de cuota: ${formatStatementMoney(loan.installmentAmount)}`,
    `Cuotas: ${loan.installmentCount}`,
    `Fecha del préstamo: ${formatEsDate(loan.startedOn, 'short')}`,
    `Fecha de fin: ${formatEsDate(loan.endDate, 'short')}`,
    '',
    SEPARATOR,
    'RESUMEN',
    `Total pagado: ${formatStatementMoney(summary.paidAmount)}`,
    `Saldo pendiente: ${formatStatementMoney(summary.remainingBalance)}`,
    `Cuotas pagadas: ${summary.paidInstallments} de ${summary.totalInstallments}`,
    '',
    SEPARATOR,
    'CRONOGRAMA DE CUOTAS',
  ];

  if (installments.length === 0) {
    lines.push('Sin cuotas registradas.');
  }
  for (const installment of installments) {
    lines.push(...installmentLines(installment, numberWidth));
  }

  lines.push('', SEPARATOR, 'HISTORIAL DE PAGOS');

  if (payments.length === 0) {
    lines.push('Sin pagos registrados.');
  }
  for (const payment of payments) {
    lines.push(
      `${payment.number}) ${formatEsDate(payment.paidAt, 'short-datetime')} - ${formatStatementMoney(payment.amount)} - ${payment.methodLabel}`,
    );
  }

  return `${lines.join('\n')}\n`;
}

/** Short message for the WhatsApp chat; the full detail travels as a PDF or image. */
export function buildLoanStatementWhatsAppMessage(statement: LoanStatement): string {
  const { client, summary, issuedAt } = statement;
  const lines = [
    `Hola ${client.fullName}, este es el resumen de su préstamo al ${formatEsDate(issuedAt, 'short')}:`,
  ];

  if (summary.remainingBalance <= 0) {
    lines.push('• Su préstamo está pagado en su totalidad.');
  } else {
    lines.push(
      `• Saldo pendiente: ${formatStatementMoney(summary.remainingBalance)}`,
      `• Cuotas pagadas: ${summary.paidInstallments} de ${summary.totalInstallments}`,
    );
    if (summary.overdueInstallments > 0) {
      const count = summary.overdueInstallments;
      lines.push(
        `• Monto vencido: ${formatStatementMoney(summary.overdueAmount)} (${count} ${count === 1 ? 'cuota' : 'cuotas'})`,
      );
    }
    if (summary.nextInstallment) {
      lines.push(
        `• Próxima cuota: ${formatEsDate(summary.nextInstallment.dueDate, 'short')} por ${formatStatementMoney(summary.nextInstallment.outstandingAmount)}`,
      );
    }
  }

  lines.push('Le enviamos el detalle de su cronograma y pagos.');
  return lines.join('\n');
}

export function loanStatementFileName(
  detail: LoanDetail,
  issuedAt: Date,
  extension: LoanStatementFileExtension = 'txt',
): string {
  const dni = detail.client.dni.replace(/[^A-Za-z0-9]/g, '');
  return `estado-de-cuenta_${dni}_${toIsoDateLima(issuedAt)}.${extension}`;
}
