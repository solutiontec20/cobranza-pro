import { inject, Service } from '@angular/core';
import { SupabaseClient } from '@supabase/supabase-js';

import { currentLimaDate, parseDateValue } from '../calculations/date-time';
import { calculateLoanPaymentSummary } from '../calculations/loan-payment-calculations';
import { roundMoney } from '../calculations/money';
import { AppError } from '../errors/app-error';
import {
  BulkVoidLoanPaymentsInput,
  BulkVoidLoanPaymentsResult,
  ClientLoanSummary,
  CreateLoanInput,
  Loan,
  LoanClientOption,
  LoanCollectorOption,
  LoanDetail,
  LoanInstallment,
  LoanInstallmentStatus,
  LoanListPage,
  LoanListQuery,
  LoanListItem,
  LoanVoidReversal,
  RegisterLoanPaymentInput,
  RegisterLoanPaymentResult,
  RenewLoanInput,
  RenewLoanResult,
  UpdateLoanInput,
  VoidLoanInput,
  VoidLoanPaymentInput,
  VoidLoanPaymentResult,
  VoidLoanPreview,
  VoidLoanResult,
} from '../models/loan.model';
import { LoanRepository } from '../repositories/loan.repository';
import { Database } from '../supabase/database.types';
import { SUPABASE } from '../supabase/supabase-client';

type CreateLoanRow = Database['public']['Functions']['admin_create_loan']['Returns'][number];
type UpdateLoanRow = Database['public']['Functions']['admin_update_loan']['Returns'][number];
type RegisterPaymentRow = Database['public']['Functions']['register_payment']['Returns'][number];
type RenewLoanRow = Database['public']['Functions']['renew_loan']['Returns'][number];
type VoidPaymentRow = Database['public']['Functions']['void_payment']['Returns'][number];
type BulkVoidPaymentsRow = Database['public']['Functions']['void_payments_bulk']['Returns'][number];
type VoidLoanRow = Database['public']['Functions']['admin_void_loan']['Returns'][number];
type VoidLoanPreviewRow =
  Database['public']['Functions']['admin_void_loan_preview']['Returns'][number];
type LoanPageRow = Database['public']['Functions']['admin_list_loans_page']['Returns'][number];
type CollectorRow = Database['public']['Functions']['admin_list_collectors']['Returns'][number];

@Service({ autoProvided: false })
export class SupabaseLoanRepository implements LoanRepository {
  private readonly supabase = inject(SUPABASE) as SupabaseClient<Database>;

  async listPage(query: LoanListQuery): Promise<LoanListPage> {
    const { data, error } = await this.supabase.rpc('admin_list_loans_page', {
      p_page_index: query.pageIndex,
      p_page_size: query.pageSize,
      p_search: query.search || undefined,
      p_status: query.status ?? undefined,
      p_collector_id: query.collectorId ?? undefined,
      p_frequency: query.frequency ?? undefined,
    });

    if (error) {
      throw this.toAppError(error, 'No se pudo cargar la lista de préstamos.');
    }

    const rows = data ?? [];
    return {
      items: rows.map((row) => this.toLoanListItem(row)),
      total: Number(rows[0]?.total_count ?? 0),
    };
  }

  async listCollectorOptions(): Promise<LoanCollectorOption[]> {
    const { data, error } = await this.supabase.rpc('admin_list_collectors');

    if (error) {
      throw this.toAppError(error, 'No se pudo cargar la lista de cobradores.');
    }

    return (data ?? [])
      .filter((row) => row.active)
      .map((row: CollectorRow) => ({ id: row.id, fullName: row.full_name }))
      .sort((left, right) => left.fullName.localeCompare(right.fullName, 'es-PE'));
  }

  // ==========================================================
  // AVAILABLE CLIENTS
  // ==========================================================

