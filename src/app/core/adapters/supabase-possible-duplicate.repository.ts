import { inject, Service } from '@angular/core';
import { SupabaseClient } from '@supabase/supabase-js';
import { AppError } from '../errors/app-error';
import {
  PossibleDuplicateCustomer,
  PossibleDuplicatePair,
  PossibleDuplicateQuery,
} from '../models/possible-duplicate.model';
import { PossibleDuplicateRepository } from '../repositories/possible-duplicate.repository';
import { Database } from '../supabase/database.types';
import { SUPABASE } from '../supabase/supabase-client';

type MatchRow =
  Database['public']['Functions']['find_possible_duplicate_customers']['Returns'][number];
type PairRow =
  Database['public']['Functions']['admin_list_possible_duplicate_customers']['Returns'][number];

@Service({ autoProvided: false })
export class SupabasePossibleDuplicateRepository implements PossibleDuplicateRepository {
  private readonly supabase = inject(SUPABASE) as SupabaseClient<Database>;

  async find(
    query: PossibleDuplicateQuery,
    abortSignal?: AbortSignal,
  ): Promise<PossibleDuplicateCustomer[]> {
    let request = this.supabase.rpc('find_possible_duplicate_customers', {
      p_document_number: query.dni.trim() || undefined,
      p_full_name: query.fullName.trim() || undefined,
      p_phone: query.phone.trim() || undefined,
    });

    if (abortSignal) {
      request = request.abortSignal(abortSignal);
    }

    const { data, error } = await request;

    if (error) {
      throw this.toAppError(error, 'No se pudieron buscar clientes parecidos.');
    }

    return (data ?? []).map((row) => this.toMatch(row));
  }

  async listPairs(abortSignal?: AbortSignal): Promise<PossibleDuplicatePair[]> {
    let request = this.supabase.rpc('admin_list_possible_duplicate_customers');

    if (abortSignal) {
      request = request.abortSignal(abortSignal);
    }

    const { data, error } = await request;

    if (error) {
      throw this.toAppError(error, 'No se pudo cargar el reporte de posibles duplicados.');
    }

    return (data ?? []).map((row) => this.toPair(row));
  }

  private toMatch(row: MatchRow): PossibleDuplicateCustomer {
    return {
      customerId: row.customer_id,
      dni: row.document_number,
      fullName: row.full_name,
      phone: row.phone ?? '',
      collectorName: row.collector_name,
      active: row.active,
      hasActiveLoan: row.has_active_loan,
      sameDocument: row.same_document,
      sameName: row.same_name,
      samePhone: row.same_phone,
      similarDocument: row.similar_document,
    };
  }

  private toPair(row: PairRow): PossibleDuplicatePair {
    return {
      customer: {
        customerId: row.customer_id,
        dni: row.document_number,
        fullName: row.full_name,
        phone: row.phone ?? '',
        collectorName: row.collector_name,
        active: row.active,
        hasActiveLoan: row.has_active_loan,
        createdAt: row.created_at,
      },
      match: {
        customerId: row.match_customer_id,
        dni: row.match_document_number,
        fullName: row.match_full_name,
        phone: row.match_phone ?? '',
        collectorName: row.match_collector_name,
        active: row.match_active,
        hasActiveLoan: row.match_has_active_loan,
        createdAt: row.match_created_at,
      },
      confirmationReason: row.confirmation_reason,
      sameName: row.same_name,
      samePhone: row.same_phone,
      similarDocument: row.similar_document,
    };
  }

  private toAppError(error: unknown, fallbackMessage: string): AppError {
    const code =
      typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;

    if (code === '42501') {
      return new AppError('AUTH_UNAUTHORIZED', 'No tenés permisos para ver estos datos.', error);
    }

    return new AppError('SUPABASE_RPC', fallbackMessage, error);
  }
}
