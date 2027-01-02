import { TestBed } from '@angular/core/testing';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import {
  HttpClient,
  provideHttpClient,
  withInterceptors,
} from '@angular/common/http';
import { provideRouter, Router, Routes } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { describe, expect, it, beforeEach, vi } from 'vitest';

import { sparkAuthInterceptor } from './spark-auth.interceptor';
import { SparkReauthenticationService } from '@mintplayer/ng-spark/auth/reauthentication';
import { SPARK_AUTH_CONFIG, defaultSparkAuthConfig } from '@mintplayer/ng-spark/auth/models';
import { nextNavigationEnd, StubComponent } from '../../src/test-utils';

const routes: Routes = [
  { path: '', pathMatch: 'full', component: StubComponent },
  { path: 'login', component: StubComponent },
  { path: 'protected/page', component: StubComponent },
  { path: 'current/page', component: StubComponent },
];

describe('sparkAuthInterceptor', () => {
  let http: HttpClient;
  let httpTesting: HttpTestingController;
  let harness: RouterTestingHarness;
  const prove = vi.fn();

  beforeEach(async () => {
    prove.mockReset();
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        provideHttpClient(withInterceptors([sparkAuthInterceptor])),
        provideHttpClientTesting(),
        { provide: SPARK_AUTH_CONFIG, useValue: defaultSparkAuthConfig },
        { provide: SparkReauthenticationService, useValue: { prove } },
      ],
    });
    harness = await RouterTestingHarness.create();
    // Drive the harness to a known starting URL so router.url has the value
    // the interceptor will store as returnUrl.
    await harness.navigateByUrl('/current/page');

    http = TestBed.inject(HttpClient);
    httpTesting = TestBed.inject(HttpTestingController);
  });

  describe('a 403 reauthentication_required', () => {
    const forbidden = { status: 403, statusText: 'Forbidden' };
    const post = (body: unknown) => new Promise<unknown>((resolve, reject) => {
      http.post('/spark/auth/manage/info', body).subscribe({ next: resolve, error: reject });
    });

    for (const answer of [{ error: 'reauthentication_required' }, { result: { error: 'reauthentication_required' }, operations: [] }]) {
      it(`asks who the user is and sends the request again (${'result' in answer ? 'an envelope' : 'a plain answer'})`, async () => {
        prove.mockResolvedValue(true);
        const done = post({ newEmail: 'a@b.c' });
        httpTesting.expectOne('/spark/auth/manage/info').flush(answer, forbidden);
        const again = await vi.waitFor(() => httpTesting.expectOne('/spark/auth/manage/info'));
        expect(again.request.body).toEqual({ newEmail: 'a@b.c' });
        again.flush({ ok: true });
        expect(await done).toEqual({ ok: true });
        expect(prove).toHaveBeenCalledTimes(1);
      });
    }

    it('sends it again once only', async () => {
      prove.mockResolvedValue(true);
      const done = post({});
      httpTesting.expectOne('/spark/auth/manage/info').flush({ error: 'reauthentication_required' }, forbidden);
      (await vi.waitFor(() => httpTesting.expectOne('/spark/auth/manage/info'))).flush({ error: 'reauthentication_required' }, forbidden);
      await expect(done).rejects.toMatchObject({ status: 403 });
      expect(prove).toHaveBeenCalledTimes(1);
    });

    it('keeps the refusal when the user cancels', async () => {
      prove.mockResolvedValue(false);
      const done = post({});
      httpTesting.expectOne('/spark/auth/manage/info').flush({ error: 'reauthentication_required' }, forbidden);
      await expect(done).rejects.toMatchObject({ status: 403 });
      httpTesting.expectNone('/spark/auth/manage/info');
    });

    it('asks nothing for a request that brought a wrong password, or for another refusal', async () => {
      const wrong = post({ password: 'x' });
      httpTesting.expectOne('/spark/auth/manage/info').flush({ error: 'reauthentication_required' }, forbidden);
      await expect(wrong).rejects.toMatchObject({ status: 403 });
      const other = post({});
      httpTesting.expectOne('/spark/auth/manage/info').flush({ error: 'no' }, forbidden);
      await expect(other).rejects.toMatchObject({ status: 403 });
      expect(prove).not.toHaveBeenCalled();
    });
  });

  it('passes successful responses through untouched (no navigation)', async () => {
    const promise = new Promise<unknown>((resolve, reject) => {
      http.get('/some/data').subscribe({ next: resolve, error: reject });
    });

    httpTesting.expectOne('/some/data').flush({ ok: true });

    await expect(promise).resolves.toEqual({ ok: true });
    expect(TestBed.inject(Router).url).toBe('/current/page');
  });

  it('navigates to the login URL on a 401 from a non-api endpoint', async () => {
    const navigated = nextNavigationEnd();
    http.get('/some/protected/page').subscribe({ error: () => undefined });

    httpTesting.expectOne('/some/protected/page')
      .flush(null, { status: 401, statusText: 'Unauthorized' });

    await navigated;

    // returnUrl is the URL the user was on when the 401 fired
    expect(TestBed.inject(Router).url).toBe('/login?returnUrl=%2Fcurrent%2Fpage');
  });

  it('keeps the way back when another request is refused on the sign-in page', async () => {
    await harness.navigateByUrl('/login?returnUrl=%2Fcurrent%2Fpage');
    http.get('/some/protected/page').subscribe({ error: () => undefined });
    httpTesting.expectOne('/some/protected/page').flush(null, { status: 401, statusText: 'Unauthorized' });
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(TestBed.inject(Router).url).toBe('/login?returnUrl=%2Fcurrent%2Fpage');
  });

  // #721 Dec12 (amends R2-L4): a section link survives the sign-in hop. The query string is still dropped, and so is any
  // fragment that is not a section id.
  async function returnUrlAfter401(from: string): Promise<string | null> {
    await harness.navigateByUrl(from);
    const navigated = nextNavigationEnd();
    http.get('/some/protected/page').subscribe({ error: () => undefined });
    httpTesting.expectOne('/some/protected/page').flush(null, { status: 401, statusText: 'Unauthorized' });
    await navigated;
    return TestBed.inject(Router).parseUrl(TestBed.inject(Router).url).queryParamMap.get('returnUrl');
  }

  it('keeps a section-id fragment on the returnUrl and still drops the query string (#721)', async () => {
    expect(await returnUrlAfter401('/current/page?q=draft#career')).toBe('/current/page#career');
    expect(await returnUrlAfter401('/current/page#account-repositories')).toBe('/current/page#account-repositories');
  });

  it('keeps the page language on the returnUrl, and nothing else of the query string (#721 Dec13)', async () => {
    expect(await returnUrlAfter401('/current/page?q=draft&lang=nl#career')).toBe('/current/page?lang=nl#career');
    expect(await returnUrlAfter401('/current/page?lang=nl%20x')).toBe('/current/page');
  });

  it('drops a fragment that is no section id (#721)', async () => {
    expect(await returnUrlAfter401('/current/page#access_token=secret')).toBe('/current/page');
    expect(await returnUrlAfter401('/current/page#Draft%20text')).toBe('/current/page');
    expect(await returnUrlAfter401('/current/page#a-b#c')).toBe('/current/page');
    expect(await returnUrlAfter401(`/current/page#${'a'.repeat(65)}`)).toBe('/current/page');
  });

  it('does NOT navigate on a 401 from an api endpoint (no redirect loop)', () => {
    http.get('/spark/auth/me').subscribe({ error: () => undefined });

    httpTesting.expectOne('/spark/auth/me')
      .flush(null, { status: 401, statusText: 'Unauthorized' });

    expect(TestBed.inject(Router).url).toBe('/current/page');
  });

  it('does not navigate on non-401 errors (e.g. 500)', () => {
    http.get('/some/data').subscribe({ error: () => undefined });

    httpTesting.expectOne('/some/data')
      .flush(null, { status: 500, statusText: 'Server Error' });

    expect(TestBed.inject(Router).url).toBe('/current/page');
  });

  it('does not navigate on 403 (forbidden, not auth-required)', () => {
    http.get('/some/data').subscribe({ error: () => undefined });

    httpTesting.expectOne('/some/data')
      .flush(null, { status: 403, statusText: 'Forbidden' });

    expect(TestBed.inject(Router).url).toBe('/current/page');
  });
});
