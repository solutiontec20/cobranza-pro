import { TestBed } from '@angular/core/testing';
import { AppError } from '../../../core/errors/app-error';
import {
  CashClosure,
  CashDayBreakdown,
  CollectorCashDay,
} from '../../../core/models/cash-closure.model';
import {
  CASH_CLOSURE_REPOSITORY,
  CashClosureRepository,
} from '../../../core/repositories/cash-closure.repository';
import { CashClosureStore } from './cash-closure.store';

// Drains every pending promise reaction, so a pending or stale response has had its chance to land.
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve));
}

function makeBreakdown(partial: Partial<CashDayBreakdown> = {}): CashDayBreakdown {
  return {
    collectorId: 'collector-1',
    businessDate: '2026-10-25',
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
    ...partial,
  };
}

const dayA: CollectorCashDay = {
  collectorId: 'collector-1',
  collectorName: 'Pedro Castillo',
  businessDate: '2026-10-25',
  breakdown: makeBreakdown({
    openingAmount: 1000,
    allowanceAmount: 100,
    cashCollectedAmount: 650,
    loanDisbursementAmount: 600,
    operatingExpenseAmount: 50,
  }),
  closure: null,
  allowanceRequests: [
    {
      id: 'allowance-request-1',
      collectorId: 'collector-1',
      businessDate: '2026-10-25',
      amount: 35,
      notes: 'Movilidad',
      status: 'pending',
      cashMovementId: null,
      requestedBy: 'collector-1',
      reviewedBy: null,
      reviewedAt: null,
      rejectionReason: null,
      createdAt: '2026-10-25T17:00:00Z',
    },
  ],
  expenses: [
    {
      id: 'expense-1',
      collectorId: 'collector-1',
      businessDate: '2026-10-25',
      category: 'fuel',
      amount: 50,
      description: null,
      status: 'pending',
      cashMovementId: null,
      requestedBy: 'collector-1',
      reviewedBy: null,
      reviewedAt: null,
      rejectionReason: null,
      createdAt: '2026-10-25T18:00:00Z',
    },
  ],
};

const dayB: CollectorCashDay = {
  collectorId: 'collector-2',
  collectorName: 'Luis Ramos',
  businessDate: '2026-10-25',
  breakdown: makeBreakdown({ collectorId: 'collector-2' }),
  closure: null,
  allowanceRequests: [],
  expenses: [],
};

const submittedClosure: CashClosure = {
  id: 'closure-1',
  collectorId: 'collector-1',
  businessDate: '2026-10-25',
  expectedAmount: 1100,
  deliveredAmount: 1100,
  differenceAmount: 0,
  status: 'submitted',
  observation: null,
  submittedAt: '2026-10-25T20:00:00Z',
  validatedAt: null,
  validatedBy: null,
};

