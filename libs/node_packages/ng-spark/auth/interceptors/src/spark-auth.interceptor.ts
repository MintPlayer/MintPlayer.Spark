import { inject, Injector, PLATFORM_ID } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { HttpErrorResponse, HttpInterceptorFn, HttpRequest, HttpXsrfTokenExtractor } from '@angular/common/http';
import { Router } from '@angular/router';
import { catchError, from, switchMap, tap, throwError } from 'rxjs';
import { SPARK_AUTH_CONFIG, resolveSignInUrl, signInReturnUrl } from '@mintplayer/ng-spark/auth/models';

/**
 * Whether the server asks who the user is before it does this (`docs/sign_in_sessions_PRD.md` D17). Not when the request
 * brings a password itself: then that one was wrong, and its page says so.
 */
function asksForProof(req: HttpRequest<unknown>, error: unknown): boolean {
  if (!(error instanceof HttpErrorResponse) || error.status !== 403) return false;
  const answer = error.error as { error?: unknown; result?: { error?: unknown } } | null;
  if ((answer?.result?.error ?? answer?.error) !== 'reauthentication_required') return false;
  return !(req.body as { password?: unknown } | null)?.password;
}

/**
 * - A 401 of the application's own endpoints goes to the sign-in page.
 * - A 403 `reauthentication_required` asks the user for their password or passkey, and sends the request again, once.
 */
export const sparkAuthInterceptor: HttpInterceptorFn = (req, next) => {
  const config = inject(SPARK_AUTH_CONFIG);
  const router = inject(Router);
  const injector = inject(Injector);
  const browser = isPlatformBrowser(inject(PLATFORM_ID));

  return next(req).pipe(
    catchError((error: unknown) => {
      if (!browser || !asksForProof(req, error)) return throwError(() => error);
      // Loaded when it is first needed: few visitors ever see the dialog.
      return from(import('@mintplayer/ng-spark/auth/reauthentication')).pipe(
        switchMap(({ SparkReauthenticationService }) => injector.get(SparkReauthenticationService).prove()),
        switchMap(proven => {
          if (!proven) return throwError(() => error);
          // The token may have been renewed with the session.
          const token = injector.get(HttpXsrfTokenExtractor).getToken();
          return next(token && req.headers.has('X-XSRF-TOKEN') ? req.clone({ setHeaders: { 'X-XSRF-TOKEN': token } }) : req);
        }),
      );
    }),
    tap({
      error: (error) => {
        if (
          error.status === 401 &&
          !req.url.startsWith(config.apiBasePath)
        ) {
          // R2-L4: the unmodified router.url would leak in-app draft text, document ids or search queries into the
          // next access log entry for /login, so the query string is dropped except a `?lang` shaped like a language
          // tag (#721 Dec13), and so is every fragment except a section id (#721 Dec12), which a link to a section of
          // a page needs after signing in. The result also passes the login component's sanitizer, so a path with an
          // embedded // can't reflect back as an open redirect after authentication (R2-H9).
          const signIn = resolveSignInUrl(config, router);
          // Already there: another answer for the page that was left. The way back to that page stays.
          if (router.url.split(/[?#]/)[0] === signIn) return;
          const returnUrl = signInReturnUrl(router.url, config.defaultRedirectUrl);
          router.navigate([signIn], {
            queryParams: { returnUrl },
          });
        }
      },
    }),
  );
};