  async listAvailableClients(): Promise<LoanClientOption[]> {
    const { data, error } = await this.supabase
      .from('customers')
      .select(
        `
        id,
        document_number,
        full_name,
        collector_id,
        collector:profiles!customers_collector_id_fkey (
          id,
          full_name
        ),
        loans (
          id,
          status
        )
      `,
      )
      .eq('active', true)
      .eq('loans.status', 'active')
      .order('full_name', { ascending: true });

    if (error) {
      throw this.toAppError(error, 'No se pudo cargar la lista de clientes disponibles.');
    }

    const clients: LoanClientOption[] = [];

    for (const row of data ?? []) {
      // La relación es LEFT JOIN por defecto.
      // Si no existe préstamo ACTIVE, loans será [].
      if ((row.loans ?? []).length > 0) {
        continue;
      }

      if (!row.collector) {
        continue;
      }

      clients.push({
        id: row.id,
        dni: row.document_number,
        fullName: row.full_name,

        collectorId: row.collector.id,
        collectorName: row.collector.full_name,
      });
    }

    return clients;
  }

  // ==========================================================
  // SCHEDULE
  // ==========================================================

  async getSchedule(loanId: string): Promise<LoanInstallment[]> {
    const { data, error } = await this.supabase
      .from('installment_balances')
      .select(
        `
        id,
        loan_id,
        installment_number,
        due_date,
        scheduled_amount,
        paid_amount,
        outstanding_amount,
        status,
        overdue_days
      `,
      )
      .eq('loan_id', loanId)
      .order('installment_number', { ascending: true });

    if (error) {
      throw this.toAppError(error, 'No se pudo cargar el cronograma de pagos.');
    }

    return (data ?? []).map((row) => {
      if (
        row.id === null ||
        row.loan_id === null ||
        row.installment_number === null ||
        row.due_date === null ||
        row.scheduled_amount === null ||
        row.paid_amount === null ||
        row.outstanding_amount === null ||
        row.status === null ||
        row.overdue_days === null
      ) {
        throw new AppError('SUPABASE_RPC', 'El cronograma de pagos contiene datos incompletos.');
      }

      const paidAmount = Number(row.paid_amount);
      const outstandingAmount = Number(row.outstanding_amount);

      return {
        id: row.id,
        loanId: row.loan_id,
        installmentNumber: Number(row.installment_number),
        dueDate: row.due_date,
        scheduledAmount: Number(row.scheduled_amount),
        paidAmount,
        outstandingAmount,
        status: this.installmentStatus(row.status, paidAmount, outstandingAmount),
        overdueDays: Number(row.overdue_days),
      };
    });
  }

