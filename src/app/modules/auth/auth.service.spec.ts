import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { AccessStatus, Profile } from '../../core/models/profile.model';
import { AUTH_REPOSITORY, AuthRepository, AuthStateEvent } from '../../core/repositories/auth.repository';
import { AuthService } from './auth.service';

describe('AuthService collector access monitoring', () => {
  const collector: Profile = {
    id: 'collector-1',
    dni: '70000001',
    fullName: 'Collector Test',
    role: 'collector',
    active: true,
    mustChangePin: false,
  };
  const admin: Profile = { ...collector, id: 'admin-1', role: 'admin' };
  const openStatus: AccessStatus = {
    allowed: true,
    role: 'collector',
    serverNow: '2026-11-05T19:59:59-05:00',
    opensAt: '2026-11-05T07:00:00-05:00',
    closesAt: '2026-11-05T20:00:00-05:00',
  };

  let repository: {
    [K in keyof AuthRepository]: ReturnType<typeof vi.fn<AuthRepository[K]>>;
  };
  let navigate: ReturnType<typeof vi.fn>;
  let authStateListener:
    | ((event: AuthStateEvent, sessionUserId: string | null) => void)
    | undefined;
  let unsubscribeAuthState: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    const storage = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      get length() {
        return storage.size;
      },
      clear: () => storage.clear(),
      getItem: (key: string) => storage.get(key) ?? null,
      key: (index: number) => [...storage.keys()][index] ?? null,
      removeItem: (key: string) => storage.delete(key),
      setItem: (key: string, value: string) => storage.set(key, value),
    } satisfies Storage);
    repository = {
      login: vi.fn<AuthRepository['login']>(),
      currentUser: vi.fn<AuthRepository['currentUser']>(),
      subscribeToAuthStateChanges: vi.fn<AuthRepository['subscribeToAuthStateChanges']>((listener) => {
        authStateListener = listener;
        return () => undefined;
      }),
      currentAccessStatus: vi.fn<AuthRepository['currentAccessStatus']>(),
      changePin: vi.fn<AuthRepository['changePin']>(),
      logout: vi.fn<AuthRepository['logout']>().mockResolvedValue(undefined),
    };
    unsubscribeAuthState = vi.fn(() => undefined);
    repository.subscribeToAuthStateChanges.mockImplementation((listener) => {
      authStateListener = listener;
      return unsubscribeAuthState;
    });
    navigate = vi.fn().mockResolvedValue(true);

    TestBed.configureTestingModule({
      providers: [
        AuthService,
        { provide: AUTH_REPOSITORY, useValue: repository },
        { provide: Router, useValue: { navigate } },
      ],
    });
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('does not request an access window for administrators', async () => {
    repository.login.mockResolvedValue(admin);
    const service = TestBed.inject(AuthService);

    await service.login(admin.dni, '123456');

    expect(repository.currentAccessStatus).not.toHaveBeenCalled();
  });

  it('does not trust a cached profile before the server-verified bootstrap', () => {
    localStorage.setItem('cobranzapro_user', JSON.stringify(admin));
    repository.currentUser.mockResolvedValue(null);
    const service = TestBed.inject(AuthService);

    expect(service.currentUser()).toBeNull();
  });

  it('restores a valid persisted Supabase session through the trusted profile lookup', async () => {
    repository.currentUser.mockResolvedValue(admin);
    const service = TestBed.inject(AuthService);

    await service.initialize();

    expect(repository.currentUser).toHaveBeenCalledOnce();
    expect(service.currentUser()).toEqual(admin);
  });

  it('fails closed when no server-verified session exists or lookup fails', async () => {
    const service = TestBed.inject(AuthService);
    repository.currentUser.mockResolvedValue(null);
    await service.initialize();
    expect(service.isAuthenticated()).toBe(false);

    TestBed.resetTestingModule();
    repository.currentUser.mockRejectedValue(new Error('offline'));
    TestBed.configureTestingModule({
      providers: [AuthService, { provide: AUTH_REPOSITORY, useValue: repository }, { provide: Router, useValue: { navigate } }],
    });
    const failedService = TestBed.inject(AuthService);
    await failedService.initialize();
    expect(failedService.isAuthenticated()).toBe(false);
  });

  it('deduplicates concurrent initialization requests', async () => {
    repository.currentUser.mockResolvedValue(admin);
    const service = TestBed.inject(AuthService);

    await Promise.all([service.initialize(), service.initialize(), service.initialize()]);

    expect(repository.currentUser).toHaveBeenCalledOnce();
  });

  it('fails closed and waits for the latest verified profile after an auth event', async () => {
    repository.currentUser.mockResolvedValue(admin);
    const service = TestBed.inject(AuthService);
    await service.initialize();
    expect(service.isAdmin()).toBe(true);

    let resolveCurrentUser!: (profile: Profile | null) => void;
    repository.currentUser.mockReturnValue(new Promise((resolve) => (resolveCurrentUser = resolve)));
    authStateListener?.('SIGNED_IN', collector.id);
    const readiness = service.initialize();
    let readinessResolved = false;
    void readiness.then(() => (readinessResolved = true));

    expect(service.isAuthenticated()).toBe(false);
    expect(service.isAdmin()).toBe(false);
    await flushMicrotasks();
    expect(readinessResolved).toBe(false);

    resolveCurrentUser(collector);
    await readiness;

    expect(service.isCollector()).toBe(true);
    expect(service.isAdmin()).toBe(false);
  });

  it('clears the user immediately on sign-out and ignores a stale profile response', async () => {
    let resolveCurrentUser!: (profile: Profile | null) => void;
    repository.currentUser.mockReturnValue(new Promise((resolve) => (resolveCurrentUser = resolve)));
    const service = TestBed.inject(AuthService);
    const initialization = service.initialize();

    authStateListener?.('SIGNED_OUT', null);
    expect(service.currentUser()).toBeNull();
    resolveCurrentUser(admin);
    await initialization;

    expect(service.currentUser()).toBeNull();
  });

  it.each(['INITIAL_SESSION', 'SIGNED_IN', 'TOKEN_REFRESHED', 'USER_UPDATED'] as const)(
    'reconciles a trusted profile after %s', async (event) => {
      const service = TestBed.inject(AuthService);
      await service.initialize();
      repository.currentUser.mockResolvedValue(admin);

      authStateListener?.(event, admin.id);
      await vi.waitFor(() => expect(service.currentUser()).toEqual(admin));
      expect(repository.currentUser).toHaveBeenCalledTimes(2);
    },
  );

  it('keeps the same verified user visible while the session is revalidated', async () => {
    repository.currentUser.mockResolvedValue(admin);
    const service = TestBed.inject(AuthService);
    await service.initialize();

    let resolveCurrentUser!: (profile: Profile | null) => void;
    repository.currentUser.mockReturnValue(new Promise((resolve) => (resolveCurrentUser = resolve)));
    // supabase-js re-emits SIGNED_IN for the same session whenever the tab becomes visible.
    authStateListener?.('SIGNED_IN', admin.id);
    const readiness = service.initialize();
    let readinessResolved = false;
    void readiness.then(() => (readinessResolved = true));

    expect(service.currentUser()).toEqual(admin);
    await flushMicrotasks();
    expect(readinessResolved).toBe(false);

    const renamed = { ...admin, fullName: 'Admin Renamed' };
    resolveCurrentUser(renamed);
    await readiness;

    expect(service.currentUser()).toEqual(renamed);
  });

  it('announces each server-verified active profile, never an unconfirmed one', async () => {
    const verified: Profile[] = [];
    repository.currentUser.mockResolvedValue(admin);
    const service = TestBed.inject(AuthService);
    service.profileVerified$.subscribe((profile) => verified.push(profile));
    await service.initialize();

    const renamed = { ...admin, fullName: 'Admin Renamed' };
    repository.currentUser.mockResolvedValue(renamed);
    authStateListener?.('TOKEN_REFRESHED', admin.id);
    await service.initialize();

    repository.currentUser.mockResolvedValue({ ...admin, active: false });
    authStateListener?.('TOKEN_REFRESHED', admin.id);
    await service.initialize();

    expect(verified).toEqual([admin, renamed]);
  });

  it('drops the same user when the revalidation no longer confirms an active profile', async () => {
    repository.currentUser.mockResolvedValue(admin);
    const service = TestBed.inject(AuthService);
    await service.initialize();

    repository.currentUser.mockResolvedValue({ ...admin, active: false });
    authStateListener?.('TOKEN_REFRESHED', admin.id);
    await service.initialize();

    expect(service.currentUser()).toBeNull();
  });

  it('unsubscribes from Supabase Auth when the service is destroyed', () => {
    TestBed.inject(AuthService);

    TestBed.resetTestingModule();

    expect(unsubscribeAuthState).toHaveBeenCalledOnce();
  });

  it('logs a collector out when the server-side closing boundary is reached', async () => {
    repository.login.mockResolvedValue(collector);
    repository.currentAccessStatus
      .mockResolvedValueOnce(openStatus)
      .mockResolvedValueOnce({ ...openStatus, allowed: false });
    const service = TestBed.inject(AuthService);

    await service.login(collector.dni, '123456');
    await vi.advanceTimersByTimeAsync(1_000);

    expect(repository.currentAccessStatus).toHaveBeenCalledTimes(2);
    expect(repository.logout).toHaveBeenCalledOnce();
    expect(service.isAuthenticated()).toBe(false);
    expect(navigate).toHaveBeenCalledWith(['/login'], {
      queryParams: { accessClosed: '1' },
    });
  });
});

// Fake timers block setTimeout, so drain the microtask queue explicitly: a promise that is
// still pending after this is really waiting, not just a few reactions behind.
async function flushMicrotasks(): Promise<void> {
  for (let tick = 0; tick < 20; tick++) await Promise.resolve();
}
