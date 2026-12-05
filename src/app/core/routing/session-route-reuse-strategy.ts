import { Service } from '@angular/core';
import { BaseRouteReuseStrategy, Route } from '@angular/router';

// Route-level stores hold the signed-in user's data. Leaving a flagged route (the post-login
// shell, e.g. on logout) destroys its injector and every injector below it, so the next user of
// the device starts clean, while screens inside the session keep their state.
@Service({ autoProvided: false })
export class SessionRouteReuseStrategy extends BaseRouteReuseStrategy {
  override shouldDestroyInjector(route: Route): boolean {
    return route.data?.['destroyInjectorsOnLeave'] === true;
  }
}
