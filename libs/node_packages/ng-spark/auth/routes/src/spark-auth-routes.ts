import {
  SPARK_ACCOUNT_OVERVIEW_LINKS,
  SPARK_AUTH_ROUTE_PATHS,
  SPARK_EXTERNAL_PROVIDERS,
  SparkAccountOverviewLink,
  SparkAuthRouteEntries,
  SparkAuthRouteEntry,
  SparkAuthRoutePaths,
  SparkExternalProviderPresentation,
} from '@mintplayer/ng-spark/auth/models';

import { inject } from '@angular/core';
import { Router, type CanActivateFn, type ResolveFn } from '@angular/router';
import { sparkAuthGuard } from '@mintplayer/ng-spark/auth/guards';
import { sparkForwardOptions } from '@mintplayer/ng-spark/routes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';

type Loader = () => Promise<any>;

interface Child {
  path: string;
  loadComponent?: Loader;
  canActivate?: CanActivateFn[];
  children?: [];
  title?: ResolveFn<string>;
}

/**
 * The passkeys page: the generic persistent-object page of the Authorization library's virtual
 * `Passkeys` type, one per signed-in user, so the id is the fixed `me` (generic passkeys page PRD D1).
 */
export const SPARK_PASSKEYS_PAGE_URL = '/po/passkeys/me';

/** Forwards to {@link SPARK_PASSKEYS_PAGE_URL}, with the query string (`?lang`) and the `#fragment` (#721 Dec14). */
const toPasskeysPage: CanActivateFn = route => inject(Router).createUrlTree([SPARK_PASSKEYS_PAGE_URL], sparkForwardOptions(route));

/**
 * The passkeys path: a redirect into the generic page, kept for bookmarks and the account overview's
 * link (PRD D8). A guard rather than `redirectTo`, because Angular refuses `canActivate` beside
 * `redirectTo` and the sign-in guard must still run first: the router acts on the first guard in
 * array order that does not pass, so an anonymous visitor is sent to sign in, not to a 404. An
 * application that supplies its own component for the entry keeps it.
 */
function passkeysChild(entry: SparkAuthRouteEntry | undefined, path: string, guard: CanActivateFn[]): Child {
  if (typeof entry === 'object' && entry.component) {
    const component = entry.component;
    return { path, loadComponent: () => Promise.resolve(component), ...(guard.length ? { canActivate: guard } : {}) };
  }
  return { path, canActivate: [...guard, toPasskeysPage], children: [] };
}

/** The routed path for an entry, independent of how its component is loaded. */
function entryPath(entry: SparkAuthRouteEntry | undefined, defaultPath: string): string {
  if (entry === undefined) return defaultPath;
  return typeof entry === 'string' ? entry : entry.path;
}

/**
 * An explicitly supplied component wins over the library's lazy import. `title` is the page's heading key and its
 * English fallback: the document title (through the app's `TitleStrategy`), so the sign-in pages do not all share the
 * site's title.
 */
function child(entry: SparkAuthRouteEntry | undefined, path: string, defaultLoader: Loader, title?: [key: string, fallback: string]): Child {
  const component = typeof entry === 'object' && entry.component ? entry.component : undefined;
  return {
    path,
    loadComponent: component ? () => Promise.resolve(component) : defaultLoader,
    ...(title ? { title: () => inject(SparkLanguageService).t(title[0], title[1]) } : {}),
  };
}

/**
 * One opt-in group of authentication pages, passed to {@link sparkAuthRoutes}. Constructed only by
 * ng-spark's entry points: `withLocalLogin()`, `withRegistration()`, `withExternalLogin()`,
 * `withPasskeys()` and `withAccount()` here, and `withIdentityProvider()` from
 * `@mintplayer/ng-spark/identity-provider`. That keeps the set of mountable pages a decision this
 * library makes rather than a shape an application invents.
 */
export interface SparkAuthRoutesFeature {
  readonly children: Child[];
  readonly paths: SparkAuthRoutePaths;
  readonly providers?: SparkExternalProviderPresentation[];
  /** Extra links for the account overview (`SPARK_ACCOUNT_OVERVIEW_LINKS`). */
  readonly accountLinks?: SparkAccountOverviewLink[];
}

