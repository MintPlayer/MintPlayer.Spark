import { isPlatformBrowser } from '@angular/common';
import { computed, DestroyRef, inject, Injectable, Injector, NgZone, PLATFORM_ID, signal } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { SparkLiveService } from '@mintplayer/ng-spark/services';
import {
  AuthUser,
  SPARK_AUTH_CONFIG,
  SparkAuthCapabilities,
  SPARK_EXTERNAL_LOGIN_ACK_TYPE,
  SPARK_EXTERNAL_LOGIN_CHANNEL,
  SPARK_EXTERNAL_LOGIN_ERRORS,
  SPARK_EXTERNAL_LOGIN_MESSAGE_TYPE,
  SPARK_EXTERNAL_LOGIN_QUERY_PARAM,
  SPARK_EXTERNAL_LOGIN_TIMEOUT_MS,
  SPARK_ONE_SHOT_OAUTH_TIMEOUT_MS,
  SparkExternalLoginAck,
  SparkExternalLoginError,
  SparkExternalLoginMessage,
  SparkExternalLoginOptions,
  SparkExternalLoginResult,
  resolveSparkExternalLoginMode,
  sparkExternalLoginDoneKey,
  sparkExternalLoginNonce,
  sparkExternalLoginStorageKey,
  SparkExternalLogins,
  SparkPasskeyError,
  SparkPasskeyResult,
  SparkReauthenticationState,
  passkeysSupported,
  sparkPasskeyError,
  SparkUnlinkResult,
  SparkAccountInfo,
  SparkAccountProfile,
  SparkAccountProfileUpdate,
  SparkAccountResult,
  SparkAuthenticatorUri,
  SparkExternalLoginTwoFactor,
  SparkTwoFactorRequest,
  SparkTwoFactorState,
  SparkAgentGrantsOverview,
  SparkAgentGrantUpdate,
  SparkAgentTokenCreated,
  SparkAgentTokenRequest,
} from '@mintplayer/ng-spark/auth/models';

/** How often the popup is checked for a manual close. */
const POPUP_CLOSE_POLL_MS = 400;

/** Over which a browser's tabs tell each other that somebody signed in or out. It says nothing but that: each asks the server. */
const ACCOUNT_CHANNEL = 'spark:account';

