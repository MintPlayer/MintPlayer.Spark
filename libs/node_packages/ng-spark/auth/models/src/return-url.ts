import { isSparkLanguageTag, isSparkSectionId, SPARK_LANGUAGE_QUERY_PARAM } from '@mintplayer/ng-spark/models';

/**
 * Shared validator for `returnUrl` query parameters consumed by the auth
 * components and interceptor. The framework-side equivalent in
 * `SparkAuthenticationExtensions.SanitizeReturnUrl` enforces the same rule;
 * keep them in sync.
 *
 * Accepts only local in-app paths:
 * - Must start with a single `/`.
 * - Must not start with `//` or `/\` (protocol-relative navigation that some
 *   browsers and routers interpret as an external host).
 * - Must not contain CR/LF (defensive — the value flows into Router state and
 *   eventually back into a `router.navigateByUrl` call).
 *
 * Returns the supplied default for anything else, never throws. Per R2-H9.
 */
export function isSafeReturnUrl(value: string | null | undefined): boolean {
  if (!value) return false;
  if (/[\r\n]/.test(value)) return false;
  if (!value.startsWith('/')) return false;
  if (value.length >= 2 && (value[1] === '/' || value[1] === '\\')) return false;
  return true;
}

export function sanitizeReturnUrl(
  value: string | null | undefined,
  defaultUrl: string,
): string {
  return isSafeReturnUrl(value) ? (value as string) : defaultUrl;
}

/**
 * The `returnUrl` for sending the user on `url` (a router URL) to sign in, as `sparkAuthInterceptor` does on a 401:
 * - **The query string is dropped** (R2-L4). It can carry draft text, search queries or document ids, which would land
 *   in the access log entries of the sign-in URL.
 * - **Except `?lang`, the page's language** (#721 Dec13): the visitor comes back to the page in the language they left
 *   it in. It is kept only when it has a language tag's shape ({@link isSparkLanguageTag}), so it carries nothing a
 *   visitor typed; when the URL names it twice, the first one counts, as in the router's `queryParamMap.get`.
 * - **The fragment is kept only when it is a section id** (`isSparkSectionId`; #721 Dec12, which amends R2-L4). A link to
 *   a section of an object page then still reaches that section after signing in. The check is on the shape (lower-case
 *   letters, digits and single hyphens, at most 64 characters), not on the page's ids, which have not loaded when the
 *   401 answers: a fragment of that shape that the link's author wrote passes too (Dec12's accepted trap). Anything
 *   else (free text, a `key=value` token) is dropped.
 * - **What remains goes through {@link sanitizeReturnUrl}** (R2-H9): anything but a local path gives `defaultUrl`.
 *
 * The router writes a `#` inside a path segment or a query value as `%23`, and a `?` inside a path segment as `%3F`, so
 * the first `#` is where the fragment starts and the first `?` before it is where the query starts.
 */
export function signInReturnUrl(url: string, defaultUrl: string): string {
  const hashAt = url.indexOf('#');
  const beforeFragment = hashAt < 0 ? url : url.slice(0, hashAt);
  const fragment = hashAt < 0 ? null : url.slice(hashAt + 1);
  const queryAt = beforeFragment.indexOf('?');
  const path = queryAt < 0 ? beforeFragment : beforeFragment.slice(0, queryAt);
  const lang = queryAt < 0 ? null : new URLSearchParams(beforeFragment.slice(queryAt + 1)).get(SPARK_LANGUAGE_QUERY_PARAM);

  // A language tag and a section id are made of letters, digits and hyphens only, so neither needs encoding.
  const query = isSparkLanguageTag(lang) ? `?${SPARK_LANGUAGE_QUERY_PARAM}=${lang}` : '';
  const section = isSparkSectionId(fragment) ? `#${fragment}` : '';
  return sanitizeReturnUrl(`${path}${query}${section}`, defaultUrl);
}
