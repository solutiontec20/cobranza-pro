import { Component, DestroyRef, Injectable, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { RouteReuseStrategy, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { appConfig } from './app.config';
import { routes } from './app.routes';

@Injectable()
class ScopedState {
  destroyed = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
    });
  }
}

@Injectable()
class ShellState extends ScopedState {}

@Injectable()
class AState extends ScopedState {}

@Injectable()
class BState extends ScopedState {}

@Injectable()
class LazyState extends ScopedState {}

@Component({ template: '' })
class LoginPage {}

@Component({ template: '' })
class APage {
  readonly shell = inject(ShellState);
  readonly state = inject(AState);
}

@Component({ template: '' })
class BPage {
  readonly state = inject(BState);
}

@Component({ template: '' })
class LazyPage {
  readonly state = inject(LazyState);
}

describe('appConfig router', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: appConfig.providers });
  });

  describe('inside a post-login shell', () => {
    let harness: RouterTestingHarness;

    beforeEach(async () => {
      TestBed.inject(Router).resetConfig([
        { path: 'login', component: LoginPage },
        {
          path: '',
          data: { destroyInjectorsOnLeave: true },
          providers: [ShellState],
          children: [
            { path: 'a', component: APage, providers: [AState] },
            { path: 'b', component: BPage, providers: [BState] },
            {
              path: 'lazy',
              loadChildren: () =>
                Promise.resolve([{ path: '', component: LazyPage, providers: [LazyState] }]),
            },
          ],
        },
      ]);
      harness = await RouterTestingHarness.create();
    });

    it('keeps the state of a screen while the user moves to another screen', async () => {
      const firstVisit = await harness.navigateByUrl('/a', APage);

      await harness.navigateByUrl('/b', BPage);

      expect(firstVisit.state.destroyed).toBe(false);

      const secondVisit = await harness.navigateByUrl('/a', APage);

      expect(secondVisit.state).toBe(firstVisit.state);
    });

    it('destroys the session state, lazy screens included, once the user leaves the shell', async () => {
      const lazyVisit = await harness.navigateByUrl('/lazy', LazyPage);
      const firstVisit = await harness.navigateByUrl('/a', APage);

      await harness.navigateByUrl('/login', LoginPage);

      expect(firstVisit.state.destroyed).toBe(true);
      expect(firstVisit.shell.destroyed).toBe(true);
      expect(lazyVisit.state.destroyed).toBe(true);

      const secondVisit = await harness.navigateByUrl('/a', APage);

      expect(secondVisit.state).not.toBe(firstVisit.state);
      expect(secondVisit.shell).not.toBe(firstVisit.shell);
    });
  });

  it('treats the real post-login shell as the session boundary', () => {
    const shell = routes.find((route) => {
      const childPaths = route.children?.map((child) => child.path) ?? [];
      return childPaths.includes('cobrador') && childPaths.includes('admin');
    });

    expect(shell).toBeDefined();
    expect(TestBed.inject(RouteReuseStrategy).shouldDestroyInjector?.(shell ?? {})).toBe(true);
  });
});
