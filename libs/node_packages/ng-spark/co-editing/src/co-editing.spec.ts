import { HttpErrorResponse } from '@angular/common/http';
import type { LiveChannelEvent } from '@mintplayer/ng-spark/models';
import { Subject, type Observable } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CoEditSession, type CoEditNews, type CoEditSessionHost, type CoEditSessionOptions, type KeptSave } from './co-edit-session';
import { PartLeases, type LeaseAnswer, type LeaseCall, type PartLeasesOptions, type PartsNews } from './part-leases';

// The abilities beside what Mercator does (its own specs cover that): each is an option, or news that only a server with users sends.

const [ONE, TWO] = ['one', 'two'];
const later = (): string => new Date(Date.now() + 120_000).toISOString();

/** A server with one other holder, of the parts in `theirs`. */
const answerTo = (theirs: ReadonlySet<string>, { parts = [], force }: LeaseCall): LeaseAnswer => ({
  held: parts.filter((part) => force === true || !theirs.has(part)),
  elsewhere: parts.filter((part) => force !== true && theirs.has(part)).map((part) => ({ part, expires: later(), name: 'Ann' })),
  expires: later(),
  version: null,
});

function leasesWith(options: PartLeasesOptions, onScreen = true) {
  const calls: [string, LeaseCall][] = [];
  const told: PartsNews[] = [];
  const theirs = new Set<string>();
  const leases = new PartLeases(
    {
      origin: 'me',
      call: (path, call) => {
        calls.push([path, call]);
        return Promise.resolve(path === 'lease/release' ? null : answerTo(theirs, call));
      },
      tell: (news) => void told.push(news),
      saveAll: () => Promise.resolve(true),
      onScreen: () => onScreen,
      changed: () => undefined,
    },
    options,
  );
  return { leases, calls, told, theirs };
}

const settle = () => vi.advanceTimersByTimeAsync(0);

describe('PartLeases', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('takes a part only when it is edited, on demand', async () => {
    const { leases, calls } = leasesWith({ claims: 'on-demand' });
    leases.start([ONE, TWO], ONE);
    await settle();
    expect(calls).toEqual([]);

    expect(await leases.claim()).toBe(true);
    expect(calls).toEqual([['lease', { parts: [ONE] }]]);
    expect(leases.status()).toBe('editing');
    expect(leases.holds(TWO)).toBe(false);
    leases.stop();
  });

  it('does not keep a refused claim, and tells who has the part', async () => {
    const { leases, theirs } = leasesWith({ claims: 'on-demand' });
    theirs.add(ONE);
    leases.start([ONE, TWO], ONE);

    expect(await leases.claim(ONE)).toBe(false);
    expect(leases.holders().get(ONE)).toBe('Ann');
    theirs.clear();
    leases.heard('released', [ONE], 'other', null, null);
    await settle();
    expect(leases.holds(ONE)).toBe(false);
    expect(leases.elsewhere().has(ONE)).toBe(false);
    leases.stop();
  });

  it('lets go what a command took for itself, on demand', async () => {
    const { leases, calls } = leasesWith({ claims: 'on-demand' });
    leases.start([ONE, TWO], ONE);
    await leases.claim(ONE);

    expect((await leases.borrow([ONE, TWO])).held).toEqual([ONE, TWO]);
    leases.commandDone();
    await settle();

    expect(calls.at(-1)).toEqual(['lease/release', { parts: [TWO] }]);
    expect(leases.holds(ONE)).toBe(true);
    expect(leases.holds(TWO)).toBe(false);
    leases.stop();
  });

  it('asks a hidden holder, when it is to', async () => {
    const { leases } = leasesWith({ askWhenHidden: true }, false);
    leases.start([ONE], ONE);
    await settle();

    leases.heard('request', [ONE], 'other', 'edit', null, 'Bob');

    expect(leases.asked()).toEqual({ origin: 'other', part: ONE, name: 'Bob' });
    leases.stop();
  });

  it.each(['give', 'keep'] as const)('answers for a holder who does not, after the time limit: %s', async (then) => {
    const { leases, calls } = leasesWith({ handOverLimit: { ms: 20_000, then } });
    leases.start([ONE], ONE);
    await settle();
    leases.heard('request', [ONE], 'other', 'edit', null);
    expect(leases.asked()?.until).toBe(Date.now() + 20_000);

    await vi.advanceTimersByTimeAsync(20_000);

    expect(leases.asked()).toBeNull();
    expect(leases.holds(ONE)).toBe(then === 'keep');
    expect(calls.some(([path]) => path === 'lease/release')).toBe(then === 'give');
    leases.stop();
  });

  it('takes a part by force', async () => {
    const { leases, calls, theirs } = leasesWith({});
    theirs.add(ONE);
    leases.start([ONE], ONE);
    await settle();

    await leases.ask({ force: true });

    expect(calls.at(-1)).toEqual(['lease/request', { parts: [ONE], for: 'edit', force: true }]);
    expect(leases.status()).toBe('editing');
    leases.stop();
  });
});

