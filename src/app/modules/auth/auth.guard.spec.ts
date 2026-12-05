import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { CanMatchFn, provideRouter, Route, UrlSegment, UrlTree } from '@angular/router';
import { AccessControlService } from '../../core/services/access-control.service';
import { AuthService } from './auth.service';
import {
  adminCanMatch,
  authGuard,
  collectorCanMatch,
  permissionCanMatch,
  publicGuard,
} from './auth.guard';

describe('role CanMatch guards', () => {
  const auth = {
    isAuthenticated: signal(false),
    mustChangePin: signal(false),
    isAdmin: signal(false),
    isSupervisor: signal(false),
    isCollector: signal(false),
    collectorAccessClosed: signal(false),
    initialize: vi.fn().mockResolvedValue(undefined),
    ensureCurrentAccess: vi.fn().mockResolvedValue(true),
  };

  beforeEach(() => {
    auth.isAuthenticated.set(false);
    auth.mustChangePin.set(false);
    auth.isAdmin.set(false);
    auth.isSupervisor.set(false);
    auth.isCollector.set(false);
    auth.collectorAccessClosed.set(false);
    auth.initialize.mockReset().mockResolvedValue(undefined);
    auth.ensureCurrentAccess.mockReset().mockResolvedValue(true);

    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: AuthService, useValue: auth }],
    });
  });

  it('redirects unauthenticated users to login after initialization', async () => {
    await expectGuardRedirect(collectorCanMatch, '/login');
    await expectGuardRedirect(adminCanMatch, '/login');
    expect(auth.initialize).toHaveBeenCalledTimes(2);
  });

  it('waits for server verification before deciding the authenticated role', async () => {
    let finishInitialization!: () => void;
    auth.initialize.mockImplementation(
      () => new Promise<void>((resolve) => (finishInitialization = resolve)),
    );
    const result = runGuard(collectorCanMatch);
    auth.isAuthenticated.set(true);
    auth.isCollector.set(true);

    await Promise.resolve();
    expect(finishInitialization).toBeTypeOf('function');

    finishInitialization();

    await expect(result).resolves.toBe(true);
  });

  it('redirects users who must change their PIN before matching a role area', async () => {
    auth.isAuthenticated.set(true);
    auth.mustChangePin.set(true);

    await expectGuardRedirect(collectorCanMatch, '/cambiar-pin');
    await expectGuardRedirect(adminCanMatch, '/cambiar-pin');
  });

  it('allows collectors to match only the collector area', async () => {
    auth.isAuthenticated.set(true);
    auth.isCollector.set(true);

    expect(await runGuard(collectorCanMatch)).toBe(true);
    await expectGuardRedirect(adminCanMatch, '/cobrador');
  });

  it('allows administrators to match only the admin area', async () => {
    auth.isAuthenticated.set(true);
    auth.isAdmin.set(true);

    expect(await runGuard(adminCanMatch)).toBe(true);
    await expectGuardRedirect(collectorCanMatch, '/admin');
  });

  it('allows supervisors to match only the admin area', async () => {
    auth.isAuthenticated.set(true);
    auth.isSupervisor.set(true);

    expect(await runGuard(adminCanMatch)).toBe(true);
    await expectGuardRedirect(collectorCanMatch, '/admin');
  });

  it('redirects an authenticated profile with no recognized role to login', async () => {
    auth.isAuthenticated.set(true);

    await expectGuardRedirect(collectorCanMatch, '/login');
    await expectGuardRedirect(adminCanMatch, '/login');
  });

  it('prevents a collector with a restored session from activating the shell outside access hours', async () => {
    auth.isAuthenticated.set(true);
    auth.isCollector.set(true);
    auth.collectorAccessClosed.set(true);
    auth.ensureCurrentAccess.mockResolvedValue(false);

    const result = await runActivateGuard(authGuard);

    expect(result).toBeInstanceOf(UrlTree);
    expect(result.toString()).toBe('/login?accessClosed=1');
  });

  it('allows the login route after an expired collector access window clears the session', async () => {
    auth.isAuthenticated.set(true);
    auth.isCollector.set(true);
    auth.collectorAccessClosed.set(true);
    auth.ensureCurrentAccess.mockImplementation(async () => {
      auth.isAuthenticated.set(false);
      return false;
    });

    const result = await runActivateGuard(publicGuard);

    expect(result).toBeInstanceOf(UrlTree);
    expect(result.toString()).toBe('/login?accessClosed=1');
  });

  async function runGuard(guard: CanMatchFn): Promise<boolean | UrlTree> {
    const result = TestBed.runInInjectionContext(() =>
      guard({} as Route, [] as UrlSegment[], {} as Parameters<CanMatchFn>[2]),
    );

    const resolved = await Promise.resolve(result as boolean | UrlTree | Promise<boolean | UrlTree>);
    if (typeof resolved === 'boolean' || resolved instanceof UrlTree) return resolved;
    throw new Error('The role guard returned an unsupported result');
  }

  async function expectGuardRedirect(guard: CanMatchFn, expectedUrl: string): Promise<void> {
    const result = await runGuard(guard);
    expect(result).toBeInstanceOf(UrlTree);
    expect(result.toString()).toBe(expectedUrl);
  }

  async function runActivateGuard(guard: typeof authGuard): Promise<boolean | UrlTree> {
    const result = TestBed.runInInjectionContext(() => guard({} as never, {} as never));
    const resolved = await Promise.resolve(result as boolean | UrlTree | Promise<boolean | UrlTree>);

    if (typeof resolved === 'boolean' || resolved instanceof UrlTree) return resolved;
    throw new Error('The activation guard returned an unsupported result');
  }
});

