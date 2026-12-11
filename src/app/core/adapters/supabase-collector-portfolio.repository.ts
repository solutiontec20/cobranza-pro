import { inject, Service } from '@angular/core';
import { SupabaseClient } from '@supabase/supabase-js';
import { AppError } from '../errors/app-error';
import {
  CollectorPortfolioEntry,
  CreateCollectorClientInput,
  CreateCollectorClientResult,
  CreateCollectorLoanInput,
  CreateCollectorLoanResult,
} from '../models/collector-portfolio.model';
import { CollectorPortfolioRepository } from '../repositories/collector-portfolio.repository';
import { Database } from '../supabase/database.types';
import { SUPABASE } from '../supabase/supabase-client';
import { customerDataErrorMessage } from './customer-data-errors';

type PortfolioRow = Database['public']['Functions']['collector_list_portfolio']['Returns'][number];
type CreateClientRow =
  Database['public']['Functions']['collector_create_customer_loan']['Returns'][number];
type CreateLoanRow = Database['public']['Functions']['collector_create_loan']['Returns'][number];

@Service({ autoProvided: false })
export class SupabaseCollectorPortfolioRepository implements CollectorPortfolioRepository {
  private readonly supabase = inject(SUPABASE) as SupabaseClient<Database>;

  async listPortfolio(businessDate: string): Promise<CollectorPortfolioEntry[]> {
    const { data, error } = await this.supabase.rpc('collector_list_portfolio', {
      p_business_date: businessDate,
    });

    if (error) {
      throw this.toAppError(error, 'No se pudo cargar tu cartera de clientes.');
    }

    return (data ?? []).map((row) => this.toEntry(row));
  }

  async createClient(input: CreateCollectorClientInput): Promise<CreateCollectorClientResult> {
    const { data, error } = await this.supabase.rpc('collector_create_customer_loan', {
      p_document_number: input.dni.trim(),
      p_full_name: input.fullName.trim(),
      p_phone: input.phone.trim(),
      p_address: input.address.trim(),
      p_notes: input.notes.trim(),
      p_principal: input.principal,
      p_interest_rate: input.interestRate,
      p_frequency: input.frequency,
      p_installment_count: input.installmentCount,
      p_started_on: input.startedOn,
      p_duplicate_reason: input.duplicateReason?.trim() || undefined,
    });

    if (error) {
      throw this.createClientError(error);
    }

    const row: CreateClientRow | undefined = data?.[0];
    if (!row) {
      throw new AppError('SUPABASE_RPC', 'La creación no devolvió el cliente registrado.');
    }

    return {
      customerId: row.customer_id,
      loanId: row.loan_id,
      totalAmount: Number(row.total_amount),
      baseInstallmentAmount: Number(row.base_installment_amount),
      lastInstallmentAmount: Number(row.last_installment_amount),
      firstDueOn: row.first_due_on,
    };
  }

  async findLatestLoanId(customerId: string): Promise<string | null> {
    // A voided loan is not the client's loan: skipping it keeps "Crear préstamo" and renewal
    // available on the client page.
    const { data, error } = await this.supabase
      .from('loans')
      .select('id')
      .eq('customer_id', customerId)
      .neq('status', 'voided')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      throw this.toAppError(error, 'No se pudo cargar el préstamo del cliente.');
    }

