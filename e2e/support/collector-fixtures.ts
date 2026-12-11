import { Page, Route } from '@playwright/test';
import { SmokeProfile } from './responsive-smoke';

/**
 * Collector data shaped like a real portfolio: long Peruvian names, five-digit balances, a voided
 * payment and a full cash day. Empty stubs hide layout bugs that only long content triggers.
 */
export const collectorProfile: SmokeProfile = {
  id: 'collector-realistic-e2e',
  dni: '45678912',
  fullName: 'Marco Antonio Villanueva Quispe',
  role: 'collector',
  active: true,
  mustChangePin: false,
};

export const LONG_NAME_CUSTOMER_ID = 'customer-long-name';

const LONG_NAME_LOAN_ID = 'loan-long-name';
const collector = { id: collectorProfile.id, full_name: collectorProfile.fullName };

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());

function addDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const at = (isoDate: string, time: string) => `${isoDate}T${time}-05:00`;

interface StubCustomer {
  id: string;
  dni: string;
  name: string;
  address: string;
  loanId: string | null;
  installment: number;
  remaining: number;
  overdueDays: number;
  dueToday: number;
  collectedToday: number;
}

const customers: StubCustomer[] = [
  {
    id: LONG_NAME_CUSTOMER_ID,
    dni: '41234567',
    name: 'María de los Ángeles Huamán Villanueva de la Cruz',
    address: 'Mz. B Lt. 12 Urb. Las Garzas, Av. José Carlos Mariátegui 1450, frente al mercado',
    loanId: LONG_NAME_LOAN_ID,
    installment: 625,
    remaining: 12824.5,
    overdueDays: 303,
    dueToday: 625,
    collectedToday: 0,
  },
  {
    id: 'customer-big-balance',
    dni: '71234890',
    name: 'Juan Carlos Espinoza Rodríguez',
    address: 'Av. Perú 2345, cruce con Jr. Unión',
    loanId: 'loan-big-balance',
    installment: 500,
    remaining: 11500,
    overdueDays: 12,
    dueToday: 500,
    collectedToday: 0,
  },
  {
    id: 'customer-paid-today',
    dni: '70123456',
    name: 'Joao Cruz Niño Ladrón de Guevara',
    address: 'Calle Los Pinos 345, Int. 2B, Urb. San Andrés 5ta Etapa',
    loanId: 'loan-paid-today',
    installment: 75,
    remaining: 845.5,
    overdueDays: 4,
    dueToday: 75,
    collectedToday: 75,
  },
  {
    id: 'customer-current',
    dni: '73456789',
    name: 'Rosa Elvira Aquino Hernández',
    address: 'Mz. K Lt. 7 A.H. Alto Trujillo, Barrio 4B',
    loanId: 'loan-current',
    installment: 15,
    remaining: 183.5,
    overdueDays: 0,
    dueToday: 15,
    collectedToday: 0,
  },
  {
    id: 'customer-without-loan',
    dni: '76543210',
    name: 'Esperanza Abanto Hurvina',
    address: 'Caserío El Milagro s/n, a 2 cuadras de la posta',
    loanId: null,
    installment: 0,
    remaining: 0,
    overdueDays: 0,
    dueToday: 0,
    collectedToday: 0,
  },
  {
    id: 'customer-short-name',
    dni: '72345678',
    name: 'Ana Ruiz',
    address: 'Pje. Sol 4',
    loanId: 'loan-short-name',
    installment: 15,
    remaining: 330,
    overdueDays: 0,
    dueToday: 15,
    collectedToday: 0,
  },
];

const portfolio = customers.map((customer) => ({
  customer_id: customer.id,
  document_number: customer.dni,
  full_name: customer.name,
  phone: '987654321',
  address: customer.address,
  notes: null,
  loan_id: customer.loanId,
  principal_amount: customer.loanId ? 12500 : null,
  interest_rate_percent: customer.loanId ? 20 : null,
  total_amount: customer.loanId ? 15000 : null,
  installment_count: customer.loanId ? 24 : null,
  frequency: customer.loanId ? 'daily' : null,
  started_on: customer.loanId ? addDays(today, -30) : null,
  first_due_on: customer.loanId ? addDays(today, -29) : null,
  loan_status: customer.loanId ? 'active' : null,
  remaining_balance: customer.remaining,
  installment_amount: customer.installment,
  today_scheduled_amount: customer.dueToday,
  today_outstanding_amount: customer.dueToday - customer.collectedToday,
  today_collected_amount: customer.collectedToday,
  overdue_days: customer.overdueDays,
}));

