import { inject } from '@angular/core';
import { HttpInterceptorFn } from '@angular/common/http';
import { Router } from '@angular/router';
import { tap } from 'rxjs';
import { SPARK_AUTH_CONFIG, resolveSignInUrl, signInReturnUrl } from '@mintplayer/ng-spark/auth/models';

export const sparkAuthInterceptor: HttpInterceptorFn = (req, next) => {
  const config = inject(SPARK_AUTH_CONFIG);
  const router = inject(Router);

  return next(req).pipe(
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
