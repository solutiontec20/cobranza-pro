import type { jsPDF } from 'jspdf';
import type { CellHookData, UserOptions } from 'jspdf-autotable';

import { BRAND_INK, quipuMark } from '../calculations/brand-mark';
import { formatEsDate } from '../calculations/date-time';
import { formatStatementMoney, LoanStatement } from '../calculations/loan-statement';

type Rgb = [number, number, number];
type AutoTable = (doc: jsPDF, options: UserOptions) => void;

const MARGIN = 40;
const PRIMARY: Rgb = [29, 78, 216];
const TEXT: Rgb = [15, 23, 42];
const MUTED: Rgb = [71, 85, 105];
const OVERDUE: Rgb = [185, 28, 28];
const PAID: Rgb = [21, 128, 61];
const PARTIAL: Rgb = [180, 83, 9];

/** Loads jsPDF only when a PDF is requested, so it never weighs on the screens' own bundles. */
export async function loadPdfLibraries(): Promise<{ JsPdf: typeof jsPDF; autoTable: AutoTable }> {
  const [{ jsPDF: JsPdf }, { autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  return { JsPdf, autoTable };
}

function drawTable(doc: jsPDF, autoTable: AutoTable, startY: number, options: UserOptions): number {
  let finalY = startY;
  autoTable(doc, {
    startY,
    margin: { top: MARGIN, left: MARGIN, right: MARGIN, bottom: 50 },
    styles: { fontSize: 9, cellPadding: 4, textColor: TEXT },
    headStyles: { fillColor: PRIMARY, textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    ...options,
    didDrawPage: (data) => {
      finalY = data.cursor?.y ?? finalY;
    },
  });
  return finalY;
}

function drawBrandMark(doc: jsPDF, left: number, top: number, size: number): void {
  for (const shape of quipuMark(left, top, size)) {
    doc.setFillColor(shape.color);
    if (shape.kind === 'circle') {
      doc.circle(shape.x, shape.y, shape.radius, 'F');
    } else if (shape.radius > 0) {
      doc.roundedRect(shape.x, shape.y, shape.width, shape.height, shape.radius, shape.radius, 'F');
    } else {
      doc.rect(shape.x, shape.y, shape.width, shape.height, 'F');
    }
  }
}

function sectionTitle(doc: jsPDF, title: string, y: number): number {
  const pageBottom = doc.internal.pageSize.getHeight() - 90;
  if (y > pageBottom) {
    doc.addPage();
    y = MARGIN;
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(...TEXT);
  doc.text(title, MARGIN, y + 14);
  return y + 22;
}

export async function createLoanStatementPdf(statement: LoanStatement): Promise<jsPDF> {
  const { JsPdf, autoTable } = await loadPdfLibraries();
  const doc = new JsPdf({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const { client, loan, summary, installments, payments } = statement;

  doc.setProperties({ title: `Estado de cuenta - DNI ${client.dni}`, creator: 'Progreso' });

  // White header: logo on the left, title and issue date on the right, blue rule below.
  drawBrandMark(doc, MARGIN, 34, 30);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(BRAND_INK);
  doc.text('Progreso', MARGIN + 38, 56);
  doc.setFontSize(14);
  doc.setTextColor(...TEXT);
  doc.text('Estado de cuenta del préstamo', pageWidth - MARGIN, 48, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(...MUTED);
  doc.text(
    `Emitido: ${formatEsDate(statement.issuedAt, 'short-datetime')} (hora de Lima)`,
    pageWidth - MARGIN,
    62,
    { align: 'right' },
  );
  doc.setFillColor(...PRIMARY);
  doc.rect(MARGIN, 74, pageWidth - MARGIN * 2, 1.5, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(...TEXT);
  doc.text(client.fullName, MARGIN, 100, { maxWidth: pageWidth - MARGIN * 2 });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(...MUTED);
  doc.text(`DNI: ${client.dni}`, MARGIN, 116);

  let y = drawTable(doc, autoTable, 130, {
    theme: 'grid',
    head: [['Saldo pendiente', 'Total pagado', 'Cuotas pagadas', 'Monto vencido']],
    body: [
      [
        formatStatementMoney(summary.remainingBalance),
        formatStatementMoney(summary.paidAmount),
        `${summary.paidInstallments} de ${summary.totalInstallments}`,
        formatStatementMoney(summary.overdueAmount),
      ],
    ],
    bodyStyles: { fontSize: 12, fontStyle: 'bold', halign: 'center' },
    headStyles: { fillColor: [226, 232, 240], textColor: MUTED, halign: 'center', fontSize: 8 },
    didParseCell: (data: CellHookData) => {
      if (data.section === 'body' && data.column.index === 3 && summary.overdueAmount > 0) {
        data.cell.styles.textColor = OVERDUE;
      }
    },
  });

  y = sectionTitle(doc, 'Datos del préstamo', y + 14);
  y = drawTable(doc, autoTable, y, {
    theme: 'plain',
    styles: { fontSize: 9, cellPadding: 3, textColor: TEXT },
    columnStyles: {
      0: { textColor: MUTED },
      1: { fontStyle: 'bold', halign: 'right' },
      2: { textColor: MUTED },
      3: { fontStyle: 'bold', halign: 'right' },
    },
    body: [
      [
        'Monto prestado',
        formatStatementMoney(loan.principal),
        `Interés (${loan.interestRate}%)`,
        formatStatementMoney(loan.interestAmount),
      ],
      [
        'Total a pagar',
        formatStatementMoney(loan.totalAmount),
        'Valor de cuota',
        formatStatementMoney(loan.installmentAmount),
      ],
      ['Frecuencia', loan.frequencyLabel, 'Cuotas', String(loan.installmentCount)],
      [
        'Fecha del préstamo',
        formatEsDate(loan.startedOn, 'short'),
        'Fecha de fin',
        formatEsDate(loan.endDate, 'short'),
      ],
      ['Estado', loan.statusLabel, '', ''],
    ],
  });

  y = sectionTitle(doc, 'Cronograma de pagos', y + 14);
  y = drawTable(doc, autoTable, y, {
    theme: 'striped',
    head: [['N.°', 'Vencimiento', 'Monto', 'Pagado', 'Saldo', 'Estado']],
    body:
      installments.length > 0
        ? installments.map((installment) => [
            String(installment.number),
            formatEsDate(installment.dueDate, 'short'),
            formatStatementMoney(installment.scheduledAmount),
            formatStatementMoney(installment.paidAmount),
            formatStatementMoney(installment.outstandingAmount),
            installment.statusLabel,
          ])
        : [[{ content: 'Sin cuotas registradas.', colSpan: 6 }]],
    columnStyles: {
      0: { cellWidth: 34 },
      2: { halign: 'right' },
      3: { halign: 'right' },
      4: { halign: 'right' },
    },
    didParseCell: (data: CellHookData) => {
      const installment = installments[data.row.index];
      if (data.section !== 'body' || data.column.index !== 5 || !installment) return;
      data.cell.styles.fontStyle = 'bold';
      data.cell.styles.textColor = installment.overdue
        ? OVERDUE
        : installment.status === 'paid'
          ? PAID
          : installment.status === 'partial'
            ? PARTIAL
            : MUTED;
    },
  });

  y = sectionTitle(doc, 'Pagos recibidos', y + 14);
  drawTable(doc, autoTable, y, {
    theme: 'striped',
    head: [['N.°', 'Fecha y hora', 'Monto', 'Medio']],
    body:
      payments.length > 0
        ? payments.map((payment) => [
            String(payment.number),
            formatEsDate(payment.paidAt, 'short-datetime'),
            formatStatementMoney(payment.amount),
            payment.methodLabel,
          ])
        : [[{ content: 'Sin pagos registrados.', colSpan: 4 }]],
    columnStyles: { 0: { cellWidth: 34 }, 2: { halign: 'right' } },
  });

  const pageCount = doc.getNumberOfPages();
  const pageHeight = doc.internal.pageSize.getHeight();
  for (let page = 1; page <= pageCount; page++) {
    doc.setPage(page);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...MUTED);
    doc.text(`DNI ${client.dni} - Estado de cuenta`, MARGIN, pageHeight - 24);
    doc.text(`Página ${page} de ${pageCount}`, pageWidth - MARGIN, pageHeight - 24, {
      align: 'right',
    });
  }

  return doc;
}

export async function renderLoanStatementPdf(statement: LoanStatement): Promise<Blob> {
  const doc = await createLoanStatementPdf(statement);
  return doc.output('blob');
}
