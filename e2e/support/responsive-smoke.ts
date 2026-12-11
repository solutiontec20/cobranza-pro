import { Buffer } from 'node:buffer';
import { env } from 'node:process';
import { expect, Page, test } from '@playwright/test';
import {
  ACCESS_PERMISSION_CODES,
  AccessPermission,
} from '../../src/app/core/models/access-control.model';

export const responsiveViewports = [
  { name: 'mobile', width: 360, height: 800 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'desktop', width: 1280, height: 800 },
] as const;

export interface SmokeProfile {
  id: string;
  dni: string;
  fullName: string;
  role: 'admin' | 'supervisor' | 'collector';
  active: boolean;
  mustChangePin: boolean;
}

export interface ResponsiveSmokeRoute {
  name: string;
  path: string;
  heading?: string | RegExp;
  text?: string;
}

interface BrowserErrors {
  console: string[];
  page: string[];
}

/** Permissions the default supervisor role does NOT have (admin-only capabilities). */
const ADMIN_ONLY_PERMISSIONS: readonly AccessPermission[] = [
  'loans.create',
  'loans.void',
  'collectors.manage',
  'collectors.reset_pin',
  'roles.manage',
];

/** What `current_access_context` would return for the stored profile. */
function accessContextFor(profile: SmokeProfile | null, override?: readonly AccessPermission[]) {
  if (!profile || profile.role === 'collector') {
    return {
      baseRole: profile?.role ?? 'admin',
      accessRole: null,
      permissions: [],
      updatedAt: null,
      operational: false,
    };
  }

  const permissions =
    override ??
    (profile.role === 'admin'
      ? ACCESS_PERMISSION_CODES
      : ACCESS_PERMISSION_CODES.filter((code) => !ADMIN_ONLY_PERMISSIONS.includes(code)));

  return {
    baseRole: profile.role,
    accessRole: override
      ? 'custom_e2e'
      : profile.role === 'admin'
        ? 'system_administrator'
        : 'supervisor_default',
    permissions,
    updatedAt: null,
    operational: true,
  };
}

/** supabase-js persists the session under `sb-<project-ref>-auth-token`. */
function supabaseSessionKey(): string {
  const url = env['NG_APP_SUPABASE_URL'];
  if (!url) {
    throw new Error('NG_APP_SUPABASE_URL is required to seed the e2e session (see .env.template).');
  }

  return `sb-${new URL(url).hostname.split('.')[0]}-auth-token`;
}

const base64Url = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** A session far from expiring, so supabase-js never tries to refresh it over the network. */
function fakeSession(profile: SmokeProfile) {
  const expiresAt = Math.floor(Date.now() / 1000) + 365 * 24 * 60 * 60;
  const user = {
    id: profile.id,
    aud: 'authenticated',
    role: 'authenticated',
    email: `${profile.dni}@auth.cobranzapro.local`,
    app_metadata: {},
    user_metadata: {},
    created_at: '2026-01-01T00:00:00.000Z',
  };
  const accessToken = [
    base64Url({ alg: 'HS256', typ: 'JWT' }),
    base64Url({ sub: profile.id, role: 'authenticated', aud: 'authenticated', exp: expiresAt }),
    'e2e-signature',
  ].join('.');

  return {
    user,
    session: {
      access_token: accessToken,
      refresh_token: 'e2e-refresh-token',
      token_type: 'bearer',
      expires_in: 365 * 24 * 60 * 60,
      expires_at: expiresAt,
      user,
    },
  };
}

/**
 * The app trusts only the Supabase session, never a profile cached by the page. Seeds a fake session
 * and answers the two requests that validate it: `auth/v1/user` and the `profiles` row of the user.
 */