@Injectable({ providedIn: 'root' })
export class SparkAuthService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(SPARK_AUTH_CONFIG);
  private readonly zone = inject(NgZone);
  private readonly live = inject(SparkLiveService);

  private readonly currentUser = signal<AuthUser | null>(null);
  private readonly known = signal(false);
  private readonly told = signal(false);

  readonly user = this.currentUser.asReadonly();
  readonly isAuthenticated = computed(() => this.currentUser()?.isAuthenticated === true);
  /**
   * False until the sign-in state is known: `/me` has answered (or failed), or a sign-out or an account deletion cleared
   * the user. Before that a null {@link user} means "not asked yet", not "signed out".
   */
  readonly settled = this.known.asReadonly();
  /**
   * Whether {@link user} is what the server said: `/me` answered with a user or refused one, or a sign-out cleared it. False
   * while the last check got no such answer (no connection, a server being restarted): the user is null then, but nobody
   * signed out. Anything that deletes a signed-out account's data must ask this, not only {@link settled}.
   */
  readonly confirmed = this.told.asReadonly();

  /** Who the server last said is signed in: a name, null for nobody, undefined before its first answer. */
  private identity: string | null | undefined;

  /** The browser's other tabs; null on the server, and where a browser has no such channel. */
  private tabs: BroadcastChannel | null = null;

  /** Resolved lazily: only {@link takeExternalLoginResult} needs the router. */
  private readonly injector = inject(Injector);

  private readonly pendingExternalLogin = signal(false);

  /**
   * `true` while a popup sign-in or link attempt is open and its popup has not been seen closed.
   *
   * ⚠️ Drive button and spinner state from this, **not** from the promise settling. When the
   * provider's login page sends COOP the popup reads closed long before its result arrives, so this
   * turns `false` early (the buttons re-enable) while the attempt keeps listening, and a late result
   * still settles it.
   */
  readonly externalLoginPending = this.pendingExternalLogin.asReadonly();

  /** Settles the open popup attempt; `null` when none is open. */
  private activeExternalAttempt: ((error?: SparkExternalLoginError) => void) | null = null;

  constructor() {
    this.followTabs(isPlatformBrowser(inject(PLATFORM_ID)), inject(DestroyRef));
    this.checkAuth();
  }

  /**
   * The tabs share one cookie, but each has a page and a live socket of its own, which go on as the user they began with.
   * So the tab in which somebody signs in or out tells the others.
   */
  private followTabs(browser: boolean, destroyed: DestroyRef): void {
    // Node has the channel too: on the server it would reach the pages of other visitors.
    if (!browser || typeof BroadcastChannel !== 'function') return;
    let tabs: BroadcastChannel;
    try {
      tabs = new BroadcastChannel(ACCOUNT_CHANNEL);
    } catch {
      return;
    }
    tabs.onmessage = () => void this.ask(false);
    this.tabs = tabs;
    destroyed.onDestroy(() => {
      this.tabs = null;
      tabs.close();
    });
  }

  /**
   * The credentials of a sign-in that answered `RequiresTwoFactor`, held in memory only until the
   * second step. MapIdentityApi's `/login` is stateless per request: the 2FA step must repeat the
   * email and password next to the code (its `LoginRequest` requires both), or it answers 400.
   */
  private pendingTwoFactorLogin: { email: string; password: string } | null = null;

  /** Whether the pending sign-in (and its two-factor step) asked for a persistent cookie. */
  private pendingRememberMe = true;

  /**
   * The login URL. MapIdentityApi's `/login` issues a persistent cookie for `useCookies=true`
   * and a session cookie (no `Expires`) when `useSessionCookies=true` is added.
   */
  private loginUrl(rememberMe: boolean): string {
    return `${this.config.apiBasePath}/login?useCookies=true${rememberMe ? '' : '&useSessionCookies=true'}`;
  }

  /**
   * Signs in with a cookie. `rememberMe` (default `true`) makes the cookie persistent; `false`
   * makes it a session cookie that ends with the browser session.
   */
  async login(email: string, password: string, rememberMe = true): Promise<void> {
    this.pendingTwoFactorLogin = null;
    this.pendingRememberMe = rememberMe;
    try {
      await firstValueFrom(this.http.post<void>(this.loginUrl(rememberMe), { email, password }));
    } catch (err: any) {
      if (err?.status === 401 && err?.error?.detail === 'RequiresTwoFactor')
        this.pendingTwoFactorLogin = { email, password };
      throw err;
    }
    await this.csrfRefresh();
    await this.checkAuth();
  }

  async loginTwoFactor(twoFactorCode: string, twoFactorRecoveryCode?: string): Promise<void> {
    await firstValueFrom(this.http.post<void>(this.loginUrl(this.pendingRememberMe), {
      ...this.pendingTwoFactorLogin,
      twoFactorCode,
      twoFactorRecoveryCode,
    }));
    this.pendingRememberMe = true;
    this.pendingTwoFactorLogin = null;
    await this.csrfRefresh();
    await this.checkAuth();
  }

  /** `userName` is the public handle other users see; it is required and may not contain `@`. */
  async register(email: string, password: string, userName: string): Promise<void> {
    await firstValueFrom(this.http.post<void>(`${this.config.apiBasePath}/register`, { email, password, userName }));
  }

  async logout(): Promise<void> {
    this.pendingTwoFactorLogin = null;
    await firstValueFrom(this.http.post<void>(`${this.config.apiBasePath}/logout`, {}));
    await this.csrfRefresh();
    this.currentUser.set(null);
    this.told.set(true);
    this.known.set(true);
    this.heard(null);
  }

  /**
   * What sign-in methods this deployment actually offers.
   *
   * Read from the server rather than assumed from the client's own route configuration: the two are
   * configured independently, and a mismatch is otherwise invisible until a user hits it.
   *
   * Callers that ask while a request is already in flight share it: the login page and the
   * `<spark-external-login-buttons>` it hosts both ask on construction, and that is one request, not
   * two. Nothing is cached once it settles, so a later call still reads the server's current answer.
   */
  capabilities(): Promise<SparkAuthCapabilities> {
    return this.capabilitiesInFlight ??= firstValueFrom(
      this.http.get<SparkAuthCapabilities>(`${this.config.apiBasePath}/capabilities`))
      .finally(() => this.capabilitiesInFlight = null);
  }

  private capabilitiesInFlight: Promise<SparkAuthCapabilities> | null = null;

  async csrfRefresh(): Promise<void> {
    await firstValueFrom(this.http.post<void>(`${this.config.apiBasePath}/csrf-refresh`, {}));
  }

  /**
   * The server said who is signed in. When that is somebody else, the live socket is replaced: the server keeps the user
   * of the moment it was opened. Not at the first answer: a socket opened before it had the same cookie.
   * `tell`: whether the other tabs have to hear of it, which they have when one of them said so.
   */
  private heard(user: AuthUser | null, tell = true): void {
    const identity = user?.isAuthenticated ? user.userName : null;
    const changed = this.identity !== undefined && this.identity !== identity;
    this.identity = identity;
    if (!changed) return;
    this.live.reconnect();
    if (tell) this.tabs?.postMessage(null);
  }

  checkAuth(): Promise<AuthUser | null> {
    return this.ask(true);
  }

  private async ask(tell: boolean): Promise<AuthUser | null> {
    try {
      const user = await firstValueFrom(this.http.get<AuthUser>(`${this.config.apiBasePath}/me`));
      this.currentUser.set(user);
      this.told.set(true);
      this.heard(user, tell);
      return user;
    } catch (error) {
      // First: whoever reacts to the null user must already see that nobody said so.
      this.told.set(error instanceof HttpErrorResponse && (error.status === 401 || error.status === 403));
      this.currentUser.set(null);
      if (this.told()) this.heard(null, tell);
      return null;
    } finally {
      this.known.set(true);
    }
  }

  /**
   * Signs in through an external provider (GitHub, Google, …) and leaves this service's
   * `user()` signal up to date, exactly as `login()` does.
   *
   * The whole handshake lives here: a per-attempt nonce, four ways for the result to come back
   * (`postMessage` from the opener-held popup, a BroadcastChannel, a `localStorage` entry and its
   * `storage` event, and a re-read of that entry when this tab is shown again), the acknowledgement
   * that lets the callback page close itself, teardown on every exit path, and re-reading the
   * session afterwards. Callers get an outcome, not a protocol.
   *
   * A popup attempt settles only when its result arrives, when another attempt starts (the old one
   * settles `popup_closed`), or after 10 minutes (`popup_closed`). A popup that *looks* closed does
   * not settle it: the provider's COOP header severs the handle while the user is still signing in.
   * ⚠️ Take button and spinner state from {@link externalLoginPending}, not from this promise.
   *
   * The mode is the call's `mode`, else the configured `externalLoginMode` (`'auto'`: redirect in an
   * installed web app, popup otherwise). In `'redirect'` mode the returned promise never settles:
   * this document is being replaced, and the outcome arrives as the next page load
   * ({@link takeExternalLoginResult}) rather than as a value.
   */
  loginWithProvider(provider: string, options: SparkExternalLoginOptions = {}): Promise<SparkExternalLoginResult> {
    return this.externalFlow('/external-login', provider, options);
  }

  /**
   * What external logins are attached to the signed-in account, and what else could be.
   *
   * Only served when the deployment allows linking at all; under `Disabled` the endpoint is not
   * mapped, so this rejects with a 404. That is deliberate on the server side — an account page
   * offering an action the deployment forbids is worse than one that is absent.
   */
  async externalLogins(): Promise<SparkExternalLogins> {
    return await firstValueFrom(
      this.http.get<SparkExternalLogins>(`${this.config.apiBasePath}/external-logins`));
  }

  /**
   * Attaches another provider to the account that is already signed in.
   *
   * The same handshake as {@link loginWithProvider}, against the endpoint that links rather than
   * the one that signs in — the difference that matters is on the server, where the challenge is
   * keyed on the current user so the identity coming back cannot land in somebody else's session.
   */
  linkProvider(provider: string, options: SparkExternalLoginOptions = {}): Promise<SparkExternalLoginResult> {
    return this.externalFlow('/external-logins/link', provider, options);
  }

  /**
   * Detaches a provider from the signed-in account.
   *
   * ⚠️ Resolves with `error: 'last_credential'` rather than throwing when the server refuses to
   * remove the account's last way in. It is an expected answer to a reasonable request, not a
   * fault — and it is the server's refusal that protects the user, not the `canUnlink` flag the
   * list hands out.
   */
  async unlinkProvider(provider: string, providerKey: string): Promise<SparkUnlinkResult> {
    const url = `${this.config.apiBasePath}/external-logins/unlink`
      + `?provider=${encodeURIComponent(provider)}`
      + `&providerKey=${encodeURIComponent(providerKey)}`;
    try {
      await firstValueFrom(this.http.post<{ unlinked: boolean }>(url, {}));
      await this.checkAuth();
      return { success: true };
    } catch (response: unknown) {
      const error = (response as { error?: { error?: SparkUnlinkResult['error'] } })?.error?.error;
      return { success: false, error: error ?? 'unlink_failed' };
    }
  }

  /**
   * Reads the `?sparkExternalLogin=<code>` a redirect-mode round trip came back with, and strips it
   * from the address bar (a `replaceUrl` navigation, so Back does not bring it back and a reload
   * does not show it twice).
   *
   * Answers `null` when the URL carries none. A value that is not a known
   * {@link SparkExternalLoginError} is answered as `no_login_info` rather than echoed, so a crafted
   * link cannot put text of its choosing on the page.
   *
   * Only failures carry the parameter, and they land on the `errorUrl` the attempt was started with
   * (by default the page that started it); a successful redirect lands on the `returnUrl` signed in.
   * The shipped `<spark-external-login-buttons>` (on the sign-in and login pages) and the account
   * pages call this on load. Each failure is answered once: a second call before the strip lands
   * answers `null`. An app that starts a redirect-mode
   * attempt from some other page calls it there (or in its shell) to show the failure.
   */
  takeExternalLoginResult(): SparkExternalLoginError | null {
    const router = this.injector.get(Router, null);
    if (!router) return null;
    const tree = router.parseUrl(router.url);
    const raw = tree.queryParams[SPARK_EXTERNAL_LOGIN_QUERY_PARAM];
    if (raw === undefined) return null;

    // Taken once. Until the stripping navigation below lands, the URL still carries the parameter,
    // so a second component reading it in the same render would show the same failure twice.
    if (this.externalLoginResultTakenFrom === router.url) return null;
    const takenFrom = router.url;
    this.externalLoginResultTakenFrom = takenFrom;

    const { [SPARK_EXTERNAL_LOGIN_QUERY_PARAM]: _, ...rest } = tree.queryParams;
    tree.queryParams = rest;
    // Deferred: this is called from a component constructor, inside the navigation that is
    // activating it; starting another navigation synchronously there would cancel that one.
    queueMicrotask(() => void router.navigateByUrl(tree, { replaceUrl: true }).finally(() => {
      if (this.externalLoginResultTakenFrom === takenFrom) this.externalLoginResultTakenFrom = null;
    }));

    const code = Array.isArray(raw) ? raw[0] : raw;
    return SPARK_EXTERNAL_LOGIN_ERRORS.includes(code as SparkExternalLoginError)
      ? code as SparkExternalLoginError
      : 'no_login_info';
  }

  /** The URL whose `sparkExternalLogin` {@link takeExternalLoginResult} already took, until the strip lands. */
  private externalLoginResultTakenFrom: string | null = null;

  /**
   * The in-app URL of this page (path and query, as the router sees it) with any earlier
   * `sparkExternalLogin` removed, so a second failure does not stack onto the first one's code.
   * Falls back to `location` when no router is provided.
   */
  private currentUrlForExternalLoginError(): string {
    const router = this.injector.get(Router, null);
    if (router) {
      const tree = router.parseUrl(router.url);
      const { [SPARK_EXTERNAL_LOGIN_QUERY_PARAM]: _, ...rest } = tree.queryParams;
      tree.queryParams = rest;
      return router.serializeUrl(tree);
    }
    const params = new URLSearchParams(window.location.search);
    params.delete(SPARK_EXTERNAL_LOGIN_QUERY_PARAM);
    const query = params.toString();
    return window.location.pathname + (query ? `?${query}` : '');
  }

  /**
   * The full-page navigation of a redirect-mode attempt. Its own method only so a unit test can
   * observe the URL: jsdom locks `window.location.assign` against redefinition.
   */
  private leaveForProvider(url: string): void {
    window.location.assign(url);
  }

  private externalFlow(
    path: string,
    provider: string,
    options: SparkExternalLoginOptions,
  ): Promise<SparkExternalLoginResult> {
    const returnUrl = options.returnUrl ?? this.config.defaultRedirectUrl;
    const mode = options.mode ?? resolveSparkExternalLoginMode(this.config.externalLoginMode);
    const url = `${this.config.apiBasePath}${path}?provider=${encodeURIComponent(provider)}`
      + `&returnUrl=${encodeURIComponent(returnUrl)}`;

    // D2: a new attempt supersedes the open one, which settles 'popup_closed' and is torn down.
    this.activeExternalAttempt?.('popup_closed');

    if (mode === 'redirect') {
      // D9: a failure comes back to the page that started the attempt, which reads ?sparkExternalLogin.
      const errorUrl = options.errorUrl ?? this.currentUrlForExternalLoginError();
      this.leaveForProvider(`${url}&errorUrl=${encodeURIComponent(errorUrl)}`);
      return new Promise<SparkExternalLoginResult>(() => { /* the page is going away */ });
    }

    const nonce = sparkExternalLoginNonce();
    const popup = window.open(
      `${url}&popup=1&nonce=${nonce}&ngsw-bypass=true`, 'spark-external-login', 'width=600,height=700');
    // No automatic redirect fallback (F10): in Firefox's installed web app a null handle may still
    // have started the flow inside the app, and redirecting too would run a second one. The shipped
    // sign-in page offers "Continue in this tab" instead.
    if (!popup) return Promise.resolve({ success: false, error: 'popup_blocked' });

    return this.awaitPopupHandoff(popup, nonce, { signIn: true, timeoutMs: SPARK_EXTERNAL_LOGIN_TIMEOUT_MS });
  }

  /**
   * Opens a one-shot OAuth authorization (#554, the `oauth.authorize` client method) in a popup and
   * waits for `/spark/auth/oauth-callback` to report. Signs nobody in and never sees the token: the
   * callback keeps it on the server for the action's next pass.
   *
   * The callback page reports on the sign-in's channels, told apart by the server-issued `nonce`. It
   * settles `popup_blocked`, the callback's error, or `popup_closed` after
   * {@link SPARK_ONE_SHOT_OAUTH_TIMEOUT_MS} (the server's attempt is gone by then). A popup that
   * *looks* closed settles nothing, for the same COOP reason as a sign-in.
   */
  authorizeInPopup(url: string, nonce: string): Promise<SparkExternalLoginResult> {
    const popup = window.open(url, 'spark-oauth-authorize', 'width=600,height=700');
    if (!popup) return Promise.resolve({ success: false, error: 'popup_blocked' });
    return this.awaitPopupHandoff(popup, nonce, { signIn: false, timeoutMs: SPARK_ONE_SHOT_OAUTH_TIMEOUT_MS });
  }

  /**
   * Waits for the popup callback page's hand-off for `nonce`, on all four channels. With `signIn`,
   * this is the external-login attempt: it supersedes and is superseded, drives
   * {@link externalLoginPending}, and refreshes CSRF and the user on success.
   */
  private awaitPopupHandoff(
    popup: Window,
    nonce: string,
    options: { signIn: boolean; timeoutMs: number },
  ): Promise<SparkExternalLoginResult> {
    return new Promise<SparkExternalLoginResult>((resolve) => {
      const storageKey = sparkExternalLoginStorageKey(nonce);
      const doneKey = sparkExternalLoginDoneKey(nonce);

      let channel: BroadcastChannel | null = null;
      try {
        channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(SPARK_EXTERNAL_LOGIN_CHANNEL) : null;
      } catch {
        channel = null;
      }

      // One settle path, so no listener, channel or timer outlives the attempt whichever way it ends.
      let settled = false;
      const settle = (error?: SparkExternalLoginError) => {
        if (settled) return;
        settled = true;
        window.removeEventListener('message', onMessage);
        window.removeEventListener('storage', onStorage);
        window.removeEventListener('focus', reread);
        document.removeEventListener('visibilitychange', onVisibility);
        if (channel) {
          channel.removeEventListener('message', onChannel);
          channel.close();
        }
        clearInterval(poll);
        clearTimeout(timeout);
        if (this.activeExternalAttempt === settle) {
          this.activeExternalAttempt = null;
          this.pendingExternalLogin.set(false);
        }

        this.zone.run(async () => {
          if (!error && options.signIn) {
            // Explicit, like login(): the identity just changed, so ask for a token bound to it
            // rather than relying on the server minting one on whatever response comes next.
            // Never fatal — the sign-in already happened, and a rejection here would leave this
            // promise unresolved.
            await this.csrfRefresh().catch(() => undefined);
            await this.checkAuth();
          }
          resolve(error ? { success: false, error } : { success: true });
        });
      };

      /** The first payload for this nonce wins, from whichever of the four sources brings it. */
      const deliver = (data: unknown) => {
        if (settled) return;
        const message = data as Partial<SparkExternalLoginMessage> | null;
        if (!message || typeof message !== 'object') return;
        if (message.type !== SPARK_EXTERNAL_LOGIN_MESSAGE_TYPE) return;
        // A payload for another attempt (another tab, an older popup) is not ours.
        if (message.nonce !== nonce) return;

        const ack: SparkExternalLoginAck = { type: SPARK_EXTERNAL_LOGIN_ACK_TYPE, nonce };
        try { channel?.postMessage(ack); } catch { /* the callback page falls back to its own close */ }
        try {
          localStorage.setItem(doneKey, '1');
          localStorage.removeItem(storageKey);
        } catch { /* storage may be unavailable (private mode); the result is already in hand */ }
        try { popup.close(); } catch { /* cut off by COOP: nothing to close from here */ }

        settle(message.success ? undefined : (message.error ?? 'no_login_info'));
      };

      const onMessage = (event: MessageEvent) => {
        if (event.origin !== window.location.origin) return;
        deliver(event.data);
      };
      const onChannel = (event: MessageEvent) => deliver(event.data);
      const readStored = () => {
        let stored: string | null = null;
        try { stored = localStorage.getItem(storageKey); } catch { return; }
        if (!stored) return;
        try { deliver(JSON.parse(stored)); } catch { /* not a payload */ }
      };
      const onStorage = (event: StorageEvent) => {
        if (event.key === storageKey && event.newValue) readStored();
      };
      // A frozen background tab may have missed both the channel and the storage event.
      const reread = () => readStored();
      const onVisibility = () => {
        if (document.visibilityState === 'visible') readStored();
      };

      // D2 final: the poll drives UI only. Under COOP (F6) the popup reads closed while the user is
      // still signing in, so a closed popup only re-enables the buttons; the listeners stay.
      const poll = setInterval(() => {
        let closed = false;
        try { closed = popup.closed; } catch { closed = false; }
        if (!closed) return;
        clearInterval(poll);
        if (this.activeExternalAttempt === settle) this.pendingExternalLogin.set(false);
      }, POPUP_CLOSE_POLL_MS);
      const timeout = setTimeout(() => settle('popup_closed'), options.timeoutMs);

      window.addEventListener('message', onMessage);
      window.addEventListener('storage', onStorage);
      window.addEventListener('focus', reread);
      document.addEventListener('visibilitychange', onVisibility);
      channel?.addEventListener('message', onChannel);

      if (options.signIn) {
        this.activeExternalAttempt = settle;
        this.pendingExternalLogin.set(true);
      }
    });
  }

  async forgotPassword(email: string): Promise<void> {
    await firstValueFrom(this.http.post<void>(`${this.config.apiBasePath}/forgotPassword`, { email }));
  }

  async resetPassword(email: string, resetCode: string, newPassword: string): Promise<void> {
    await firstValueFrom(this.http.post<void>(`${this.config.apiBasePath}/resetPassword`, {
      email,
      resetCode,
      newPassword,
    }));
  }

  // ---------------------------------------------------------------------------------------------
  // Account management (#460, D16) — the endpoints behind withAccount()'s pages. Every call resolves
  // a SparkAccountResult instead of throwing: a refusal (a wrong password, an invalid culture, a
  // missing re-authentication) is an expected answer the page renders, not a fault.
  // ---------------------------------------------------------------------------------------------

  /** `POST /confirm-email` — the query of a mailed confirmation link (a changed email too). */
  confirmEmail(userId: string, code: string, changedEmail?: string | null): Promise<SparkAccountResult> {
    return this.accountCall(async () => {
      await firstValueFrom(this.http.post<void>(`${this.config.apiBasePath}/confirm-email`, {
        userId, code, ...(changedEmail ? { changedEmail } : {}),
      }));
      // A signed-in user's claims carry the email; re-read them after a change.
      if (this.isAuthenticated()) await this.checkAuth();
    });
  }

  /** `POST /manage/password` — change it (`currentPassword` required when the account has one) or set a first one. */
  setPassword(newPassword: string, currentPassword?: string | null): Promise<SparkAccountResult> {
    return this.accountCall(async () => {
      await firstValueFrom(this.http.post<void>(`${this.config.apiBasePath}/manage/password`, {
        newPassword, ...(currentPassword ? { currentPassword } : {}),
      }));
    });
  }

  /** `GET /manage/info` — the email and whether it is confirmed. */
  accountInfo(): Promise<SparkAccountResult<SparkAccountInfo>> {
    return this.accountCall(() => firstValueFrom(this.http.get<SparkAccountInfo>(`${this.config.apiBasePath}/manage/info`)));
  }

  /**
   * `POST /manage/info { newEmail }` — mails a confirmation link to the NEW address; nothing changes
   * until it is followed (the confirm-email page completes it).
   */
  changeEmail(newEmail: string): Promise<SparkAccountResult<SparkAccountInfo>> {
    return this.accountCall(() =>
      firstValueFrom(this.http.post<SparkAccountInfo>(`${this.config.apiBasePath}/manage/info`, { newEmail })));
  }

  /** `GET /manage/profile`. */
  profile(): Promise<SparkAccountResult<SparkAccountProfile>> {
    return this.accountCall(() => firstValueFrom(this.http.get<SparkAccountProfile>(`${this.config.apiBasePath}/manage/profile`)));
  }

  /** `POST /manage/profile` — answers the saved profile, or field errors. */
  updateProfile(update: SparkAccountProfileUpdate): Promise<SparkAccountResult<SparkAccountProfile>> {
    return this.accountCall(async () => {
      const saved = await firstValueFrom(this.http.post<SparkAccountProfile>(`${this.config.apiBasePath}/manage/profile`, update));
      if (update.userName !== undefined) await this.checkAuth();
      return saved;
    });
  }

  /** `POST /manage/2fa` (Identity's) — an empty request reads the state and creates a key when none exists. */
  twoFactor(request: SparkTwoFactorRequest = {}): Promise<SparkAccountResult<SparkTwoFactorState>> {
    return this.accountCall(() =>
      firstValueFrom(this.http.post<SparkTwoFactorState>(`${this.config.apiBasePath}/manage/2fa`, request)));
  }

  /** `GET /manage/2fa/authenticator-uri` — 409 `no_authenticator_key` until {@link twoFactor} created one. */
  authenticatorUri(): Promise<SparkAccountResult<SparkAuthenticatorUri>> {
    return this.accountCall(() =>
      firstValueFrom(this.http.get<SparkAuthenticatorUri>(`${this.config.apiBasePath}/manage/2fa/authenticator-uri`)));
  }

  /** `GET /manage/external-login-two-factor` — whether an external sign-in skips the second factor. */
  externalLoginTwoFactor(): Promise<SparkAccountResult<SparkExternalLoginTwoFactor>> {
    return this.accountCall(() =>
      firstValueFrom(this.http.get<SparkExternalLoginTwoFactor>(`${this.config.apiBasePath}/manage/external-login-two-factor`)));
  }

  /**
   * `POST /manage/external-login-two-factor` — turning the bypass on needs a current authenticator
   * `code` (400 when it is not valid); turning it off needs none.
   */
  setExternalLoginTwoFactor(bypass: boolean, code?: string): Promise<SparkAccountResult<SparkExternalLoginTwoFactor>> {
    return this.accountCall(() =>
      firstValueFrom(this.http.post<SparkExternalLoginTwoFactor>(`${this.config.apiBasePath}/manage/external-login-two-factor`,
        bypass && code ? { bypass, code } : { bypass })));
  }

  /** `GET /manage/reauthenticate`: whether the user proved who they are recently, and how they can. */
  reauthenticationState(): Promise<SparkReauthenticationState> {
    return firstValueFrom(this.http.get<SparkReauthenticationState>(`${this.config.apiBasePath}/manage/reauthenticate`));
  }

  /** `POST /manage/reauthenticate`: proof by the password, for what gives lasting access. `locked_out` after too many wrong ones. */
  reauthenticate(password: string): Promise<SparkAccountResult> {
    return this.accountCall(async () => {
      await firstValueFrom(this.http.post<void>(`${this.config.apiBasePath}/manage/reauthenticate`, { password }));
    });
  }

  /** The same proof by one of the user's own passkeys. */
  async reauthenticateWithPasskey(): Promise<SparkPasskeyResult> {
    if (!passkeysSupported()) return { success: false, error: 'unsupported' };
    try {
      const optionsJson = await firstValueFrom(
        this.http.post(`${this.config.apiBasePath}/manage/reauthenticate/passkey-options`, {}, { responseType: 'text' }));
      const credential = await navigator.credentials.get({
        publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(JSON.parse(optionsJson)),
      });
      if (!credential) return { success: false, error: 'no_credential' };
      await firstValueFrom(
        this.http.post<void>(`${this.config.apiBasePath}/manage/reauthenticate`, { credentialJson: JSON.stringify(credential) }));
      return { success: true };
    } catch (error) {
      return { success: false, error: this.passkeyError(error) };
    }
  }

  /** `GET /manage/personal-data` — the account and every contributor's data, as JSON. */
  personalData(): Promise<SparkAccountResult<unknown>> {
    return this.accountCall(() => firstValueFrom(this.http.get<unknown>(`${this.config.apiBasePath}/manage/personal-data`)));
  }

  /**
   * `DELETE /manage/account` — re-authenticated by `password`, or by a sign-in younger than the server's
   * `ReauthenticationMaxAge` (5 minutes) when omitted. 403 `reauthentication_required` otherwise. On
   * success the session is gone.
   */
  deleteAccount(password?: string | null): Promise<SparkAccountResult> {
    return this.accountCall(async () => {
      await firstValueFrom(this.http.delete<void>(`${this.config.apiBasePath}/manage/account`, {
        body: password ? { password } : {},
      }));
      this.currentUser.set(null);
      this.told.set(true);
      this.known.set(true);
      this.heard(null);
      // The antiforgery token was bound to the deleted identity.
      await this.csrfRefresh().catch(() => undefined);
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Connected applications (MCP PRD D14) — the AI agents the user connected, their personal access
  // tokens, and what other packages contribute. Mapped only when the server has the Mcp package (or a
  // contributing package); elsewhere these answer 404.
  // ---------------------------------------------------------------------------------------------

  /** `GET /manage/agents` — the user's grants, what may be granted, and contributed entries. */
  agentGrants(): Promise<SparkAccountResult<SparkAgentGrantsOverview>> {
    return this.accountCall(() =>
      firstValueFrom(this.http.get<SparkAgentGrantsOverview>(`${this.config.apiBasePath}/manage/agents`)));
  }

  /** `POST /manage/agents/tokens` — the answer carries the token, once; it cannot be read again. */
  createAgentToken(request: SparkAgentTokenRequest): Promise<SparkAccountResult<SparkAgentTokenCreated>> {
    return this.accountCall(() =>
      firstValueFrom(this.http.post<SparkAgentTokenCreated>(`${this.config.apiBasePath}/manage/agents/tokens`, request)));
  }

  /** `POST /manage/agents/update` — the agent's next call uses the new choice; no new sign-in. */
  updateAgentGrant(update: SparkAgentGrantUpdate): Promise<SparkAccountResult> {
    return this.accountCall(async () => {
      await firstValueFrom(this.http.post<void>(`${this.config.apiBasePath}/manage/agents/update`, update));
    });
  }

  /** `POST /manage/agents/revoke` — disconnects the agent (or revokes the token) at once. */
  revokeAgentGrant(key: string): Promise<SparkAccountResult> {
    return this.accountCall(async () => {
      await firstValueFrom(this.http.post<void>(`${this.config.apiBasePath}/manage/agents/revoke`, { key }));
    });
  }

  /** `POST /manage/agents/applications/revoke` — revokes an entry another package contributed. */
  revokeConnectedApplication(source: string, id: string): Promise<SparkAccountResult> {
    return this.accountCall(async () => {
      await firstValueFrom(this.http.post<void>(`${this.config.apiBasePath}/manage/agents/applications/revoke`, { source, id }));
    });
  }

  private async accountCall<T>(call: () => Promise<T>): Promise<SparkAccountResult<T>> {
    try {
      const value = await call();
      return { success: true, value };
    } catch (response: unknown) {
      const http = response as { status?: number; error?: unknown };
      const body = (http?.error ?? null) as { error?: unknown; errors?: Record<string, string[] | string> } | null;
      const errors: Record<string, string[]> = {};
      if (body && typeof body === 'object' && body.errors && typeof body.errors === 'object') {
        for (const [key, value] of Object.entries(body.errors)) errors[key] = Array.isArray(value) ? value : [String(value)];
      }
      return {
        success: false,
        status: http?.status,
        error: body && typeof body === 'object' && typeof body.error === 'string' ? body.error : undefined,
        errors: Object.keys(errors).length ? errors : undefined,
      };
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Passkeys (WebAuthn)
  //
  // Sign-in is two round trips: ask the server for options, hand them to the authenticator, post what
  // it produced back. The server keeps the challenge itself — nothing below carries it, and nothing
  // below may start to, because a client that can choose its own challenge can replay an assertion.
  //
  // Managing the signed-in user's passkeys is not here: it is the generic passkeys page
  // (`/po/passkeys/me`), whose Add action runs the enrollment ceremony through the `webauthn.create`
  // client method (`sparkAuthClientMethods`).
  // ---------------------------------------------------------------------------------------------

  /**
   * Signs in with a passkey.
   *
   * ⚠️ Takes no username, and must not grow one. The server's request-options endpoint refuses to
   * accept an identity precisely so that its response cannot reveal whether an account exists; the
   * browser offers whatever discoverable credential it holds, and the account is resolved from the
   * credential afterwards.
   */
  async signInWithPasskey(): Promise<SparkPasskeyResult> {
    if (!passkeysSupported()) return { success: false, error: 'unsupported' };

    try {
      const optionsJson = await firstValueFrom(
        this.http.post(`${this.config.apiBasePath}/passkeys/request-options`, {}, { responseType: 'text' }));

      const options = PublicKeyCredential.parseRequestOptionsFromJSON(JSON.parse(optionsJson));
      const credential = await navigator.credentials.get({ publicKey: options });
      if (!credential) return { success: false, error: 'no_credential' };

      await firstValueFrom(
        this.http.post<void>(`${this.config.apiBasePath}/passkeys/sign-in`, {
          credentialJson: JSON.stringify(credential),
        }));

      await this.csrfRefresh();
      await this.checkAuth();
      return { success: true };
    } catch (error) {
      return { success: false, error: this.passkeyError(error) };
    }
  }

  /** {@link sparkPasskeyError}; shared with the `webauthn.create` client method. */
  private passkeyError(error: unknown): SparkPasskeyError {
    return sparkPasskeyError(error);
  }
}
