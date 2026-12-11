import { TestBed } from '@angular/core/testing';
import { AppError } from '../../../core/errors/app-error';
import {
  LoanDetail,
  LoanInstallment,
  LoanListItem,
  RegisterLoanPaymentResult,
  RenewLoanResult,
  VoidLoanPreview,
} from '../../../core/models/loan.model';
import { LOAN_REPOSITORY, LoanRepository } from '../../../core/repositories/loan.repository';
import { calculateLoanPaymentSummary, calculateLoanSummary, firstDueOn } from './loan-calculations';
import { LoansStore } from './loans.store';

const loan: LoanListItem = {
  id: 'loan-1',
  clientId: 'customer-1',
  clientName: 'Ana Flores',
  clientDni: '45678901',
  collectorId: 'collector-1',
  collectorName: 'María Quispe',
  principal: 100,
  interestRate: 10,
  totalAmount: 110,
  installmentAmount: 36.67,
  installmentCount: 3,
  frequency: 'daily',
  balance: 110,
  status: 'active',
  startedOn: '2026-10-19',
  endDate: '2026-10-21',
  createdAt: '2026-10-19T12:00:00Z',
};

const otherLoan: LoanListItem = {
  ...loan,
  id: 'loan-2',
  clientId: 'customer-2',
  clientName: 'Rosa Vega',
  clientDni: '71234567',
  collectorId: 'collector-2',
  collectorName: 'Luis Ramos',
  frequency: 'monthly',
  status: 'paid',
};

const schedule: LoanInstallment[] = [
  {
    id: 'installment-1',
    loanId: loan.id,
    installmentNumber: 1,
    dueDate: loan.startedOn,
    scheduledAmount: 36.67,
    paidAmount: 0,
    outstandingAmount: 36.67,
    status: 'pending',
    overdueDays: 0,
  },
];

const detail: LoanDetail = {
  loan,
  client: {
    id: loan.clientId,
    dni: '12345678',
    fullName: loan.clientName,
    phone: '987654321',
    address: 'Av. Principal 123',
    notes: 'Cliente puntual',
    collectorId: loan.collectorId,
    collectorName: loan.collectorName,
  },
  installments: schedule,
  payments: [],
  lifecycle: { previousLoanId: null, closedAt: null, closeReason: null, voidReversal: null },
};