/** Path override for the sign-in landing page. Named to stay clear of the core package's
 * `SparkExternalLoginOptions`, which is about the sign-in *call* rather than the route. */
export type SparkExternalLoginRouteOptions = Pick<SparkAuthRouteEntries, 'signIn'>;

/**
 * The routes for Spark's authentication pages.
 *
 * **Nothing is mounted unless a feature asks for it.** Passing no features emits no pages at all —
 * opt-in enforced by construction rather than by a flag, matching `provideHttpClient(withFetch())`
 * and `provideRouter(withComponentInputBinding())`. Before this the pages mounted by default and an
 * application had to opt *out*, so every app shipped a registration form whether or not it wanted
 * one.
 *
 * ```ts
 * sparkAuthRoutes(
 *   withLocalLogin(),
 *   withRegistration(),
 *   withExternalLogin(githubProvider(), facebookProvider()),
 * )
 * ```
 *
 * The `import()` expressions live *inside* each feature. That placement is the point: a bundler
 * decides whether to emit a lazy chunk from whether the `import()` call site is reachable, not from
 * whether the route object referencing it survives — so filtering a children array after the fact
 * would still ship every page. A page nobody opted into has no reachable `import()` at all.
 */
export function sparkAuthRoutes(...features: SparkAuthRoutesFeature[]): any[] {
  const children: Child[] = [];
  const paths: SparkAuthRoutePaths = {};
  const externalProviders: SparkExternalProviderPresentation[] = [];
  const accountLinks: SparkAccountOverviewLink[] = [];

  for (const feature of features) {
    children.push(...feature.children);
    Object.assign(paths, feature.paths);
    if (feature.providers) externalProviders.push(...feature.providers);
    if (feature.accountLinks) accountLinks.push(...feature.accountLinks);
  }

  return [
    {
      path: '',
      providers: [
        { provide: SPARK_AUTH_ROUTE_PATHS, useValue: paths },
        { provide: SPARK_EXTERNAL_PROVIDERS, useValue: externalProviders },
        { provide: SPARK_ACCOUNT_OVERVIEW_LINKS, useValue: accountLinks },
      ],
      children,
    },
  ];
}

/**
 * Mounts the email/password family: login, two-factor, forgot-password, reset-password.
 *
 * These four are one feature rather than four because they form a star centred on the login page and
 * every template dereferences its siblings unconditionally — removing any proper subset leaves a
 * dangling link. Registration is genuinely separable, and is its own feature.
 *
 * Two-factor belongs here because it is reachable only from the login page's `RequiresTwoFactor`
 * branch and posts to the same `/login` endpoint: it is part of password sign-in, not of
 * authentication in general.
 */
export function withLocalLogin(
  entries?: Pick<SparkAuthRouteEntries, 'login' | 'twoFactor' | 'forgotPassword' | 'resetPassword'>,
): SparkAuthRoutesFeature {
  const login = entryPath(entries?.login, 'login');
  const twoFactor = entryPath(entries?.twoFactor, 'login/two-factor');
  const forgotPassword = entryPath(entries?.forgotPassword, 'forgot-password');
  const resetPassword = entryPath(entries?.resetPassword, 'reset-password');

  return {
    paths: {
      login: '/' + login,
      twoFactor: '/' + twoFactor,
      forgotPassword: '/' + forgotPassword,
      resetPassword: '/' + resetPassword,
    },
    children: [
      child(entries?.login, login,
        () => import('@mintplayer/ng-spark/auth/login').then(m => m.SparkLoginComponent), ['auth.login', 'Log in']),
      child(entries?.twoFactor, twoFactor,
        () => import('@mintplayer/ng-spark/auth/two-factor').then(m => m.SparkTwoFactorComponent), ['auth.twoFactorTitle', 'Two-factor authentication']),
      child(entries?.forgotPassword, forgotPassword,
        () => import('@mintplayer/ng-spark/auth/forgot-password').then(m => m.SparkForgotPasswordComponent), ['auth.forgotPasswordTitle', 'Forgot password']),
      child(entries?.resetPassword, resetPassword,
        () => import('@mintplayer/ng-spark/auth/reset-password').then(m => m.SparkResetPasswordComponent), ['auth.resetPassword', 'Reset password']),
    ],
  };
}

