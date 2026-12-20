import type { LiveChannelEvent } from '@mintplayer/ng-spark/models';
import { Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DrawingNews, NewsSource } from '../drawing-news';
import { FollowedDrawings } from './followed-drawings';

// The drawings that another one shows (docs/spark_live_channels_PRD.md §6.4): which of their saves have them read again.

describe('FollowedDrawings', () => {
  let channels: Map<string, Subject<LiveChannelEvent<DrawingNews>>>;
  let read: string[];
  let drawings: FollowedDrawings;
  const live = { watchChannel: (_kind: string, key: string) => channels.get(key) } as unknown as NewsSource;
  const tell = (key: string, message: DrawingNews): void => channels.get(key)!.next({ type: 'message', message });
  const state = (version: number): DrawingNews => ({ type: 'state', version, crs: null });
  const saved = (version: number, entities: boolean): DrawingNews => ({ type: 'saved', version, origin: 'tab', entities });
  /** What was read again, once the saves have stopped for a moment. */
  const settled = (): string[] => {
    vi.advanceTimersByTime(300);
    return read.splice(0);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    channels = new Map([['a', new Subject()], ['b', new Subject()]]);
    read = [];
    drawings = new FollowedDrawings(live, (key) => read.push(key), true);
    drawings.follow(new Set(['a', 'b']));
    for (const key of ['a', 'b']) tell(key, state(4));
  });
  afterEach(() => {
    drawings.stop();
    vi.useRealTimers();
  });

  it('reads one again after the last of a burst of saves, and only for what is drawn', () => {
    expect(settled()).toEqual([]);
    tell('a', saved(5, true));
    vi.advanceTimersByTime(200);
    tell('a', saved(6, true));
    tell('b', saved(5, false));
    vi.advanceTimersByTime(200);
    expect(read).toEqual([]);
    expect(settled()).toEqual(['a']);
    tell('b', { type: 'restored', version: 6 });
    expect(settled()).toEqual(['b']);
  });

  it('reads one again after its connection was away, when it was saved meanwhile', () => {
    tell('a', saved(5, false));
    tell('a', state(5));
    tell('b', state(6));
    expect(settled()).toEqual(['b']);
  });

  it('tells that one is gone, and nothing of one it does not follow any more', () => {
    channels.get('a')!.next({ type: 'gone' });
    expect(settled()).toEqual(['a']);
    tell('b', saved(5, true));
    drawings.follow(new Set(['a']));
    expect(settled()).toEqual([]);
    expect(channels.get('b')!.observed).toBe(false);
    drawings.stop();
    expect([...channels.values()].some(({ observed }) => observed)).toBe(false);
  });

  it('counts every save where that is asked', () => {
    const all = new FollowedDrawings(live, (key) => read.push(key));
    all.follow(new Set(['a']));
    tell('a', saved(5, false));
    expect(settled()).toEqual(['a']);
    all.stop();
  });
});
