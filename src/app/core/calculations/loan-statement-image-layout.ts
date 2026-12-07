import { BRAND_INK, quipuMark } from './brand-mark';
import { formatEsDate } from './date-time';
import {
  formatStatementMoney,
  LoanStatement,
  LoanStatementInstallment,
  LoanStatementPayment,
} from './loan-statement';

export const IMAGE_WIDTH = 1080;
/** Safari on iOS cannot export canvases above 16,777,216 px (about 15,500 px tall at 1080 px). */
export const IMAGE_MAX_HEIGHT = 15_000;

const PADDING = 56;
const CONTENT_WIDTH = IMAGE_WIDTH - PADDING * 2;
const ROW_HEIGHT = 48;
const MAX_FULL_ROWS = 40;
const MAX_OVERDUE_ROWS = 30;
const NEXT_ROWS = 10;
const LAST_PAYMENTS = 10;

const COLORS = {
  primary: '#1d4ed8',
  background: '#ffffff',
  text: '#0f172a',
  muted: '#475569',
  card: '#f1f5f9',
  zebra: '#f8fafc',
  paid: '#15803d',
  partial: '#b45309',
  overdue: '#b91c1c',
} as const;

export interface ImageFont {
  size: number;
  weight: 400 | 600 | 700;
}

export type ImageOp =
  | {
      kind: 'rect';
      x: number;
      y: number;
      width: number;
      height: number;
      color: string;
      radius?: number;
    }
  | { kind: 'circle'; x: number; y: number; radius: number; color: string }
  | {
      kind: 'text';
      x: number;
      /** Baseline of the text. */
      y: number;
      text: string;
      font: ImageFont;
      color: string;
      align: 'left' | 'right';
      maxWidth: number;
    };

export interface LoanStatementImageLayout {
  width: number;
  height: number;
  ops: ImageOp[];
  compact: boolean;
  shownInstallments: number;
  shownPayments: number;
}

interface Column {
  label: string;
  x: number;
  align: 'left' | 'right';
  maxWidth: number;
}

const SCHEDULE_COLUMNS: Column[] = [
  { label: 'N.°', x: PADDING + 12, align: 'left', maxWidth: 70 },
  { label: 'Vencimiento', x: PADDING + 90, align: 'left', maxWidth: 200 },
  { label: 'Monto', x: PADDING + 470, align: 'right', maxWidth: 160 },
  { label: 'Pagado', x: PADDING + 640, align: 'right', maxWidth: 160 },
  { label: 'Saldo', x: PADDING + 810, align: 'right', maxWidth: 160 },
  { label: 'Estado', x: PADDING + 836, align: 'left', maxWidth: 124 },
];

const PAYMENT_COLUMNS: Column[] = [
  { label: 'N.°', x: PADDING + 12, align: 'left', maxWidth: 70 },
  { label: 'Fecha y hora', x: PADDING + 90, align: 'left', maxWidth: 330 },
  { label: 'Monto', x: PADDING + 640, align: 'right', maxWidth: 200 },
  { label: 'Medio', x: PADDING + 680, align: 'left', maxWidth: 280 },
];

function installmentState(installment: LoanStatementInstallment): { label: string; color: string } {
  if (installment.overdue) return { label: 'Vencida', color: COLORS.overdue };
  if (installment.status === 'paid') return { label: 'Pagada', color: COLORS.paid };
  if (installment.status === 'partial') return { label: 'Parcial', color: COLORS.partial };
  return { label: 'Pendiente', color: COLORS.muted };
}

function scheduleRows(statement: LoanStatement): {
  rows: LoanStatementInstallment[];
  note: string | null;
} {
  const all = statement.installments;
  if (all.length <= MAX_FULL_ROWS) return { rows: all, note: null };

  const overdue = all.filter((installment) => installment.overdue);
  const upcoming = all.filter(
    (installment) => installment.outstandingAmount > 0 && !installment.overdue,
  );
  const rows = [...overdue.slice(0, MAX_OVERDUE_ROWS), ...upcoming.slice(0, NEXT_ROWS)];
  const overduePart =
    overdue.length > MAX_OVERDUE_ROWS
      ? `las ${MAX_OVERDUE_ROWS} vencidas más antiguas`
      : 'las vencidas';
  const upcomingPart = upcoming.length > NEXT_ROWS ? `las próximas ${NEXT_ROWS}` : 'las pendientes';

  return {
    rows,
    note: `Se muestran ${rows.length} de ${all.length} cuotas: ${overduePart} y ${upcomingPart}.`,
  };
}

