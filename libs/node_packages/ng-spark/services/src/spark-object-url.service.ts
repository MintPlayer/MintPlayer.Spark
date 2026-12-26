import { Location } from '@angular/common';
import { Injectable, isDevMode, inject } from '@angular/core';
import { ActivatedRouteSnapshot, Route, Router } from '@angular/router';

/** In a route's data: it shows an app's own page for the type, not Spark's detail page. `sparkObjectRoute` sets it. */
export const SPARK_OWN_PAGE = 'sparkOwnPage';

/**
 * Keeps the address bar on an object's canonical page (#602): after a load, the object's `href` replaces the current
 * path when they differ (no slug yet, a stale one, the type's id instead of its alias). No navigation and no reload:
 * only the URL changes, and the query string (`?lang`, `?deleted`) and the `#fragment` (a section link, #721) are kept.
 *
 * A type's route can show the app's own page (an editor). Spark's detail page of the same object is then another page,
 * and keeps its own address: with the other one a reload would open the editor (#731).
 */
@Injectable({ providedIn: 'root' })
export class SparkObjectUrlService {
  private readonly location = inject(Location);
  private readonly router = inject(Router);

  apply(item: { href?: string | null }): void {
    const href = item.href;
    if (!href) return;
    // `path()` leaves the hash out unless asked: a section link would lose its #fragment to the rewrite (#721).
    const current = this.location.path(true);
    const queryAt = current.search(/[?#]/);
    const path = queryAt < 0 ? current : current.slice(0, queryAt);
    const rest = queryAt < 0 ? '' : current.slice(queryAt);
    if (sameSegments(path, href)) return;

    const target = routeFor(this.router.config, segmentsOf(href));
    if (target?.data?.[SPARK_OWN_PAGE] === true && !isOwnPage(this.router.routerState.snapshot.root)) return;

    if (isDevMode() && target === null)
      console.warn(`[spark] No route renders ${href}. The entity type's "route" needs a matching sparkObjectRoute().`);
    this.location.replaceState(href + rest);
  }
}

function segmentsOf(path: string): string[] {
  return path.split('/').filter(s => s.length > 0).map(s => {
    try { return decodeURIComponent(s); } catch { return s; }
  });
}

function sameSegments(a: string, b: string): boolean {
  const x = segmentsOf(a), y = segmentsOf(b);
  return x.length === y.length && x.every((s, i) => s === y[i]);
}

/** Whether the page that is open is an app's own page of a type. */
function isOwnPage(root: ActivatedRouteSnapshot): boolean {
  let route = root;
  while (route.firstChild) route = route.firstChild;
  return route.data[SPARK_OWN_PAGE] === true;
}

/** The first route other than the catch-all that matches the path: literal segments and `:params`, children included. */
function routeFor(routes: Route[], segments: string[]): Route | null {
  for (const route of routes) {
    if (route.path === '**' || route.redirectTo !== undefined) continue;
    const parts = (route.path ?? '').split('/').filter(p => p.length > 0);
    if (parts.length > segments.length) continue;
    if (!parts.every((p, i) => p.startsWith(':') || p.toLowerCase() === segments[i].toLowerCase())) continue;
    const rest = segments.slice(parts.length);
    if (rest.length === 0 && (route.component || route.loadComponent)) return route;
    // Lazy children are not loaded yet: give them the benefit of the doubt.
    if (route.loadChildren) return route;
    const child = route.children ? routeFor(route.children, rest) : null;
    if (child !== null) return child;
  }
  return null;
}
