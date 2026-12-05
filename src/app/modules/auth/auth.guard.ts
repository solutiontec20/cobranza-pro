import { inject } from '@angular/core';
import { CanActivateFn, CanMatchFn, Router } from '@angular/router';
import { isAccessPermission } from '../../core/models/access-control.model';
import { AccessControlService } from '../../core/services/access-control.service';
import { AuthService } from './auth.service';

export const authGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  await auth.initialize();

  if (!auth.isAuthenticated()) {
    return router.createUrlTree(['/login']);
  }

  if (!auth.isCollector()) return true;

  return auth.ensureCurrentAccess().then((allowed) =>
    allowed
      ? true
      : router.createUrlTree(['/login'], {
          queryParams: auth.collectorAccessClosed() ? { accessClosed: '1' } : undefined,
        }),
  );
};

export const operationalGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  await auth.initialize();

  if (!auth.isAuthenticated()) {
    return router.createUrlTree(['/login']);
  }

  if (auth.mustChangePin()) {
    return router.createUrlTree(['/cambiar-pin']);
  }

  return true;
};

export const collectorCanMatch: CanMatchFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  await auth.initialize();

  if (!auth.isAuthenticated()) {
    return router.createUrlTree(['/login']);
  }

  if (auth.mustChangePin()) {
    return router.createUrlTree(['/cambiar-pin']);
  }

  if (auth.isCollector()) {
    return true;
  }

  if (auth.isAdmin() || auth.isSupervisor()) {
    return router.createUrlTree(['/admin']);
  }

  return router.createUrlTree(['/login']);
};

export const adminCanMatch: CanMatchFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  await auth.initialize();

  if (!auth.isAuthenticated()) {
    return router.createUrlTree(['/login']);
  }

  if (auth.mustChangePin()) {
    return router.createUrlTree(['/cambiar-pin']);
  }

  if (auth.isAdmin() || auth.isSupervisor()) {
    return true;
  }

  if (auth.isCollector()) {
    return router.createUrlTree(['/cobrador']);
  }
  return router.createUrlTree(['/login']);
};

export const permissionCanMatch: CanMatchFn = (route) => {
  const access = inject(AccessControlService);
  const router = inject(Router);
  const permission = route.data?.['permission'];

  if (!isAccessPermission(permission)) {
    return router.createUrlTree(['/admin/sin-acceso']);
  }

  return access
    .ensureLoaded()
    .then((ready) =>
      ready && access.can(permission) ? true : router.createUrlTree(['/admin/sin-acceso']),
    );
};

export const publicGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  await auth.initialize();

  if (!auth.isAuthenticated()) {
    return true;
  }

  if (auth.isCollector()) {
    return auth.ensureCurrentAccess().then((allowed) => {
      if (!allowed) {
        return auth.collectorAccessClosed()
          ? router.createUrlTree(['/login'], { queryParams: { accessClosed: '1' } })
          : true;
      }

      return auth.mustChangePin()
        ? router.createUrlTree(['/cambiar-pin'])
        : router.createUrlTree(['/cobrador']);
    });
  }

  if (auth.mustChangePin()) {
    return router.createUrlTree(['/cambiar-pin']);
  }

  if (auth.isAdmin() || auth.isSupervisor()) {
    return router.createUrlTree(['/admin']);
  }

  return true;
};
