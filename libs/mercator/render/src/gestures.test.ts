import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachViewGestures, cssAt, HOLD_MS, loupeBox, worldAt, type GestureCanvas, type GestureOptions, type PickedPoint } from './gestures';
import type { View } from './renderer';

interface FakeEvent {
  pointerId: number;
  pointerType: string;
  clientX: number;
  clientY: number;
  shiftKey: boolean;
  altKey?: boolean;
  button?: number;
  ctrlKey?: boolean;
  metaKey?: boolean;
}

/** A canvas of 200 × 100 pixels whose top left is at (10, 20) on the page. */
function fakeCanvas() {
  const listeners = new Map<string, ((e: FakeEvent) => void)[]>();
  const canvas = {
    width: 200,
    height: 100,
    getBoundingClientRect: () => ({ left: 10, top: 20 }),
    setPointerCapture: () => undefined,
    addEventListener: (type: string, listener: (e: FakeEvent) => void) => listeners.set(type, [...(listeners.get(type) ?? []), listener]),
    removeEventListener: (type: string, listener: (e: FakeEvent) => void) => listeners.set(type, (listeners.get(type) ?? []).filter((l) => l !== listener)),
  };
  const count = () => [...listeners.values()].reduce((sum, list) => sum + list.length, 0);
  return { canvas: canvas as unknown as GestureCanvas, listeners, count };
}

/** The gestures on a fake canvas, with a view they move and every callback recorded. */
function attach(options: GestureOptions = {}) {
  const { canvas, listeners, count } = fakeCanvas();
  let view: View = { x: 1000, y: 2000, pixel: 0.5 };
  const picks: PickedPoint[] = [];
  const hovers: (PickedPoint | null)[] = [];
  const aims: (PickedPoint | null)[] = [];
  const detach = attachViewGestures(canvas, { getView: () => view, setView: (v) => (view = v) }, () => undefined, {
    pick: (p) => picks.push(p),
    hover: (p) => hovers.push(p),
    aim: (p) => aims.push(p),
    ...options,
  });
  // Client coordinates: the canvas's own are 10 and 20 less.
  const fire = (
    type: string,
    pointerId: number,
    clientX: number,
    clientY: number,
    pointerType = 'mouse',
    shiftKey = false,
    altKey = false,
    extra: Pick<FakeEvent, 'button' | 'ctrlKey' | 'metaKey'> = {},
  ) => {
    for (const listener of listeners.get(type) ?? []) listener({ pointerId, pointerType, clientX, clientY, shiftKey, altKey, ...extra });
  };
  return { view: () => view, picks, hovers, aims, fire, detach, count, listeners };
}