describe('CashClosureStore', () => {
  let store: CashClosureStore;
  let repository: {
    listActiveCollectors: ReturnType<typeof vi.fn<CashClosureRepository['listActiveCollectors']>>;
    getOwnDay: ReturnType<typeof vi.fn<CashClosureRepository['getOwnDay']>>;
    listDay: ReturnType<typeof vi.fn<CashClosureRepository['listDay']>>;
    registerOpening: ReturnType<typeof vi.fn<CashClosureRepository['registerOpening']>>;
    requestAllowance: ReturnType<typeof vi.fn<CashClosureRepository['requestAllowance']>>;
    reviewAllowanceRequest: ReturnType<
      typeof vi.fn<CashClosureRepository['reviewAllowanceRequest']>
    >;
    requestExpense: ReturnType<typeof vi.fn<CashClosureRepository['requestExpense']>>;
    reviewExpense: ReturnType<typeof vi.fn<CashClosureRepository['reviewExpense']>>;
    submitClosure: ReturnType<typeof vi.fn<CashClosureRepository['submitClosure']>>;
    validateClosure: ReturnType<typeof vi.fn<CashClosureRepository['validateClosure']>>;
  };

  beforeEach(() => {
    repository = {
      listActiveCollectors: vi.fn(),
      getOwnDay: vi.fn(),
      listDay: vi.fn().mockResolvedValue([dayA, dayB]),
      registerOpening: vi.fn(),
      requestAllowance: vi.fn(),
      reviewAllowanceRequest: vi.fn(),
      requestExpense: vi.fn(),
      reviewExpense: vi.fn(),
      submitClosure: vi.fn(),
      validateClosure: vi.fn(),
    };
    TestBed.configureTestingModule({
      providers: [CashClosureStore, { provide: CASH_CLOSURE_REPOSITORY, useValue: repository }],
    });
    store = TestBed.inject(CashClosureStore);
  });

  it('loads every collector day and auto-selects the first one', async () => {
    await store.load();
    expect(store.days()).toEqual([dayA, dayB]);
    expect(store.selectedCollectorId()).toBe('collector-1');
  });

  it('computes the expected cash of the selected collector', async () => {
    await store.load();
    expect(store.selectedExpectedCash()).toBe(1100);
  });

  it('counts pending expenses across every collector', async () => {
    await store.load();
    expect(store.pendingExpenseCount()).toBe(1);
  });

  it('counts pending allowance requests across every collector', async () => {
    await store.load();
    expect(store.pendingAllowanceCount()).toBe(1);
  });

  it('switches the selected collector', async () => {
    await store.load();
    store.selectCollector('collector-2');
    expect(store.selectedDay()?.collectorId).toBe('collector-2');
  });

  it('reloads the list when the business date changes', () => {
    store.setBusinessDate('2026-10-24');
    expect(store.businessDate()).toBe('2026-10-24');
    expect(repository.listDay).toHaveBeenCalledWith('2026-10-24');
  });

  it('ignores a day list that resolves after a newer business date was requested', async () => {
    const olderDay: CollectorCashDay = {
      ...dayA,
      businessDate: '2026-10-24',
      closure: { ...submittedClosure, id: 'c-24', businessDate: '2026-10-24' },
    };
    const newerDay: CollectorCashDay = { ...dayA, closure: { ...submittedClosure, id: 'c-25' } };
    let resolveOlder!: (days: CollectorCashDay[]) => void;
    repository.listDay
      .mockReturnValueOnce(new Promise((resolve) => (resolveOlder = resolve)))
      .mockResolvedValueOnce([newerDay]);

    store.setBusinessDate('2026-10-24');
    store.setBusinessDate('2026-10-25');
    await settle();
    resolveOlder([olderDay]);
    await settle();

    expect(store.days()).toEqual([newerDay]);
    expect(store.selectedDay()?.closure?.id).toBe('c-25');
    expect(store.loading()).toBe(false);
  });

  it('keeps loading until the latest business date request settles', async () => {
    const newerDay: CollectorCashDay = { ...dayA, closure: { ...submittedClosure, id: 'c-25' } };
    let rejectOlder!: (error: unknown) => void;
    let resolveNewer!: (days: CollectorCashDay[]) => void;
    repository.listDay
      .mockReturnValueOnce(new Promise((_, reject) => (rejectOlder = reject)))
      .mockReturnValueOnce(new Promise((resolve) => (resolveNewer = resolve)));

    store.setBusinessDate('2026-10-24');
    store.setBusinessDate('2026-10-25');
    rejectOlder(new AppError('SUPABASE_RPC', 'No se pudo cargar el resumen de caja.'));
    await settle();

    expect(store.loading()).toBe(true);
    expect(store.error()).toBeNull();

    resolveNewer([newerDay]);
    await settle();

    expect(store.loading()).toBe(false);
    expect(store.days()).toEqual([newerDay]);
  });

  it('registers an opening float for the selected date and reloads', async () => {
    const openedDayB: CollectorCashDay = {
      ...dayB,
      breakdown: makeBreakdown({ collectorId: 'collector-2', openingAmount: 500 }),
    };
    repository.registerOpening.mockResolvedValue(undefined);
    store.setBusinessDate('2026-10-24');
    await settle();
    repository.listDay.mockResolvedValueOnce([dayA, openedDayB]);

    const result = await store.registerOpening({
      collectorId: 'collector-2',
      amount: 500,
      notes: '',
    });

    expect(result).toBe(true);
    expect(repository.registerOpening).toHaveBeenCalledWith({
      collectorId: 'collector-2',
      amount: 500,
      notes: '',
      businessDate: '2026-10-24',
    });
    expect(repository.listDay).toHaveBeenCalledTimes(2);
    expect(repository.listDay).toHaveBeenLastCalledWith('2026-10-24');
    expect(store.days()).toEqual([dayA, openedDayB]);
  });

  it('sets an error when registering an opening float fails', async () => {
    repository.registerOpening.mockRejectedValue(
      new Error('Ya se registró la apertura de este cobrador para esta fecha.'),
    );

    const result = await store.registerOpening({
      collectorId: 'collector-1',
      amount: 1000,
      notes: '',
    });

    expect(result).toBe(false);
    expect(store.error()).toBe('Ya se registró la apertura de este cobrador para esta fecha.');
  });

  it('reviews (approves) an expense and reloads', async () => {
    const reviewedDayA: CollectorCashDay = {
      ...dayA,
      expenses: [{ ...dayA.expenses[0], status: 'approved' }],
    };
    repository.reviewExpense.mockResolvedValue(undefined);
    await store.load();
    repository.listDay.mockResolvedValueOnce([reviewedDayA, dayB]);

    const result = await store.reviewExpense({ expenseId: 'expense-1', approve: true, reason: '' });

    expect(result).toBe(true);
    expect(repository.reviewExpense).toHaveBeenCalledWith({
      expenseId: 'expense-1',
      approve: true,
      reason: '',
    });
    expect(repository.listDay).toHaveBeenCalledTimes(2);
    expect(store.days()).toEqual([reviewedDayA, dayB]);
  });

  it('reviews an allowance request and reloads', async () => {
    const reviewedDayA: CollectorCashDay = {
      ...dayA,
      allowanceRequests: [{ ...dayA.allowanceRequests[0], status: 'approved' }],
    };
    repository.reviewAllowanceRequest.mockResolvedValue(undefined);
    await store.load();
    repository.listDay.mockResolvedValueOnce([reviewedDayA, dayB]);

    const result = await store.reviewAllowanceRequest({
      requestId: 'allowance-request-1',
      approve: true,
      reason: '',
    });

    expect(result).toBe(true);
    expect(repository.reviewAllowanceRequest).toHaveBeenCalledWith({
      requestId: 'allowance-request-1',
      approve: true,
      reason: '',
    });
    expect(repository.listDay).toHaveBeenCalledTimes(2);
    expect(store.days()).toEqual([reviewedDayA, dayB]);
  });

  it('validates a closure and reloads', async () => {
    const validatedDayA: CollectorCashDay = {
      ...dayA,
      closure: { ...submittedClosure, status: 'validated', observation: 'Todo conforme' },
    };
    repository.validateClosure.mockResolvedValue(undefined);
    await store.load();
    repository.listDay.mockResolvedValueOnce([validatedDayA, dayB]);

    const result = await store.validateClosure('closure-1', 'Todo conforme');

    expect(result).toBe(true);
    expect(repository.validateClosure).toHaveBeenCalledWith({
      closureId: 'closure-1',
      observation: 'Todo conforme',
    });
    expect(repository.listDay).toHaveBeenCalledTimes(2);
    expect(store.days()).toEqual([validatedDayA, dayB]);
  });

  it.each([
    {
      action: 'registerOpening',
      write: (target: CashClosureStore) =>
        target.registerOpening({ collectorId: 'collector-2', amount: 500, notes: '' }),
      message: 'La apertura se registró, pero no se pudo actualizar la información.',
    },
    {
      action: 'reviewAllowanceRequest',
      write: (target: CashClosureStore) =>
        target.reviewAllowanceRequest({
          requestId: 'allowance-request-1',
          approve: true,
          reason: '',
        }),
      message: 'La revisión del viático se guardó, pero no se pudo actualizar la información.',
    },
    {
      action: 'reviewExpense',
      write: (target: CashClosureStore) =>
        target.reviewExpense({ expenseId: 'expense-1', approve: false, reason: 'Sin comprobante' }),
      message: 'La revisión del gasto se guardó, pero no se pudo actualizar la información.',
    },
    {
      action: 'validateClosure',
      write: (target: CashClosureStore) => target.validateClosure('closure-1', 'Todo conforme'),
      message: 'El cierre de caja se validó, pero no se pudo actualizar la información.',
    },
  ])('reports $action as saved when only the reload fails', async ({ write, message }) => {
    repository.registerOpening.mockResolvedValue(undefined);
    repository.reviewAllowanceRequest.mockResolvedValue(undefined);
    repository.reviewExpense.mockResolvedValue(undefined);
    repository.validateClosure.mockResolvedValue(undefined);
    repository.listDay.mockRejectedValue(
      new AppError('SUPABASE_RPC', 'No se pudo cargar el resumen de caja.'),
    );

    await expect(write(store)).resolves.toBe(true);

    expect(store.error()).toBe(`${message} No se pudo cargar el resumen de caja.`);
    expect(store.saving()).toBe(false);
  });
});
