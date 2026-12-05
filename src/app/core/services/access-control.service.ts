import { DOCUMENT } from '@angular/common';
import { DestroyRef, Service, computed, inject, resource } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { filter, firstValueFrom } from 'rxjs';
import { AppError } from '../errors/app-error';
import { AccessPermission } from '../models/access-control.model';
import { ACCESS_CONTROL_REPOSITORY } from '../repositories/access-control.repository';
import { AuthService } from '../../modules/auth/auth.service';

interface Administrator {
  readonly id: string;
  readonly role: string;
}

function sameAdministrator(a: Administrator | undefined, b: Administrator | undefined): boolean {
  return a?.id === b?.id && a?.role === b?.role;
}

@Service({ autoProvided: false })
export class AccessControlService {
  private readonly repository = inject(ACCESS_CONTROL_REPOSITORY);
  private readonly auth = inject(AuthService);
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private loadsStarted = 0;

  /**
   * The operational back-office user whose permissions apply right now. A same-user auth event
   * keeps this value unchanged (no reload by itself), so `profileVerified$` revalidates them.
   */
  private readonly administrator = computed<Administrator | undefined>(
    () => {
      const user = this.auth.currentUser();
      if (!user || user.mustChangePin) return undefined;
      if (!this.auth.isAdmin() && !this.auth.isSupervisor()) return undefined;
      return { id: user.id, role: user.role };
    },
    { equal: sameAdministrator },
  );

  private readonly context = resource({
    params: () => this.administrator(),
    loader: async ({ params, abortSignal }) => {
      this.loadsStarted += 1;
      const context = await this.repository.getCurrentContext(abortSignal);
      if (!context.operational || context.baseRole !== params.role) {
        throw new AppError('AUTH_UNAUTHORIZED', 'No se pudo confirmar tu acceso administrativo.');
      }
      return context;
    },
  });
  private readonly contextStatus = toObservable(this.context.status);

  readonly ready = computed(() => this.context.hasValue());
  readonly permissions = computed<AccessPermission[]>(() =>
    this.context.hasValue() ? this.context.value().permissions : [],
  );
  readonly accessRole = computed(() =>
    this.context.hasValue() ? this.context.value().accessRole : null,
  );
  readonly loading = computed(() => this.context.isLoading());
  readonly error = computed<string | null>(() => {
    const error = this.context.error();
    if (!error) return null;
    return (
      AppError.from(error, 'SUPABASE_RPC').message ||
      'No se pudo verificar el acceso administrativo.'
    );
  });

  private readonly refreshWhenVisible = (): void => {
    if (this.document.visibilityState === 'visible') void this.reload();
  };

  constructor() {
    this.document.addEventListener('visibilitychange', this.refreshWhenVisible);
    this.destroyRef.onDestroy(() => {
      this.document.removeEventListener('visibilitychange', this.refreshWhenVisible);
    });
    // Keeps the current permissions while revalidating, so the menu does not flicker.
    this.auth.profileVerified$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => void this.reload());
  }

  can(permission: AccessPermission): boolean {
    return this.permissions().includes(permission);
  }

  canAny(permissions: readonly AccessPermission[]): boolean {
    const granted = this.permissions();
    return permissions.some((permission) => granted.includes(permission));
  }

  /** Resolves once the context of the current administrator is verified (retrying a failure). */
  ensureLoaded(): Promise<boolean> {
    const administrator = this.administrator();
    if (!administrator) return Promise.resolve(false);
    if (this.context.hasValue()) return Promise.resolve(true);

    const retry = this.context.status() === 'error' && this.context.reload();
    return this.settle(administrator, retry);
  }

  /** Revalidates the context, keeping the verified permissions until the new answer arrives. */
  reload(): Promise<boolean> {
    const administrator = this.administrator();
    if (!administrator) return Promise.resolve(false);
    return this.settle(administrator, this.context.reload());
  }

  private async settle(administrator: Administrator, reloadRequested: boolean): Promise<boolean> {
    const loadsBefore = this.loadsStarted;
    const settled = (): boolean =>
      !sameAdministrator(this.administrator(), administrator) ||
      ((!reloadRequested || this.loadsStarted > loadsBefore) && !this.context.isLoading());

    try {
      await firstValueFrom(this.contextStatus.pipe(filter(settled)));
    } catch {
      return false;
    }

    return this.context.hasValue() && sameAdministrator(this.administrator(), administrator);
  }
}
