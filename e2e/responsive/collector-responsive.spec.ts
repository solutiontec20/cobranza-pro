import { expect, Page, test } from '@playwright/test';
import {
  collectorProfile,
  LONG_NAME_CUSTOMER_ID,
  stubCollectorData,
} from '../support/collector-fixtures';
import { expectNoHorizontalOverflow, prepareResponsiveSmoke } from '../support/responsive-smoke';

const viewports = [
  { name: '320 px', width: 320, height: 640 },
  { name: '360 px', width: 360, height: 800 },
  { name: '427 px (Redmi Note 15 Pro+)', width: 427, height: 924 },
  { name: '768 px', width: 768, height: 1024 },
  { name: '1280 px', width: 1280, height: 800 },
] as const;

const screens = [
  { name: 'ruta de cobranza', path: '/cobrador', heading: /Ruta de cobranza de/ },
  { name: 'mis clientes', path: '/cobrador/clientes', heading: 'Mis Clientes' },
  {
    name: 'ficha del cliente',
    path: `/cobrador/cliente/${LONG_NAME_CUSTOMER_ID}`,
    heading: 'Cronograma de cuotas',
  },
  { name: 'cierre de caja', path: '/cobrador/cierre-caja', heading: 'Cierre de caja' },
] as const;

/**
 * Inter is declared but not loaded, so every device draws the app with its own font: Roboto on
 * Android, San Francisco on iPhone, Segoe UI on Windows, DejaVu Sans on the Linux CI runner. Wide
 * fonts are the hard case for amounts, so these tests use one everywhere (Verdana where it exists,
 * DejaVu Sans on Linux): a Windows run then fails where CI fails.
 */
async function useWideFont(page: Page): Promise<void> {
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const style = document.createElement('style');
      style.textContent = 'body { font-family: Verdana, "DejaVu Sans", sans-serif !important; }';
      document.head.append(style);
    });
  });
}

async function openScreen(page: Page, screen: (typeof screens)[number]): Promise<void> {
  await page.goto(screen.path);
  await expect(page.getByRole('heading', { name: screen.heading }).first()).toBeVisible();
  await page.waitForLoadState('networkidle');
}

/** Amounts live in `<dd>` cells; one wider than its cell overlaps the next column. */
function spilledAmounts(page: Page): Promise<string[]> {
  return page
    .locator('#main-content dd')
    .evaluateAll((cells) =>
      cells
        .filter(
          (cell) => cell.getClientRects().length > 0 && cell.scrollWidth > cell.clientWidth + 1,
        )
        .map((cell) => cell.textContent?.replace(/\s+/g, ' ').trim() ?? ''),
    );
}

test.describe('pantallas del cobrador con una cartera real', () => {
  for (const viewport of viewports) {
    test(`${viewport.name}: nada se sale de la pantalla ni de su celda`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await useWideFont(page);
      const errors = await prepareResponsiveSmoke(page, collectorProfile);
      await stubCollectorData(page);

      for (const screen of screens) {
        await test.step(screen.name, async () => {
          await openScreen(page, screen);

          await expectNoHorizontalOverflow(page, screen.path);
          expect(
            await spilledAmounts(page),
            `${screen.path}: ningún importe debe salirse de su celda`,
          ).toEqual([]);
        });
      }

      expect(errors.page).toEqual([]);
      expect(errors.console).toEqual([]);
    });
  }

  // Cells switch to columns at container widths between the viewports above, and an amount
  // overflows in a band just past the switch, so every width is checked.
  test('ningún ancho de 320 a 1440 px saca un importe de su celda', async ({ page }) => {
    test.setTimeout(180_000);
    await useWideFont(page);
    const errors = await prepareResponsiveSmoke(page, collectorProfile);
    await stubCollectorData(page);

    for (const screen of screens) {
      await test.step(screen.name, async () => {
        await openScreen(page, screen);

        const spills: string[] = [];
        for (let width = 320; width <= 1440; width += 4) {
          await page.setViewportSize({ width, height: 800 });
          const spilled = await spilledAmounts(page);
          if (spilled.length > 0) spills.push(`${width} px: ${spilled.join(', ')}`);
        }
        expect(spills, `${screen.path}: ningún importe debe salirse de su celda`).toEqual([]);
      });
    }

    expect(errors.page).toEqual([]);
    expect(errors.console).toEqual([]);
  });

  test('360 px: el menú lateral recibe el foco y se cierra con Escape', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    const errors = await prepareResponsiveSmoke(page, collectorProfile);
    await stubCollectorData(page);
    await page.goto('/cobrador');
    await expect(page.getByRole('heading', { name: /Ruta de cobranza de/ })).toBeVisible();

    await page.getByRole('button', { name: 'Abrir menú' }).click();
    await expect(page.getByRole('button', { name: 'Cerrar navegación' })).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Abrir menú' })).toBeFocused();
    await expect(page.locator('#primary-navigation')).toHaveAttribute('inert', '');

    expect(errors.page).toEqual([]);
    expect(errors.console).toEqual([]);
  });
});