  async getDetail(loanId: string): Promise<LoanDetail> {
    const loanRequest = this.supabase
      .from('loans')
      .select(
        `
        id,
        customer_id,
        principal_amount,
        interest_rate_percent,
        total_amount,
        installment_count,
        frequency,
        started_on,
        status,
        created_at,
        previous_loan_id,
        closed_at,
        close_reason,
        customer:customers!loans_customer_id_fkey (
          id,
          document_number,
          full_name,
          phone,
          address,
          notes,
          collector_id,
          collector:profiles!customers_collector_id_fkey (
            id,
            full_name
          )
        )
      `,
      )
      .eq('id', loanId)
      .single();

    const paymentsRequest = this.supabase
      .from('payments')
      .select(
        `
        id,
        amount,
        payment_method,
        paid_at,
        business_date,
        status,
        notes,
        collector_id,
        void_reason,
        collector:profiles!payments_collector_id_fkey (
          id,
          full_name
        )
      `,
      )
      .eq('loan_id', loanId)
      .order('paid_at', { ascending: false });

    const [loanResult, installments, paymentsResult] = await Promise.all([
      loanRequest,
      this.getSchedule(loanId),
      paymentsRequest,
    ]);

    if (loanResult.error || !loanResult.data) {
      throw this.toAppError(loanResult.error, 'No se pudo cargar el detalle del préstamo.');
    }

    if (paymentsResult.error) {
      throw this.toAppError(paymentsResult.error, 'No se pudo cargar el historial de pagos.');
    }

    const row = loanResult.data;
    const voided = row.status === 'voided';

    // Voiding a loan supersedes its whole schedule; any other loan must still have one.
    if (installments.length === 0 && !voided) {
      throw new AppError('SUPABASE_RPC', 'El préstamo no tiene un cronograma activo.');
    }

    const customer = row.customer;
    const collector = customer?.collector;

    if (!customer || !collector) {
      throw new AppError(
        'SUPABASE_RPC',
        'El préstamo tiene datos incompletos del cliente o cobrador.',
      );
    }

    const payments = (paymentsResult.data ?? []).map((payment) => {
      if (!payment.collector) {
        throw new AppError('SUPABASE_RPC', 'Un pago tiene datos incompletos del cobrador.');
      }

      return {
        id: payment.id,
        amount: Number(payment.amount),
        paymentMethod: payment.payment_method,
        paidAt: payment.paid_at,
        businessDate: payment.business_date,
        status: payment.status,
        notes: payment.notes,
        collectorId: payment.collector_id,
        collectorName: payment.collector.full_name,
        voidReason: payment.void_reason,
      };
    });
    // A voided loan owes nothing, even though its payments were voided first.
    const balance = voided
      ? 0
      : calculateLoanPaymentSummary(Number(row.total_amount), payments).remainingBalance;
    const voidReversal = voided ? await this.getVoidReversal(loanId) : null;

    return {
      loan: {
        id: row.id,
        clientId: customer.id,
        clientName: customer.full_name,
        clientDni: customer.document_number,
        collectorId: collector.id,
        collectorName: collector.full_name,
        principal: Number(row.principal_amount),
        interestRate: Number(row.interest_rate_percent),
        totalAmount: Number(row.total_amount),
        installmentAmount:
          installments[0]?.scheduledAmount ??
          roundMoney(Number(row.total_amount) / Number(row.installment_count)),
        installmentCount: Number(row.installment_count),
        frequency: row.frequency,
        balance,
        status: row.status,
        startedOn: row.started_on,
        endDate: installments.at(-1)?.dueDate ?? row.started_on,
        createdAt: row.created_at,
      },
      client: {
        id: customer.id,
        dni: customer.document_number,
        fullName: customer.full_name,
        phone: customer.phone,
        address: customer.address,
        notes: customer.notes,
        collectorId: collector.id,
        collectorName: collector.full_name,
      },
      installments,
      payments,
      lifecycle: {
        previousLoanId: row.previous_loan_id,
        closedAt: row.closed_at,
        closeReason: row.close_reason,
        voidReversal,
      },
    };
  }

  /** The cash a void gave back, as booked in the ledger (`loan_void` inflow). */
  private async getVoidReversal(loanId: string): Promise<LoanVoidReversal | null> {
    const { data, error } = await this.supabase
      .from('cash_movements')
      .select(
        `
        amount,
        business_date,
        collector:profiles!cash_movements_collector_id_fkey (
          full_name
        )
      `,
      )
      .eq('loan_id', loanId)
      .eq('movement_type', 'loan_void')
      .eq('direction', 'inflow')
      .order('occurred_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      throw this.toAppError(error, 'No se pudo cargar la anulación del préstamo.');
    }

    if (!data?.collector) return null;

    return {
      amount: Number(data.amount),
      businessDate: data.business_date,
      collectorName: data.collector.full_name,
    };
  }

