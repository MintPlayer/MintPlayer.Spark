import { HttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SparkAuthService } from '@mintplayer/ng-spark/auth/core';
import { of, Subject, throwError, type Observable } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toolSetOf, type ToolTree } from './tool-presets';
import { SAVE_DELAY, toolSetChoiceOf, ToolSetService } from './tool-set.service';
import { withNewWindow, withoutWindow, withWindowName } from './tool-tree';

class FakeChannel {
  static readonly all: FakeChannel[] = [];
  onmessage: ((event: unknown) => void) | null = null;
  constructor() {
    FakeChannel.all.push(this);
  }
  postMessage(): void {}
}

const ALL = toolSetOf('all').tree;
const t = (key: string): string => key;
const names = (tree: ToolTree): string[] => tree.map((window) => window.id);
/** As the server answers a change: every field, the empty ones null. */
const REMOVED = { op: 'remove', id: 'annotate', parent: null, after: null, before: null, data: null };

describe('toolSetChoiceOf', () => {
  it('reads what the server answers, its nulls left out', () => {
    expect(
      toolSetChoiceOf({
        toolPreset: 'autocad',
        toolChanges: [
          REMOVED,
          { op: 'place', id: 'u-1', parent: null, after: 'draw', before: null, data: { name: 'Mine', command: null } },
          { op: 'place', id: 'cmd:trim', parent: 'draw/lines', after: null, before: 'cmd:line', data: null },
          { op: 'set', id: 'draw', parent: null, after: null, before: null, data: { name: 'Drawing', command: null } },
        ],
      }),
    ).toEqual({
      set: 'autocad',
      changes: [
        { op: 'remove', id: 'annotate' },
        { op: 'place', id: 'u-1', parent: null, after: 'draw', before: null, data: { name: 'Mine' } },
        { op: 'place', id: 'cmd:trim', parent: 'draw/lines', after: null, before: 'cmd:line' },
        { op: 'set', id: 'draw', data: { name: 'Drawing' } },
      ],
    });
  });

  it('takes nonsense as nothing', () => {
    for (const stored of [null, undefined, 'x', {}, { toolPreset: 7, toolChanges: 'x' }, { toolChanges: [null, 1, {}, { op: 'remove' }, { op: 'jump', id: 'draw' }, { op: 'set', id: 'draw' }] }]) {
      expect(toolSetChoiceOf(stored)).toEqual({ set: 'all', changes: [] });
    }
  });
});

