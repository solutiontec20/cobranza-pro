import { describe, expect, it } from 'vitest';

import { LoanDetail, LoanInstallment, LoanPaymentRecord } from '../models/loan.model';
import { buildLoanStatement } from './loan-statement';
import {
  IMAGE_WIDTH,
  layoutLoanStatementImage,
  LoanStatementImageLayout,
} from './loan-statement-image-layout';

const ISSUED_AT = new Date('2026-11-26T22:40:00Z');

function addDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function installments(count: number, overdue = 0): LoanInstallment[] {
  return Array.from({ length: count }, (_, index) => {
    const isOverdue = index < overdue;
    return {
      id: `i${index + 1}`,
      loanId: 'loan-1',
      installmentNumber: index + 1,
      dueDate: addDays('2026-11-01', index),
      scheduledAmount: 50,
      paidAmount: 0,
      outstandingAmount: 50,
      status: isOverdue ? 'overdue' : 'pending',
      overdueDays: isOverdue ? overdue - index : 0,
    };
  });
}

function payments(count: number): LoanPaymentRecord[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `p${index + 1}`,
    amount: 10,
    paymentMethod: 'cash',
    paidAt: `${addDays('2026-11-01', index)}T15:00:00Z`,
    businessDate: addDays('2026-11-01', index),
    status: 'posted',
    notes: 'nota interna del pago',
    collectorId: 'collector-1',
    collectorName: 'Rosa Cobradora',
    voidReason: null,
  }));
}

function statementFor(installmentCount: number, paymentCount: number, overdue = 0) {
  const detail: LoanDetail = {
    loan: {
      id: 'loan-1',
      clientId: 'client-1',
      clientName: 'María Quispe Huamán',
      clientDni: '45678912',
      collectorId: 'collector-1',
      collectorName: 'Rosa Cobradora',
      principal: 4000,
      interestRate: 25,
      totalAmount: 5000,
      installmentAmount: 50,
      installmentCount,
      frequency: 'daily',
      balance: 5000,
      status: 'active',
      startedOn: '2026-10-31',
      endDate: addDays('2026-11-01', installmentCount - 1),
      createdAt: '2026-10-31T14:00:00Z',
    },
    client: {
      id: 'client-1',
      dni: '45678912',
      fullName: 'María Quispe Huamán',
      phone: '999888777',
      address: 'Av. Secreta 123',
      notes: 'nota interna del cliente',
      collectorId: 'collector-1',
      collectorName: 'Rosa Cobradora',
    },
    installments: installments(installmentCount, overdue),
    payments: payments(paymentCount),
    lifecycle: { previousLoanId: null, closedAt: null, closeReason: null, voidReversal: null },
  };
  return buildLoanStatement(detail, ISSUED_AT);
}

function texts(layout: LoanStatementImageLayout): string[] {
  return layout.ops.flatMap((op) => (op.kind === 'text' ? [op.text] : []));
}

describe('layoutLoanStatementImage', () => {
  it('draws the header, client, summary, full schedule and payments on a 1080 px canvas', () => {
    const layout = layoutLoanStatementImage(statementFor(30, 12));
    const drawn = texts(layout);

    expect(layout.width).toBe(IMAGE_WIDTH);
    expect(layout.compact).toBe(false);
    expect(layout.shownInstallments).toBe(30);
    expect(layout.shownPayments).toBe(12);
    expect(drawn).toEqual(
      expect.arrayContaining([
        'Estado de cuenta',
        'María Quispe Huamán',
        'DNI 45678912',
        'Saldo pendiente',
        'S/ 4,880.00',
        'Cronograma de pagos',
        'Pagos recibidos',
        '01/11/2026',
        '30/11/2026',
      ]),
    );
  });

  it('draws the Progreso logo on a white header with the title and issue date on the right', () => {
    const header = layoutLoanStatementImage(statementFor(5, 3)).ops.filter((op) => op.y < 170);

    expect(header.filter((op) => op.kind === 'circle')).toHaveLength(4);
    expect(header).toContainEqual(expect.objectContaining({ kind: 'text', text: 'Progreso' }));
    expect(header).toContainEqual(
      expect.objectContaining({ kind: 'text', text: 'Estado de cuenta', align: 'right' }),
    );
    expect(header).toContainEqual(
      expect.objectContaining({
        kind: 'text',
        text: expect.stringMatching(/^Emitido \d{2}\/\d{2}\/\d{4}/),
        align: 'right',
      }),
    );
    expect(header.some((op) => op.kind === 'rect' && op.width === IMAGE_WIDTH)).toBe(false);
  });

  it('never draws the phone, address, notes or collector', () => {
    const drawn = texts(layoutLoanStatementImage(statementFor(5, 3))).join('\n');

    for (const secret of ['999888777', 'Av. Secreta', 'nota interna', 'Rosa']) {
      expect(drawn).not.toContain(secret);
    }
  });

  it('switches to a compact schedule above 40 installments and points to the PDF', () => {
    const layout = layoutLoanStatementImage(statementFor(100, 60, 5));
    const drawn = texts(layout);

    expect(layout.compact).toBe(true);
    expect(layout.shownInstallments).toBe(15);
    expect(layout.shownPayments).toBe(10);
    expect(drawn).toContain('Se muestran 15 de 100 cuotas: las vencidas y las próximas 10.');
    expect(drawn).toContain('Se muestran los últimos 10 de 60 pagos.');
    expect(drawn).toContain('El detalle completo está en el PDF.');
  });

  it('keeps every drawing inside the canvas', () => {
    const layout = layoutLoanStatementImage(statementFor(40, 40, 10));

    for (const op of layout.ops) {
      expect(op.y).toBeGreaterThanOrEqual(0);
      expect(op.y).toBeLessThanOrEqual(layout.height);
    }
  });
});