  async listClientLoans(clientId: string, abortSignal?: AbortSignal): Promise<ClientLoanSummary[]> {
    let request = this.supabase
      .from('loans')
      .select(
        `
        id,
        status,
        started_on,
        principal_amount,
        total_amount,
        installment_count,
        frequency,
        previous_loan_id,
        created_at,
        payments (
          amount,
          status
        )
      `,
      )
      .eq('customer_id', clientId)
      .order('created_at', { ascending: false });

    if (abortSignal) {
      request = request.abortSignal(abortSignal);
    }

    const { data, error } = await request;

    if (error) {
      throw this.toAppError(error, 'No se pudo cargar el historial de préstamos del cliente.');
    }

    return (data ?? []).map((row) => {
      const totalAmount = Number(row.total_amount);
      const { paidAmount, remainingBalance } = calculateLoanPaymentSummary(
        totalAmount,
        (row.payments ?? []).map((payment) => ({
          amount: Number(payment.amount),
          status: payment.status,
        })),
      );

      return {
        id: row.id,
        status: row.status,
        startedOn: row.started_on,
        principal: Number(row.principal_amount),
        totalAmount,
        installmentCount: Number(row.installment_count),
        frequency: row.frequency,
        paidAmount,
        remainingAmount: remainingBalance,
        previousLoanId: row.previous_loan_id,
        createdAt: row.created_at,
      };
    });
  }

  // ==========================================================
  // CREATE
  // ==========================================================

  async create(input: CreateLoanInput): Promise<Loan> {
    const { data, error } = await this.supabase.rpc('admin_create_loan', {
      p_customer_id: input.clientId,
      p_principal: input.principal,
      p_interest_rate: input.interestRate,
      p_frequency: input.frequency,
      p_installment_count: input.installmentCount,
      p_started_on: input.startedOn,
      p_first_due_on: input.firstDueOn,
    });

    if (error) {
      throw this.createLoanError(error);
    }

    const row = data?.[0];

    if (!row) {
      throw new AppError('SUPABASE_RPC', 'La creación no devolvió el préstamo registrado.');
    }

    return this.toLoan(row);
  }

  // ==========================================================
  // UPDATE
  // ==========================================================

  async update(input: UpdateLoanInput): Promise<Loan> {
    const { data, error } = await this.supabase.rpc('admin_update_loan', {
      p_loan_id: input.loanId,
      p_principal: input.principal,
      p_interest_rate: input.interestRate,
      p_frequency: input.frequency,
      p_installment_count: input.installmentCount,
      p_started_on: input.startedOn,
      p_reason: input.reason,
    });

    if (error) {
      throw this.updateLoanError(error);
    }

    const row = data?.[0];

    if (!row) {
      throw new AppError('SUPABASE_RPC', 'La edición no devolvió el préstamo actualizado.');
    }

    return this.toLoan(row);
  }

  async registerPayment(input: RegisterLoanPaymentInput): Promise<RegisterLoanPaymentResult> {
    const { data, error } = await this.supabase.rpc('register_payment', {
      p_loan_id: input.loanId,
      p_amount: input.amount,
      p_payment_method: input.paymentMethod,
      p_paid_at: this.paidAt(input.paidOn),
      p_notes: input.notes.trim() || undefined,
      p_operation_id: input.operationId,
    });

    if (error) {
      throw this.registerPaymentError(error);
    }

    const row: RegisterPaymentRow | undefined = data?.[0];
    if (!row) {
      throw new AppError('SUPABASE_RPC', 'El registro no devolvió la confirmación del pago.');
    }

    return {
      paymentId: row.payment_id,
      allocatedAmount: Number(row.allocated_amount),
      remainingBalance: Number(row.remaining_balance),
      resultingLoanStatus: row.resulting_loan_status,
    };
  }

  async voidPayment(input: VoidLoanPaymentInput): Promise<VoidLoanPaymentResult> {
    const { data, error } = await this.supabase.rpc('void_payment', {
      p_payment_id: input.paymentId,
      p_reason: input.reason,
    });

    if (error) {
      throw this.toAppError(error, 'No se pudo anular el pago.');
    }

    const row: VoidPaymentRow | undefined = data?.[0];
    if (!row) {
      throw new AppError('SUPABASE_RPC', 'La anulación no devolvió una confirmación.');
    }

    return {
      paymentId: row.payment_id,
      loanId: row.loan_id,
      remainingBalance: Number(row.remaining_balance),
    };
  }