const longNameCustomer = customers[0];
const startedOn = addDays(today, -308);

const loanDetail = {
  id: LONG_NAME_LOAN_ID,
  customer_id: longNameCustomer.id,
  principal_amount: 12500,
  interest_rate_percent: 20,
  total_amount: 15000,
  installment_count: 24,
  frequency: 'daily',
  started_on: startedOn,
  status: 'active',
  created_at: at(startedOn, '10:00:00'),
  customer: {
    id: longNameCustomer.id,
    document_number: longNameCustomer.dni,
    full_name: longNameCustomer.name,
    phone: '987654321',
    address: longNameCustomer.address,
    notes: 'Cobrar después de las 5 p. m.; si no está, dejar aviso con su hija en la tienda.',
    collector_id: collector.id,
    collector,
  },
};

const installments = Array.from({ length: 24 }, (_, index) => {
  const paid = index < 3 ? 625 : index === 3 ? 300.5 : 0;
  return {
    id: `${LONG_NAME_LOAN_ID}-installment-${index + 1}`,
    loan_id: LONG_NAME_LOAN_ID,
    installment_number: index + 1,
    due_date: addDays(startedOn, index + 1),
    scheduled_amount: 625,
    paid_amount: paid,
    outstanding_amount: 625 - paid,
    status: paid === 625 ? 'paid' : 'overdue',
    overdue_days: paid === 625 ? 0 : 300 - index,
  };
});

const payment = (id: string, amount: number, method: string, day: number, voidReason?: string) => ({
  id,
  amount,
  payment_method: method,
  paid_at: at(addDays(startedOn, day), '16:20:00'),
  business_date: addDays(startedOn, day),
  status: voidReason ? 'voided' : 'posted',
  notes: null,
  collector_id: collector.id,
  void_reason: voidReason ?? null,
  collector,
});

const payments = [
  payment('payment-5', 625, 'cash', 6, 'Pago registrado por duplicado en la ruta de la tarde.'),
  payment('payment-4', 300.5, 'yape', 5),
  payment('payment-3', 625, 'transfer', 3),
  payment('payment-2', 625, 'plin', 2),
  payment('payment-1', 625, 'cash', 1),
];

const loanHistory = [
  {
    id: LONG_NAME_LOAN_ID,
    status: 'active',
    started_on: startedOn,
    principal_amount: 12500,
    total_amount: 15000,
    installment_count: 24,
    frequency: 'daily',
    previous_loan_id: null,
    created_at: at(startedOn, '10:00:00'),
    payments: payments.map(({ amount, status }) => ({ amount, status })),
  },
];

const correctionRequest = (id: string, requestType: string, status: string, note: string) => ({
  id,
  request_type: requestType,
  status,
  loan_id: LONG_NAME_LOAN_ID,
  payment_id: requestType === 'void_payment' ? 'payment-5' : null,
  requested_by: collector.id,
  reason: 'El cliente pagó con Yape pero se registró en efectivo por error durante la ruta.',
  proposed_changes: {},
  handled_by: 'admin-e2e',
  handled_at: at(today, '09:10:00'),
  resolution_note: note,
  created_at: at(addDays(today, -1), '19:40:00'),
  customer_id: longNameCustomer.id,
  customer_name: longNameCustomer.name,
  customer_document: longNameCustomer.dni,
  collector_id: collector.id,
  collector_name: collector.full_name,
  loan_status: 'active',
  loan_frequency: 'daily',
  loan_started_on: startedOn,
  loan_principal: 12500,
  loan_interest_rate: 20,
  loan_installment_count: 24,
  loan_total: 15000,
  payment_amount: requestType === 'void_payment' ? 625 : null,
  payment_date: requestType === 'void_payment' ? addDays(startedOn, 6) : null,
  payment_status: requestType === 'void_payment' ? 'voided' : null,
  payment_method: requestType === 'void_payment' ? 'cash' : null,
  read_at: null,
});