    return data?.id ?? null;
  }

  async createLoan(input: CreateCollectorLoanInput): Promise<CreateCollectorLoanResult> {
    const { data, error } = await this.supabase.rpc('collector_create_loan', {
      p_customer_id: input.customerId,
      p_principal: input.principal,
      p_interest_rate: input.interestRate,
      p_frequency: input.frequency,
      p_installment_count: input.installmentCount,
      p_started_on: input.startedOn,
    });

    if (error) {
      throw this.createLoanError(error);
    }

    const row: CreateLoanRow | undefined = data?.[0];
    if (!row) {
      throw new AppError('SUPABASE_RPC', 'La creación no devolvió el préstamo registrado.');
    }

    return {
      loanId: row.loan_id,
      customerId: row.customer_id,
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

  private toEntry(row: PortfolioRow): CollectorPortfolioEntry {
    // The RPC left-joins the active loan, so these columns come back as SQL NULL when the
    // customer has no active loan right now. The generated types don't express that nullability
    // for table-returning RPCs, so we read them defensively at runtime.
    const loanId = row.loan_id as string | null;
    const isLoanActive = loanId !== null;

    return {
      customerId: row.customer_id,
      dni: row.document_number,
      fullName: row.full_name,
      phone: row.phone ?? '',
      address: row.address ?? '',
      notes: row.notes ?? '',

      loanId,
      principal: Number(row.principal_amount ?? 0),
      interestRate: Number(row.interest_rate_percent ?? 0),
      totalAmount: Number(row.total_amount ?? 0),
      installmentCount: Number(row.installment_count ?? 0),
      frequency: isLoanActive ? row.frequency : null,
      startedOn: (row.started_on as string | null) ?? null,
      firstDueOn: (row.first_due_on as string | null) ?? null,
      isLoanActive,

      remainingBalance: Number(row.remaining_balance ?? 0),
      installmentAmount: Number(row.installment_amount ?? 0),
      todayScheduledAmount: Number(row.today_scheduled_amount ?? 0),
      todayOutstandingAmount: Number(row.today_outstanding_amount ?? 0),
      todayCollectedAmount: Number(row.today_collected_amount ?? 0),
      overdueDays: Number(row.overdue_days ?? 0),
    };
  }

  // ==========================================================
  // ERRORS
  // ==========================================================

  private createClientError(error: unknown): AppError {
    const message = this.errorMessage(error);

    if (message.includes('Only active collectors may create customers and loans')) {
      return new AppError(
        'AUTH_UNAUTHORIZED',
        'Solo un cobrador activo puede registrar clientes.',
        error,
      );
    }

    const customerDataMessage = customerDataErrorMessage(message);
    if (customerDataMessage) {
      return new AppError('VALIDATION', customerDataMessage, error);
    }

    if (message.includes('Invalid customer name')) {
      return new AppError('VALIDATION', 'Ingresá un nombre válido.', error);
    }

    if (message.includes('Customer address is required')) {
      return new AppError('VALIDATION', 'La dirección es obligatoria.', error);
    }

    if (message.includes('Customer notes may contain at most 500 characters')) {
      return new AppError(
        'VALIDATION',
        'Las observaciones no pueden superar 500 caracteres.',
        error,
      );
    }

    if (message.includes('Principal must be greater than zero')) {
      return new AppError('VALIDATION', 'El capital debe ser mayor que cero.', error);
    }

    if (message.includes('Principal may contain at most two decimals')) {
      return new AppError('VALIDATION', 'El capital puede tener máximo dos decimales.', error);
    }

    if (message.includes('Interest rate cannot be negative')) {
      return new AppError('VALIDATION', 'La tasa de interés no puede ser negativa.', error);
    }

    if (message.includes('Interest rate may contain at most four decimals')) {
      return new AppError('VALIDATION', 'La tasa de interés tiene demasiados decimales.', error);
    }

    if (message.includes('Loan frequency is required')) {
      return new AppError('VALIDATION', 'Seleccioná la frecuencia del préstamo.', error);
    }

    if (message.includes('Invalid installment count')) {
      return new AppError('VALIDATION', 'La cantidad de cuotas no es válida.', error);
    }

    if (message.includes('Loan start date is required')) {
      return new AppError('VALIDATION', 'Seleccioná la fecha de inicio.', error);
    }

    if (message.includes('Installment amounts must be greater than zero')) {
      return new AppError('VALIDATION', 'La cantidad de cuotas genera importes inválidos.', error);
    }

    if (this.errorCode(error) === '23505') {
      return new AppError('VALIDATION', 'Ya existe un cliente con ese DNI.', error);
    }

    return this.toAppError(error, 'No se pudo registrar el cliente.');
  }

  private createLoanError(error: unknown): AppError {
    const message = this.errorMessage(error);

    if (message.includes('Only active collectors may create loans for their customers')) {
      return new AppError(
        'AUTH_UNAUTHORIZED',
        'Solo un cobrador activo puede crear préstamos.',
        error,
      );
    }

    if (message.includes('Collector cannot create loans for another portfolio')) {
      return new AppError(
        'AUTH_UNAUTHORIZED',
        'No podés crear un préstamo para un cliente que no es tuyo.',
        error,
      );
    }

    if (message.includes('Customer not found')) {
      return new AppError('VALIDATION', 'No se encontró el cliente.', error);
    }

    if (message.includes('Cannot create a loan for an inactive customer')) {
      return new AppError(
        'VALIDATION',
        'No se puede crear un préstamo para un cliente inactivo.',
        error,
      );
    }

    if (message.includes('Customer already has an active loan')) {
      return new AppError('VALIDATION', 'El cliente ya tiene un préstamo activo.', error);
    }

    if (
      message.includes('Principal must be greater than zero') ||
      message.includes('Principal may contain at most two decimals') ||
      message.includes('Interest rate cannot be negative') ||
      message.includes('Interest rate may contain at most four decimals') ||
      message.includes('Loan frequency is required') ||
      message.includes('Invalid installment count') ||
      message.includes('Loan start date is required') ||
      message.includes('Installment amounts must be greater than zero')
    ) {
      return new AppError('VALIDATION', 'Revisá los datos ingresados para el préstamo.', error);
    }

    return this.toAppError(error, 'No se pudo crear el préstamo.');
  }

  private toAppError(error: unknown, fallbackMessage: string): AppError {
    const code = this.errorCode(error);

    if (code === '42501') {
      return new AppError('AUTH_UNAUTHORIZED', 'No tenés permisos para realizar esta acción.', error);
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