  async voidPaymentsBulk(input: BulkVoidLoanPaymentsInput): Promise<BulkVoidLoanPaymentsResult> {
    const { data, error } = await this.supabase.rpc('void_payments_bulk', {
      p_loan_id: input.loanId,
      p_payment_ids: input.paymentIds,
      p_reason: input.reason.trim(),
    });

    if (error) {
      throw this.bulkVoidPaymentsError(error);
    }

    const row: BulkVoidPaymentsRow | undefined = data?.[0];
    if (!row) {
      throw new AppError('SUPABASE_RPC', 'La anulación masiva no devolvió una confirmación.');
    }

    return {
      loanId: row.loan_id,
      voidedCount: Number(row.voided_count),
      voidedAmount: Number(row.voided_amount),
      remainingBalance: Number(row.remaining_balance),
    };
  }

  async getVoidLoanPreview(loanId: string): Promise<VoidLoanPreview> {
    const { data, error } = await this.supabase.rpc('admin_void_loan_preview', {
      p_loan_id: loanId,
    });

    if (error) {
      throw this.voidLoanError(error);
    }

    const row: VoidLoanPreviewRow | undefined = data?.[0];
    if (!row) {
      throw new AppError('SUPABASE_RPC', 'No se pudo calcular el efecto de la anulación.');
    }

    return {
      loanId: row.loan_id,
      reversedAmount: Number(row.reversed_amount),
      cashCollectorName: row.cash_collector_name ?? null,
      disbursedOn: row.disbursed_on ?? null,
      cashBusinessDate: row.cash_business_date ?? null,
      previousLoanId: row.previous_loan_id ?? null,
      // The database only sends an outstanding balance for renewals.
      previousLoanOutstanding: row.previous_loan_id ? Number(row.previous_loan_outstanding) : null,
      pendingRequestCount: Number(row.pending_request_count),
    };
  }

  async voidLoan(input: VoidLoanInput): Promise<VoidLoanResult> {
    const { data, error } = await this.supabase.rpc('admin_void_loan', {
      p_loan_id: input.loanId,
      p_reason: input.reason.trim(),
    });

    if (error) {
      throw this.voidLoanError(error);
    }

    const row: VoidLoanRow | undefined = data?.[0];
    if (!row) {
      throw new AppError('SUPABASE_RPC', 'La anulación no devolvió una confirmación.');
    }

    return {
      loanId: row.loan_id,
      reversedAmount: Number(row.reversed_amount),
      reopenedLoanId: row.reopened_loan_id ?? null,
      reopenedLoanStatus: row.reopened_loan_status ?? null,
      closedRequestCount: Number(row.closed_request_count),
    };
  }

  async renew(input: RenewLoanInput): Promise<RenewLoanResult> {
    const { data, error } = await this.supabase.rpc('renew_loan', {
      p_loan_id: input.loanId,
      p_principal: input.principal,
      p_interest_rate: input.interestRate,
      p_frequency: input.frequency,
      p_installment_count: input.installmentCount,
      p_started_on: input.startedOn,
    });

    if (error) {
      throw this.renewLoanError(error);
    }

    const row: RenewLoanRow | undefined = data?.[0];
    if (!row) {
      throw new AppError('SUPABASE_RPC', 'La renovación no devolvió el préstamo registrado.');
    }

    return {
      loanId: row.loan_id,
      clientId: row.customer_id,
      previousLoanId: row.previous_loan_id,
      totalAmount: Number(row.total_amount),
      disbursedAmount: Number(row.disbursed_amount),
      baseInstallmentAmount: Number(row.base_installment_amount),
      lastInstallmentAmount: Number(row.last_installment_amount),
      firstDueOn: row.first_due_on,
    };
  }

