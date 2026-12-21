import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import type { SaveBatch } from '@mintplayer/mercator-render';
import type { LiveChannelEvent } from '@mintplayer/ng-spark/models';
import { SparkLiveService } from '@mintplayer/ng-spark/services';
import { defer, of, Subject, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DrawingEditSession } from './drawing-edit-session';
import type { DrawingNews } from './drawing-news';
import { WHOLE } from './drawing-parts';

// What the page waits for before it shows something else (docs/mercator_command_ui_PRD.md D65): the last edit of a drawing left within a second
// was lost, for its save was still to come. And what it does with the news of the drawing (docs/spark_live_channels_PRD.md §6.4).

describe('DrawingEditSession', () => {
  let session: DrawingEditSession;
  /** The worker: the edits it was told of and has not saved, and the saves asked of it that it has not answered. */
  let waiting: number;
  let asked: number;
  let patch: ReturnType<typeof vi.fn>;
  let post: ReturnType<typeof vi.fn>;
  let get: ReturnType<typeof vi.fn>;
  /** The drawing's channel, and what the worker was told, in order. */
  let channel: Subject<LiveChannelEvent<DrawingNews>>;
  let told: string[];
  /** Whether another tab has the drawing. */
  let elsewhere: boolean;
  const batch = { version: 1, ops: [], cells: [], entityCount: 1 } as unknown as SaveBatch;
  const handles = { next: 256, end: null, seed: 256 };
  const expires = (): string => new Date(Date.now() + 120_000).toISOString();

  /** The worker answers one request, in turn. */
  const answer = (): void => {
    asked--;
    const edits = waiting;
    waiting = 0;
    void session.send(edits === 0 ? null : batch, edits > 0, null, { parts: [WHOLE], gone: [] }, handles);
  };
  const edit = (): void => {
    session.mayEdit();
    waiting++;
  };

  const news = (message: DrawingNews): void => channel.next({ type: 'message', message });
  const saved = (version: number, origin = 'other'): void => news({ type: 'saved', version, origin, entities: true });
  const kept = (...saves: [version: number, origin: string][]) => of({ saves: saves.map(([version, origin]) => ({ version, origin, ops: [], cells: [], entityCount: null })) });
  const since = (): number[] => get.mock.calls.map(([, { params }]) => (params as { since: number }).since);

  beforeEach(async () => {
    waiting = asked = 0;
    told = [];
    channel = new Subject();
    elsewhere = false;
    patch = vi.fn(() => of({ version: 2 }));
    post = vi.fn(() => of({ held: elsewhere ? [] : [WHOLE], elsewhere: elsewhere ? [{ part: WHOLE, expires: expires() }] : [], expires: expires(), handles: { from: 256, end: null }, version: null }));
    get = vi.fn(() => of({ saves: [] }));
    const watchChannel = vi.fn(() => defer(() => channel));
    TestBed.configureTestingModule({
      providers: [DrawingEditSession, { provide: HttpClient, useValue: { post, patch, get } }, { provide: SparkLiveService, useValue: { watchChannel } }],
    });
    session = TestBed.inject(DrawingEditSession);
    session.start('key', { version: 1, crs: 'EPSG:31370', handles, parts: [WHOLE], inView: WHOLE }, {
      takeSave: () => void asked++,
      saved: (version) => told.push(`saved ${version}`),
      saveFailed: () => {
        told.push('failed');
        waiting++;
      },
      remote: ({ version }) => told.push(`remote ${version}`),
      parts: ({ lost }) => void (lost.includes(WHOLE) && told.push('lost')),
      borrowed: () => undefined,
      rasterStored: (name, version) => told.push(`raster ${name} ${version}`),
    });
    expect(watchChannel).toHaveBeenCalledWith('drawing', 'key');
    channel.next({ type: 'open' });
    news({ type: 'state', version: 1, crs: 'EPSG:31370' });
    await vi.waitFor(() => expect(session.editing).toBe(true));
  });
  afterEach(() => {
    session.stop();
    vi.unstubAllGlobals();
  });

  it('lets go of the drawing when its page closes, and takes it again when the browser shows the page once more', async () => {
    const fetched = vi.fn(() => Promise.resolve(new Response()));
    vi.stubGlobal('fetch', fetched);
    const taken = post.mock.calls.length;
    dispatchEvent(new PageTransitionEvent('pagehide'));
    expect(fetched).toHaveBeenCalledExactlyOnceWith('/api/mercator/drawings/key/lease/release', expect.objectContaining({ method: 'POST', keepalive: true, body: JSON.stringify({ origin: session.origin }) }));
    expect(post.mock.calls.length).toBe(taken);
    dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    await vi.waitFor(() => expect(post.mock.calls.length).toBe(taken + 1));
  });

  it('answers at once for a drawing nobody touched', async () => {
    expect(await session.whenSaved()).toBe(true);
    expect(asked).toBe(0);
  });

  it('saves an edit the worker has not told of yet, and waits until it is stored', async () => {
    const stored = new Subject<{ version: number }>();
    patch.mockReturnValueOnce(stored);
    edit();
    // The page still reads "saved": the worker is at work on it.
    expect(session.save()).toBe('saved');
    let left: boolean | null = null;
    void session.whenSaved().then((saved) => (left = saved));
    await vi.waitFor(() => expect(asked).toBe(1));
    answer();
    expect(session.save()).toBe('saving');
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(left).toBeNull();
    stored.next({ version: 2 });
    stored.complete();
    await vi.waitFor(() => expect(asked).toBe(1));
    answer();
    await vi.waitFor(() => expect(left).toBe(true));
    expect(patch).toHaveBeenCalledTimes(1);
  });

  it('waits for the worker and no longer, when what it was asked was no edit', async () => {
    session.mayEdit();
    const left = session.whenSaved();
    await vi.waitFor(() => expect(asked).toBe(1));
    answer();
    expect(await left).toBe(true);
    expect(patch).not.toHaveBeenCalled();
    // It knows now: the next one asks nothing.
    expect(await session.whenSaved()).toBe(true);
    expect(asked).toBe(0);
  });

  // Found in an E2E run of #921: "saved" was still read between a command's end and the worker's word of its edit, so the page was left
  // without the question, and the rectangle just drawn never reached the server.
  it('reads unsaved from the moment a change goes to the worker, before the worker tells of it', async () => {
    session.changing();
    waiting++;
    expect(session.save()).toBe('unsaved');
    session.saveNow();
    await vi.waitFor(() => expect(asked).toBe(1));
    answer();
    expect(session.save()).toBe('saving');
    await vi.waitFor(() => expect(asked).toBe(1));
    answer();
    expect(session.save()).toBe('saved');
    expect(patch).toHaveBeenCalledTimes(1);
  });

  it('does not read saved from a save asked before a change went: the change is still on its way', async () => {
    session.saveNow();
    await vi.waitFor(() => expect(asked).toBe(1));
    session.changing();
    // The worker answers the save it was asked first: nothing to save, for the change comes after it.
    answer();
    expect(session.save()).toBe('unsaved');
    waiting++;
    session.edited(true);
    session.saveNow();
    await vi.waitFor(() => expect(asked).toBe(1));
    answer();
    await vi.waitFor(() => expect(asked).toBe(1));
    answer();
    expect(session.save()).toBe('saved');
    expect(patch).toHaveBeenCalledTimes(1);
  });

  it('reads saved again at once when the worker refuses the change', async () => {
    session.changing();
    // Refused: the worker tells of the command with nothing to save, and is asked at once to be sure.
    session.edited(false);
    expect(session.save()).toBe('unsaved');
    await vi.waitFor(() => expect(asked).toBe(1));
    answer();
    expect(session.save()).toBe('saved');
    expect(patch).not.toHaveBeenCalled();
  });

  it('says so at once when the save fails, and tries again when it is asked again', async () => {
    patch.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 429 })));
    edit();
    const left = session.whenSaved();
    await vi.waitFor(() => expect(asked).toBe(1));
    answer();
    expect(await left).toBe(false);
    expect(session.save()).toBe('failed');

    const again = session.whenSaved();
    await vi.waitFor(() => expect(asked).toBe(1));
    answer();
    await vi.waitFor(() => expect(asked).toBe(1));
    answer();
    expect(await again).toBe(true);
  });

  it('does not wait for a lease another tab has: what is not saved then stays so', async () => {
    edit();
    session.edited(true);
    elsewhere = true;
    patch.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 409, error: { code: 'lease' } })));
    const left = session.whenSaved();
    await vi.waitFor(() => expect(asked).toBe(1));
    answer();
    expect(await left).toBe(false);
    expect(await session.whenSaved()).toBe(false);
    await vi.waitFor(() => expect(session.lease()).toBe('elsewhere'));
  });

  it('makes a save anew when another tab saved first, once it has fetched what that one did', async () => {
    edit();
    patch.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 409, error: { code: 'content.version', version: 2 } })));
    get.mockReturnValueOnce(kept([2, 'other']));
    const left = session.whenSaved();
    await vi.waitFor(() => expect(asked).toBe(1));
    answer();
    await vi.waitFor(() => expect(asked).toBe(1));
    expect(told).toEqual(['failed', 'remote 2']);
    // Its news comes after it.
    saved(2);
    answer();
    await vi.waitFor(() => expect(asked).toBe(1));
    answer();
    expect(await left).toBe(true);
    expect(patch).toHaveBeenCalledTimes(2);
    expect(since()).toEqual([1]);
  });

  it('fetches the saves it hears of, in their order, and not its own', async () => {
    saved(2, session.origin);
    get.mockReturnValueOnce(kept([3, 'other'], [4, 'other']));
    saved(3);
    saved(4);
    news({ type: 'raster', name: 'r', version: 4, imageType: 'image/png' });
    await vi.waitFor(() => expect(told).toEqual(['remote 3', 'remote 4', 'raster r 4']));
    expect(since()).toEqual([2]);
  });

  it('has fetched a save before it hears of the lease that was let go after it', async () => {
    const save = new Subject<{ saves: object[] }>();
    get.mockReturnValueOnce(save);
    saved(2);
    news({ type: 'lease', lease: 'taken', origin: 'other', parts: [WHOLE], for: null, recipient: null });
    await vi.waitFor(() => expect(get).toHaveBeenCalledTimes(1));
    expect(session.editing).toBe(true);
    save.next({ saves: [{ version: 2, origin: 'other', ops: [], cells: [], entityCount: null }] });
    save.complete();
    await vi.waitFor(() => expect(session.lease()).toBe('elsewhere'));
    expect(told).toEqual(['remote 2', 'lost']);
  });

  it('catches up, and renews its lease, when the connection was away', async () => {
    const taken = post.mock.calls.length;
    get.mockReturnValueOnce(kept([2, 'other'], [3, 'other']));
    channel.next({ type: 'open' });
    news({ type: 'state', version: 3, crs: 'EPSG:31370' });
    await vi.waitFor(() => expect(told).toEqual(['remote 2', 'remote 3']));
    await vi.waitFor(() => expect(post.mock.calls.length).toBe(taken + 1));
    expect(session.restored()).toBe(0);
  });

  it('opens the drawing again for another system, saves that are not kept any more, and one that is gone', async () => {
    news({ type: 'state', version: 1, crs: 'EPSG:3812' });
    await vi.waitFor(() => expect(session.restored()).toBe(1));
    get.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 409, error: { code: 'saves.gone' } })));
    saved(9);
    await vi.waitFor(() => expect(session.restored()).toBe(2));
    expect(told).toEqual([]);
    channel.next({ type: 'gone' });
    await vi.waitFor(() => expect(session.restored()).toBe(3));
    expect(session.save()).toBe('saved');
  });

  it('keeps its edits, as a conflict, when it can’t catch up', async () => {
    edit();
    session.edited(true);
    get.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 409, error: { code: 'saves.gone' } })));
    saved(9);
    await vi.waitFor(() => expect(session.save()).toBe('conflict'));
    expect(session.restored()).toBe(0);
  });

  it('says what the drawing holds with its saves, and by itself when the server has it otherwise (multi-board PRD D27)', async () => {
    const stated = { links: null, design: { boards: [], connections: [] } };
    edit();
    waiting = 0;
    await session.send(batch, true, stated, { parts: [WHOLE], gone: [] }, handles);
    expect(patch.mock.calls[0][1]).toMatchObject({ version: 1, design: stated.design });
    expect(patch.mock.calls[0][1]).not.toHaveProperty('links');

    // A statement the server doesn't take is no failed save: the next save says it.
    patch.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 409 })));
    const before = session.save();
    session.state(2, stated);
    expect(patch).toHaveBeenLastCalledWith('/api/mercator/drawings/key/content', { version: 2, design: stated.design, origin: session.origin });
    expect(session.save()).toBe(before);
  });

  it('says when it hears nothing, and follows the drawing again', () => {
    vi.useFakeTimers();
    try {
      const refused = channel;
      channel = new Subject();
      refused.next({ type: 'error', code: 'tooManySockets', message: '' });
      refused.complete();
      expect(session.hears()).toBe(false);
      vi.advanceTimersByTime(29_000);
      expect(channel.observed).toBe(false);
      vi.advanceTimersByTime(1_000);
      channel.next({ type: 'open' });
      expect(session.hears()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('takes a save without an answer as stored when that is so, and makes it again when it is not', async () => {
    const lose = async (): Promise<void> => {
      patch.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 0 })));
      edit();
      const left = session.whenSaved();
      await vi.waitFor(() => expect(asked).toBe(1));
      answer();
      expect(await left).toBe(false);
      expect(session.save()).toBe('failed');
    };
    await lose();
    expect(told).toEqual([]);
    // Its own news says so.
    saved(2, session.origin);
    await vi.waitFor(() => expect(told).toEqual(['saved 2']));
    await vi.waitFor(() => expect(asked).toBe(1));
    answer();
    expect(session.save()).toBe('saved');

    // Nothing came after the version it was made on.
    told = [];
    (batch as { version: number }).version = 2;
    await lose();
    const again = session.whenSaved();
    await vi.waitFor(() => expect(told).toEqual(['failed']));
    await vi.waitFor(() => expect(asked).toBe(1));
    patch.mockReturnValueOnce(of({ version: 3 }));
    answer();
    await vi.waitFor(() => expect(asked).toBe(1));
    answer();
    expect(await again).toBe(true);
    expect(told).toEqual(['failed', 'saved 3']);
    expect(since()).toEqual([2]);
    (batch as { version: number }).version = 1;
  });
});
