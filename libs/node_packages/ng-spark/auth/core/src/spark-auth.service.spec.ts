import { TestBed } from '@angular/core/testing';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { provideHttpClient } from '@angular/common/http';
import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';

import { SparkAuthService } from './spark-auth.service';
import { SPARK_AUTH_CONFIG, defaultSparkAuthConfig } from '@mintplayer/ng-spark/auth/models';
import { SparkLiveService } from '@mintplayer/ng-spark/services';

/** Microtask flush — let pending awaited Promises resolve before the next HTTP expectation. */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('SparkAuthService', () => {
  let service: SparkAuthService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: SPARK_AUTH_CONFIG, useValue: defaultSparkAuthConfig },
      ],
    });
    service = TestBed.inject(SparkAuthService);
    http = TestBed.inject(HttpTestingController);

    // Service constructor calls checkAuth() — flush the initial /me call as 401
    http.expectOne('/spark/auth/me').flush(null, { status: 401, statusText: 'Unauthorized' });
  });

  afterEach(() => vi.unstubAllGlobals());

  it('starts unauthenticated', () => {
    expect(service.isAuthenticated()).toBe(false);
    expect(service.user()).toBeNull();
  });

  it('replaces the live socket when somebody else is signed in than before, and only then', async () => {
    const reconnect = vi.spyOn(TestBed.inject(SparkLiveService), 'reconnect').mockImplementation(() => undefined);
    const me = async (answer: (request: ReturnType<typeof http.expectOne>) => void) => {
      const checked = service.checkAuth();
      answer(http.expectOne('/spark/auth/me'));
      await checked;
      return reconnect.mock.calls.length;
    };
    const ann = { isAuthenticated: true, userName: 'ann', email: 'ann@example.com', roles: [] };

    expect(await me((request) => request.flush(ann))).toBe(1);
    expect(await me((request) => request.flush({ ...ann, roles: ['Admins'] }))).toBe(1);
    // No connection: nobody said that ann signed out.
    expect(await me((request) => request.error(new ProgressEvent('error')))).toBe(1);
    expect(await me((request) => request.flush(ann))).toBe(1);

    const left = service.logout();
    http.expectOne('/spark/auth/logout').flush(null);
    await flush();
    http.expectOne('/spark/auth/csrf-refresh').flush(null);
    await left;
    expect(reconnect).toHaveBeenCalledTimes(2);
    expect(await me((request) => request.flush(null, { status: 401, statusText: 'Unauthorized' }))).toBe(2);
  });

  // The cookie is gone for every tab, but a page and its open socket go on as the user they began with.
  it('has the other tabs ask the server when somebody signs out, each once', async () => {
    const tabs = new Set<Channel>();
    class Channel {
      onmessage: (() => void) | null = null;
      constructor() {
        tabs.add(this);
      }
      postMessage(): void {
        for (const tab of [...tabs]) if (tab !== this) tab.onmessage?.();
      }
      close(): void {
        tabs.delete(this);
      }
    }
    vi.stubGlobal('BroadcastChannel', Channel);
    const reconnect = vi.spyOn(TestBed.inject(SparkLiveService), 'reconnect').mockImplementation(() => undefined);
    const ann = { isAuthenticated: true, userName: 'ann', email: 'ann@example.com', roles: [] };
    const open = [1, 2, 3].map(() => TestBed.runInInjectionContext(() => new SparkAuthService()));
    for (const request of http.match('/spark/auth/me')) request.flush(ann);
    await flush();
    expect(open.map((one) => one.isAuthenticated())).toEqual([true, true, true]);
    expect(reconnect).not.toHaveBeenCalled();

    const left = open[0].logout();
    http.expectOne('/spark/auth/logout').flush(null);
    await flush();
    http.expectOne('/spark/auth/csrf-refresh').flush(null);
    await left;
    const asked = http.match('/spark/auth/me');
    expect(asked).toHaveLength(2);
    for (const request of asked) request.flush(null, { status: 401, statusText: 'Unauthorized' });
    await flush();
    expect(open.map((one) => one.isAuthenticated())).toEqual([false, false, false]);
    expect(reconnect).toHaveBeenCalledTimes(3);
    // Who was told doesn't tell it on.
    http.expectNone('/spark/auth/me');
  });

  it('login posts credentials, refreshes csrf, then re-checks auth', async () => {
    const promise = service.login('user@example.com', 'password123');

    const loginReq = http.expectOne('/spark/auth/login?useCookies=true');
    expect(loginReq.request.method).toBe('POST');
    expect(loginReq.request.body).toEqual({ email: 'user@example.com', password: 'password123' });
    loginReq.flush(null);
    await flush();

    http.expectOne('/spark/auth/csrf-refresh').flush(null);
    await flush();

    http.expectOne('/spark/auth/me').flush({
      isAuthenticated: true,
      userName: 'user',
      email: 'user@example.com',
      roles: [],
    });

    await promise;

    expect(service.isAuthenticated()).toBe(true);
    expect(service.user()?.email).toBe('user@example.com');
  });

  it('login without rememberMe asks for a session cookie, and its 2FA step does too', async () => {
    // MapIdentityApi: useCookies=true alone is a persistent cookie; useSessionCookies=true makes
    // it a session cookie with no Expires.
    const first = service.login('moduser', 'pw', false);
    http.expectOne('/spark/auth/login?useCookies=true&useSessionCookies=true').flush(
      { detail: 'RequiresTwoFactor' }, { status: 401, statusText: 'Unauthorized' });
    await expect(first).rejects.toBeTruthy();

    const promise = service.loginTwoFactor('123456');
    http.expectOne('/spark/auth/login?useCookies=true&useSessionCookies=true').flush(null);
    await flush();
    http.expectOne('/spark/auth/csrf-refresh').flush(null);
    await flush();
    http.expectOne('/spark/auth/me').flush({ isAuthenticated: true, userName: 'u', email: 'u@x', roles: [] });
    await promise;
  });

  it('login propagates server errors', async () => {
    const promise = service.login('user@example.com', 'wrong');

    http.expectOne('/spark/auth/login?useCookies=true')
      .flush({ detail: 'Invalid credentials' }, { status: 401, statusText: 'Unauthorized' });

    await expect(promise).rejects.toBeDefined();
  });

  it('loginTwoFactor posts the 2FA code', async () => {
    const promise = service.loginTwoFactor('123456');

    const req = http.expectOne('/spark/auth/login?useCookies=true');
    expect(req.request.body).toEqual({ twoFactorCode: '123456', twoFactorRecoveryCode: undefined });
    req.flush(null);
    await flush();

    http.expectOne('/spark/auth/csrf-refresh').flush(null);
    await flush();

    http.expectOne('/spark/auth/me').flush({
      isAuthenticated: true, userName: 'u', email: 'u@x', roles: [],
    });

    await promise;
    expect(service.isAuthenticated()).toBe(true);
  });

  it('loginTwoFactor repeats the credentials of the login that required two-factor', async () => {
    // MapIdentityApi's LoginRequest requires email and password on the 2FA step too; without them
    // it answers 400 and a two-factor account could never sign in.
    const first = service.login('moduser', 'pw');
    http.expectOne('/spark/auth/login?useCookies=true').flush(
      { detail: 'RequiresTwoFactor' }, { status: 401, statusText: 'Unauthorized' });
    await expect(first).rejects.toBeTruthy();

    const promise = service.loginTwoFactor('123456');
    const req = http.expectOne('/spark/auth/login?useCookies=true');
    expect(req.request.body).toEqual({
      email: 'moduser', password: 'pw', twoFactorCode: '123456', twoFactorRecoveryCode: undefined,
    });
    req.flush(null);
    await flush();
    http.expectOne('/spark/auth/csrf-refresh').flush(null);
    await flush();
    http.expectOne('/spark/auth/me').flush({ isAuthenticated: true, userName: 'u', email: 'u@x', roles: [] });
    await promise;

    // The credentials are not kept after the second step.
    const again = service.loginTwoFactor('654321');
    const second = http.expectOne('/spark/auth/login?useCookies=true');
    expect(second.request.body.email).toBeUndefined();
    expect(second.request.body.password).toBeUndefined();
    second.flush(null);
    await flush();
    http.expectOne('/spark/auth/csrf-refresh').flush(null);
    await flush();
    http.expectOne('/spark/auth/me').flush({ isAuthenticated: true, userName: 'u', email: 'u@x', roles: [] });
    await again;
  });

  it('loginTwoFactor accepts a recovery code', async () => {
    const promise = service.loginTwoFactor('', 'RECOVERY-CODE');

    const req = http.expectOne('/spark/auth/login?useCookies=true');
    expect(req.request.body.twoFactorRecoveryCode).toBe('RECOVERY-CODE');
    req.flush(null);
    await flush();

    http.expectOne('/spark/auth/csrf-refresh').flush(null);
    await flush();

    http.expectOne('/spark/auth/me').flush({
      isAuthenticated: true, userName: 'u', email: 'u@x', roles: [],
    });

    await promise;
  });

  it('register posts email, password and user name', async () => {
    const promise = service.register('new@example.com', 'pw', 'newbie');

    const req = http.expectOne('/spark/auth/register');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ email: 'new@example.com', password: 'pw', userName: 'newbie' });
    req.flush(null);

    await promise;
  });

  it('logout clears the user signal after csrf refresh', async () => {
    // arrange: authenticate first
    const loginPromise = service.login('user@x', 'pw');
    http.expectOne('/spark/auth/login?useCookies=true').flush(null);
    await flush();
    http.expectOne('/spark/auth/csrf-refresh').flush(null);
    await flush();
    http.expectOne('/spark/auth/me').flush({
      isAuthenticated: true, userName: 'u', email: 'u@x', roles: [],
    });
    await loginPromise;
    expect(service.isAuthenticated()).toBe(true);

    // act
    const logoutPromise = service.logout();
    http.expectOne('/spark/auth/logout').flush(null);
    await flush();
    http.expectOne('/spark/auth/csrf-refresh').flush(null);
    await logoutPromise;

    expect(service.isAuthenticated()).toBe(false);
    expect(service.user()).toBeNull();
  });

  it('checkAuth sets the user on a successful /me response', async () => {
    const promise = service.checkAuth();
    http.expectOne('/spark/auth/me').flush({
      isAuthenticated: true,
      userName: 'jane',
      email: 'jane@example.com',
      roles: ['admin'],
    });

    const result = await promise;

    expect(result?.userName).toBe('jane');
    expect(service.user()?.roles).toEqual(['admin']);
  });

  it('checkAuth sets user to null on a 401 response', async () => {
    const promise = service.checkAuth();
    http.expectOne('/spark/auth/me').flush(null, { status: 401, statusText: 'Unauthorized' });

    const result = await promise;

    expect(result).toBeNull();
    expect(service.user()).toBeNull();
  });

  it('forgotPassword posts the email', async () => {
    const promise = service.forgotPassword('forgot@example.com');

    const req = http.expectOne('/spark/auth/forgotPassword');
    expect(req.request.body).toEqual({ email: 'forgot@example.com' });
    req.flush(null);

    await promise;
  });

  it('resetPassword posts email, code and new password', async () => {
    const promise = service.resetPassword('user@example.com', 'CODE-123', 'newPw');

    const req = http.expectOne('/spark/auth/resetPassword');
    expect(req.request.body).toEqual({
      email: 'user@example.com',
      resetCode: 'CODE-123',
      newPassword: 'newPw',
    });
    req.flush(null);

    await promise;
  });

  it('uses configured apiBasePath when overridden', async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: SPARK_AUTH_CONFIG, useValue: { ...defaultSparkAuthConfig, apiBasePath: '/custom/auth' } },
      ],
    });
    const customService = TestBed.inject(SparkAuthService);
    const customHttp = TestBed.inject(HttpTestingController);

    customHttp.expectOne('/custom/auth/me').flush(null, { status: 401, statusText: 'Unauthorized' });

    const promise = customService.forgotPassword('a@b.c');
    customHttp.expectOne('/custom/auth/forgotPassword').flush(null);
    await promise;
  });
});