  // ==========================================================
  // MAPPERS
  // ==========================================================

  private toLoanListItem(row: LoanPageRow): LoanListItem {
    if (row.installment_amount === null || row.end_date === null) {
      throw new AppError('SUPABASE_RPC', 'El préstamo no tiene un cronograma de cuotas válido.');
    }

    return {
      id: row.id,
      clientId: row.customer_id,
      clientName: row.client_name,
      clientDni: row.client_dni,
      collectorId: row.collector_id,
      collectorName: row.collector_name,
      principal: Number(row.principal_amount),
      interestRate: Number(row.interest_rate_percent),
      totalAmount: Number(row.total_amount),
      installmentAmount: Number(row.installment_amount),
      installmentCount: Number(row.installment_count),
      frequency: row.frequency,
      balance: Number(row.balance),
      status: row.status,
      startedOn: row.started_on,
      endDate: row.end_date,
      createdAt: row.created_at,
    };
  }

  private toLoan(row: CreateLoanRow | UpdateLoanRow): Loan {
    return {
      id: row.id,
      clientId: row.customer_id,

      principal: Number(row.principal_amount),

      interestRate: Number(row.interest_rate_percent),

      totalAmount: Number(row.total_amount),

      disbursedAmount: Number(row.disbursed_amount),

      installmentCount: Number(row.installment_count),

      frequency: row.frequency,

      startedOn: row.started_on,
      firstDueOn: row.first_due_on,

      status: row.status,

      createdAt: row.created_at,
    };
  }

  // ==========================================================
  // ERRORS
  // ==========================================================

  private installmentStatus(
    status: string,
    paidAmount: number,
    outstandingAmount: number,
  ): LoanInstallmentStatus {
    if (paidAmount > 0 && outstandingAmount > 0) {
      return 'partial';
    }

    if (status === 'pending' || status === 'overdue' || status === 'paid') {
      return status;
    }

    throw new AppError('SUPABASE_RPC', 'El cronograma de pagos contiene un estado desconocido.');
  }

  private createLoanError(error: unknown): AppError {
    const message = this.errorMessage(error);

    if (message.includes('Customer already has an active loan')) {
      return new AppError('VALIDATION', 'El cliente ya tiene un préstamo activo.', error);
    }

    if (message.includes('Cannot create a loan for an inactive customer')) {
      return new AppError(
        'VALIDATION',
        'No se puede crear un préstamo para un cliente inactivo.',
        error,
      );
    }

    if (message.includes('Only administrators may create loans')) {
      return new AppError(
        'AUTH_UNAUTHORIZED',
        'Solo un administrador puede crear préstamos.',
        error,
      );
    }

    return this.toAppError(error, 'No se pudo crear el préstamo.');
  }

  private updateLoanError(error: unknown): AppError {
    const message = this.errorMessage(error);

    if (message.includes('Only active loans may be updated')) {
      return new AppError('VALIDATION', 'Solo se pueden editar préstamos activos.', error);
    }

    if (message.includes('Loans with posted payments cannot be updated')) {
      return new AppError(
        'VALIDATION',
        'No se puede editar el préstamo mientras tenga pagos vigentes.',
        error,
      );
    }

    if (message.includes('Principal cannot change after its cash closure exists')) {
      return new AppError(
        'VALIDATION',
        'No se puede cambiar el capital porque el desembolso ya forma parte de un cierre de caja.',
        error,
      );
    }

    if (
      message.includes('Loan active schedule is inconsistent') ||
      message.includes('Loan disbursement cash movement is inconsistent')
    ) {
      return new AppError(
        'VALIDATION',
        'No se puede editar el préstamo porque sus datos financieros son inconsistentes.',
        error,
      );
    }

    if (message.includes('Only administrators or supervisors may update loans')) {
      return new AppError(
        'AUTH_UNAUTHORIZED',
        'Solo un administrador o supervisor puede editar préstamos.',
        error,
      );
    }

    return this.toAppError(error, 'No se pudo editar el préstamo.');
  }