/**
 * Mounts the self-service registration page.
 *
 * Separate from {@link withLocalLogin} because the two decisions genuinely are separate: an
 * application whose accounts are provisioned by an administrator still needs password sign-in and
 * password reset. Mount it only alongside a server whose `SparkLocalCredentials` is `Full` — with
 * `SignInOnly` the endpoint it posts to is not mapped.
 */
export function withRegistration(entry?: SparkAuthRouteEntry): SparkAuthRoutesFeature {
  const register = entryPath(entry, 'register');

  return {
    paths: { register: '/' + register },
    children: [
      child(entry, register,
        () => import('@mintplayer/ng-spark/auth/register').then(m => m.SparkRegisterComponent), ['auth.register', 'Register']),
    ],
  };
}

/**
 * Mounts the sign-in landing page — a button per external provider the *server* reports.
 *
 * Accepts provider declarations and, in any position, one options object for the page's own path;
 * the two shapes are disjoint, so `withExternalLogin(githubProvider(), facebookProvider())` and
 * `withExternalLogin({ signIn: 'landing' }, githubProvider())` both read naturally.
 *
 * Declaring no providers is valid and useful: the page still renders whatever
 * `GET /spark/auth/capabilities` reports, using default buttons.
 */
export function withExternalLogin(
  ...providersOrOptions: (SparkExternalProviderPresentation | SparkExternalLoginRouteOptions)[]
): SparkAuthRoutesFeature {
  const providers = providersOrOptions.filter(isProvider);
  const options = providersOrOptions.find((p): p is SparkExternalLoginRouteOptions => !isProvider(p));
  const signIn = entryPath(options?.signIn, 'sign-in');

  return {
    paths: { signIn: '/' + signIn },
    providers,
    children: [
      child(options?.signIn, signIn,
        () => import('@mintplayer/ng-spark/auth/sign-in').then(m => m.SparkSignInComponent), ['auth.login', 'Log in']),
    ],
  };
}

function isProvider(
  value: SparkExternalProviderPresentation | SparkExternalLoginRouteOptions,
): value is SparkExternalProviderPresentation {
  return typeof (value as SparkExternalProviderPresentation).scheme === 'string';
}

/**
 * Presentation for one provider's button, keyed by the scheme the server reports.
 *
 * The generic form. `githubProvider()` and friends are this with a scheme and an icon filled in —
 * they exist so the common case does not require knowing the scheme string, not because the library
 * has an opinion about which providers exist.
 */
/**
 * Mounts the passkey management path, which forwards to the generic passkeys page (`/po/passkeys/me`).
 *
 * Independent of every other feature here, and of the server's `SparkLocalCredentials`: a passkey is
 * a passwordless credential, so the applications most likely to want this page are exactly the ones
 * that mount no password pages at all. It pairs with `SparkPasskeys.Enabled` on the server.
 *
 * ⚠️ The page assumes a signed-in user — enrollment adds a credential to an existing account, it
 * cannot create one. Mount it inside the application's authenticated area, or behind
 * `sparkAuthGuard`; the server answers the page with 404 to a visitor who is not signed in.
 */
export function withPasskeys(entry?: SparkAuthRouteEntry): SparkAuthRoutesFeature {
  const passkeys = entryPath(entry, 'passkeys');

  return {
    paths: { passkeys: '/' + passkeys },
    children: [passkeysChild(entry, passkeys, [])],
  };
}

