import { describe, expect, it } from 'vitest';

import { buildLoanStatement } from '../calculations/loan-statement';
import { LoanDetail, LoanInstallment } from '../models/loan.model';
import { createLoanStatementPdf, renderLoanStatementPdf } from './loan-statement-pdf';

const ISSUED_AT = new Date('2026-11-26T22:40:00Z');

function detailWith(installmentCount: number): LoanDetail {
  const installments: LoanInstallment[] = Array.from({ length: installmentCount }, (_, i) => ({
    id: `i${i + 1}`,
    loanId: 'loan-1',
    installmentNumber: i + 1,
    dueDate: '2026-12-01',
    scheduledAmount: 50,
    paidAmount: 0,
    outstandingAmount: 50,
    status: 'pending',
    overdueDays: 0,
  }));

  return {
    loan: {
      id: 'loan-1',
      clientId: 'client-1',
      clientName: 'María Quispe Huamán',
      clientDni: '45678912',
      collectorId: 'collector-1',
      collectorName: 'Rosa Cobradora',
      principal: 4000,
      interestRate: 25,
      totalAmount: 50 * installmentCount,
      installmentAmount: 50,
      installmentCount,
      frequency: 'daily',
      balance: 50 * installmentCount,
      status: 'active',
      startedOn: '2026-11-30',
      endDate: '2026-12-01',
      createdAt: '2026-11-30T14:00:00Z',
    },
    client: {
      id: 'client-1',
      dni: '45678912',
      fullName: 'María Quispe Huamán',
      phone: '999888777',
      address: 'Av. Secreta 123',
      notes: null,
      collectorId: 'collector-1',
      collectorName: 'Rosa Cobradora',
    },
    installments,
    payments: [],
    lifecycle: { previousLoanId: null, closedAt: null, closeReason: null, voidReversal: null },
  };
}

describe('loan statement PDF', () => {
  it('fits a short loan on a single A4 page', async () => {
    const pdf = await createLoanStatementPdf(buildLoanStatement(detailWith(3), ISSUED_AT));

    expect(pdf.getNumberOfPages()).toBe(1);
  });

  it('continues a 100-installment schedule on the following pages', async () => {
    const pdf = await createLoanStatementPdf(buildLoanStatement(detailWith(100), ISSUED_AT));

    expect(pdf.getNumberOfPages()).toBeGreaterThan(1);
  });

  it('returns a PDF blob with the client DNI and without private data', async () => {
    const blob = await renderLoanStatementPdf(buildLoanStatement(detailWith(3), ISSUED_AT));
    const content = new TextDecoder('latin1').decode(await blob.arrayBuffer());

    expect(blob.type).toBe('application/pdf');
    expect(content.startsWith('%PDF')).toBe(true);
    expect(content).toContain('45678912');
    expect(content).not.toContain('999888777');
    expect(content).not.toContain('Rosa Cobradora');
  });

  it('draws the Progreso logo with its blue and green knots in the header', async () => {
    const blob = await renderLoanStatementPdf(buildLoanStatement(detailWith(3), ISSUED_AT));
    const content = new TextDecoder('latin1').decode(await blob.arrayBuffer());

    expect(content).toContain('(Progreso) Tj');
    // #2563eb and #059669, as jsPDF writes fill colors (two decimals).
    expect(content).toContain('0.15 0.39 0.92 rg');
    expect(content).toContain('0.02 0.59 0.41 rg');
  });
});
