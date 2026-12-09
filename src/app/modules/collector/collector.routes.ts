import { Routes } from '@angular/router';
import { SupabaseCashClosureRepository } from '../../core/adapters/supabase-cash-closure.repository';
import { SupabaseCollectorPortfolioRepository } from '../../core/adapters/supabase-collector-portfolio.repository';
import { SupabaseLoanRepository } from '../../core/adapters/supabase-loan.repository';
import { SupabasePossibleDuplicateRepository } from '../../core/adapters/supabase-possible-duplicate.repository';
import { CASH_CLOSURE_REPOSITORY } from '../../core/repositories/cash-closure.repository';
import { COLLECTOR_PORTFOLIO_REPOSITORY } from '../../core/repositories/collector-portfolio.repository';
import { LOAN_REPOSITORY } from '../../core/repositories/loan.repository';
import { POSSIBLE_DUPLICATE_REPOSITORY } from '../../core/repositories/possible-duplicate.repository';
import { CollectorCashClosureStore } from './cash-closure/collector-cash-closure.store';
import { CollectorLoanStore } from './client-detail/collector-loan.store';
import { CollectionDashboardStore } from './collection-dashboard.store';

export const COLLECTOR_ROUTES: Routes = [
  {
    path: '',
    providers: [
      CollectionDashboardStore,
      { provide: COLLECTOR_PORTFOLIO_REPOSITORY, useClass: SupabaseCollectorPortfolioRepository },
      CollectorLoanStore,
      { provide: LOAN_REPOSITORY, useClass: SupabaseLoanRepository },
      CollectorCashClosureStore,
      { provide: CASH_CLOSURE_REPOSITORY, useClass: SupabaseCashClosureRepository },
    ],
    children: [
      {
        path: '',
        loadComponent: () => import('./dashboard/dashboard'),
        title: 'Cobranza de hoy | Progreso',
      },
      {
        path: 'clientes',
        loadComponent: () => import('./clients/clients'),
        title: 'Mis Clientes | Progreso',
        providers: [
          { provide: POSSIBLE_DUPLICATE_REPOSITORY, useClass: SupabasePossibleDuplicateRepository },
        ],
      },
      {
        path: 'cliente/:id',
        loadComponent: () => import('./client-detail/client-detail'),
        title: 'Detalle de Cliente | Progreso',
      },
      {
        path: 'cliente/:id/prestamo/:loanId',
        loadComponent: () => import('./client-detail/client-detail'),
        title: 'Préstamo anterior | Progreso',
      },
      {
        path: 'cierre-caja',
        loadComponent: () => import('./cash-closure/cash-closure'),
        title: 'Cierre de caja | Progreso',
      },
      {
        path: ':id',
        loadComponent: () => import('./client-detail/client-detail'),
        title: 'Detalle de Cliente | Progreso',
      },
    ],
  },
];