describe('permissionCanMatch', () => {
  const access = {
    ensureLoaded: vi.fn<() => Promise<boolean>>(),
    can: vi.fn<(permission: string) => boolean>(),
  };

  beforeEach(() => {
    access.ensureLoaded.mockReset().mockResolvedValue(true);
    access.can.mockReset().mockReturnValue(true);
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: AccessControlService, useValue: access }],
    });
  });

  async function run(data: Record<string, unknown> | undefined): Promise<boolean | UrlTree> {
    const result = TestBed.runInInjectionContext(() =>
      permissionCanMatch({ data } as Route, [] as UrlSegment[], {} as Parameters<CanMatchFn>[2]),
    );
    const resolved = await Promise.resolve(result as boolean | UrlTree | Promise<boolean | UrlTree>);
    if (typeof resolved === 'boolean' || resolved instanceof UrlTree) return resolved;
    throw new Error('The permission guard returned an unsupported result');
  }

  it('allows a route when the verified context holds its permission', async () => {
    await expect(run({ permission: 'loans.view' })).resolves.toBe(true);
    expect(access.can).toHaveBeenCalledWith('loans.view');
  });

  it('sends the user to the access-denied page when the permission is missing', async () => {
    access.can.mockReturnValue(false);

    const result = await run({ permission: 'loans.view' });

    expect(result).toBeInstanceOf(UrlTree);
    expect(result.toString()).toBe('/admin/sin-acceso');
  });

  it('fails closed when the access context cannot be loaded', async () => {
    access.ensureLoaded.mockResolvedValue(false);

    const result = await run({ permission: 'loans.view' });

    expect(result.toString()).toBe('/admin/sin-acceso');
    expect(access.can).not.toHaveBeenCalled();
  });

  it.each([
    ['route without data', undefined],
    ['route without a permission', {}],
    ['route with an unknown permission', { permission: 'root.all' }],
    ['route with a non-string permission', { permission: 42 }],
  ])('denies a %s instead of letting it through', async (_label, data) => {
    const result = await run(data);

    expect(result.toString()).toBe('/admin/sin-acceso');
    expect(access.ensureLoaded).not.toHaveBeenCalled();
  });
});
