import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { Cut } from '@mintplayer/mercator-view3d';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_IMAGE_SETUP, type ImageCamera } from '../images/image-setup';
import { ImageSetupService } from '../images/image-setup.service';
import { ImageSetupStore } from '../images/image-setup.store';
import { CAMERA_IDLE_MS, keptOf, placedOf, SceneCameras } from './scene-cameras';

// Which camera is looked through, and what changing it by hand does (docs/mercator_3d_views_PRD.md D7), over the real store.

const { id: _, ...FRONT }: ImageCamera = {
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

describe('SceneCameras', () => {
  let store: ImageSetupStore;
  let cameras: SceneCameras;
  const editable = signal(true);
  const steps = (): number => {
    let n = 0;
    while (store.undo()) n++;
    for (let i = 0; i < n; i++) store.redo();
    return n;
  };
  const front = (): ImageCamera => cameras.all()[0];

  beforeEach(async () => {
    vi.useFakeTimers();
    editable.set(true);
    TestBed.configureTestingModule({ providers: [ImageSetupStore, { provide: ImageSetupService, useValue: { get: async () => ({ setup: EMPTY_IMAGE_SETUP, revision: 0 }), put: async (_owner: unknown, setup: unknown) => ({ setup, revision: 0 }) } }] });
    store = TestBed.inject(ImageSetupStore);
    cameras = new SceneCameras({ store, editable, openExports: () => undefined, history: store });
    expect(cameras.editable()).toBe(false);
    await store.open({ kind: 'drawing', key: 'abc' });
    cameras.add(FRONT);
  });
  afterEach(() => vi.useRealTimers());

  it('has sections in the same history, which get the next letter and no step for nothing', () => {
    const { sections } = cameras;
    const plane: Extract<Cut, { kind: 'plane' }> = { kind: 'plane', at: [0, 0, 5], normal: [0, 0, 1] };
    const id = sections.add(plane, { board: null, drawing: true })!;
    sections.add(plane, { board: 1, drawing: false });
    expect(sections.all().map(({ name, board, drawing }) => [name, board, drawing])).toEqual([['A', null, true], ['B', 1, false]]);
    expect(steps()).toBe(3);
    sections.move(id, { ...plane });
    sections.rename(id, 'A');
    expect(steps()).toBe(3);
    sections.move(id, { ...plane, at: [0, 0, 6] });
    sections.rename(id, ' ');
    expect([steps(), sections.error()]).toEqual([4, expect.any(String)]);
    sections.remove(id);
    expect(sections.all().map(({ name }) => name)).toEqual(['B']);
    editable.set(false);
    expect([sections.add(plane, { board: null, drawing: false }), sections.all().length]).toEqual([null, 1]);
  });

  it('looks through the camera that was added', () => {
    expect(cameras.through()).toEqual({ ...FRONT, id: front().id });
    cameras.look(null);
    expect(cameras.through()).toBeNull();
  });

  it('keeps a turn of the window as one step, once the hand is still', () => {
    let lens = 50;
    cameras.pressed = true;
    for (let i = 0; i < 5; i++) {
      cameras.later('place', () => ({ lens: ++lens }));
      vi.advanceTimersByTime(CAMERA_IDLE_MS / 2);
    }
    // The finger is down and holds still: nothing is kept yet.
    vi.advanceTimersByTime(CAMERA_IDLE_MS * 3);
    expect(front().lens).toBe(50);
    cameras.pressed = false;
    vi.advanceTimersByTime(CAMERA_IDLE_MS);
    // Of the five the last was asked, once.
    expect([front().lens, steps()]).toEqual([51, 2]);
  });

  it('keeps what waits before another camera is looked through, and with it what else changed', () => {
    cameras.later('place', () => ({ lens: 80 }));
    cameras.later('scene', () => ({ scene: { ...FRONT.scene, lids: false } }));
    cameras.look(null);
    expect([front().lens, front().scene.lids, steps()]).toEqual([80, false, 2]);
  });

  it('knows its own change from one that came by an undo and back again', () => {
    cameras.later('place', () => ({ lens: 80 }));
    cameras.commit();
    expect(cameras.isOwn(front())).toBe(true);
    store.undo();
    expect(cameras.isOwn(front())).toBe(false);
    store.redo();
    expect([front().lens, cameras.isOwn(front())]).toEqual([80, false]);
  });

  it('keeps a turn that waits when the form changes the camera', () => {
    cameras.later('place', () => ({ lens: 80 }));
    cameras.change(front().id, { name: 'Side' });
    expect([front().lens, front().name, steps()]).toEqual([80, 'Side', 3]);
  });

  it('makes no step of a change that changes nothing, and says which rule one breaks', () => {
    cameras.change(front().id, { lens: 50, scene: { ...FRONT.scene } });
    expect(steps()).toBe(1);
    cameras.change(front().id, { lens: 5 });
    expect(cameras.error()).toMatch(/lens/);
    cameras.change(front().id, { lens: 60 });
    expect(cameras.error()).toBeNull();
  });

  it('changes nothing while the drawing is edited elsewhere', () => {
    editable.set(false);
    cameras.change(front().id, { lens: 80 });
    cameras.later('place', () => ({ lens: 90 }));
    cameras.remove(front().id);
    vi.advanceTimersByTime(CAMERA_IDLE_MS * 2);
    expect(front().lens).toBe(50);
  });

  it('leaves a camera that is removed, and comes back to none when it is undone', () => {
    cameras.remove(front().id);
    expect([cameras.all(), cameras.through()]).toEqual([[], null]);
    store.undo();
    expect([cameras.all().length, cameras.through()]).toEqual([1, null]);
  });

  it('keeps a turn that is still waiting before it is undone, so that is the step taken back', () => {
    cameras.change(front().id, { lens: 60 });
    cameras.later('place', () => ({ lens: 70 }));
    cameras.undo();
    expect(front().lens).toBe(60);
    vi.advanceTimersByTime(CAMERA_IDLE_MS * 2);
    expect(front().lens).toBe(60);
    cameras.redo();
    expect(front().lens).toBe(70);
  });

  it('places a camera in the window that is there, else in the first that comes, once', () => {
    const place = vi.fn();
    expect(cameras.here.ask()).toBe(false);
    const gone = cameras.here.ready(place);
    expect(place).toHaveBeenCalledTimes(1);
    expect(cameras.here.ask()).toBe(true);
    expect(place).toHaveBeenCalledTimes(2);
    gone();
    cameras.here.ready(place);
    expect(place).toHaveBeenCalledTimes(2);
  });

  it('gives the renderer the camera that is kept, and back', () => {
    expect(placedOf(front()).position).toEqual([0, -100, 50]);
    expect({ ...FRONT, ...keptOf(placedOf(front())) }).toEqual(FRONT);
  });
});