function paymentRows(statement: LoanStatement): {
  rows: LoanStatementPayment[];
  note: string | null;
} {
  const all = statement.payments;
  if (all.length <= MAX_FULL_ROWS) return { rows: all, note: null };
  return {
    rows: all.slice(-LAST_PAYMENTS),
    note: `Se muestran los últimos ${LAST_PAYMENTS} de ${all.length} pagos.`,
  };
}

/**
 * Computes what the statement image draws and where, without touching a canvas, so the layout can
 * be tested in jsdom. Loans above 40 installments or payments get a compact view; the PDF always
 * keeps the full detail.
 */
export function layoutLoanStatementImage(statement: LoanStatement): LoanStatementImageLayout {
  const ops: ImageOp[] = [];
  const { client, loan, summary } = statement;
  let y = 0;

  const text = (
    value: string,
    x: number,
    baseline: number,
    font: ImageFont,
    color: string = COLORS.text,
    align: 'left' | 'right' = 'left',
    maxWidth = CONTENT_WIDTH,
  ): void => {
    ops.push({ kind: 'text', x, y: baseline, text: value, font, color, align, maxWidth });
  };
  const rect = (x: number, top: number, width: number, height: number, color: string): void => {
    ops.push({ kind: 'rect', x, y: top, width, height, color });
  };
  const sectionTitle = (title: string): void => {
    y += 72;
    text(title, PADDING, y, { size: 32, weight: 700 });
    y += 24;
  };
  const note = (value: string): void => {
    y += 40;
    text(value, PADDING, y, { size: 22, weight: 400 }, COLORS.muted);
  };
  const table = <T>(
    columns: Column[],
    rows: T[],
    cells: (row: T) => { values: string[]; color?: string; lastColor?: string },
  ): void => {
    rect(PADDING, y, CONTENT_WIDTH, 52, COLORS.card);
    for (const column of columns) {
      text(
        column.label,
        column.x,
        y + 34,
        { size: 22, weight: 700 },
        COLORS.muted,
        column.align,
        column.maxWidth,
      );
    }
    y += 52;
    rows.forEach((row, index) => {
      if (index % 2 === 1) rect(PADDING, y, CONTENT_WIDTH, ROW_HEIGHT, COLORS.zebra);
      const { values, lastColor } = cells(row);
      values.forEach((value, column) => {
        const isLast = column === columns.length - 1;
        text(
          value,
          columns[column].x,
          y + 32,
          { size: 24, weight: isLast ? 600 : 400 },
          isLast && lastColor ? lastColor : COLORS.text,
          columns[column].align,
          columns[column].maxWidth,
        );
      });
      y += ROW_HEIGHT;
    });
  };

  // White header: logo on the left, title and issue date on the right, blue rule below.
  ops.push(...quipuMark(PADDING, 48, 72));
  text('Progreso', PADDING + 92, 100, { size: 44, weight: 700 }, BRAND_INK, 'left', 300);
  text(
    'Estado de cuenta',
    IMAGE_WIDTH - PADDING,
    80,
    { size: 34, weight: 700 },
    COLORS.text,
    'right',
    520,
  );
  text(
    `Emitido ${formatEsDate(statement.issuedAt, 'short-datetime')} (hora de Lima)`,
    IMAGE_WIDTH - PADDING,
    116,
    { size: 22, weight: 400 },
    COLORS.muted,
    'right',
    520,
  );
  rect(PADDING, 150, CONTENT_WIDTH, 4, COLORS.primary);
  y = 170;

  y += 72;
  text(client.fullName, PADDING, y, { size: 40, weight: 700 });
  y += 44;
  text(`DNI ${client.dni}`, PADDING, y, { size: 28, weight: 400 }, COLORS.muted);
  y += 36;

  const cardWidth = (CONTENT_WIDTH - 24) / 2;
  const cards: { label: string; value: string; color?: string }[] = [
    { label: 'Saldo pendiente', value: formatStatementMoney(summary.remainingBalance) },
    { label: 'Total pagado', value: formatStatementMoney(summary.paidAmount) },
    {
      label: 'Cuotas pagadas',
      value: `${summary.paidInstallments} de ${summary.totalInstallments}`,
    },
    {
      label: 'Monto vencido',
      value: formatStatementMoney(summary.overdueAmount),
      color: summary.overdueAmount > 0 ? COLORS.overdue : undefined,
    },
  ];
  cards.forEach((card, index) => {
    const x = PADDING + (index % 2) * (cardWidth + 24);
    const top = y + Math.floor(index / 2) * (132 + 24);
    rect(x, top, cardWidth, 132, COLORS.card);
    text(
      card.label,
      x + 24,
      top + 48,
      { size: 24, weight: 600 },
      COLORS.muted,
      'left',
      cardWidth - 48,
    );
    text(
      card.value,
      x + 24,
      top + 104,
      { size: 40, weight: 700 },
      card.color,
      'left',
      cardWidth - 48,
    );
  });
  y += 132 * 2 + 24;

  sectionTitle('Datos del préstamo');
  const details: [string, string][] = [
    ['Monto prestado', formatStatementMoney(loan.principal)],
    [`Interés (${loan.interestRate}%)`, formatStatementMoney(loan.interestAmount)],
    ['Total a pagar', formatStatementMoney(loan.totalAmount)],
    ['Valor de cuota', formatStatementMoney(loan.installmentAmount)],
    ['Frecuencia', loan.frequencyLabel],
    ['Cuotas', String(loan.installmentCount)],
    ['Fecha del préstamo', formatEsDate(loan.startedOn, 'short')],
    ['Fecha de fin', formatEsDate(loan.endDate, 'short')],
    ['Estado', loan.statusLabel],
  ];
  details.forEach(([label, value], index) => {
    const x = PADDING + (index % 2) * (cardWidth + 24);
    if (index % 2 === 0) y += 44;
    text(label, x, y, { size: 24, weight: 400 }, COLORS.muted, 'left', cardWidth / 2);
    text(value, x + cardWidth, y, { size: 24, weight: 600 }, COLORS.text, 'right', cardWidth / 2);
  });

  const schedule = scheduleRows(statement);
  sectionTitle('Cronograma de pagos');
  if (statement.installments.length === 0) {
    note('Sin cuotas registradas.');
  } else {
    table(SCHEDULE_COLUMNS, schedule.rows, (installment) => {
      const state = installmentState(installment);
      return {
        values: [
          String(installment.number),
          formatEsDate(installment.dueDate, 'short'),
          formatStatementMoney(installment.scheduledAmount),
          formatStatementMoney(installment.paidAmount),
          formatStatementMoney(installment.outstandingAmount),
          state.label,
        ],
        lastColor: state.color,
      };
    });
    if (schedule.note) note(schedule.note);
  }

  const payments = paymentRows(statement);
  sectionTitle('Pagos recibidos');
  if (statement.payments.length === 0) {
    note('Sin pagos registrados.');
  } else {
    table(PAYMENT_COLUMNS, payments.rows, (payment) => ({
      values: [
        String(payment.number),
        formatEsDate(payment.paidAt, 'short-datetime'),
        formatStatementMoney(payment.amount),
        payment.methodLabel,
      ],
    }));
    if (payments.note) note(payments.note);
  }

  const compact = schedule.note !== null || payments.note !== null;
  if (compact) note('El detalle completo está en el PDF.');

  return {
    width: IMAGE_WIDTH,
    height: Math.min(y + PADDING, IMAGE_MAX_HEIGHT),
    ops,
    compact,
    shownInstallments: schedule.rows.length,
    shownPayments: payments.rows.length,
  };
}
