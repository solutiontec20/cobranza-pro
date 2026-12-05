import { TestBed } from '@angular/core/testing';
import { SUPABASE } from '../supabase/supabase-client';
import { SupabaseAdminDashboardRepository } from './supabase-admin-dashboard.repository';

function summaryRow(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    capital_prestado: 1500,
    total_esperado: 1800,
    total_cobrado: 420,
    saldo_pendiente: 1380,
    total_clientes: 14,
    prestamos_pagados: 4,
    cobradores: 5,
    risk_green: 6,
    risk_yellow: 3,
    risk_orange: 2,
    risk_red: 1,
    ...overrides,
  };
}

function performanceRow(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    collector_id: 'collector-1',
    collector_name: 'DB Collector A',
    collector_dni: '91000003',
    clients_count: 8,
    expected_today: 120,
    collected_today: 85,
    pending_today: 35,
    delayed_count: 3,
    ...overrides,
  };
}

describe('SupabaseAdminDashboardRepository', () => {
  const rpc = vi.fn();
  let repository: SupabaseAdminDashboardRepository;

  beforeEach(() => {
    vi.clearAllMocks();
    TestBed.configureTestingModule({
      providers: [SupabaseAdminDashboardRepository, { provide: SUPABASE, useValue: { rpc } }],
    });
    repository = TestBed.inject(SupabaseAdminDashboardRepository);
  });

  it('maps the summary RPC row, deriving morosidad from the red bucket and bucket percentages', async () => {
    rpc.mockResolvedValueOnce({ data: [summaryRow()], error: null });

    const summary = await repository.getSummary();

    expect(rpc).toHaveBeenCalledWith('admin_dashboard_summary');
    // 12 clients with an active loan: 6, 3, 2 and 1 of 12, rounded to whole percents.
    expect(summary).toEqual({
      capitalPrestado: 1500,
      totalEsperado: 1800,
      totalCobrado: 420,
      saldoPendiente: 1380,
      totalClientes: 14,
      prestamosPagados: 4,
      cobradores: 5,
      morosidad: 1,
      riskDistribution: {
        green: { count: 6, percent: 50 },
        yellow: { count: 3, percent: 25 },
        orange: { count: 2, percent: 17 },
        red: { count: 1, percent: 8 },
      },
    });
  });

  it('throws when the summary RPC returns no row', async () => {
    rpc.mockResolvedValueOnce({ data: [], error: null });

    await expect(repository.getSummary()).rejects.toMatchObject({ code: 'SUPABASE_RPC' });
  });

  it('maps collector performance rows', async () => {
    rpc.mockResolvedValueOnce({ data: [performanceRow()], error: null });

    const performance = await repository.listCollectorPerformance();

    expect(rpc).toHaveBeenCalledWith('admin_dashboard_collector_performance');
    expect(performance).toEqual([
      {
        id: 'collector-1',
        name: 'DB Collector A',
        dni: '91000003',
        clientsCount: 8,
        expectedToday: 120,
        collectedToday: 85,
        pendingToday: 35,
        delayedCount: 3,
      },
    ]);
  });

  it('translates dashboard authorization errors into a user-facing AppError', async () => {
    rpc.mockResolvedValueOnce({
      data: null,
      error: {
        code: '42501',
        message: 'Only administrators or supervisors may view the dashboard',
      },
    });

    await expect(repository.getSummary()).rejects.toMatchObject({ code: 'AUTH_UNAUTHORIZED' });
  });
});
