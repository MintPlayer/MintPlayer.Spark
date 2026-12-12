import { HttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SparkAuthService } from '@mintplayer/ng-spark/auth/core';
import { of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeymapService, settingsOf } from './keymap.service';

class FakeChannel {
  static readonly all: FakeChannel[] = [];
  onmessage: ((event: unknown) => void) | null = null;
  readonly posted: unknown[] = [];
  constructor(readonly name: string) {
    FakeChannel.all.push(this);
  }
  postMessage(message: unknown): void {
    this.posted.push(message);
  }
}

describe('settingsOf', () => {
  it('takes a well-formed body and falls back to the default preset for anything else', () => {
    expect(settingsOf({ shortcutPreset: 'autocad', shortcutChanges: [{ command: 'move', kind: 'key', op: 'add', value: 'Mod+Shift+M' }] })).toEqual({
      preset: 'autocad',
      changes: [{ command: 'move', kind: 'key', op: 'add', value: 'Mod+Shift+M' }],
    });
    expect(settingsOf({ shortcutPreset: 'emacs', shortcutChanges: [{ command: 1 }, 'x'] })).toEqual({ preset: 'pythagoras', changes: [] });
    expect(settingsOf(null)).toEqual({ preset: 'pythagoras', changes: [] });
  });
});

describe('KeymapService', () => {
  const user = signal<unknown>({ isAuthenticated: false });
  const known = signal(true);
  let stored = { shortcutPreset: 'autocad', shortcutChanges: [] as unknown[] };
  const http = {
    get: vi.fn(() => of(stored)),
    put: vi.fn((_url: string, body: { shortcutPreset: string; shortcutChanges: unknown[] }) => {
      stored = body;
      return of(stored);
    }),
  };

  const create = (): KeymapService => {
    TestBed.configureTestingModule({
      providers: [
        { provide: HttpClient, useValue: http },
        { provide: SparkAuthService, useValue: { user, settled: known } },
      ],
    });
    const service = TestBed.inject(KeymapService);
    TestBed.tick();
    return service;
  };
  const settled = async (): Promise<void> => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };

  beforeEach(() => {
    FakeChannel.all.length = 0;
    vi.stubGlobal('BroadcastChannel', FakeChannel);
    user.set({ isAuthenticated: false });
    known.set(true);
    stored = { shortcutPreset: 'autocad', shortcutChanges: [] };
    http.get.mockClear();
    http.put.mockClear();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('gives a visitor the Pythagoras preset and never asks the server', async () => {
    const service = create();
    await settled();
    expect(http.get).not.toHaveBeenCalled();
    expect(service.settings()).toEqual({ preset: 'pythagoras', changes: [] });
  });

  it('loads a signed-in user\'s settings and resolves the keymap from them', async () => {
    user.set({ isAuthenticated: true, userName: 'ann' });
    const service = create();
    await settled();
    expect(http.get).toHaveBeenCalledWith('/api/mercator/settings');
    expect(service.settings().preset).toBe('autocad');
    expect(service.keymap().of('palette').keys).toContain('Mod+K');
  });

  it('reloads when the caller changes, and goes back to the default on sign-out', async () => {
    const service = create();
    await settled();
    user.set({ isAuthenticated: true, userName: 'ann' });
    TestBed.tick();
    await settled();
    expect(service.settings().preset).toBe('autocad');
    user.set({ isAuthenticated: false });
    TestBed.tick();
    await settled();
    expect(service.settings().preset).toBe('pythagoras');
  });

  it('is loading until the account is known, and a visitor has nothing to load', async () => {
    known.set(false);
    const service = create();
    await settled();
    expect(service.status()).toBe('loading');
    expect(http.get).not.toHaveBeenCalled();
    known.set(true);
    TestBed.tick();
    await settled();
    expect(service.status()).toBe('loaded');
  });

  it('keeps the default when the load fails', async () => {
    user.set({ isAuthenticated: true, userName: 'ann' });
    http.get.mockReturnValueOnce(throwError(() => new Error('500')));
    const service = create();
    await settled();
    expect(service.settings()).toEqual({ preset: 'pythagoras', changes: [] });
    // Nothing is saved over what could not be read (tool windows PRD D15), and a second try brings it.
    expect(service.status()).toBe('failed');
    await expect(service.save('pythagoras', [])).rejects.toThrow();
    expect(http.put).not.toHaveBeenCalled();
    await service.reload();
    expect(service.status()).toBe('loaded');
    expect(service.settings().preset).toBe('autocad');
  });

  it('tells the settings page nothing when something else was saved', async () => {
    user.set({ isAuthenticated: true, userName: 'ann' });
    const service = create();
    await settled();
    const before = service.settings();
    stored = { ...stored, toolPreset: 'autocad' } as typeof stored;
    await service.reload();
    expect(service.settings()).toBe(before);
  });

  it('can be offered only when it is another preset and nothing would be lost (tool windows PRD D24)', async () => {
    user.set({ isAuthenticated: true, userName: 'ann' });
    const service = create();
    await settled();
    expect(service.canOffer('autocad')).toBe(false);
    expect(service.canOffer('pythagoras')).toBe(true);
    await service.save('autocad', [{ command: 'move', kind: 'key', op: 'add', value: 'Mod+Shift+M' }]);
    expect(service.canOffer('pythagoras')).toBe(false);
  });

  it('saves with a PUT, adopts the answer and announces it on the channel', async () => {
    user.set({ isAuthenticated: true, userName: 'ann' });
    const service = create();
    await settled();
    const changes = [{ command: 'move', kind: 'key', op: 'add', value: 'Mod+Shift+M' } as const];
    await service.save('pythagoras', changes);
    expect(http.put).toHaveBeenCalledWith('/api/mercator/settings', { shortcutPreset: 'pythagoras', shortcutChanges: changes });
    expect(service.settings()).toEqual({ preset: 'pythagoras', changes });
    expect(service.keymap().of('move').keys).toContain('Mod+Shift+M');
    const channel = FakeChannel.all[0];
    expect(channel.name).toBe('mercator-settings');
    expect(channel.posted).toHaveLength(1);
  });

  it('reloads when another tab announces a save', async () => {
    user.set({ isAuthenticated: true, userName: 'ann' });
    const service = create();
    await settled();
    stored = { shortcutPreset: 'pythagoras', shortcutChanges: [] };
    FakeChannel.all[0].onmessage?.({});
    await settled();
    expect(service.settings().preset).toBe('pythagoras');
  });
});