describe('the view gestures (PRD §5.24, §5.29)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('turns CSS pixels into the drawing\'s coordinates and back', () => {
    const { canvas } = fakeCanvas();
    const view: View = { x: 1000, y: 2000, pixel: 0.5 };
    expect(worldAt(view, canvas, [100, 50])).toEqual([1000, 2000]);
    expect(worldAt(view, canvas, [0, 0])).toEqual([950, 2025]);
    expect(cssAt(view, canvas, [950, 2025])).toEqual([0, 0]);
  });

  it('picks on a click, not at the end of a drag, which pans; the cursor follows every move', () => {
    const g = attach();
    g.fire('pointerdown', 1, 60, 70);
    g.fire('pointerup', 1, 62, 71);
    expect(g.picks).toEqual([{ css: [52, 51], world: [976, 1999.5] }]);
    // Within its slop, a click does not move the view.
    expect(g.view()).toEqual({ x: 1000, y: 2000, pixel: 0.5 });

    g.fire('pointerdown', 1, 60, 70);
    g.fire('pointermove', 1, 80, 70);
    g.fire('pointerup', 1, 80, 70);
    expect(g.picks).toHaveLength(1);
    expect(g.view()).toEqual({ x: 990, y: 2000, pixel: 0.5 });
    // The cursor is over the drawing's point it was pressed on: the drag carried it along.
    expect(g.hovers.at(-1)).toEqual({ css: [70, 50], world: [975, 2000] });

    // A second finger makes it a pinch: neither finger picks.
    g.fire('pointerdown', 1, 60, 70, 'touch');
    g.fire('pointerdown', 2, 90, 70, 'touch');
    g.fire('pointerup', 1, 60, 70, 'touch');
    g.fire('pointerup', 2, 90, 70, 'touch');
    expect(g.picks).toHaveLength(1);

    g.fire('pointerleave', 1, 0, 0);
    expect(g.hovers.at(-1)).toBeNull();
    g.detach();
    expect(g.count()).toBe(0);
  });

  it('says when a click had Shift held, which adds to the selection (§5.53)', () => {
    const g = attach();
    g.fire('pointerdown', 1, 60, 70, 'mouse', true);
    g.fire('pointerup', 1, 60, 70, 'mouse', true);
    expect(g.picks).toEqual([{ css: [50, 50], world: [975, 2000], shift: true }]);
  });

  it('says when a click had Alt held, which snaps the other way round in linked mode (§5.42)', () => {
    const g = attach();
    g.fire('pointerdown', 1, 60, 70, 'mouse', false, true);
    g.fire('pointerup', 1, 60, 70, 'mouse', false, true);
    expect(g.picks).toEqual([{ css: [50, 50], world: [975, 2000], alt: true }]);
  });

  it('pans with two fingers moving together', () => {
    const g = attach();
    g.fire('pointerdown', 1, 60, 70, 'touch');
    g.fire('pointerdown', 2, 110, 70, 'touch');
    g.fire('pointermove', 1, 80, 80, 'touch');
    g.fire('pointermove', 2, 130, 80, 'touch');
    // The drawing's point under the fingers' midpoint at the start, (987.5, 2000), is under their midpoint now.
    expect(g.view()).toEqual({ x: 990, y: 2005, pixel: 0.5 });
  });

  it('zooms with two fingers about their midpoint, and the finger left after a pinch pans without a jump', () => {
    const g = attach();
    g.fire('pointerdown', 1, 60, 70, 'touch');
    g.fire('pointerdown', 2, 160, 70, 'touch');
    g.fire('pointermove', 2, 260, 70, 'touch');
    // Twice as far apart: twice as close, and (1000, 2000), under the first midpoint, is under the new one.
    expect(g.view()).toEqual({ x: 987.5, y: 2000, pixel: 0.25 });

    g.fire('pointerup', 2, 260, 70, 'touch');
    expect(g.view()).toEqual({ x: 987.5, y: 2000, pixel: 0.25 });
    g.fire('pointermove', 1, 70, 70, 'touch');
    expect(g.view()).toEqual({ x: 985, y: 2000, pixel: 0.25 });
    g.fire('pointerup', 1, 70, 70, 'touch');
    expect(g.picks).toHaveLength(0);
  });

  it('aims with a finger held still: the view stays, the cursor follows, and lifting the finger picks once', () => {
    const g = attach();
    g.fire('pointerdown', 1, 60, 70, 'touch');
    // A fingertip drifts: within the touch slop, the press is still a hold.
    g.fire('pointermove', 1, 63, 72, 'touch');
    expect(g.aims).toHaveLength(0);
    vi.advanceTimersByTime(HOLD_MS);
    expect(g.aims).toEqual([{ css: [53, 52], world: [976.5, 1999] }]);

    g.fire('pointermove', 1, 90, 80, 'touch');
    expect(g.view()).toEqual({ x: 1000, y: 2000, pixel: 0.5 });
    expect(g.aims.at(-1)).toEqual({ css: [80, 60], world: [990, 1995] });
    expect(g.hovers.at(-1)).toEqual({ css: [80, 60], world: [990, 1995] });

    g.fire('pointerup', 1, 90, 80, 'touch');
    expect(g.aims.at(-1)).toBeNull();
    // A finger's pick says so: a tap selects as a phone does (§5.53).
    expect(g.picks).toEqual([{ css: [80, 60], world: [990, 1995], touch: true }]);
  });

  it('a hold that `held` takes opens its menu instead: no aim, no pan, and no pick where the finger lifts (§5.54)', () => {
    const helds: PickedPoint[] = [];
    const g = attach({ held: (p) => helds.push(p) > 0 });
    g.fire('pointerdown', 1, 60, 70, 'touch');
    vi.advanceTimersByTime(HOLD_MS);
    expect(helds).toEqual([{ css: [50, 50], world: [975, 2000] }]);
    expect(g.aims).toHaveLength(0);
    g.fire('pointermove', 1, 90, 80, 'touch');
    expect(g.view()).toEqual({ x: 1000, y: 2000, pixel: 0.5 });
    g.fire('pointerup', 1, 90, 80, 'touch');
    expect(g.picks).toHaveLength(0);

    // A hold it does not take aims as before.
    const aiming = attach({ held: () => false });
    aiming.fire('pointerdown', 1, 60, 70, 'touch');
    vi.advanceTimersByTime(HOLD_MS);
    expect(aiming.aims).toHaveLength(1);
  });

  it('a second finger ends the aim without a pick, and pinches', () => {
    const g = attach();
    g.fire('pointerdown', 1, 60, 70, 'touch');
    vi.advanceTimersByTime(HOLD_MS);
    expect(g.aims).toHaveLength(1);
    g.fire('pointerdown', 2, 160, 70, 'touch');
    expect(g.aims.at(-1)).toBeNull();
    g.fire('pointermove', 2, 260, 70, 'touch');
    expect(g.view().pixel).toBe(0.25);
    g.fire('pointerup', 1, 60, 70, 'touch');
    g.fire('pointerup', 2, 260, 70, 'touch');
    expect(g.picks).toHaveLength(0);
  });

  it('a finger that moved on before the hold pans, and never aims', () => {
    const g = attach();
    g.fire('pointerdown', 1, 60, 70, 'touch');
    g.fire('pointermove', 1, 80, 70, 'touch');
    vi.advanceTimersByTime(HOLD_MS * 2);
    expect(g.aims).toHaveLength(0);
    expect(g.view()).toEqual({ x: 990, y: 2000, pixel: 0.5 });
    g.fire('pointerup', 1, 80, 70, 'touch');
    expect(g.picks).toHaveLength(0);
  });

  it('a mouse held still is a click, not an aim; a finger\'s tap allows more drift than a mouse\'s click', () => {
    const g = attach();
    g.fire('pointerdown', 1, 60, 70);
    vi.advanceTimersByTime(HOLD_MS * 2);
    g.fire('pointerup', 1, 60, 70);
    expect(g.aims).toHaveLength(0);
    expect(g.picks).toHaveLength(1);

    g.fire('pointerdown', 1, 60, 70, 'touch');
    g.fire('pointerup', 1, 68, 70, 'touch');
    expect(g.picks).toHaveLength(2);

    g.fire('pointerdown', 1, 60, 70);
    g.fire('pointermove', 1, 66, 70);
    g.fire('pointerup', 1, 66, 70);
    expect(g.picks).toHaveLength(2);
    expect(g.view()).toEqual({ x: 997, y: 2000, pixel: 0.5 });
  });

  it('keeps the browser\'s menu from a finger held on the canvas, not from a mouse\'s right click', () => {
    const g = attach();
    const menu = () => {
      const event = { preventDefault: vi.fn() };
      for (const listener of g.listeners.get('contextmenu') ?? []) listener(event as never);
      return event.preventDefault;
    };
    g.fire('pointerdown', 1, 60, 70, 'touch');
    vi.advanceTimersByTime(HOLD_MS);
    expect(menu()).toHaveBeenCalled();
    g.fire('pointerup', 1, 60, 70, 'touch');

    g.fire('pointerdown', 1, 60, 70);
    expect(menu()).not.toHaveBeenCalled();
    g.fire('pointerup', 1, 60, 70);
    g.detach();
    expect(g.count()).toBe(0);
  });

  it('without an aim callback, a held finger is a press like any other', () => {
    const g = attach({ aim: undefined });
    g.fire('pointerdown', 1, 60, 70, 'touch');
    vi.advanceTimersByTime(HOLD_MS);
    g.fire('pointermove', 1, 80, 70, 'touch');
    expect(g.view()).toEqual({ x: 990, y: 2000, pixel: 0.5 });
  });
});