const correctionRequests = [
  correctionRequest('request-1', 'void_payment', 'resolved', 'Anulado y registrado de nuevo.'),
  correctionRequest(
    'request-2',
    'edit_loan',
    'rejected',
    'No se amplía el plazo de un préstamo vigente.',
  ),
];

const cashDay = {
  collector_id: collector.id,
  business_date: today,
  opening_amount: 200,
  allowance_amount: 30,
  cash_collected_amount: 11617,
  yape_collected_amount: 10388.5,
  plin_collected_amount: 45,
  transfer_collected_amount: 0,
  voided_cash_amount: 1445,
  loan_disbursement_amount: 12600,
  operating_expense_amount: 117,
  same_day_voided_cash_amount: 280,
  same_day_voided_digital_amount: 0,
  loan_void_amount: 100,
  same_day_loan_void_amount: 0,
};

const reviewedRequest = (id: string, status: string, rejection: string | null) => ({
  id,
  collector_id: collector.id,
  business_date: today,
  status,
  cash_movement_id: status === 'approved' ? `movement-${id}` : null,
  requested_by: collector.id,
  reviewed_by: status === 'pending' ? null : 'admin-e2e',
  reviewed_at: status === 'pending' ? null : at(today, '12:00:00'),
  rejection_reason: rejection,
  created_at: at(today, '10:30:00'),
  updated_at: at(today, '12:00:00'),
});

const expenses = [
  {
    ...reviewedRequest('expense-1', 'approved', null),
    category: 'fuel',
    amount: 85,
    description: 'Cambio de llanta trasera y mano de obra en el taller de la Av. Perú',
  },
  {
    ...reviewedRequest('expense-2', 'rejected', 'Las comidas no son un gasto operativo.'),
    category: 'meals',
    amount: 32,
    description: 'Almuerzo durante la ruta de la zona norte',
  },
  {
    ...reviewedRequest('expense-3', 'pending', null),
    category: 'other',
    amount: 12.5,
    description: 'Copias de documentos de clientes nuevos',
  },
];

const allowances = [
  {
    ...reviewedRequest('allowance-1', 'approved', null),
    amount: 30,
    notes: 'Pasajes para llegar a la zona del caserío El Milagro',
  },
];

function json(route: Route, body: unknown) {
  return route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });
}

/** Register after `prepareResponsiveSmoke`: Playwright runs the newest matching handler first. */
export async function stubCollectorData(page: Page): Promise<void> {
  // The correction-request realtime channel must not reach the real project.
  await page.routeWebSocket(/\/realtime\//, () => undefined);

  await page.route('**/rest/v1/**', (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const eq = (name: string) => url.searchParams.get(name)?.replace(/^eq\./, '');

    if (path.endsWith('/rpc/collector_list_portfolio')) return json(route, portfolio);
    if (path.endsWith('/rpc/list_my_correction_requests')) return json(route, correctionRequests);
    if (path.endsWith('/rpc/count_my_unread_correction_requests')) return json(route, 2);
    if (path.endsWith('/rpc/find_possible_duplicate_customers')) return json(route, []);

    if (path.endsWith('/loans')) {
      if (eq('id') === LONG_NAME_LOAN_ID) return json(route, loanDetail);
      if (eq('customer_id') === LONG_NAME_CUSTOMER_ID) {
        const withPayments = (url.searchParams.get('select') ?? '').includes('payments');
        return json(route, withPayments ? loanHistory : [{ id: LONG_NAME_LOAN_ID }]);
      }
    }
    if (path.endsWith('/installment_balances') && eq('loan_id') === LONG_NAME_LOAN_ID) {
      return json(route, installments);
    }
    if (path.endsWith('/payments') && eq('loan_id') === LONG_NAME_LOAN_ID) {
      return json(route, payments);
    }
    if (path.endsWith('/collector_cash_day_breakdown')) return json(route, [cashDay]);
    if (path.endsWith('/cash_expenses')) return json(route, expenses);
    if (path.endsWith('/cash_allowance_requests')) return json(route, allowances);

    return route.fallback();
  });
}
