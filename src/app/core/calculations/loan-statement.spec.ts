import { describe, expect, it } from 'vitest';

import { LoanDetail, LoanInstallment, LoanPaymentRecord } from '../models/loan.model';
import {
  buildLoanStatement,
  buildLoanStatementText,
  buildLoanStatementWhatsAppMessage,
  loanStatementFileName,
} from './loan-statement';

// 2026-11-26 17:40 in Lima (UTC-5).
const ISSUED_AT = new Date('2026-11-26T22:40:00Z');

const installment = (overrides: Partial<LoanInstallment>): LoanInstallment => ({
  id: 'installment',
  loanId: 'loan-1',
  installmentNumber: 1,
  dueDate: '2026-11-20',
  scheduledAmount: 50,
  paidAmount: 0,
  outstandingAmount: 50,
  status: 'pending',
  overdueDays: 0,
  ...overrides,
});

const payment = (overrides: Partial<LoanPaymentRecord>): LoanPaymentRecord => ({
  id: 'payment',
  amount: 50,
  paymentMethod: 'cash',
  paidAt: '2026-11-21T15:30:00Z',
  businessDate: '2026-11-21',
  status: 'posted',
  notes: null,
  collectorId: 'collector-1',
  collectorName: 'Rosa Cobradora',
  voidReason: null,
  ...overrides,
});