describe('LoansStore', () => {
  let store: LoansStore;
  let repository: {
    listPage: ReturnType<typeof vi.fn<LoanRepository['listPage']>>;
    listAvailableClients: ReturnType<typeof vi.fn<LoanRepository['listAvailableClients']>>;
    listCollectorOptions: ReturnType<typeof vi.fn<LoanRepository['listCollectorOptions']>>;
    getSchedule: ReturnType<typeof vi.fn<LoanRepository['getSchedule']>>;
    getDetail: ReturnType<typeof vi.fn<LoanRepository['getDetail']>>;
    create: ReturnType<typeof vi.fn<LoanRepository['create']>>;
    update: ReturnType<typeof vi.fn<LoanRepository['update']>>;
    registerPayment: ReturnType<typeof vi.fn<LoanRepository['registerPayment']>>;
    voidPayment: ReturnType<typeof vi.fn<LoanRepository['voidPayment']>>;
    voidPaymentsBulk: ReturnType<typeof vi.fn<LoanRepository['voidPaymentsBulk']>>;
    getVoidLoanPreview: ReturnType<typeof vi.fn<LoanRepository['getVoidLoanPreview']>>;
    voidLoan: ReturnType<typeof vi.fn<LoanRepository['voidLoan']>>;
    renew: ReturnType<typeof vi.fn<LoanRepository['renew']>>;
  };

  beforeEach(() => {
    repository = {
      listPage: vi.fn<LoanRepository['listPage']>().mockResolvedValue({ items: [loan], total: 1 }),
      listAvailableClients: vi.fn<LoanRepository['listAvailableClients']>().mockResolvedValue([]),
      listCollectorOptions: vi.fn<LoanRepository['listCollectorOptions']>().mockResolvedValue([
        { id: 'collector-2', fullName: 'Luis Ramos' },
        { id: 'collector-1', fullName: 'María Quispe' },
      ]),
      getSchedule: vi.fn<LoanRepository['getSchedule']>().mockResolvedValue(schedule),
      getDetail: vi.fn<LoanRepository['getDetail']>().mockResolvedValue(detail),
      create: vi.fn<LoanRepository['create']>(),
      update: vi.fn<LoanRepository['update']>(),
      registerPayment: vi.fn<LoanRepository['registerPayment']>(),
      voidPayment: vi.fn<LoanRepository['voidPayment']>(),
      voidPaymentsBulk: vi.fn<LoanRepository['voidPaymentsBulk']>(),
      getVoidLoanPreview: vi.fn<LoanRepository['getVoidLoanPreview']>(),
      voidLoan: vi.fn<LoanRepository['voidLoan']>(),
      renew: vi.fn<LoanRepository['renew']>(),
    };
    TestBed.configureTestingModule({
      providers: [LoansStore, { provide: LOAN_REPOSITORY, useValue: repository }],
    });
    store = TestBed.inject(LoansStore);
  });

  it('loads loans and eligible clients together', async () => {
    await store.load();
    expect(store.loans()).toEqual([loan]);
    expect(store.availableClients()).toEqual([]);
  });

  it('creates a loan and reloads server state', async () => {
    repository.create.mockResolvedValue({
      id: loan.id,
      clientId: loan.clientId,
      principal: loan.principal,
      interestRate: loan.interestRate,
      totalAmount: loan.totalAmount,
      disbursedAmount: loan.principal,
      installmentCount: loan.installmentCount,
      frequency: loan.frequency,
      startedOn: loan.startedOn,
      firstDueOn: loan.startedOn,
      status: loan.status,
      createdAt: loan.createdAt,
    });

    expect(
      await store.create({
        clientId: loan.clientId,
        principal: loan.principal,
        interestRate: loan.interestRate,
        frequency: loan.frequency,
        installmentCount: loan.installmentCount,
        startedOn: loan.startedOn,
        firstDueOn: loan.startedOn,
      }),
    ).toBe(true);
    expect(repository.listPage).toHaveBeenCalledOnce();
  });

  it('loads the selected payment schedule', async () => {
    await store.loadSchedule(loan.id);

    expect(repository.getSchedule).toHaveBeenCalledWith(loan.id);
    expect(store.selectedScheduleLoanId()).toBe(loan.id);
    expect(store.selectedSchedule()).toEqual(schedule);
    expect(store.loadingSchedule()).toBe(false);
  });

  it('loads the complete routed loan detail', async () => {
    await store.loadDetail(loan.id);

    expect(repository.getDetail).toHaveBeenCalledWith(loan.id);
    expect(store.selectedDetail()).toEqual(detail);
    expect(store.loadingDetail()).toBe(false);
  });

  it('keeps the latest routed detail when requests resolve out of order', async () => {
    const secondDetail: LoanDetail = {
      ...detail,
      loan: otherLoan,
      client: { ...detail.client, id: otherLoan.clientId, fullName: otherLoan.clientName },
    };
    let resolveFirst!: (value: LoanDetail) => void;
    let resolveSecond!: (value: LoanDetail) => void;
    repository.getDetail
      .mockImplementationOnce(() => new Promise<LoanDetail>((resolve) => (resolveFirst = resolve)))
      .mockImplementationOnce(
        () => new Promise<LoanDetail>((resolve) => (resolveSecond = resolve)),
      );

    const firstRequest = store.loadDetail(loan.id);
    const secondRequest = store.loadDetail(otherLoan.id);
    resolveSecond(secondDetail);
    await secondRequest;
    resolveFirst(detail);
    await firstRequest;

    expect(store.selectedDetail()).toEqual(secondDetail);
    expect(store.loadingDetail()).toBe(false);
  });

  it('updates a loan and reloads its list and selected schedule', async () => {
    repository.update.mockResolvedValue({
      id: loan.id,
      clientId: loan.clientId,
      principal: 120,
      interestRate: loan.interestRate,
      totalAmount: 132,
      disbursedAmount: 120,
      installmentCount: 4,
      frequency: loan.frequency,
      startedOn: loan.startedOn,
      firstDueOn: loan.startedOn,
      status: loan.status,
      createdAt: loan.createdAt,
    });
    await store.loadSchedule(loan.id);
    repository.getSchedule.mockClear();

    const updated = await store.update({
      loanId: loan.id,
      principal: 120,
      interestRate: loan.interestRate,
      frequency: loan.frequency,
      installmentCount: 4,
      startedOn: loan.startedOn,
      reason: 'Corregir datos del contrato',
    });

    expect(updated).toBe(true);
    expect(repository.listPage).toHaveBeenCalledOnce();
    expect(repository.getSchedule).toHaveBeenCalledWith(loan.id);
    expect(store.saving()).toBe(false);
  });

  it('does not call Supabase when the final loan values equal the originals', async () => {
    await store.loadDetail(loan.id);

    const updated = await store.update({
      loanId: loan.id,
      principal: loan.principal,
      interestRate: loan.interestRate,
      frequency: loan.frequency,
      installmentCount: loan.installmentCount,
      startedOn: loan.startedOn,
      reason: 'El usuario cambió y restauró las condiciones',
    });

    expect(updated).toBe(false);
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('exposes repository errors without replacing the current loan list', async () => {
    await store.load();
    repository.update.mockRejectedValue(
      new AppError('VALIDATION', 'Solo se pueden editar préstamos activos.'),
    );

    const updated = await store.update({
      loanId: loan.id,
      principal: loan.principal + 10,
      interestRate: loan.interestRate,
      frequency: loan.frequency,
      installmentCount: loan.installmentCount,
      startedOn: loan.startedOn,
      reason: 'Corregir datos del contrato',
    });

    expect(updated).toBe(false);
    expect(store.error()).toBe('Solo se pueden editar préstamos activos.');
    expect(store.loans()).toEqual([loan]);
    expect(repository.listPage).toHaveBeenCalledOnce();
  });

  it('registers a payment and refreshes the complete server state', async () => {
    const paymentResult: RegisterLoanPaymentResult = {
      paymentId: 'payment-1',
      allocatedAmount: 36.67,
      remainingBalance: 73.33,
      resultingLoanStatus: 'active',
    };
    repository.registerPayment.mockResolvedValue(paymentResult);

    await expect(
      store.registerPayment({
        loanId: loan.id,
        amount: 36.67,
        paymentMethod: 'cash',
        notes: 'Pago en oficina',
        operationId: 'operation-1',
      }),
    ).resolves.toEqual(paymentResult);

    expect(repository.registerPayment).toHaveBeenCalledWith({
      loanId: loan.id,
      amount: 36.67,
      paymentMethod: 'cash',
      notes: 'Pago en oficina',
      operationId: 'operation-1',
    });
    expect(repository.listPage).toHaveBeenCalledOnce();
    expect(repository.listAvailableClients).toHaveBeenCalledOnce();
    expect(repository.getDetail).toHaveBeenCalledWith(loan.id);
    expect(store.paying()).toBe(false);
  });

  it('keeps a committed payment result when the subsequent refresh fails', async () => {
    const paymentResult: RegisterLoanPaymentResult = {
      paymentId: 'payment-1',
      allocatedAmount: 36.67,
      remainingBalance: 73.33,
      resultingLoanStatus: 'active',
    };
    repository.registerPayment.mockResolvedValue(paymentResult);
    repository.getDetail.mockRejectedValue(new AppError('SUPABASE_RPC', 'Sin conexión'));

    await expect(
      store.registerPayment({
        loanId: loan.id,
        amount: 36.67,
        paymentMethod: 'cash',
        notes: '',
        operationId: 'operation-2',
      }),
    ).resolves.toEqual(paymentResult);

    expect(store.error()).toContain('El pago se registró');
  });

  it('voids a posted payment and refreshes the loan balance and history', async () => {
    repository.voidPayment.mockResolvedValue({
      paymentId: 'payment-1',
      loanId: loan.id,
      remainingBalance: 110,
    });

    await expect(
      store.voidPayment({
        paymentId: 'payment-1',
        loanId: loan.id,
        reason: 'Pago duplicado confirmado.',
      }),
    ).resolves.toBe(true);

    expect(repository.voidPayment).toHaveBeenCalledWith({
      paymentId: 'payment-1',
      loanId: loan.id,
      reason: 'Pago duplicado confirmado.',
    });
    expect(repository.listPage).toHaveBeenCalledOnce();
    expect(repository.getDetail).toHaveBeenCalledWith(loan.id);
    expect(store.voidingPayment()).toBe(false);
  });

  it('keeps a committed payment void when the subsequent refresh fails', async () => {
    repository.voidPayment.mockResolvedValue({
      paymentId: 'payment-1',
      loanId: loan.id,
      remainingBalance: 110,
    });
    repository.getDetail.mockRejectedValue(
      new AppError('SUPABASE_RPC', 'No se pudo cargar el historial de pagos.'),
    );

    await expect(
      store.voidPayment({
        paymentId: 'payment-1',
        loanId: loan.id,
        reason: 'Pago duplicado confirmado.',
      }),
    ).resolves.toBe(true);

    expect(store.error()).toBe(
      'El pago se anuló, pero no se pudo actualizar la información. No se pudo cargar el historial de pagos.',
    );
    expect(store.voidingPayment()).toBe(false);
  });

  it('does not refresh loan state when the payment void is rejected', async () => {
    repository.voidPayment.mockRejectedValue(
      new AppError('AUTH_UNAUTHORIZED', 'No tenés permisos para realizar esta acción.'),
    );

    await expect(
      store.voidPayment({
        paymentId: 'payment-1',
        loanId: loan.id,
        reason: 'Pago duplicado confirmado.',
      }),
    ).resolves.toBe(false);

    expect(repository.listPage).not.toHaveBeenCalled();
    expect(repository.getDetail).not.toHaveBeenCalled();
    expect(store.error()).toBe('No tenés permisos para realizar esta acción.');
    expect(store.voidingPayment()).toBe(false);
  });

  it('voids selected payments atomically and refreshes the loan once', async () => {
    repository.voidPaymentsBulk.mockResolvedValue({
      loanId: loan.id,
      voidedCount: 2,
      voidedAmount: 8,
      remainingBalance: 110,
    });

    await expect(
      store.voidPaymentsBulk({
        loanId: loan.id,
        paymentIds: ['payment-1', 'payment-2'],
        reason: 'Pagos duplicados confirmados',
      }),
    ).resolves.toEqual({
      loanId: loan.id,
      voidedCount: 2,
      voidedAmount: 8,
      remainingBalance: 110,
    });

    expect(repository.voidPaymentsBulk).toHaveBeenCalledOnce();
    expect(repository.listPage).toHaveBeenCalledOnce();
    expect(repository.getDetail).toHaveBeenCalledOnce();
    expect(repository.getDetail).toHaveBeenCalledWith(loan.id);
    expect(store.voidingPayment()).toBe(false);
  });

  it('does not refresh loan state when the bulk void is rejected', async () => {
    repository.voidPaymentsBulk.mockRejectedValue(
      new AppError(
        'VALIDATION',
        'Todos los pagos seleccionados deben estar vigentes y pertenecer al préstamo.',
      ),
    );

    await expect(
      store.voidPaymentsBulk({
        loanId: loan.id,
        paymentIds: ['payment-1'],
        reason: 'Pago duplicado confirmado',
      }),
    ).resolves.toBeNull();

    expect(repository.listPage).not.toHaveBeenCalled();
    expect(repository.getDetail).not.toHaveBeenCalled();
    expect(store.error()).toBe(
      'Todos los pagos seleccionados deben estar vigentes y pertenecer al préstamo.',
    );
  });

  it('keeps the void preview of the loan opened last when an older one answers late', async () => {
    const previewFor = (loanId: string): VoidLoanPreview => ({
      loanId,
      reversedAmount: 100,
      cashCollectorName: 'María Quispe',
      disbursedOn: '2026-12-10',
      cashBusinessDate: '2026-12-10',
      previousLoanId: null,
      previousLoanOutstanding: null,
      pendingRequestCount: 0,
    });
    let answerFirst!: (preview: VoidLoanPreview) => void;
    repository.getVoidLoanPreview
      .mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)))
      .mockResolvedValueOnce(previewFor('loan-2'));

    const first = store.loadVoidLoanPreview('loan-1');
    await store.loadVoidLoanPreview('loan-2');
    answerFirst(previewFor('loan-1'));
    await first;

    expect(store.voidLoanPreview()?.loanId).toBe('loan-2');
    expect(store.loadingVoidLoanPreview()).toBe(false);
  });

  it('reports why the void preview could not be loaded', async () => {
    repository.getVoidLoanPreview.mockRejectedValue(
      new AppError('AUTH_UNAUTHORIZED', 'No tenés permisos para realizar esta acción.'),
    );

    await store.loadVoidLoanPreview(loan.id);

    expect(store.voidLoanPreview()).toBeNull();
    expect(store.error()).toBe('No tenés permisos para realizar esta acción.');
    expect(store.loadingVoidLoanPreview()).toBe(false);
  });

  it('voids a loan and refreshes the list, the clients that can borrow again and the detail', async () => {
    const result = {
      loanId: loan.id,
      reversedAmount: 100,
      reopenedLoanId: null,
      reopenedLoanStatus: null,
      closedRequestCount: 1,
    };
    repository.voidLoan.mockResolvedValue(result);

    await expect(
      store.voidLoan({ loanId: loan.id, reason: 'Préstamo registrado por error' }),
    ).resolves.toEqual(result);

    expect(repository.voidLoan).toHaveBeenCalledWith({
      loanId: loan.id,
      reason: 'Préstamo registrado por error',
    });
    expect(repository.listPage).toHaveBeenCalledOnce();
    expect(repository.listAvailableClients).toHaveBeenCalledOnce();
    expect(repository.getDetail).toHaveBeenCalledWith(loan.id);
    expect(store.selectedDetail()).toEqual(detail);
    expect(store.voidingLoan()).toBe(false);
  });

  it('keeps the loan as it was when the void is rejected', async () => {
    repository.voidLoan.mockRejectedValue(
      new AppError(
        'VALIDATION',
        'El préstamo tiene pagos vigentes. Anulá primero los pagos y después el préstamo.',
      ),
    );

    await expect(
      store.voidLoan({ loanId: loan.id, reason: 'Préstamo registrado por error' }),
    ).resolves.toBeNull();

    expect(repository.listPage).not.toHaveBeenCalled();
    expect(repository.getDetail).not.toHaveBeenCalled();
    expect(store.error()).toBe(
      'El préstamo tiene pagos vigentes. Anulá primero los pagos y después el préstamo.',
    );
    expect(store.voidingLoan()).toBe(false);
  });

  it('renews a loan and refreshes the complete server state with the new loan id', async () => {
    const renewResult: RenewLoanResult = {
      loanId: 'loan-2',
      clientId: loan.clientId,
      previousLoanId: loan.id,
      totalAmount: 110,
      disbursedAmount: 26.67,
      baseInstallmentAmount: 36.67,
      lastInstallmentAmount: 36.66,
      firstDueOn: '2026-10-27',
    };
    repository.renew.mockResolvedValue(renewResult);

    await expect(
      store.renew({
        loanId: loan.id,
        principal: 100,
        interestRate: 10,
        frequency: 'daily',
        installmentCount: 3,
        startedOn: '2026-10-27',
      }),
    ).resolves.toEqual(renewResult);

    expect(repository.listPage).toHaveBeenCalledOnce();
    expect(repository.listAvailableClients).toHaveBeenCalledOnce();
    expect(repository.getDetail).toHaveBeenCalledWith('loan-2');
    expect(store.renewing()).toBe(false);
  });

  it('sets an error message when the renewal fails', async () => {
    repository.renew.mockRejectedValue(
      new AppError(
        'VALIDATION',
        'El cliente es moroso (más de 5 días de atraso) y no puede renovar su préstamo.',
      ),
    );

    const result = await store.renew({
      loanId: loan.id,
      principal: 100,
      interestRate: 10,
      frequency: 'daily',
      installmentCount: 3,
      startedOn: '2026-10-27',
    });

    expect(result).toBeNull();
    expect(store.error()).toBe(
      'El cliente es moroso (más de 5 días de atraso) y no puede renovar su préstamo.',
    );
  });

  describe('server-backed filtering', () => {
    beforeEach(() => {
      repository.listPage.mockResolvedValue({ items: [loan, otherLoan], total: 2 });
    });

    it('requests free-text search from the server', async () => {
      await store.load();
      await store.setSearch(' ana ');

      expect(repository.listPage).toHaveBeenLastCalledWith(
        expect.objectContaining({ pageIndex: 0, search: 'ana' }),
      );
    });

    it('requests status filtering from the server', async () => {
      await store.load();
      await store.setStatusFilter('paid');

      expect(repository.listPage).toHaveBeenLastCalledWith(
        expect.objectContaining({ pageIndex: 0, status: 'paid' }),
      );
    });

    it('requests collector filtering from the server', async () => {
      await store.load();
      await store.setCollectorFilter('collector-1');

      expect(repository.listPage).toHaveBeenLastCalledWith(
        expect.objectContaining({ pageIndex: 0, collectorId: 'collector-1' }),
      );
    });

    it('requests frequency filtering from the server', async () => {
      await store.load();
      await store.setFrequencyFilter('monthly');

      expect(repository.listPage).toHaveBeenLastCalledWith(
        expect.objectContaining({ pageIndex: 0, frequency: 'monthly' }),
      );
    });

    it('loads collector options independently from the current page', async () => {
      await store.load();

      expect(store.collectorOptions()).toEqual([
        { id: 'collector-2', fullName: 'Luis Ramos' },
        { id: 'collector-1', fullName: 'María Quispe' },
      ]);
    });

    it('clears every filter and reloads the first page', async () => {
      await store.load();
      store.query.set('ana');
      store.statusFilter.set('paid');
      store.collectorFilter.set('collector-2');
      store.frequencyFilter.set('monthly');
      store.pageIndex.set(3);

      await store.clearFilters();

      expect(store.query()).toBe('');
      expect(store.statusFilter()).toBe('all');
      expect(store.collectorFilter()).toBeNull();
      expect(store.frequencyFilter()).toBe('all');
      expect(store.pageIndex()).toBe(0);
      expect(repository.listPage).toHaveBeenLastCalledWith({
        pageIndex: 0,
        pageSize: 10,
        search: '',
        status: null,
        collectorId: null,
        frequency: null,
      });
    });
  });
});

