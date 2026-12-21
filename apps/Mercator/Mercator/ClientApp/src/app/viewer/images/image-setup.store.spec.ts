import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ImageCamera, ImageSetup } from './image-setup';
import { ImageSetupService, type ImageSetupOwner } from './image-setup.service';
import { ImageSetupStore } from './image-setup.store';

const SETUP: ImageSetup = {
  zones: [{ id: 'z1', name: 'Logo', centre: { x: 1, y: 2 }, width: 10, height: 10, angle: 0 }],
  cameras: [],
  exports: [{ id: 'e1', name: 'app', format: 'ico', rows: [{ width: 16, height: 16, source: { kind: 'zone', id: 'z1' }, imageFormat: 'bmp' }] }],
};

const { id: _, ...CAMERA }: ImageCamera = {
  id: 'c1',
  name: 'Front',
  position: { x: 0, y: -100, z: 50 },
  aim: { x: 0, y: 0, z: 0 },
  up: { x: 0, y: 0, z: 1 },
  lens: 50,
  width: 1920,
  height: 1080,
  background: null,
  scene: { board: null, cases: 'clear', lids: true, apart: 0, hidden: [], implementations: [] },
};

/** A server in memory: answers what it was given, or fails while `failing` is set. */
class FakeImageSetupService {
  stored: ImageSetup = SETUP;
  failing = false;
  readonly puts: ImageSetup[] = [];
  async get(): Promise<ImageSetup> {
    return this.stored;
  }
  async put(_owner: ImageSetupOwner, setup: ImageSetup): Promise<ImageSetup> {
    this.puts.push(setup);
    if (this.failing) throw new Error('offline');
    this.stored = setup;
    return setup;
  }
}

describe('ImageSetupStore', () => {
  let store: ImageSetupStore;
  let server: FakeImageSetupService;

  beforeEach(async () => {
    vi.useFakeTimers();
    server = new FakeImageSetupService();
    TestBed.configureTestingModule({ providers: [ImageSetupStore, { provide: ImageSetupService, useValue: server }] });
    store = TestBed.inject(ImageSetupStore);
    await store.open({ kind: 'drawing', key: 'abc' });
  });

  afterEach(() => vi.useRealTimers());

  it('reads the drawing\'s setup on open', () => {
    expect(store.loaded()).toBe(true);
    expect(store.zones()).toEqual(SETUP.zones);
    expect(store.status()).toBe('saved');
    expect(store.canUndo()).toBe(false);
  });

  it('saves a change a second after the last one, whole', async () => {
    store.changeZone('z1', { name: 'Mark' });
    store.changeZone('z1', { width: 20 });
    expect(store.status()).toBe('unsaved');
    await vi.advanceTimersByTimeAsync(999);
    expect(server.puts).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(server.puts).toHaveLength(1);
    expect(server.puts[0].zones[0]).toMatchObject({ name: 'Mark', width: 20 });
    expect(store.status()).toBe('saved');
  });

  it('refuses a change that breaks a rule and keeps the setup', () => {
    const refusal = store.changeZone('z1', { width: -1 });
    expect(refusal).not.toBeNull();
    expect(store.zone('z1')?.width).toBe(10);
    expect(store.canUndo()).toBe(false);
  });

  it('undoes and redoes, and a new change clears the redo', () => {
    store.changeZone('z1', { name: 'Mark' });
    expect(store.undo()).toBe(true);
    expect(store.zone('z1')?.name).toBe('Logo');
    expect(store.canRedo()).toBe(true);
    expect(store.redo()).toBe(true);
    expect(store.zone('z1')?.name).toBe('Mark');
    store.undo();
    store.changeZone('z1', { name: 'Other' });
    expect(store.canRedo()).toBe(false);
  });

  it('tells its listeners of a new change, not of a refusal, an undo or a redo', () => {
    const heard = vi.fn();
    store.onChange(heard);
    store.changeZone('z1', { name: 'Mark' });
    store.changeExport('e1', { name: 'favicon' });
    expect(heard).toHaveBeenCalledTimes(2);
    store.changeZone('z1', { width: -1 });
    store.undo();
    store.redo();
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('adds a zone with an id of its own, and keeps rows that pointed at a removed zone', () => {
    const added = store.addZone({ name: 'Second', centre: { x: 0, y: 0 }, width: 5, height: 5, angle: 0 });
    expect(typeof added).not.toBe('string');
    expect(store.zones()).toHaveLength(2);
    store.removeZone('z1');
    expect(store.export('e1')?.rows[0].source).toEqual({ kind: 'zone', id: 'z1' });
  });

  it('keeps the cameras in the same history, and refuses one that breaks a rule', () => {
    const added = store.addCamera(CAMERA);
    if (typeof added === 'string') throw new Error(added);
    expect(store.changeCamera(added.id, { lens: 5 })).toMatch(/lens/);
    expect(store.changeCamera(added.id, { name: 'Back' })).toBeNull();
    expect(store.camera(added.id)).toEqual({ ...CAMERA, id: added.id, name: 'Back' });
    store.undo();
    expect(store.camera(added.id)?.name).toBe('Front');
    store.removeCamera(added.id);
    expect(store.cameras()).toEqual([]);
    store.undo();
    expect(store.cameras()).toHaveLength(1);
  });

  it('tries a failed save again', async () => {
    server.failing = true;
    store.changeZone('z1', { name: 'Mark' });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(store.status()).toBe('failed');
    server.failing = false;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(store.status()).toBe('saved');
    expect(server.stored.zones[0].name).toBe('Mark');
  });

  it('sends a change made during a save after it', async () => {
    let release!: () => void;
    const slow = new Promise<void>((resolve) => (release = resolve));
    const put = server.put.bind(server);
    server.put = async (key, setup) => {
      await slow;
      return put(key, setup);
    };
    store.changeZone('z1', { name: 'First' });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(store.status()).toBe('saving');
    store.changeZone('z1', { name: 'Second' });
    release();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(server.stored.zones[0].name).toBe('Second');
    expect(store.status()).toBe('saved');
  });

  it('flushes a waiting save at once', async () => {
    store.changeZone('z1', { name: 'Mark' });
    await store.flush();
    expect(server.puts).toHaveLength(1);
    expect(store.status()).toBe('saved');
  });
});