async function seedSession(page: Page, profile: SmokeProfile | null): Promise<void> {
  const key = supabaseSessionKey();
  const seeded = profile ? fakeSession(profile) : null;

  await page.addInitScript(
    ({ storageKey, session }) => {
      if (session) {
        localStorage.setItem(storageKey, JSON.stringify(session));
      } else {
        localStorage.removeItem(storageKey);
      }
    },
    { storageKey: key, session: seeded?.session ?? null },
  );

  if (!profile || !seeded) return;

  await page.route('**/auth/v1/user', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(seeded.user) }),
  );
  await page.route('**/auth/v1/logout*', (route) => route.fulfill({ status: 204 }));
}

export async function prepareResponsiveSmoke(
  page: Page,
  profile: SmokeProfile | null,
  options: { accessPermissions?: readonly AccessPermission[] } = {},
): Promise<BrowserErrors> {
  await seedSession(page, profile);

  await page.route('**/rest/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const pathname = url.pathname;

    if (profile && pathname.endsWith('/profiles') && url.searchParams.get('id')?.startsWith('eq.')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: profile.id,
          dni: profile.dni,
          full_name: profile.fullName,
          role: profile.role,
          active: profile.active,
          must_change_pin: profile.mustChangePin,
        }),
      });
      return;
    }

    if (pathname.endsWith('/rpc/current_access_context')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(accessContextFor(profile, options.accessPermissions)),
      });
      return;
    }

    const body = pathname.endsWith('/rpc/current_access_status')
      ? [
          {
            allowed: true,
            role: 'collector',
            server_now: '2026-11-05T12:00:00-05:00',
            opens_at: '2026-11-05T07:00:00-05:00',
            closes_at: '2026-11-05T20:00:00-05:00',
          },
        ]
      : pathname.endsWith('/rpc/admin_dashboard_summary')
        ? [
            {
              capital_prestado: 1000,
              total_esperado: 1200,
              total_cobrado: 500,
              saldo_pendiente: 700,
              total_clientes: 10,
              prestamos_pagados: 2,
              cobradores: 0,
              risk_green: 6,
              risk_yellow: 2,
              risk_orange: 1,
              risk_red: 1,
            },
          ]
        : [];

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'content-range': '*/0' },
      body: JSON.stringify(body),
    });
  });

  const errors: BrowserErrors = { console: [], page: [] };
  page.on('console', (message) => {
    if (message.type() === 'error') errors.console.push(message.text());
  });
  page.on('pageerror', (error) => errors.page.push(error.message));
  return errors;
}

export async function expectResponsiveRoutes(
  page: Page,
  routes: readonly ResponsiveSmokeRoute[],
  errors: BrowserErrors,
): Promise<void> {
  for (const route of routes) {
    await test.step(route.name, async () => {
      errors.console.length = 0;
      errors.page.length = 0;

      const response = await page.goto(route.path);
      expect(response, `${route.path} debe devolver una respuesta`).not.toBeNull();
      expect(response?.ok(), `${route.path} debe cargar correctamente`).toBe(true);

      if (route.heading) {
        await expect(page.getByRole('heading', { name: route.heading }).first()).toBeVisible();
      } else if (route.text) {
        await expect(page.getByText(route.text, { exact: true }).first()).toBeVisible();
      }

      await page.waitForLoadState('networkidle');

      await expectNoHorizontalOverflow(page, route.path);
      expect(errors.page, `${route.path} no debe lanzar errores de página`).toEqual([]);
      expect(errors.console, `${route.path} no debe registrar errores de consola`).toEqual([]);
    });
  }
}

/**
 * The shell scrolls inside `<main id="main-content">`, so content wider than the screen widens
 * that container, never the document: both must be checked.
 */
export async function expectNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  const overflow = await page.evaluate(() => {
    const documentElement = document.documentElement;
    const main = document.getElementById('main-content');
    return {
      document: documentElement.scrollWidth - documentElement.clientWidth,
      main: main ? main.scrollWidth - main.clientWidth : 0,
    };
  });
  expect(
    overflow.document,
    `${label} no debe generar overflow horizontal global`,
  ).toBeLessThanOrEqual(1);
  expect(
    overflow.main,
    `${label} no debe desplazarse de lado dentro del contenido`,
  ).toBeLessThanOrEqual(1);
}
