import { isSparkSectionId } from '@mintplayer/ng-spark/models';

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
 * - **The fragment is kept only when it is a section id** (`isSparkSectionId`; #721 Dec12, which amends R2-L4). A link to
 *   a section of an object page then still reaches that section after signing in. A section id is a model name in
 *   kebab case and carries nothing a visitor typed; any other fragment (a token, free text) is dropped.
 * - **What remains goes through {@link sanitizeReturnUrl}** (R2-H9): anything but a local path gives `defaultUrl`.
 *
 * The router writes a `#` inside a path segment or a query value as `%23`, so the first `#` is where the fragment
 * starts.
 */
export function signInReturnUrl(url: string, defaultUrl: string): string {
  const path = url.split(/[?#]/, 1)[0];
  const hashAt = url.indexOf('#');
  const fragment = hashAt < 0 ? null : url.slice(hashAt + 1);
  return sanitizeReturnUrl(isSparkSectionId(fragment) ? `${path}#${fragment}` : path, defaultUrl);
}