type Save = { readonly version: number };

class Session extends CoEditSession<Save, Save, CoEditNews> {
  readonly channel = new Subject<LiveChannelEvent<CoEditNews>>();
  released = 0;

  constructor(options: CoEditSessionOptions = {}) {
    super(options);
  }

  open(host: CoEditSessionHost<Save>): void {
    this.begin({ version: 1, parts: [ONE], inView: ONE }, host);
  }

  news(message: CoEditNews): void {
    this.channel.next({ type: 'message', message });
  }

  protected follow(): Observable<LiveChannelEvent<CoEditNews>> {
    return this.channel;
  }
  protected savesSince(): Promise<readonly KeptSave<Save>[]> {
    return Promise.reject(new HttpErrorResponse({ status: 409 }));
  }
  protected postLease(_path: string, call: LeaseCall): Promise<LeaseAnswer> {
    return Promise.resolve(answerTo(new Set(), call));
  }
  protected releaseAll(): void {
    this.released++;
  }
  protected releaseOnExit(): void {}
}

describe('CoEditSession', () => {
  let session: Session;
  let lost: string[];
  const host = (more: Partial<CoEditSessionHost<Save>> = {}): CoEditSessionHost<Save> => ({
    takeSave: () => undefined,
    saved: () => undefined,
    saveFailed: () => undefined,
    remote: () => undefined,
    parts: (news) => void lost.push(...news.lost),
    borrowed: () => undefined,
    ...more,
  });

  beforeEach(() => {
    vi.useFakeTimers();
    lost = [];
    session = new Session();
  });
  afterEach(() => {
    session.stop();
    vi.useRealTimers();
  });

  it('stops everything when the user has no access any more', async () => {
    const accessLost = vi.fn();
    session.open(host({ accessLost }));
    await settle();

    session.news({ type: 'access-lost' });

    expect(session.accessLost()).toBe(true);
    expect(session.editing).toBe(false);
    expect(lost).toContain(ONE);
    expect(accessLost).toHaveBeenCalledOnce();
    session.edited(true);
    expect(await session.whenSaved()).toBe(false);
    session.stop();
    expect(session.released).toBe(0);
  });

  it('keeps the unsaved edits after missed saves, when the editor can move them', async () => {
    const takeSave = vi.fn();
    const rebase = vi.fn(() => Promise.resolve<number | null>(9));
    session.open(host({ takeSave, rebase }));
    await settle();
    session.edited(true);

    session.news({ type: 'state', version: 9 });
    await settle();

    expect(rebase).toHaveBeenCalledOnce();
    expect(session.save()).toBe('unsaved');
    expect(takeSave).toHaveBeenCalled();
  });

  it.each([undefined, () => Promise.resolve(null)])('is a conflict when the edits cannot be moved', async (rebase) => {
    session.open(host(rebase === undefined ? {} : { rebase }));
    await settle();
    session.edited(true);

    session.news({ type: 'state', version: 9 });
    await settle();

    expect(session.save()).toBe('conflict');
  });
});
