import { expect, Page, Route, test } from '@playwright/test';
import { prepareResponsiveSmoke, SmokeProfile } from '../support/responsive-smoke';

const adminProfile: SmokeProfile = {
  id: 'admin-loan-history-e2e',
  dni: '10000001',
  fullName: 'Admin Historial',
  role: 'admin',
  active: true,
  mustChangePin: false,
};

const OLD_LOAN = '22222222-2222-4222-8222-222222222222';
const NEW_LOAN = '33333333-3333-4333-8333-333333333333';

const collector = { id: 'collector-e2e', full_name: 'Iván Cobrador' };
const customer = {
  id: 'customer-e2e',
  document_number: '45678912',
  full_name: 'María Quispe',
  phone: '987654321',
  address: 'Av. Privada 123',
  notes: 'García Marquez',
  collector_id: collector.id,
  collector,
};

interface StubLoan {
  id: string;
  status: 'active' | 'renewed';
  startedOn: string;
  createdAt: string;
  previousLoanId: string | null;
  dueDates: string[];
  paid: boolean;
}

const loans: StubLoan[] = [
  {
    id: NEW_LOAN,
    status: 'active',
    startedOn: '2026-12-04',
    createdAt: '2026-12-04T15:00:00Z',
    previousLoanId: OLD_LOAN,
    dueDates: ['2026-12-11', '2026-12-18', '2026-12-25', '2027-01-01'],
    paid: false,
  },
  {
    id: OLD_LOAN,
    status: 'renewed',
    startedOn: '2026-11-02',
    createdAt: '2026-11-02T15:00:00Z',
    previousLoanId: null,
    dueDates: ['2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30'],
    paid: true,
  },
];

const loanRow = (loan: StubLoan) => ({
  id: loan.id,
  customer_id: customer.id,
  principal_amount: 400,
  interest_rate_percent: 20,
  total_amount: 480,
  installment_count: 4,
  frequency: 'weekly',
  started_on: loan.startedOn,
  status: loan.status,
  previous_loan_id: loan.previousLoanId,
  created_at: loan.createdAt,
});

const paymentRows = (loan: StubLoan) =>
  loan.paid
    ? loan.dueDates.map((dueDate, index) => ({
        id: `${loan.id}-payment-${index + 1}`,
        amount: 120,
        payment_method: 'cash',
        paid_at: `${dueDate}T15:00:00Z`,
        business_date: dueDate,
        status: 'posted',
        notes: null,
        collector_id: collector.id,
        void_reason: null,
        collector,
      }))
    : [];

function json(route: Route, body: unknown) {
  return route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });
}

function loanFrom(url: URL): StubLoan | undefined {
  const id = (url.searchParams.get('id') ?? url.searchParams.get('loan_id') ?? '').replace(
    'eq.',
    '',
  );
  return loans.find((loan) => loan.id === id);
}

async function stubClientLoans(page: Page): Promise<void> {
  // Registered after the smoke stubs, so Playwright runs these handlers first.
  await page.route('**/rest/v1/loans?*', (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('customer_id') === `eq.${customer.id}`) {
      return json(
        route,
        loans.map((loan) => ({
          ...loanRow(loan),
          payments: paymentRows(loan).map(({ amount, status }) => ({ amount, status })),
        })),
      );
    }
    const loan = loanFrom(url);
    return loan ? json(route, { ...loanRow(loan), customer }) : route.fulfill({ status: 406 });
  });
  await page.route('**/rest/v1/installment_balances?*', (route) => {
    const loan = loanFrom(new URL(route.request().url()));
    return json(
      route,
      (loan?.dueDates ?? []).map((dueDate, index) => ({
        id: `${loan?.id}-installment-${index + 1}`,
        loan_id: loan?.id,
        installment_number: index + 1,
        due_date: dueDate,
        scheduled_amount: 120,
        paid_amount: loan?.paid ? 120 : 0,
        outstanding_amount: loan?.paid ? 0 : 120,
        status: loan?.paid ? 'paid' : 'pending',
        overdue_days: 0,
      })),
    );
  });
  await page.route('**/rest/v1/payments?*', (route) => {
    const loan = loanFrom(new URL(route.request().url()));
    return json(route, loan ? paymentRows(loan) : []);
  });
}

test.describe('historial de préstamos del cliente', () => {
  test('lista los préstamos del cliente y abre el renovado con su cronograma y pagos', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    const errors = await prepareResponsiveSmoke(page, adminProfile);
    await stubClientLoans(page);

    await page.goto(`/admin/prestamos/${NEW_LOAN}`);
    const history = page.getByRole('region', { name: 'Historial de préstamos' });
    await expect(history).toBeVisible();
    await expect(history.getByText('2 préstamos del cliente')).toBeVisible();

    const items = history.getByRole('listitem');
    await expect(items).toHaveCount(2);
    await expect(items.nth(0).locator('[aria-current="page"]')).toContainText('Préstamo 2');
    await expect(items.nth(0)).toContainText('Viendo');
    const previous = items.nth(1).getByRole('link');
    await expect(previous).toContainText('Préstamo 1');
    await expect(previous).toContainText('Renovado');
    await expect(previous).toHaveAttribute('href', `/admin/prestamos/${OLD_LOAN}`);

    await previous.click();
    await expect(page).toHaveURL(new RegExp(`/admin/prestamos/${OLD_LOAN}$`));
    await expect(page.getByText('Pagado').first()).toBeVisible();
    await expect(page.getByText('4 de 4 pagos · incluye anulados')).toBeVisible();

    const reopened = page.getByRole('region', { name: 'Historial de préstamos' });
    await expect(
      reopened.getByRole('listitem').nth(1).locator('[aria-current="page"]'),
    ).toContainText('Préstamo 1');
    await expect(reopened.getByRole('link')).toHaveAttribute(
      'href',
      `/admin/prestamos/${NEW_LOAN}`,
    );

    expect(errors.page).toEqual([]);
    expect(errors.console).toEqual([]);
  });
});