describe('the select tool\'s gestures (PRD §5.53)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('says when a click had Ctrl held, or Cmd on a Mac, which toggles', () => {
    const g = attach();
    g.fire('pointerdown', 1, 60, 70, 'mouse', false, false, { ctrlKey: true });
    g.fire('pointerup', 1, 60, 70, 'mouse', false, false, { ctrlKey: true });
    g.fire('pointerdown', 1, 60, 70, 'mouse', false, false, { metaKey: true });
    g.fire('pointerup', 1, 60, 70, 'mouse', false, false, { metaKey: true });
    expect(g.picks).toEqual([
      { css: [50, 50], world: [975, 2000], ctrl: true },
      { css: [50, 50], world: [975, 2000], ctrl: true },
    ]);
  });

  it('pans with the middle button whatever a press would do, and its click picks nothing', () => {
    const press = vi.fn(() => 'window' as const);
    const g = attach({ press });
    g.fire('pointerdown', 1, 60, 70, 'mouse', false, false, { button: 1 });
    g.fire('pointermove', 1, 80, 70, 'mouse', false, false, { button: 1 });
    g.fire('pointerup', 1, 80, 70, 'mouse', false, false, { button: 1 });
    expect(g.view()).toEqual({ x: 990, y: 2000, pixel: 0.5 });
    expect(press).not.toHaveBeenCalled();

    g.fire('pointerdown', 1, 60, 70, 'mouse', false, false, { button: 1 });
    g.fire('pointerup', 1, 60, 70, 'mouse', false, false, { button: 1 });
    expect(g.picks).toHaveLength(0);
  });

  it('picks nothing on a right click, which keeps its menu', () => {
    const g = attach();
    g.fire('pointerdown', 1, 60, 70, 'mouse', false, false, { button: 2 });
    g.fire('pointerup', 1, 60, 70, 'mouse', false, false, { button: 2 });
    expect(g.picks).toHaveLength(0);
  });

  it('draws a window instead of panning when the press says so, and ends it with the release\'s keys', () => {
    const windows: [PickedPoint, PickedPoint | null, boolean][] = [];
    const g = attach({ press: () => 'window', window: (from, to, done) => windows.push([from, to, done]) });
    g.fire('pointerdown', 1, 60, 70);
    g.fire('pointermove', 1, 61, 70);
    // Within its slop, no window yet.
    expect(windows).toHaveLength(0);
    g.fire('pointermove', 1, 90, 80);
    expect(windows).toEqual([[{ css: [50, 50], world: [975, 2000] }, { css: [80, 60], world: [990, 1995] }, false]]);
    g.fire('pointerup', 1, 90, 80, 'mouse', true, false, { ctrlKey: true });
    expect(windows.at(-1)).toEqual([{ css: [50, 50], world: [975, 2000] }, { css: [80, 60], world: [990, 1995], shift: true, ctrl: true }, true]);
    // A window is no pan, and its end no click.
    expect(g.view()).toEqual({ x: 1000, y: 2000, pixel: 0.5 });
    expect(g.picks).toHaveLength(0);
  });

  it('still picks on a click when the press would draw a window, and asks with the press\'s point and keys', () => {
    const press = vi.fn(() => 'window' as const);
    const g = attach({ press });
    g.fire('pointerdown', 1, 60, 70, 'mouse', true);
    g.fire('pointerup', 1, 60, 70, 'mouse', true);
    expect(press).toHaveBeenCalledWith({ css: [50, 50], world: [975, 2000], shift: true });
    expect(g.picks).toEqual([{ css: [50, 50], world: [975, 2000], shift: true }]);
  });

  it('grabs instead of panning when the press says so, with a finger too', () => {
    const grabs: [PickedPoint, PickedPoint | null, boolean][] = [];
    const g = attach({ press: () => 'grab', grab: (from, to, done) => grabs.push([from, to, done]) });
    g.fire('pointerdown', 1, 60, 70, 'touch');
    g.fire('pointermove', 1, 90, 80, 'touch');
    g.fire('pointerup', 1, 90, 80, 'touch');
    expect(grabs).toEqual([
      [{ css: [50, 50], world: [975, 2000], touch: true }, { css: [80, 60], world: [990, 1995], touch: true }, false],
      [{ css: [50, 50], world: [975, 2000], touch: true }, { css: [80, 60], world: [990, 1995], touch: true }, true],
    ]);
    expect(g.view()).toEqual({ x: 1000, y: 2000, pixel: 0.5 });
    expect(g.picks).toHaveLength(0);
  });

  it('a second finger cancels a window or a grab, and pinches', () => {
    const windows: [PickedPoint, PickedPoint | null, boolean][] = [];
    const g = attach({ press: () => 'window', window: (from, to, done) => windows.push([from, to, done]) });
    g.fire('pointerdown', 1, 60, 70, 'touch');
    g.fire('pointermove', 1, 90, 80, 'touch');
    g.fire('pointerdown', 2, 160, 80, 'touch');
    expect(windows.at(-1)).toEqual([{ css: [50, 50], world: [975, 2000], touch: true }, null, true]);
    g.fire('pointermove', 2, 230, 80, 'touch');
    expect(g.view().pixel).toBeLessThan(0.5);
    g.fire('pointerup', 2, 230, 80, 'touch');
    g.fire('pointerup', 1, 90, 80, 'touch');
    expect(windows.filter(([, , done]) => done)).toHaveLength(1);
  });
});

describe('the loupe\'s place (PRD §5.29)', () => {
  it('sits above the finger, inside the canvas', () => {
    expect(loupeBox([100, 300], [400, 600])).toEqual({ left: 40, top: 150 });
    expect(loupeBox([10, 300], [400, 600])).toEqual({ left: 0, top: 150 });
  });

  it('goes beside the finger where there is no room above, on the side with room', () => {
    expect(loupeBox([100, 100], [400, 600])).toEqual({ left: 130, top: 40 });
    expect(loupeBox([350, 100], [400, 600])).toEqual({ left: 200, top: 40 });
    expect(loupeBox([350, 20], [400, 600])).toEqual({ left: 200, top: 0 });
  });
});
