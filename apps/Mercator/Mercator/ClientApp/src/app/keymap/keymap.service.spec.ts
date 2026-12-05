import { HttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SPARK_AUTH_STATE } from '@mintplayer/ng-spark';
import { of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { detectPlatform, KeymapService, settingsOf } from './keymap.service';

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

describe('detectPlatform', () => {
  it('reads userAgentData first, then navigator.platform', () => {
    expect(detectPlatform({ userAgentData: { platform: 'macOS' }, platform: 'Win32' })).toBe('mac');
    expect(detectPlatform({ platform: 'Win32' })).toBe('windows');
    expect(detectPlatform({ platform: 'MacIntel' })).toBe('mac');
    expect(detectPlatform({ platform: 'Linux x86_64' })).toBe('linux');
    expect(detectPlatform({})).toBe('linux');
  });
});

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
  const auth = signal<unknown>({ isAuthenticated: false });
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
        { provide: SPARK_AUTH_STATE, useValue: auth },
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
    auth.set({ isAuthenticated: false });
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
    auth.set({ isAuthenticated: true });
    const service = create();
    await settled();
    expect(http.get).toHaveBeenCalledWith('/api/mercator/settings');
    expect(service.settings().preset).toBe('autocad');
    expect(service.keymap().of('palette').keys).toContain('Mod+K');
  });

  it('reloads when the caller changes, and goes back to the default on sign-out', async () => {
    const service = create();
    await settled();
    auth.set({ isAuthenticated: true });
    TestBed.tick();
    await settled();
    expect(service.settings().preset).toBe('autocad');
    auth.set({ isAuthenticated: false });
    TestBed.tick();
    await settled();
    expect(service.settings().preset).toBe('pythagoras');
  });

  it('keeps the default when the load fails', async () => {
    auth.set({ isAuthenticated: true });
    http.get.mockReturnValueOnce(throwError(() => new Error('500')));
    const service = create();
    await settled();
    expect(service.settings()).toEqual({ preset: 'pythagoras', changes: [] });
  });

  it('saves with a PUT, adopts the answer and announces it on the channel', async () => {
    auth.set({ isAuthenticated: true });
    const service = create();
    await settled();
    const changes = [{ command: 'move', kind: 'key', op: 'add', value: 'Mod+Shift+M' } as const];
    await service.save('pythagoras', changes);
    expect(http.put).toHaveBeenCalledWith('/api/mercator/settings', { shortcutPreset: 'pythagoras', shortcutChanges: changes });
    expect(service.settings()).toEqual({ preset: 'pythagoras', changes });
    expect(service.keymap().of('move').keys).toContain('Mod+Shift+M');
    const channel = FakeChannel.all[0];
    expect(channel.name).toBe('mercator-keymap');
    expect(channel.posted).toHaveLength(1);
  });

  it('reloads when another tab announces a save', async () => {
    auth.set({ isAuthenticated: true });
    const service = create();
    await settled();
    stored = { shortcutPreset: 'pythagoras', shortcutChanges: [] };
    FakeChannel.all[0].onmessage?.({});
    await settled();
    expect(service.settings().preset).toBe('pythagoras');
  });
});
