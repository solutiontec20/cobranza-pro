import { CashDayBreakdown } from '../models/cash-closure.model';
import { roundMoney } from './money';

export function emptyCashDayBreakdown(collectorId: string, businessDate: string): CashDayBreakdown {
  return {
    collectorId,
    businessDate,
    openingAmount: 0,
    allowanceAmount: 0,
    cashCollectedAmount: 0,
    yapeCollectedAmount: 0,
    plinCollectedAmount: 0,
    transferCollectedAmount: 0,
    voidedCashAmount: 0,
    sameDayVoidedCashAmount: 0,
    sameDayVoidedDigitalAmount: 0,
    loanDisbursementAmount: 0,
    loanVoidAmount: 0,
    sameDayLoanVoidAmount: 0,
    operatingExpenseAmount: 0,
  };
}

/**
 * Expected cash = opening + allowances + cash collections - voided cash collections
 *   - cash loan disbursements + voided loans - approved cash operating expenses.
 *
 * Mirrors `private.collector_expected_cash` (latest definition in
 * `supabase/migrations/20261211032139_cash_void_original_day.sql`) exactly — keep both in sync.
 * Digital collections (yape/plin/transfer) never touch the physical cash the collector must
 * deliver, so they are deliberately excluded here.
 */
export function calculateExpectedCash(breakdown: CashDayBreakdown): number {
  return roundMoney(
    breakdown.openingAmount +
      breakdown.allowanceAmount +
      breakdown.cashCollectedAmount -
      breakdown.voidedCashAmount -
      breakdown.loanDisbursementAmount +
      breakdown.loanVoidAmount -
      breakdown.operatingExpenseAmount,
  );
}

/** Cash collected on the day, without the payments of that day that were voided. */
export function calculateNetCashCollected(breakdown: CashDayBreakdown): number {
  return roundMoney(breakdown.cashCollectedAmount - breakdown.sameDayVoidedCashAmount);
}

/** Yape, Plin and transfers collected on the day, without the voided payments of that day. */
export function calculateNetDigitalCollected(breakdown: CashDayBreakdown): number {
  return roundMoney(
    breakdown.yapeCollectedAmount +
      breakdown.plinCollectedAmount +
      breakdown.transferCollectedAmount -
      breakdown.sameDayVoidedDigitalAmount,
  );
}

/** Collections of every payment method, net of the voided payments of the day. */
export function calculateTotalCollected(breakdown: CashDayBreakdown): number {
  return roundMoney(calculateNetCashCollected(breakdown) + calculateNetDigitalCollected(breakdown));
}

/** Loans disbursed on the day, without the ones voided afterwards. */
export function calculateNetLoanDisbursement(breakdown: CashDayBreakdown): number {
  return roundMoney(breakdown.loanDisbursementAmount - breakdown.sameDayLoanVoidAmount);
}

/**
 * Cash effect of voids whose original day was already validated, so they were booked on the day
 * of the void instead. Negative for voided cash payments, positive for voided loans.
 */
export function calculateValidatedDayAdjustment(breakdown: CashDayBreakdown): number {
  return roundMoney(
    breakdown.loanVoidAmount -
      breakdown.sameDayLoanVoidAmount -
      (breakdown.voidedCashAmount - breakdown.sameDayVoidedCashAmount),
  );
}

/**
 * Figures of the cash closure screens for one collector's day. They add up to the expected cash:
 * opening + allowances + net cash collected - net loans disbursed - expenses + adjustment.
 */
export interface CashDaySummary {
  netCashCollected: number;
  netDigitalCollected: number;
  totalCollected: number;
  netLoanDisbursement: number;
  validatedDayAdjustment: number;
  expectedCash: number;
}

export function summarizeCashDay(breakdown: CashDayBreakdown): CashDaySummary {
  return {
    netCashCollected: calculateNetCashCollected(breakdown),
    netDigitalCollected: calculateNetDigitalCollected(breakdown),
    totalCollected: calculateTotalCollected(breakdown),
    netLoanDisbursement: calculateNetLoanDisbursement(breakdown),
    validatedDayAdjustment: calculateValidatedDayAdjustment(breakdown),
    expectedCash: calculateExpectedCash(breakdown),
  };
}
