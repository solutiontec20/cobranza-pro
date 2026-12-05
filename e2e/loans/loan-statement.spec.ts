import { readFile } from 'node:fs/promises';
import { expect, Page, test } from '@playwright/test';
import { prepareResponsiveSmoke, SmokeProfile } from '../support/responsive-smoke';

const adminProfile: SmokeProfile = {
  id: 'admin-statement-e2e',
  dni: '10000001',
  fullName: 'Admin Estado de Cuenta',
  role: 'admin',
  active: true,
  mustChangePin: false,
};

const LOAN_ID = '11111111-1111-4111-8111-111111111111';
const INSTALLMENTS = 24;

function addDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

async function stubLoanDetail(page: Page, phone: string | null): Promise<void> {
  const collector = { id: 'collector-e2e', full_name: 'Iván Cobrador' };
  const customer = {
    id: 'customer-e2e',
    document_number: '45678912',
    full_name: 'María Quispe',
    phone,
    address: 'Av. Privada 123',
    notes: 'nota interna',
    collector_id: collector.id,
    collector,
  };
  const installments = Array.from({ length: INSTALLMENTS }, (_, index) => ({
    id: `installment-${index + 1}`,
    loan_id: LOAN_ID,
    installment_number: index + 1,
    due_date: addDays('2026-12-04', index),
    scheduled_amount: 25,
    paid_amount: index === 0 ? 25 : 0,
    outstanding_amount: index === 0 ? 0 : 25,
    status: index === 0 ? 'paid' : 'pending',
    overdue_days: 0,
  }));
  const payments = [
    {
      id: 'payment-e2e',
      amount: 25,
      payment_method: 'cash',
      paid_at: '2026-12-04T20:59:00Z',
      business_date: '2026-12-04',
      status: 'posted',
      notes: null,
      collector_id: collector.id,
      void_reason: null,
      collector,
    },
  ];
  const loan = {
    id: LOAN_ID,
    customer_id: customer.id,
    principal_amount: 500,
    interest_rate_percent: 20,
    total_amount: 600,
    installment_count: INSTALLMENTS,
    frequency: 'daily',
    started_on: '2026-12-03',
    status: 'active',
    created_at: '2026-12-03T15:00:00Z',
    customer,
  };
  const json = (body: unknown) => ({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });

  // Registered after the smoke stubs, so Playwright runs these handlers first.
  await page.route('**/rest/v1/loans?*', (route) => route.fulfill(json(loan)));
  await page.route('**/rest/v1/installment_balances?*', (route) =>
    route.fulfill(json(installments)),
  );
  await page.route('**/rest/v1/payments?*', (route) => route.fulfill(json(payments)));
}

async function openLoanDetail(page: Page, phone: string | null) {
  // Same result on every operating system: the download path, never the native share sheet.
  await page.addInitScript(() => {
    Reflect.deleteProperty(Navigator.prototype, 'share');
    Reflect.deleteProperty(Navigator.prototype, 'canShare');
  });
  const errors = await prepareResponsiveSmoke(page, adminProfile);
  await stubLoanDetail(page, phone);
  await page.goto(`/admin/prestamos/${LOAN_ID}`);
  const statement = page.getByRole('group', { name: 'Estado de cuenta del préstamo' });
  await expect(statement).toBeVisible();
  return { errors, statement };
}

test.describe('estado de cuenta del préstamo', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
  });

  test('descarga el PDF y la imagen, y abre WhatsApp con el celular del cliente', async ({
    page,
  }) => {
    const { errors, statement } = await openLoanDetail(page, '987 654 321');

    const whatsApp = statement.getByRole('link', { name: /WhatsApp 987 654 321/ });
    await expect(whatsApp).toHaveAttribute(
      'href',
      /^https:\/\/wa\.me\/51987654321\?text=Hola%20Mar%C3%ADa%20Quispe/,
    );
    await expect(whatsApp).toHaveAttribute('target', '_blank');
    const href = (await whatsApp.getAttribute('href')) ?? '';
    const message = decodeURIComponent(href.split('?text=')[1] ?? '');
    expect(message).toContain('Saldo pendiente: S/ 575.00');
    expect(message).toContain('Cuotas pagadas: 1 de 24');
    expect(message).not.toContain('Av. Privada');
    expect(message).not.toContain('Iván');

    const pdfStarted = Date.now();
    const [pdf] = await Promise.all([
      page.waitForEvent('download'),
      statement.getByRole('button', { name: 'Descargar PDF' }).click(),
    ]);
    test.info().annotations.push({
      type: 'tiempo PDF (incluye descarga de jsPDF)',
      description: `${Date.now() - pdfStarted} ms`,
    });
    expect(pdf.suggestedFilename()).toMatch(/^estado-de-cuenta_45678912_\d{4}-\d{2}-\d{2}\.pdf$/);
    const pdfBytes = await readFile(await pdf.path());
    expect(pdfBytes.subarray(0, 4).toString('latin1')).toBe('%PDF');

    const imageStarted = Date.now();
    const [image] = await Promise.all([
      page.waitForEvent('download'),
      statement.getByRole('button', { name: 'Descargar imagen' }).click(),
    ]);
    test.info().annotations.push({
      type: 'tiempo imagen',
      description: `${Date.now() - imageStarted} ms`,
    });
    expect(image.suggestedFilename()).toMatch(/^estado-de-cuenta_45678912_\d{4}-\d{2}-\d{2}\.png$/);
    const pngBytes = await readFile(await image.path());
    expect([...pngBytes.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);

    const more = statement.getByRole('button', { name: 'Más opciones' });
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    await expect(statement.getByRole('button', { name: 'Descargar .txt' })).toBeHidden();
    await more.click();
    await expect(more).toHaveAttribute('aria-expanded', 'true');
    await expect(statement.getByRole('button', { name: 'Descargar .txt' })).toBeVisible();

    expect(errors.page).toEqual([]);
    expect(errors.console).toEqual([]);
  });

  test('no muestra WhatsApp cuando el cliente no tiene un celular válido', async ({ page }) => {
    const { statement } = await openLoanDetail(page, '014567890');

    await expect(statement.getByRole('link', { name: /WhatsApp/ })).toHaveCount(0);
    await expect(
      statement.getByText('El cliente no tiene un celular válido registrado'),
    ).toBeVisible();
    await expect(statement.getByRole('button', { name: 'Descargar PDF' })).toBeVisible();
  });
});