describe('loan calculations', () => {
  it('subtracts every posted same-day payment from the remaining loan balance', () => {
    const payments = Array.from({ length: 7 }, () => ({
      amount: 4,
      status: 'posted' as const,
    }));

    expect(calculateLoanPaymentSummary(120, payments)).toEqual({
      paidAmount: 28,
      remainingBalance: 92,
    });
  });

  it('excludes voided payments from the paid and remaining amounts', () => {
    expect(
      calculateLoanPaymentSummary(120, [
        { amount: 4, status: 'posted' },
        { amount: 4, status: 'voided' },
      ]),
    ).toEqual({
      paidAmount: 4,
      remainingBalance: 116,
    });
  });

  it('keeps the rounding difference in the last installment', () => {
    expect(calculateLoanSummary(100, 10, 3)).toEqual({
      totalAmount: 110,
      baseInstallmentAmount: 36.67,
      lastInstallmentAmount: 36.66,
    });
  });

  it('starts daily collections after disbursement and skips Sunday', () => {
    expect(firstDueOn('2026-10-16', 'daily')).toBe('2026-10-17');
    expect(firstDueOn('2026-10-17', 'daily')).toBe('2026-10-19');
    expect(firstDueOn('2026-10-18', 'daily')).toBe('2026-10-19');
  });
});