/** Options for {@link withAccount}: a path/component per page, and the guard of the signed-in pages. */
export type SparkAccountRouteOptions =
  Pick<SparkAuthRouteEntries, 'confirmEmail' | 'account' | 'profile' | 'changePassword' | 'twoFactorSetup' | 'externalLogins' | 'passkeys' | 'personalData'>
  & {
    /**
     * Guards the signed-in pages (everything but confirm-email). Defaults to `[sparkAuthGuard]`,
     * which waits for the session check so a hard reload does not bounce a signed-in user to the
     * sign-in page. Pass `[]` when the pages sit under a guarded parent route already.
     */
    canActivate?: CanActivateFn[];
    /**
     * Pages to leave out, e.g. `['externalLogins']` for an app without external providers or
     * `['changePassword']` under `SparkLocalCredentials.Disabled` (the endpoint is not mapped there).
     */
    exclude?: (keyof Omit<SparkAccountRouteOptions, 'canActivate' | 'exclude'>)[];
  };

/**
 * Mounts the account pages (#460, D16), each also usable as a standalone component:
 *
 * | page | default path | component |
 * |---|---|---|
 * | confirm email (public; the mail link target) | `confirm-email` | `SparkConfirmEmailComponent` |
 * | overview | `account` | `SparkAccountOverviewComponent` |
 * | profile (user name, email change, mail language, app fields) | `account/profile` | `SparkAccountProfileComponent` |
 * | change / set password | `account/password` | `SparkChangePasswordComponent` |
 * | two-factor (authenticator, recovery codes) | `account/two-factor` | `SparkTwoFactorSetupComponent` |
 * | connected logins | `account/logins` | `SparkExternalLoginsComponent` |
 * | passkeys (forwards to the generic page, `/po/passkeys/me`) | `account/passkeys` | — |
 * | personal data + account deletion | `account/personal-data` | `SparkPersonalDataComponent` |
 *
 * `confirm-email` must stay at the server's `Spark:Auth:Links:ConfirmEmailPath` (default
 * `/confirm-email`), which confirmation mails link to. No path has a parameterised first segment, so the
 * group neither shadows `sparkRoutes()` nor is shadowed by it.
 */
export function withAccount(options?: SparkAccountRouteOptions): SparkAuthRoutesFeature {
  const guard = options?.canActivate ?? [sparkAuthGuard];
  const excluded = new Set(options?.exclude ?? []);
  const paths: SparkAuthRoutePaths = {};
  const children: Child[] = [];

  const add = (key: keyof SparkAccountRouteOptions & keyof SparkAuthRouteEntries, defaultPath: string, loader: Loader, guarded = true) => {
    if (excluded.has(key as never)) return;
    const entry = options?.[key] as SparkAuthRouteEntry | undefined;
    const path = entryPath(entry, defaultPath);
    paths[key] = '/' + path;
    const route = child(entry, path, loader);
    children.push(guarded && guard.length ? { ...route, canActivate: guard } : route);
  };

  add('confirmEmail', 'confirm-email',
    () => import('@mintplayer/ng-spark/auth/confirm-email').then(m => m.SparkConfirmEmailComponent), false);
  add('profile', 'account/profile',
    () => import('@mintplayer/ng-spark/auth/account').then(m => m.SparkAccountProfileComponent));
  add('changePassword', 'account/password',
    () => import('@mintplayer/ng-spark/auth/account').then(m => m.SparkChangePasswordComponent));
  add('twoFactorSetup', 'account/two-factor',
    () => import('@mintplayer/ng-spark/auth/account').then(m => m.SparkTwoFactorSetupComponent));
  add('externalLogins', 'account/logins',
    () => import('@mintplayer/ng-spark/auth/account').then(m => m.SparkExternalLoginsComponent));
  if (!excluded.has('passkeys')) {
    const path = entryPath(options?.passkeys, 'account/passkeys');
    paths.passkeys = '/' + path;
    children.push(passkeysChild(options?.passkeys, path, guard));
  }
  add('personalData', 'account/personal-data',
    () => import('@mintplayer/ng-spark/auth/account').then(m => m.SparkPersonalDataComponent));
  add('account', 'account',
    () => import('@mintplayer/ng-spark/auth/account').then(m => m.SparkAccountOverviewComponent));

  return { paths, children };
}