const detail = (overrides: Partial<LoanDetail> = {}): LoanDetail => ({
  loan: {
    id: 'loan-1',
    clientId: 'client-1',
    clientName: 'María Quispe Huamán',
    clientDni: '45678912',
    collectorId: 'collector-1',
    collectorName: 'Rosa Cobradora',
    principal: 100,
    interestRate: 20,
    totalAmount: 120,
    installmentAmount: 40,
    installmentCount: 3,
    frequency: 'daily',
    balance: 70,
    status: 'active',
    startedOn: '2026-11-19',
    endDate: '2026-11-22',
    createdAt: '2026-11-19T14:00:00Z',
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
  installments: [
    installment({
      id: 'i3',
      installmentNumber: 3,
      dueDate: '2026-11-22',
      scheduledAmount: 40,
      outstandingAmount: 40,
    }),
    installment({
      id: 'i1',
      installmentNumber: 1,
      dueDate: '2026-11-20',
      scheduledAmount: 40,
      paidAmount: 40,
      outstandingAmount: 0,
      status: 'paid',
    }),
    installment({
      id: 'i2',
      installmentNumber: 2,
      dueDate: '2026-11-21',
      scheduledAmount: 40,
      paidAmount: 10,
      outstandingAmount: 30,
      status: 'partial',
    }),
  ],
  payments: [
    payment({ id: 'p2', amount: 10, paidAt: '2026-11-22T16:00:00Z', paymentMethod: 'yape' }),
    payment({ id: 'p1', amount: 40, paidAt: '2026-11-21T15:30:00Z' }),
    payment({
      id: 'p-voided',
      amount: 999,
      status: 'voided',
      voidReason: 'Pago registrado por error',
      paymentMethod: 'plin',
    }),
  ],
  lifecycle: { previousLoanId: null, closedAt: null, closeReason: null, voidReversal: null },
  ...overrides,
});

describe('buildLoanStatementText', () => {
  it('shows the full name and DNI but leaves out phone, address, notes and collector', () => {
    const text = buildLoanStatementText(detail(), ISSUED_AT);

    expect(text).toContain('Nombre: María Quispe Huamán');
    expect(text).toContain('DNI: 45678912');
    expect(text).not.toContain('999888777');
    expect(text).not.toContain('Av. Secreta 123');
    expect(text).not.toContain('nota interna');
    expect(text).not.toContain('Rosa Cobradora');
  });

  it('never exposes voided payments, their amounts or their reasons', () => {
    const text = buildLoanStatementText(detail(), ISSUED_AT);

    expect(text).not.toContain('999.00');
    expect(text).not.toContain('Pago registrado por error');
    expect(text).not.toMatch(/anulad/i);
    expect(text).not.toContain('Plin');

    const history = text.slice(text.indexOf('HISTORIAL DE PAGOS'));
    expect(history).toContain('1) ');
    expect(history).toContain('2) ');
    expect(history).not.toContain('3) ');
  });

  it('totals only posted payments and reports the remaining balance', () => {
    const text = buildLoanStatementText(detail(), ISSUED_AT);

    expect(text).toContain('Total pagado: S/ 50.00');
    expect(text).toContain('Saldo pendiente: S/ 70.00');
    expect(text).toContain('Cuotas pagadas: 1 de 3');
  });

  it('orders the schedule by installment number and the payments by date', () => {
    const text = buildLoanStatementText(detail(), ISSUED_AT);

    expect(text.indexOf('01) 20/11/2026')).toBeLessThan(text.indexOf('02) 21/11/2026'));
    expect(text.indexOf('02) 21/11/2026')).toBeLessThan(text.indexOf('03) 22/11/2026'));
    expect(text.indexOf('1) 21/11/2026')).toBeLessThan(text.indexOf('2) 22/11/2026'));
  });

  it('adds paid and missing amounts only for partially paid installments', () => {
    const text = buildLoanStatementText(detail(), ISSUED_AT);

    expect(text).toContain(
      '02) 21/11/2026 - S/ 40.00 - Pago parcial\n    Pagado S/ 10.00 | Falta S/ 30.00',
    );
    expect(text).toContain('01) 20/11/2026 - S/ 40.00 - Pagada\n02)');
    expect(text).toContain('03) 22/11/2026 - S/ 40.00 - Pendiente\n');
  });

  it('describes overdue installments with their days late', () => {
    const text = buildLoanStatementText(
      detail({
        installments: [
          installment({ status: 'overdue', overdueDays: 1 }),
          installment({ installmentNumber: 2, status: 'overdue', overdueDays: 3 }),
        ],
      }),
      ISSUED_AT,
    );

    expect(text).toContain('Vencida hace 1 día');
    expect(text).toContain('Vencida hace 3 días');
  });

  it('prints the issue time in Lima and a clear message when there are no payments', () => {
    const text = buildLoanStatementText(detail({ payments: [] }), ISSUED_AT);

    expect(text).toContain('Emitido: 26/11/2026 17:40 (hora de Lima)');
    expect(text).toContain('Sin pagos registrados.');
    expect(text).toContain('Total pagado: S/ 0.00');
  });
});

describe('loanStatementFileName', () => {
  it('uses the DNI and the Lima issue date', () => {
    expect(loanStatementFileName(detail(), ISSUED_AT)).toBe(
      'estado-de-cuenta_45678912_2026-11-26.txt',
    );
  });

  it('keeps only safe characters from the DNI', () => {
    const base = detail();
    const unsafe = { ...base, client: { ...base.client, dni: '../4567 8912' } };

    expect(loanStatementFileName(unsafe, ISSUED_AT)).toBe(
      'estado-de-cuenta_45678912_2026-11-26.txt',
    );
  });

  it('uses the Lima day when UTC has already moved to the next one', () => {
    expect(loanStatementFileName(detail(), new Date('2026-11-27T03:00:00Z'))).toContain(
      '2026-11-26',
    );
  });

  it('uses the requested extension for PDF and image files', () => {
    expect(loanStatementFileName(detail(), ISSUED_AT, 'pdf')).toBe(
      'estado-de-cuenta_45678912_2026-11-26.pdf',
    );
    expect(loanStatementFileName(detail(), ISSUED_AT, 'png')).toBe(
      'estado-de-cuenta_45678912_2026-11-26.png',
    );
  });
});

describe('buildLoanStatement', () => {
  it('sorts the schedule, keeps only posted payments in date order and numbers them', () => {
    const statement = buildLoanStatement(detail(), ISSUED_AT);

    expect(statement.installments.map((row) => row.number)).toEqual([1, 2, 3]);
    expect(statement.payments).toEqual([
      { number: 1, paidAt: '2026-11-21T15:30:00Z', amount: 40, methodLabel: 'Efectivo' },
      { number: 2, paidAt: '2026-11-22T16:00:00Z', amount: 10, methodLabel: 'Yape' },
    ]);
  });

  it('exposes only the client name and DNI', () => {
    expect(buildLoanStatement(detail(), ISSUED_AT).client).toEqual({
      fullName: 'María Quispe Huamán',
      dni: '45678912',
    });
  });

  it('summarizes paid amount, balance, paid installments and the next installment due', () => {
    const { summary } = buildLoanStatement(detail(), ISSUED_AT);

    expect(summary).toMatchObject({
      paidAmount: 50,
      remainingBalance: 70,
      paidInstallments: 1,
      totalInstallments: 3,
      overdueAmount: 0,
      overdueInstallments: 0,
    });
    expect(summary.nextInstallment).toMatchObject({
      number: 2,
      dueDate: '2026-11-21',
      outstandingAmount: 30,
    });
  });

  it('adds up the overdue installments, including partially paid ones past due', () => {
    const { summary, installments } = buildLoanStatement(
      detail({
        installments: [
          installment({ status: 'overdue', overdueDays: 3, outstandingAmount: 40 }),
          installment({
            installmentNumber: 2,
            status: 'partial',
            overdueDays: 2,
            paidAmount: 15,
            outstandingAmount: 25,
          }),
          installment({ installmentNumber: 3, status: 'pending', outstandingAmount: 40 }),
        ],
      }),
      ISSUED_AT,
    );

    expect(summary.overdueAmount).toBe(65);
    expect(summary.overdueInstallments).toBe(2);
    expect(summary.nextInstallment?.number).toBe(3);
    expect(installments.map((row) => row.overdue)).toEqual([true, true, false]);
  });
});

describe('buildLoanStatementWhatsAppMessage', () => {
  it('writes a short summary with the balance, paid installments and next installment', () => {
    const message = buildLoanStatementWhatsAppMessage(buildLoanStatement(detail(), ISSUED_AT));

    expect(message).toBe(
      [
        'Hola María Quispe Huamán, este es el resumen de su préstamo al 26/11/2026:',
        '• Saldo pendiente: S/ 70.00',
        '• Cuotas pagadas: 1 de 3',
        '• Próxima cuota: 21/11/2026 por S/ 30.00',
        'Le enviamos el detalle de su cronograma y pagos.',
      ].join('\n'),
    );
  });

  it('mentions the overdue amount and never the private data', () => {
    const message = buildLoanStatementWhatsAppMessage(
      buildLoanStatement(
        detail({
          installments: [
            installment({ status: 'overdue', overdueDays: 4, outstandingAmount: 40 }),
            installment({ installmentNumber: 2, status: 'overdue', overdueDays: 3 }),
          ],
        }),
        ISSUED_AT,
      ),
    );

    expect(message).toContain('• Monto vencido: S/ 90.00 (2 cuotas)');
    expect(message).not.toContain('Próxima cuota');
    for (const secret of ['999888777', 'Av. Secreta', 'nota interna', 'Rosa', '999.00']) {
      expect(message).not.toContain(secret);
    }
  });

  it('says the loan is fully paid when nothing is pending', () => {
    const message = buildLoanStatementWhatsAppMessage(
      buildLoanStatement(
        detail({
          installments: [installment({ status: 'paid', paidAmount: 50, outstandingAmount: 0 })],
          payments: [payment({ amount: 120 })],
        }),
        ISSUED_AT,
      ),
    );

    expect(message).toContain('• Su préstamo está pagado en su totalidad.');
    expect(message).not.toContain('Saldo pendiente');
    expect(message).not.toContain('Próxima cuota');
  });
});
