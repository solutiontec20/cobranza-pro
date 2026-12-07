import { expect, test } from '@playwright/test';

// Playwright contexts are always off-the-record and Chrome reports that as an installability
// error; it never applies to a person opening Progreso in their own browser.
const NOT_APPLICABLE_TO_USERS = new Set(['in-incognito']);

// The default headless shell has no installability checker: it reports no errors even without a
// manifest. The full Chromium build (installed by `playwright install chromium`) does check.
test.use({ channel: 'chromium' });

test.describe('instalación como aplicación', () => {
  test('Chrome puede instalar Progreso con su nombre e íconos', async ({ page }) => {
    await page.goto('/login');
    const cdp = await page.context().newCDPSession(page);

    const manifest = await cdp.send('Page.getAppManifest');
    expect(manifest.url).toMatch(/\/manifest\.webmanifest$/);
    expect(manifest.errors).toEqual([]);
    expect(JSON.parse(manifest.data ?? '{}')).toMatchObject({
      name: 'Progreso',
      start_url: '/',
      display: 'standalone',
    });

    const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
    expect(
      installabilityErrors.filter(({ errorId }) => !NOT_APPLICABLE_TO_USERS.has(errorId)),
    ).toEqual([]);
  });

  test('el iPhone recibe el nombre y un ícono PNG para la pantalla de inicio', async ({
    page,
    request,
  }) => {
    await page.goto('/login');

    await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute(
      'content',
      'Progreso',
    );
    const iconHref = await page.locator('link[rel="apple-touch-icon"]').getAttribute('href');
    expect(iconHref).not.toBeNull();

    // The SPA fallback answers a missing file with index.html, so the type proves the PNG exists.
    const icon = await request.get(iconHref ?? '');
    expect(icon.ok()).toBe(true);
    expect(icon.headers()['content-type']).toContain('image/png');
  });
});
