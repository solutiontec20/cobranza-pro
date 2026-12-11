import { CashDayBreakdown } from '../models/cash-closure.model';
import {
  calculateExpectedCash,
  calculateTotalCollected,
  emptyCashDayBreakdown,
  summarizeCashDay,
} from './cash-closure-calculations';

function breakdown(partial: Partial<CashDayBreakdown>): CashDayBreakdown {
  return { ...emptyCashDayBreakdown('collector-1', '2026-12-10'), ...partial };
}

describe('cash closure calculations', () => {
  it('shows collections net of the payments voided the same day', () => {
    const day = breakdown({
      openingAmount: 200,
      cashCollectedAmount: 1617,
      voidedCashAmount: 280,
      sameDayVoidedCashAmount: 280,
      yapeCollectedAmount: 50,
      sameDayVoidedDigitalAmount: 50,
      loanDisbursementAmount: 600,
      operatingExpenseAmount: 117,
    });

    expect(summarizeCashDay(day)).toEqual({
      netCashCollected: 1337,
      netDigitalCollected: 0,
      totalCollected: 1337,
      netLoanDisbursement: 600,
      validatedDayAdjustment: 0,
      expectedCash: 820,
    });
  });

  it('gives back the cash of voided loans and keeps voids of validated days as an adjustment', () => {
    const day = breakdown({
      openingAmount: 100,
      cashCollectedAmount: 300,
      // 30 voided from this day's payments and 15 from a payment of a validated day.
      voidedCashAmount: 45,
      sameDayVoidedCashAmount: 30,
      loanDisbursementAmount: 250,
      // 100 from a loan disbursed this day and 50 from a loan of a validated day.
      loanVoidAmount: 150,
      sameDayLoanVoidAmount: 100,
      operatingExpenseAmount: 20,
    });

    const summary = summarizeCashDay(day);

    expect(summary.netCashCollected).toBe(270);
    expect(summary.netLoanDisbursement).toBe(150);
    expect(summary.validatedDayAdjustment).toBe(35);
    expect(summary.expectedCash).toBe(235);
    expect(
      day.openingAmount +
        summary.netCashCollected -
        summary.netLoanDisbursement -
        day.operatingExpenseAmount +
        summary.validatedDayAdjustment,
    ).toBe(summary.expectedCash);
  });

  it('never counts digital collections as cash to deliver', () => {
    const day = breakdown({
      yapeCollectedAmount: 80,
      plinCollectedAmount: 20,
      transferCollectedAmount: 10,
      sameDayVoidedDigitalAmount: 10,
    });

    expect(calculateExpectedCash(day)).toBe(0);
    expect(calculateTotalCollected(day)).toBe(100);
  });
});