/** Options for {@link withConnectedAgents}. */
export type SparkConnectedAgentsRouteOptions = Pick<SparkAuthRouteEntries, 'agents'> & {
  /** Guards the page. Defaults to `[sparkAuthGuard]`; pass `[]` under a guarded parent route. */
  canActivate?: CanActivateFn[];
};

/**
 * Mounts **Connected applications** (MCP PRD D14) at `account/agents` (`SparkConnectedAgentsComponent`): the AI
 * agents the user connected and their personal access tokens — what each may see, whether it may make changes,
 * when it was last used — with edit, disconnect and "create token"; then what other packages contribute. Adds a
 * link to the account overview (`SPARK_ACCOUNT_OVERVIEW_LINKS`).
 *
 * Opt-in, because the page needs the server's `MintPlayer.Spark.Mcp` package: without it
 * `/spark/auth/manage/agents` is not mapped.
 */
export function withConnectedAgents(options?: SparkConnectedAgentsRouteOptions): SparkAuthRoutesFeature {
  const guard = options?.canActivate ?? [sparkAuthGuard];
  const path = entryPath(options?.agents, 'account/agents');
  const route = child(options?.agents, path,
    () => import('@mintplayer/ng-spark/auth/account').then(m => m.SparkConnectedAgentsComponent));

  return {
    paths: { agents: '/' + path },
    children: [guard.length ? { ...route, canActivate: guard } : route],
    accountLinks: [{
      key: 'agents',
      path: '/' + path,
      label: { en: 'Connected applications', fr: 'Applications connectées', nl: 'Gekoppelde toepassingen' },
    }],
  };
}

export function externalProvider(
  scheme: string,
  presentation?: Omit<SparkExternalProviderPresentation, 'scheme'>,
): SparkExternalProviderPresentation {
  return { scheme, ...presentation };
}

export function githubProvider(
  presentation?: Omit<SparkExternalProviderPresentation, 'scheme'>,
): SparkExternalProviderPresentation {
  return externalProvider('GitHub', { iconClass: 'bi bi-github', ...presentation });
}

export function googleProvider(
  presentation?: Omit<SparkExternalProviderPresentation, 'scheme'>,
): SparkExternalProviderPresentation {
  return externalProvider('Google', { iconClass: 'bi bi-google', ...presentation });
}

export function facebookProvider(
  presentation?: Omit<SparkExternalProviderPresentation, 'scheme'>,
): SparkExternalProviderPresentation {
  return externalProvider('Facebook', { iconClass: 'bi bi-facebook', ...presentation });
}

export function microsoftProvider(
  presentation?: Omit<SparkExternalProviderPresentation, 'scheme'>,
): SparkExternalProviderPresentation {
  return externalProvider('Microsoft', { iconClass: 'bi bi-microsoft', ...presentation });
}

/** X (formerly Twitter) — the server's `spark.AddTwitter()` preset (OAuth 2.0), scheme `Twitter`. */
export function twitterProvider(
  presentation?: Omit<SparkExternalProviderPresentation, 'scheme'>,
): SparkExternalProviderPresentation {
  return externalProvider('Twitter', { displayName: 'X', iconClass: 'bi bi-twitter-x', ...presentation });
}

/** LinkedIn — the server's `spark.AddLinkedIn()` preset (OpenID Connect userinfo), scheme `LinkedIn`. */
export function linkedInProvider(
  presentation?: Omit<SparkExternalProviderPresentation, 'scheme'>,
): SparkExternalProviderPresentation {
  return externalProvider('LinkedIn', { iconClass: 'bi bi-linkedin', ...presentation });
}

/**
 * Any OpenID Connect provider — the client half of the server's OIDC preset
 * (`spark.AddOpenIdConnect(...)`, or a `Spark:Auth:Providers:OpenIdConnect:<scheme>` section). Unlike the named presets the scheme is the
 * application's own choice, so it and the button text are required; `scheme` must equal the server's
 * scheme name exactly.
 */
export function oidcProvider(
  scheme: string,
  displayName: string,
  iconClass = 'bi bi-person-badge',
): SparkExternalProviderPresentation {
  return externalProvider(scheme, { displayName, iconClass });
}