  /** A past business date is sent at noon in Lima; today is left to the server clock. */
  private paidAt(paidOn: string | undefined): string | undefined {
    return paidOn && paidOn !== currentLimaDate()
      ? parseDateValue(paidOn).toISOString()
      : undefined;
  }

  private registerPaymentError(error: unknown): AppError {
    const message = this.errorMessage(error);

    if (message.includes('Payment date cannot be in the future')) {
      return new AppError('VALIDATION', 'La fecha del pago no puede ser posterior a hoy.', error);
    }

    if (message.includes('Payment date cannot be before the loan start date')) {
      return new AppError(
        'VALIDATION',
        'La fecha del pago no puede ser anterior al inicio del préstamo.',
        error,
      );
    }

    if (message.includes('Payment exceeds outstanding loan balance')) {
      return new AppError('VALIDATION', 'El monto no puede superar el saldo pendiente.', error);
    }

    if (message.includes('Payments can only be registered on active loans')) {
      return new AppError(
        'VALIDATION',
        'Solo se pueden registrar pagos en préstamos activos.',
        error,
      );
    }

    if (message.includes('Loan has no outstanding balance')) {
      return new AppError('VALIDATION', 'El préstamo no tiene saldo pendiente.', error);
    }

    // The same attempt was already registered with other data (or concurrently on another loan).
    if (
      message.includes('Operation id was already used for a different payment') ||
      (this.errorCode(error) === '23505' && message.includes('payments_operation_id_unique_idx'))
    ) {
      return new AppError(
        'VALIDATION',
        'Este pago ya se registró con otros datos. Cerrá la ventana y revisá los pagos del préstamo antes de registrar otro.',
        error,
      );
    }

    if (
      message.includes('Payment amount must be greater than zero') ||
      message.includes('Payment amount may contain at most two decimals')
    ) {
      return new AppError('VALIDATION', 'Ingresa un monto válido con máximo dos decimales.', error);
    }

    if (message.includes('Insufficient privileges')) {
      return new AppError(
        'AUTH_UNAUTHORIZED',
        'No tenés permisos para registrar este pago.',
        error,
      );
    }

    return this.toAppError(error, 'No se pudo registrar el pago.');
  }

  private renewLoanError(error: unknown): AppError {
    const message = this.errorMessage(error);

    if (message.includes('Blacklisted customers cannot renew their loan')) {
      return new AppError(
        'VALIDATION',
        'El cliente es moroso (más de 5 días de atraso) y no puede renovar su préstamo.',
        error,
      );
    }

    if (message.includes('Only active or fully paid loans can be renewed')) {
      return new AppError(
        'VALIDATION',
        'Solo se pueden renovar préstamos activos o totalmente pagados.',
        error,
      );
    }

    if (
      message.includes('Principal must be at least the outstanding balance of the previous loan')
    ) {
      return new AppError(
        'VALIDATION',
        'El nuevo capital debe ser al menos igual al saldo pendiente del préstamo anterior.',
        error,
      );
    }

    if (message.includes('Cannot renew a loan for an inactive customer')) {
      return new AppError(
        'VALIDATION',
        'No se puede renovar el préstamo de un cliente inactivo.',
        error,
      );
    }

    if (
      message.includes('Collector cannot renew loans for another portfolio') ||
      message.includes('Insufficient privileges')
    ) {
      return new AppError(
        'AUTH_UNAUTHORIZED',
        'No tenés permisos para renovar este préstamo.',
        error,
      );
    }

    if (message.includes('Loan not found') || message.includes('Customer not found')) {
      return new AppError('VALIDATION', 'No se encontró el préstamo o el cliente.', error);
    }

    if (
      message.includes('Principal must be greater than zero') ||
      message.includes('Principal may contain at most two decimals') ||
      message.includes('Interest rate cannot be negative') ||
      message.includes('Interest rate may contain at most four decimals') ||
      message.includes('Invalid installment count') ||
      message.includes('Loan start date is required') ||
      message.includes('Installment amounts must be greater than zero')
    ) {
      return new AppError('VALIDATION', 'Revisá los datos ingresados para la renovación.', error);
    }

    return this.toAppError(error, 'No se pudo renovar el préstamo.');
  }