describe('ToolSetService', () => {
  const user = signal<unknown>(null);
  const known = signal(true);
  let stored: Record<string, unknown> = {};
  const http = {
    get: vi.fn((): Observable<unknown> => of(stored)),
    put: vi.fn((_url: string, body: Record<string, unknown>): Observable<unknown> => {
      stored = { ...stored, ...body };
      return of(stored);
    }),
  };
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 3; i++) {
      TestBed.tick();
      await vi.advanceTimersByTimeAsync(0);
    }
  };
  const create = async (): Promise<ToolSetService> => {
    TestBed.configureTestingModule({
      providers: [
        { provide: HttpClient, useValue: http },
        { provide: SparkAuthService, useValue: { user, settled: known } },
      ],
    });
    const service = TestBed.inject(ToolSetService);
    await settle();
    return service;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    FakeChannel.all.length = 0;
    vi.stubGlobal('BroadcastChannel', FakeChannel);
    user.set({ isAuthenticated: true, userName: 'ann' });
    known.set(true);
    stored = { toolPreset: 'all', toolChanges: [REMOVED] };
    http.get.mockClear();
    http.put.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('shows a visitor the default set, which they cannot change (SC20)', async () => {
    user.set({ isAuthenticated: false });
    const service = await create();
    expect(service.status()).toBe('loaded');
    expect(service.tree()).toEqual(ALL);
    expect(service.canCustomize()).toBe(false);
    service.change(withoutWindow(ALL, 'draw'));
    await service.flush();
    expect(service.tree()).toEqual(ALL);
    expect(http.put).not.toHaveBeenCalled();
  });

  it('saves the difference with the set a second after the last change (D19)', async () => {
    const service = await create();
    expect(names(service.tree())).not.toContain('annotate');
    service.change(withWindowName(service.tree(), 'draw', 'Drawing', t));
    await vi.advanceTimersByTimeAsync(SAVE_DELAY - 1);
    service.change(withoutWindow(service.tree(), 'measure'));
    await vi.advanceTimersByTimeAsync(SAVE_DELAY - 1);
    expect(http.put).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(http.put).toHaveBeenCalledExactlyOnceWith('/api/mercator/settings', {
      toolPreset: 'all',
      toolChanges: [{ op: 'remove', id: 'measure' }, { op: 'remove', id: 'annotate' }, { op: 'set', id: 'draw', data: { name: 'Drawing' } }],
    });
    expect(service.saveState()).toBe('saved');
  });

  it('keeps a change this version does not know, and saves it again (SC14)', async () => {
    stored = { toolPreset: 'all', toolChanges: [{ ...REMOVED, id: 'cmd:somethingNewer' }] };
    const service = await create();
    expect(service.tree()).toEqual(ALL);
    service.change(withoutWindow(service.tree(), 'measure'));
    await service.flush();
    expect(stored['toolChanges']).toEqual([{ op: 'remove', id: 'measure' }, { op: 'remove', id: 'cmd:somethingNewer' }]);
  });

  it('writes nothing after a failed load, and has the user’s windows after a second try (SC21)', async () => {
    http.get.mockReturnValueOnce(throwError(() => new Error('500')));
    const service = await create();
    expect(service.status()).toBe('failed');
    expect(service.tree()).toEqual(ALL);
    expect(service.canCustomize()).toBe(false);
    service.change(withoutWindow(ALL, 'draw'));
    await vi.advanceTimersByTimeAsync(2 * SAVE_DELAY);
    expect(http.put).not.toHaveBeenCalled();

    await service.reload();
    await settle();
    expect(service.canCustomize()).toBe(true);
    expect(names(service.tree())).not.toContain('annotate');
  });

  it('keeps a change that could not be saved, and saves it with the next one', async () => {
    const service = await create();
    http.put.mockReturnValueOnce(throwError(() => new Error('500')));
    service.change(withoutWindow(service.tree(), 'measure'));
    await vi.advanceTimersByTimeAsync(SAVE_DELAY);
    expect(service.saveState()).toBe('failed');
    expect(names(service.tree())).not.toContain('measure');
    service.change(withoutWindow(service.tree(), 'ucs'));
    await vi.advanceTimersByTimeAsync(SAVE_DELAY);
    expect(service.saveState()).toBe('saved');
    expect((stored['toolChanges'] as { id: string }[]).map((change) => change.id)).toEqual(['measure', 'annotate', 'ucs']);
  });

  it('follows another tab, but not over a change of its own (SC23)', async () => {
    const service = await create();
    const other = async (id: string): Promise<void> => {
      stored = { toolPreset: 'all', toolChanges: [{ ...REMOVED, id }] };
      FakeChannel.all.forEach((channel) => channel.onmessage?.({}));
      await settle();
    };
    await other('ucs');
    expect(names(service.tree())).not.toContain('ucs');
    expect(names(service.tree())).toContain('annotate');
    service.change(withoutWindow(service.tree(), 'measure'));
    await other('select');
    expect(names(service.tree())).toEqual(names(ALL).filter((id) => id !== 'measure' && id !== 'ucs'));
  });

  it('saves a change made while another is being saved', async () => {
    const service = await create();
    const answers = new Subject<unknown>();
    http.put.mockReturnValueOnce(answers);
    service.change(withoutWindow(service.tree(), 'measure'));
    await vi.advanceTimersByTimeAsync(SAVE_DELAY);
    service.change(withoutWindow(service.tree(), 'ucs'));
    await vi.advanceTimersByTimeAsync(SAVE_DELAY);
    expect(http.put).toHaveBeenCalledTimes(1);
    answers.next({ toolPreset: 'all', toolChanges: [REMOVED, { ...REMOVED, id: 'measure' }] });
    answers.complete();
    await settle();
    expect(http.put).toHaveBeenCalledTimes(2);
    expect(names(service.tree())).toEqual(names(ALL).filter((id) => !['measure', 'ucs', 'annotate'].includes(id)));
  });

  it('drops what was not saved when another account signs in', async () => {
    const service = await create();
    service.change(withoutWindow(service.tree(), 'measure'));
    user.set({ isAuthenticated: true, userName: 'bob' });
    stored = { toolPreset: 'pythagoras', toolChanges: [] };
    await settle();
    await vi.advanceTimersByTimeAsync(2 * SAVE_DELAY);
    expect(http.put).not.toHaveBeenCalled();
    expect(service.set()).toBe('pythagoras');
  });

  it('chooses a set at once, without the changes (D20)', async () => {
    const service = await create();
    await service.choose('autocad');
    expect(http.put).toHaveBeenCalledExactlyOnceWith('/api/mercator/settings', { toolPreset: 'autocad', toolChanges: [] });
    expect(service.tree()).toEqual(toolSetOf('autocad').tree);
    expect(service.changed()).toBe(false);
  });

  it('resets one window to its set (SC9), and empties one of the user’s own', async () => {
    const service = await create();
    const { tree, pane } = withNewWindow(service.tree(), 'Mine', 'Tools');
    const [draw, trim] = [tree.find((window) => window.id === 'draw')!, { id: 'u-aa', data: { command: 'trim' } }];
    service.change(tree.map((window) => (window === draw ? { ...draw, children: draw.children!.slice(1) } : window.id === pane ? { ...window, children: [{ ...window.children![0], children: [trim] }] } : window)));
    expect(service.isWindowChanged('draw')).toBe(true);
    expect(service.isWindowChanged('modify')).toBe(false);
    service.resetWindow('draw');
    expect(service.isWindowChanged('draw')).toBe(false);
    expect(service.tree().find((window) => window.id === 'draw')).toEqual(draw);
    // The rest stays as it is.
    expect(names(service.tree())).not.toContain('annotate');
    expect(service.isWindowChanged(pane)).toBe(true);
    service.resetWindow(pane);
    expect(service.tree().at(-1)).toEqual({ id: pane, data: { name: 'Mine' } });
  });

  it('can be offered only when it is another set and nothing would be lost (D24)', async () => {
    const service = await create();
    expect(service.canOffer('autocad')).toBe(false);
    await service.choose('all');
    expect(service.canOffer('autocad')).toBe(true);
    expect(service.canOffer('all')).toBe(false);
  });
});
