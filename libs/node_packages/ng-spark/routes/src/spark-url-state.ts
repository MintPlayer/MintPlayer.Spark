import { inject } from '@angular/core';
import { ActivatedRouteSnapshot, Params, RedirectFunction, Router, UrlCreationOptions, UrlTree } from '@angular/router';
import { SPARK_LANGUAGE_QUERY_PARAM } from '@mintplayer/ng-spark/models';

// Rebuilt URLs that keep what they should (#721 Dec13; in the library per Dec14). A redirect or a guard that builds its own URL tree starts from
// nothing: an absolute `redirectTo` string, `parseUrl(url)` or `createUrlTree(commands)` drops the page's language
// (`?lang`) and the `#fragment` (a section link). `SparkUrlSerializer` cannot put the language back during the first
// navigation, because the culture has not loaded yet. These carry it along:
// - sparkRedirect: a `redirectTo` that keeps the query string and the fragment.
// - sparkForwardOptions: for the same page under another URL; the query string and the fragment go along.
// - sparkFallbackOptions: for another page; only the language goes along.
// The two option builders are pure, so they work in an async guard after an `await`, where `inject()` no longer does.

/** What a rebuilt URL can carry from the URL being routed: a guard's `route`, or a redirect function's argument. */
export type SparkUrlState = Pick<ActivatedRouteSnapshot, 'queryParams' | 'fragment'>;

/** Only the page's language out of `queryParams` (`?lang`, #604), or nothing when they name none. */
export function sparkLanguageParams(queryParams: Params): Params {
  return SPARK_LANGUAGE_QUERY_PARAM in queryParams
    ? { [SPARK_LANGUAGE_QUERY_PARAM]: queryParams[SPARK_LANGUAGE_QUERY_PARAM] }
    : {};
}

/**
 * Options for `Router.createUrlTree` or `navigate` that carry `from`'s query string and `#fragment`: the same page under
 * another URL, e.g. a vanity URL forwarding to `/po/{type}/{id}`:
 * `router.createUrlTree(['/po', 'account', account.id], sparkForwardOptions(route))`.
 */
export function sparkForwardOptions(from: SparkUrlState): UrlCreationOptions {
  return { queryParams: from.queryParams, fragment: from.fragment ?? undefined };
}

/**
 * Options for `Router.createUrlTree` or `navigate` that carry only `from`'s language: another page, which the rest of the
 * query string and the fragment do not belong to, e.g. Home when a lookup fails:
 * `router.createUrlTree([HOME_URL], sparkFallbackOptions(route))`.
 */
export function sparkFallbackOptions(from: SparkUrlState): UrlCreationOptions {
  return { queryParams: sparkLanguageParams(from.queryParams) };
}

/**
 * `{ path: '', redirectTo: sparkRedirect('/po/home/main') }`: an absolute redirect that keeps the query string (`?lang`
 * among it) and the `#fragment`. The plain string drops both (#721, spike S4). A query parameter or a fragment that
 * `target` names itself wins over the one carried along.
 */
export function sparkRedirect(target: string): RedirectFunction {
  return from => {
    const tree = inject(Router).parseUrl(target);
    return new UrlTree(tree.root, { ...from.queryParams, ...tree.queryParams }, tree.fragment ?? from.fragment);
  };
}
