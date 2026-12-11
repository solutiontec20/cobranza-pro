import { TestBed } from '@angular/core/testing';
import { currentLimaDate } from '../calculations/date-time';
import { SUPABASE } from '../supabase/supabase-client';
import { SupabaseLoanRepository } from './supabase-loan.repository';

describe('SupabaseLoanRepository', () => {
  const order = vi.fn();
  const eq = vi.fn(() => ({ order }));
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn<(table: string) => unknown>(() => ({ select }));
  const rpc = vi.fn();
  let repository: SupabaseLoanRepository;

  beforeEach(() => {
    vi.clearAllMocks();
    TestBed.configureTestingModule({
      providers: [SupabaseLoanRepository, { provide: SUPABASE, useValue: { from, rpc } }],
    });
    repository = TestBed.inject(SupabaseLoanRepository);
  });

  it('loads ordered installment balances and identifies partial payments', async () => {
    order.mockResolvedValue({
      data: [
        {
          id: 'installment-1',
          loan_id: 'loan-1',
          installment_number: 1,
          due_date: '2026-10-20',
          scheduled_amount: 4,
          paid_amount: 1,
          outstanding_amount: 3,
          status: 'pending',
          overdue_days: 0,
        },
      ],
      error: null,
    });

    await expect(repository.getSchedule('loan-1')).resolves.toEqual([
      {
        id: 'installment-1',
        loanId: 'loan-1',
        installmentNumber: 1,
        dueDate: '2026-10-20',
        scheduledAmount: 4,
        paidAmount: 1,
        outstandingAmount: 3,
        status: 'partial',
        overdueDays: 0,
      },
    ]);
    expect(eq).toHaveBeenCalledWith('loan_id', 'loan-1');
    expect(order).toHaveBeenCalledWith('installment_number', { ascending: true });
  });

  it('lists every loan of a client, newest first, with amounts paid by posted payments only', async () => {
    order.mockResolvedValue({
      data: [
        {
          id: 'loan-2',
          status: 'active',
          started_on: '2026-12-04',
          principal_amount: 400,
          total_amount: 480,
          installment_count: 4,
          frequency: 'weekly',
          previous_loan_id: 'loan-1',
          created_at: '2026-12-04T15:00:00Z',
          payments: [
            { amount: 120, status: 'posted' },
            { amount: 999, status: 'voided' },
          ],
        },
        {
          id: 'loan-1',
          status: 'renewed',
          started_on: '2026-11-01',
          principal_amount: '300.00',
          total_amount: '360.00',
          installment_count: 24,
          frequency: 'daily',
          previous_loan_id: null,
          created_at: '2026-11-01T15:00:00Z',
          payments: [{ amount: '360.00', status: 'posted' }],
        },
      ],
      error: null,
    });

    await expect(repository.listClientLoans('customer-1')).resolves.toEqual([
      {
        id: 'loan-2',
        status: 'active',
        startedOn: '2026-12-04',
        principal: 400,
        totalAmount: 480,
        installmentCount: 4,
        frequency: 'weekly',
        paidAmount: 120,
        remainingAmount: 360,
        previousLoanId: 'loan-1',
        createdAt: '2026-12-04T15:00:00Z',
      },
      {
        id: 'loan-1',
        status: 'renewed',
        startedOn: '2026-11-01',
        principal: 300,
        totalAmount: 360,
        installmentCount: 24,
        frequency: 'daily',
        paidAmount: 360,
        remainingAmount: 0,
        previousLoanId: null,
        createdAt: '2026-11-01T15:00:00Z',
      },
    ]);
    expect(from).toHaveBeenCalledWith('loans');
    expect(eq).toHaveBeenCalledWith('customer_id', 'customer-1');
    expect(order).toHaveBeenCalledWith('created_at', { ascending: false });
  });

  it('reports a translated error when the loan history cannot be loaded', async () => {
    order.mockResolvedValue({ data: null, error: { code: 'XX000', message: 'boom' } });

    await expect(repository.listClientLoans('customer-1')).rejects.toThrow(
      'No se pudo cargar el historial de préstamos del cliente.',
    );
  });

  it('maps a paginated loan summary without loading unbounded related rows', async () => {
    rpc.mockResolvedValue({
      data: [
        {
          id: 'loan-1',
          customer_id: 'customer-1',
          client_name: 'Ana Flores',
          client_dni: '45678901',
          collector_id: 'collector-1',
          collector_name: 'Luis Ramos',
          principal_amount: 120,
          interest_rate_percent: 0,
          total_amount: 120,
          installment_count: 30,
          installment_amount: 4,
          frequency: 'daily',
          started_on: '2026-10-01',
          end_date: '2026-11-04',
          balance: 90,
          status: 'active',
          created_at: '2026-10-01T12:00:00Z',
          total_count: 87,
        },
      ],
      error: null,
    });

    await expect(
      repository.listPage({
        pageIndex: 0,
        pageSize: 10,
        search: '',
        status: null,
        collectorId: null,
        frequency: null,
      }),
    ).resolves.toEqual({
      items: [
        {
          id: 'loan-1',
          clientId: 'customer-1',
          clientName: 'Ana Flores',
          clientDni: '45678901',
          collectorId: 'collector-1',
          collectorName: 'Luis Ramos',
          principal: 120,
          interestRate: 0,
          totalAmount: 120,
          installmentAmount: 4,
          installmentCount: 30,
          frequency: 'daily',
          balance: 90,
          status: 'active',
          startedOn: '2026-10-01',
          endDate: '2026-11-04',
          createdAt: '2026-10-01T12:00:00Z',
        },
      ],
      total: 87,
    });
    expect(rpc).toHaveBeenCalledWith('admin_list_loans_page', {
      p_page_index: 0,
      p_page_size: 10,
      p_search: undefined,
      p_status: undefined,
      p_collector_id: undefined,
      p_frequency: undefined,
    });
    expect(from).not.toHaveBeenCalled();
  });

  it('loads active collector options independently from the current loan page', async () => {
    rpc.mockResolvedValue({
      data: [
        {
          id: 'collector-2',
          full_name: 'Luis Ramos',
          dni: '70000002',
          phone: null,
          active: true,
          active_customer_count: 12,
          created_at: '2026-10-01T12:00:00Z',
        },
        {
          id: 'collector-1',
          full_name: 'Ana Torres',
          dni: '70000001',
          phone: null,
          active: false,
          active_customer_count: 0,
          created_at: '2026-10-01T12:00:00Z',
        },
      ],
      error: null,
    });

    await expect(repository.listCollectorOptions()).resolves.toEqual([
      { id: 'collector-2', fullName: 'Luis Ramos' },
    ]);
    expect(rpc).toHaveBeenCalledWith('admin_list_collectors');
  });

  it.each([
    ['Only active loans may be updated', 'Solo se pueden editar préstamos activos.'],
    [
      'Loans with posted payments cannot be updated',
      'No se puede editar el préstamo mientras tenga pagos vigentes.',
    ],
    [
      'Principal cannot change after its cash closure exists',
      'No se puede cambiar el capital porque el desembolso ya forma parte de un cierre de caja.',
    ],
    [
      'Loan active schedule is inconsistent',
      'No se puede editar el préstamo porque sus datos financieros son inconsistentes.',
    ],
  ])('translates the update error %s', async (databaseMessage, expectedMessage) => {
    rpc.mockResolvedValue({
      data: null,
      error: { code: '22023', message: databaseMessage },
    });

    const promise = repository.update({
      loanId: 'loan-1',
      principal: 100,
      interestRate: 10,
      frequency: 'daily',
      installmentCount: 10,
      startedOn: '2026-10-20',
      reason: 'Corregir datos del contrato',
    });

    await expect(promise).rejects.toMatchObject({
      code: 'VALIDATION',
      message: expectedMessage,
    });
  });

  it('registers and maps a transactional payment result', async () => {
    rpc.mockResolvedValue({
      data: [
        {
          payment_id: 'payment-1',
          allocated_amount: 36.67,
          remaining_balance: 73.33,
          resulting_loan_status: 'active',
        },
      ],
      error: null,
    });

    await expect(
      repository.registerPayment({
        loanId: 'loan-1',
        amount: 36.67,
        paymentMethod: 'cash',
        notes: ' Pago en oficina ',
        operationId: 'operation-1',
      }),
    ).resolves.toEqual({
      paymentId: 'payment-1',
      allocatedAmount: 36.67,
      remainingBalance: 73.33,
      resultingLoanStatus: 'active',
    });

    expect(rpc).toHaveBeenCalledWith('register_payment', {
      p_loan_id: 'loan-1',
      p_amount: 36.67,
      p_payment_method: 'cash',
      p_notes: 'Pago en oficina',
      p_operation_id: 'operation-1',
    });
  });

  it('sends a past payment date at noon in Lima and leaves today to the server clock', async () => {
    rpc.mockResolvedValue({
      data: [
        {
          payment_id: 'payment-1',
          allocated_amount: 70,
          remaining_balance: 1820,
          resulting_loan_status: 'active',
        },
      ],
      error: null,
    });
    const input = {
      loanId: 'loan-1',
      amount: 70,
      paymentMethod: 'cash' as const,
      notes: '',
      operationId: 'operation-1',
    };

    await repository.registerPayment({ ...input, paidOn: '2026-01-15' });
    expect(rpc).toHaveBeenLastCalledWith(
      'register_payment',
      expect.objectContaining({ p_paid_at: '2026-01-15T17:00:00.000Z' }),
    );

    await repository.registerPayment({ ...input, paidOn: currentLimaDate() });
    expect(rpc.mock.lastCall?.[1]?.p_paid_at).toBeUndefined();
  });

  it.each([
    ['Payment exceeds outstanding loan balance', 'El monto no puede superar el saldo pendiente.'],
    [
      'Payments can only be registered on active loans',
      'Solo se pueden registrar pagos en préstamos activos.',
    ],
    ['Loan has no outstanding balance', 'El préstamo no tiene saldo pendiente.'],
    [
      'Operation id was already used for a different payment',
      'Este pago ya se registró con otros datos. Cerrá la ventana y revisá los pagos del préstamo antes de registrar otro.',
    ],
    ['Payment date cannot be in the future', 'La fecha del pago no puede ser posterior a hoy.'],
    [
      'Payment date cannot be before the loan start date',
      'La fecha del pago no puede ser anterior al inicio del préstamo.',
    ],
    [
      'Cannot register cash movements once the cash closure has been validated',
      'El cierre de caja de ese día ya fue validado y no admite más movimientos.',
    ],
  ])('translates the payment error %s', async (databaseMessage, expectedMessage) => {
    rpc.mockResolvedValue({
      data: null,
      error: { code: '22023', message: databaseMessage },
    });

    const promise = repository.registerPayment({
      loanId: 'loan-1',
      amount: 36.67,
      paymentMethod: 'cash',
      notes: '',
      operationId: 'operation-1',
    });

    await expect(promise).rejects.toMatchObject({
      code: 'VALIDATION',
      message: expectedMessage,
    });
  });

  it('reports a concurrent reuse of the operation id like any other reuse', async () => {
    rpc.mockResolvedValue({
      data: null,
      error: {
        code: '23505',
        message:
          'duplicate key value violates unique constraint "payments_operation_id_unique_idx"',
      },
    });

    await expect(
      repository.registerPayment({
        loanId: 'loan-2',
        amount: 10,
        paymentMethod: 'cash',
        notes: '',
        operationId: 'operation-1',
      }),
    ).rejects.toMatchObject({
      code: 'VALIDATION',
      message:
        'Este pago ya se registró con otros datos. Cerrá la ventana y revisá los pagos del préstamo antes de registrar otro.',
    });
  });

  it('voids selected payments with one bulk RPC and maps its summary', async () => {
    rpc.mockResolvedValue({
      data: [
        {
          loan_id: 'loan-1',
          voided_count: 2,
          voided_amount: 8,
          remaining_balance: 110,
        },
      ],
      error: null,
    });

    await expect(
      repository.voidPaymentsBulk({
        loanId: 'loan-1',
        paymentIds: ['payment-1', 'payment-2'],
        reason: ' Pagos duplicados confirmados ',
      }),
    ).resolves.toEqual({
      loanId: 'loan-1',
      voidedCount: 2,
      voidedAmount: 8,
      remainingBalance: 110,
    });

    expect(rpc).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledWith('void_payments_bulk', {
      p_loan_id: 'loan-1',
      p_payment_ids: ['payment-1', 'payment-2'],
      p_reason: 'Pagos duplicados confirmados',
    });
  });

  it('exposes a validation error when a selected payment is no longer posted', async () => {
    rpc.mockResolvedValue({
      data: null,
      error: {
        code: '22023',
        message: 'All selected payments must belong to the loan and be posted',
      },
    });

    await expect(
      repository.voidPaymentsBulk({
        loanId: 'loan-1',
        paymentIds: ['payment-1'],
        reason: 'Pago duplicado confirmado',
      }),
    ).rejects.toMatchObject({
      code: 'VALIDATION',
      message: 'Todos los pagos seleccionados deben estar vigentes y pertenecer al préstamo.',
    });
  });

  it('voids a loan with its trimmed reason and maps what it gave back and reopened', async () => {
    rpc.mockResolvedValue({
      data: [
        {
          loan_id: 'loan-2',
          reversed_amount: 140,
          reopened_loan_id: 'loan-1',
          reopened_loan_status: 'active',
          closed_request_count: 1,
        },
      ],
      error: null,
    });

    await expect(
      repository.voidLoan({ loanId: 'loan-2', reason: ' Renovación registrada por error ' }),
    ).resolves.toEqual({
      loanId: 'loan-2',
      reversedAmount: 140,
      reopenedLoanId: 'loan-1',
      reopenedLoanStatus: 'active',
      closedRequestCount: 1,
    });
    expect(rpc).toHaveBeenCalledWith('admin_void_loan', {
      p_loan_id: 'loan-2',
      p_reason: 'Renovación registrada por error',
    });
  });

  it('asks to void the payments first when the loan still has posted payments', async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { code: '22023', message: 'Loans with posted payments cannot be voided' },
    });

    await expect(
      repository.voidLoan({ loanId: 'loan-1', reason: 'Préstamo registrado por error' }),
    ).rejects.toMatchObject({
      code: 'VALIDATION',
      message: 'El préstamo tiene pagos vigentes. Anulá primero los pagos y después el préstamo.',
    });
  });

  it('opens a voided loan, whose schedule was superseded, without a balance', async () => {
    const movementFilters: unknown[][] = [];
    const tables: Record<string, unknown> = {
      loans: {
        select: () => ({
          eq: () => ({
            single: () =>
              Promise.resolve({
                data: {
                  id: 'loan-2',
                  customer_id: 'customer-1',
                  principal_amount: 200,
                  interest_rate_percent: 20,
                  total_amount: 240,
                  installment_count: 6,
                  frequency: 'daily',
                  started_on: '2026-12-10',
                  status: 'voided',
                  created_at: '2026-12-10T15:00:00Z',
                  previous_loan_id: 'loan-1',
                  closed_at: '2026-12-11T16:00:00Z',
                  close_reason: 'Renovación registrada por error',
                  customer: {
                    id: 'customer-1',
                    document_number: '45678912',
                    full_name: 'María Quispe',
                    phone: null,
                    address: null,
                    notes: null,
                    collector_id: 'collector-1',
                    collector: { id: 'collector-1', full_name: 'Rosa Cobradora' },
                  },
                },
                error: null,
              }),
          }),
        }),
      },
      installment_balances: {
        select: () => ({ eq: () => ({ order: () => Promise.resolve({ data: [], error: null }) }) }),
      },
      payments: {
        select: () => ({ eq: () => ({ order: () => Promise.resolve({ data: [], error: null }) }) }),
      },
      cash_movements: {
        select: () => {
          const query = {
            eq: (...filter: unknown[]) => {
              movementFilters.push(filter);
              return query;
            },
            order: () => query,
            limit: () => query,
            maybeSingle: () =>
              Promise.resolve({
                data: {
                  amount: 140,
                  business_date: '2026-12-10',
                  collector: { full_name: 'Rosa Cobradora' },
                },
                error: null,
              }),
          };
          return query;
        },
      },
    };
    const byTable = (table: string) => tables[table];
    from
      .mockImplementationOnce(byTable)
      .mockImplementationOnce(byTable)
      .mockImplementationOnce(byTable)
      .mockImplementationOnce(byTable);

    const detail = await repository.getDetail('loan-2');

    expect(detail.installments).toEqual([]);
    expect(detail.loan).toMatchObject({ status: 'voided', balance: 0, installmentAmount: 40 });
    expect(movementFilters).toEqual([
      ['loan_id', 'loan-2'],
      ['movement_type', 'loan_void'],
      ['direction', 'inflow'],
    ]);
    expect(detail.lifecycle).toEqual({
      previousLoanId: 'loan-1',
      closedAt: '2026-12-11T16:00:00Z',
      closeReason: 'Renovación registrada por error',
      voidReversal: { amount: 140, businessDate: '2026-12-10', collectorName: 'Rosa Cobradora' },
    });
  });

  it('previews a void from the ledger: the cash, its day, and the renewed loan it reopens', async () => {
    rpc.mockResolvedValue({
      data: [
        {
          loan_id: 'loan-2',
          reversed_amount: '140.00',
          cash_collector_name: 'Rosa Cobradora',
          disbursed_on: '2026-12-09',
          cash_business_date: '2026-12-11',
          previous_loan_id: 'loan-1',
          previous_loan_outstanding: '60.00',
          pending_request_count: 2,
        },
      ],
      error: null,
    });

    await expect(repository.getVoidLoanPreview('loan-2')).resolves.toEqual({
      loanId: 'loan-2',
      reversedAmount: 140,
      cashCollectorName: 'Rosa Cobradora',
      disbursedOn: '2026-12-09',
      cashBusinessDate: '2026-12-11',
      previousLoanId: 'loan-1',
      previousLoanOutstanding: 60,
      pendingRequestCount: 2,
    });
    expect(rpc).toHaveBeenCalledWith('admin_void_loan_preview', { p_loan_id: 'loan-2' });
  });

  it('previews no cash and no renewal for a loan the ledger never paid out', async () => {
    rpc.mockResolvedValue({
      data: [
        {
          loan_id: 'loan-3',
          reversed_amount: '0.00',
          cash_collector_name: null,
          disbursed_on: null,
          cash_business_date: null,
          previous_loan_id: null,
          previous_loan_outstanding: null,
          pending_request_count: 0,
        },
      ],
      error: null,
    });

    await expect(repository.getVoidLoanPreview('loan-3')).resolves.toEqual({
      loanId: 'loan-3',
      reversedAmount: 0,
      cashCollectorName: null,
      disbursedOn: null,
      cashBusinessDate: null,
      previousLoanId: null,
      previousLoanOutstanding: null,
      pendingRequestCount: 0,
    });
  });

  it('renews a loan and maps the resulting row', async () => {
    rpc.mockResolvedValue({
      data: [
        {
          loan_id: 'loan-2',
          customer_id: 'customer-1',
          previous_loan_id: 'loan-1',
          total_amount: 110,
          disbursed_amount: 26.67,
          base_installment_amount: 36.67,
          last_installment_amount: 36.66,
          first_due_on: '2026-10-24',
        },
      ],
      error: null,
    });

    await expect(
      repository.renew({
        loanId: 'loan-1',
        principal: 100,
        interestRate: 10,
        frequency: 'daily',
        installmentCount: 3,
        startedOn: '2026-10-24',
      }),
    ).resolves.toEqual({
      loanId: 'loan-2',
      clientId: 'customer-1',
      previousLoanId: 'loan-1',
      totalAmount: 110,
      disbursedAmount: 26.67,
      baseInstallmentAmount: 36.67,
      lastInstallmentAmount: 36.66,
      firstDueOn: '2026-10-24',
    });

    expect(rpc).toHaveBeenCalledWith('renew_loan', {
      p_loan_id: 'loan-1',
      p_principal: 100,
      p_interest_rate: 10,
      p_frequency: 'daily',
      p_installment_count: 3,
      p_started_on: '2026-10-24',
    });
  });

  it.each([
    [
      'Blacklisted customers cannot renew their loan',
      'El cliente es moroso (más de 5 días de atraso) y no puede renovar su préstamo.',
    ],
    [
      'Only active or fully paid loans can be renewed',
      'Solo se pueden renovar préstamos activos o totalmente pagados.',
    ],
    [
      'Principal must be at least the outstanding balance of the previous loan',
      'El nuevo capital debe ser al menos igual al saldo pendiente del préstamo anterior.',
    ],
  ])('translates the renewal error %s', async (databaseMessage, expectedMessage) => {
    rpc.mockResolvedValue({
      data: null,
      error: { code: '22023', message: databaseMessage },
    });

    const promise = repository.renew({
      loanId: 'loan-1',
      principal: 100,
      interestRate: 10,
      frequency: 'daily',
      installmentCount: 3,
      startedOn: '2026-10-24',
    });

    await expect(promise).rejects.toMatchObject({
      code: 'VALIDATION',
      message: expectedMessage,
    });
  });

  it('translates an authorization failure on renewal', async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { code: '42501', message: 'Collector cannot renew loans for another portfolio' },
    });

    const promise = repository.renew({
      loanId: 'loan-1',
      principal: 100,
      interestRate: 10,
      frequency: 'daily',
      installmentCount: 3,
      startedOn: '2026-10-24',
    });

    await expect(promise).rejects.toMatchObject({
      code: 'AUTH_UNAUTHORIZED',
      message: 'No tenés permisos para renovar este préstamo.',
    });
  });
});
