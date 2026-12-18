import { ApplicationInitStatus } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideHttpClient } from '@angular/common/http';
import { webcrypto } from 'node:crypto';
import { SPARK_AUTH_CONFIG, defaultSparkAuthConfig } from '@mintplayer/ng-spark/auth/models';
import { SparkAuthService } from './spark-auth.service';
import { provideSparkAccountScope } from './spark-account-scope';

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const KEY = 'test-account-scope';
const alice = { isAuthenticated: true, userName: 'alice', email: 'alice@example.com', roles: [] };
const bob = { isAuthenticated: true, userName: 'bob', email: 'bob@example.com', roles: [] };

describe('provideSparkAccountScope (docs/mercator_PRD.md §5.26)', () => {
  let http: HttpTestingController;
  let clears: number;
  /** The hashes the scope asked for: Node's SHA-256 runs on another thread, so no number of timer turns is sure to cover it. */
  const digests: Promise<unknown>[] = [];
  let digestSpy: { mockRestore(): void } | undefined;

  beforeAll(() => {
    // jsdom's crypto has no subtle; the browser's has.
    if (!globalThis.crypto?.subtle) vi.stubGlobal('crypto', webcrypto);
    const subtle = globalThis.crypto.subtle;
    const digest = subtle.digest.bind(subtle);
    digestSpy = vi.spyOn(subtle, 'digest').mockImplementation((...args: Parameters<SubtleCrypto['digest']>) => {
      const hashed = digest(...args);
      digests.push(hashed);
      return hashed;
    });
  });

  afterAll(() => digestSpy?.mockRestore());

  async function start(): Promise<SparkAuthService> {
    clears = 0;
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: SPARK_AUTH_CONFIG, useValue: defaultSparkAuthConfig },
        provideSparkAccountScope(KEY, () => {
          clears++;
        }),
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    http = TestBed.inject(HttpTestingController);
    return TestBed.inject(SparkAuthService);
  }

  /**
   * Lets the answer set the user and runs the effect. The rescope it queues hashes the name, so this waits for every hash asked
   * for, however long a busy machine takes (CI, 2026-12-16: two timer turns were not enough), then for the clear and the record.
   */
  async function settle(): Promise<void> {
    await flush();
    TestBed.tick();
    await flush();
    await Promise.all(digests);
    await flush();
  }

  beforeEach(() => localStorage.removeItem(KEY));
  afterEach(() => TestBed.resetTestingModule());

  it('waits for the sign-in state, then records the account as a hash, never the name', async () => {
    const auth = await start();
    await settle();
    // `/me` has not answered: a null user is not a sign-out.
    expect(auth.settled()).toBe(false);
    expect(clears).toBe(0);
    expect(localStorage.getItem(KEY)).toBeNull();

    http.expectOne('/spark/auth/me').flush(alice);
    await settle();
    expect(auth.settled()).toBe(true);
    // The first record clears: the data may be an earlier account's.
    expect(clears).toBe(1);
    const recorded = localStorage.getItem(KEY)!;
    expect(recorded).toMatch(/^[0-9a-f]{64}$/);
    expect(recorded).not.toContain('alice');
  });

  it.each([
    ['no connection', 0],
    ['the service worker without a connection', 504],
    ['a server being restarted', 502],
    ['a server error', 500],
  ])('keeps the data when the sign-in check got no answer: %s', async (_, status) => {
    let auth = await start();
    http.expectOne('/spark/auth/me').flush(alice);
    await settle();
    const recorded = localStorage.getItem(KEY);
    TestBed.resetTestingModule();

    auth = await start();
    const check = http.expectOne('/spark/auth/me');
    if (status === 0) check.error(new ProgressEvent('error'));
    else check.flush(null, { status, statusText: 'Failed' });
    await settle();
    expect(auth.settled()).toBe(true);
    expect(auth.user()).toBeNull();
    expect(clears).toBe(0);
    expect(localStorage.getItem(KEY)).toBe(recorded);

    // Back again, as the same account: still nothing to clear. A refusal is an answer, and clears.
    void auth.checkAuth();
    http.expectOne('/spark/auth/me').flush(alice);
    await settle();
    expect(clears).toBe(0);
    void auth.checkAuth();
    http.expectOne('/spark/auth/me').flush(null, { status: 401, statusText: 'Unauthorized' });
    await settle();
    expect(clears).toBe(1);
    expect(localStorage.getItem(KEY)).toBe('anonymous');
  });

  it('keeps the data for the same account, and clears it for a sign-out or another account', async () => {
    let auth = await start();
    http.expectOne('/spark/auth/me').flush(alice);
    await settle();
    TestBed.resetTestingModule();

    // The same account on the next visit: nothing to clear.
    auth = await start();
    http.expectOne('/spark/auth/me').flush(alice);
    await settle();
    expect(clears).toBe(0);

    // Another account in the same tab.
    void auth.checkAuth();
    http.expectOne('/spark/auth/me').flush(bob);
    await settle();
    expect(clears).toBe(1);

    // A sign-out.
    void auth.logout();
    http.expectOne('/spark/auth/logout').flush(null);
    await flush();
    http.expectOne('/spark/auth/csrf-refresh').flush(null);
    await settle();
    expect(clears).toBe(2);
    expect(localStorage.getItem(KEY)).toBe('anonymous');
  });
});