  private bulkVoidPaymentsError(error: unknown): AppError {
    const message = this.errorMessage(error);

    if (message.includes('All selected payments must belong to the loan and be posted')) {
      return new AppError(
        'VALIDATION',
        'Todos los pagos seleccionados deben estar vigentes y pertenecer al préstamo.',
        error,
      );
    }

    if (message.includes('Duplicate payment selection is not allowed')) {
      return new AppError('VALIDATION', 'La selección contiene pagos duplicados.', error);
    }

    if (message.includes('At least one payment must be selected')) {
      return new AppError('VALIDATION', 'Seleccioná al menos un pago vigente.', error);
    }

    if (message.includes('A maximum of 100 payments may be voided at once')) {
      return new AppError('VALIDATION', 'Podés anular hasta 100 pagos por operación.', error);
    }

    return this.toAppError(error, 'No se pudieron anular los pagos seleccionados.');
  }

  private voidLoanError(error: unknown): AppError {
    const message = this.errorMessage(error);

    if (message.includes('Loans with posted payments cannot be voided')) {
      return new AppError(
        'VALIDATION',
        'El préstamo tiene pagos vigentes. Anulá primero los pagos y después el préstamo.',
        error,
      );
    }

    if (message.includes('Only active loans may be voided')) {
      return new AppError('VALIDATION', 'Solo se puede anular un préstamo activo.', error);
    }

    if (message.includes('The loan renewed by this loan cannot be reopened')) {
      return new AppError(
        'VALIDATION',
        'No se puede reactivar el préstamo que esta renovación reemplazó. Revisá el historial del cliente.',
        error,
      );
    }

    if (
      message.includes('Loan disbursement has already been reversed') ||
      message.includes('cash movement is inconsistent')
    ) {
      return new AppError(
        'VALIDATION',
        'El desembolso de este préstamo no coincide con la caja. Revisalo antes de anularlo.',
        error,
      );
    }

    if (message.includes('Void reason must contain between 5 and 1000 characters')) {
      return new AppError('VALIDATION', 'El motivo debe tener entre 5 y 1000 caracteres.', error);
    }

    if (message.includes('Loan not found')) {
      return new AppError('VALIDATION', 'No se encontró el préstamo.', error);
    }

    return this.toAppError(error, 'No se pudo anular el préstamo.');
  }

  private toAppError(error: unknown, fallbackMessage: string): AppError {
    const code = this.errorCode(error);

    if (code === '42501') {
      return new AppError(
        'AUTH_UNAUTHORIZED',
        'No tenés permisos para realizar esta acción.',
        error,
      );
    }

    if (
      this.errorMessage(error).includes(
        'Cannot register cash movements once the cash closure has been validated',
      )
    ) {
      return new AppError(
        'VALIDATION',
        'El cierre de caja de ese día ya fue validado y no admite más movimientos.',
        error,
      );
    }

    if (code === '22023' || code === '23505') {
      return new AppError('VALIDATION', this.errorMessage(error) || fallbackMessage, error);
    }

    return new AppError('SUPABASE_RPC', fallbackMessage, error);
  }

  private errorCode(error: unknown): string {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      typeof error.code === 'string'
    ) {
      return error.code;
    }

    return '';
  }

  private errorMessage(error: unknown): string {
    if (
      typeof error === 'object' &&
      error !== null &&
      'message' in error &&
      typeof error.message === 'string'
    ) {
      return error.message;
    }

    return '';
  }
}
