import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachViewGestures, attachZoomWindow, cssAt, cssMapper, HOLD_MS, loupeBox, worldAt, type GestureCanvas, type GestureOptions, type PickedPoint } from './gestures';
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
function attach(options: GestureOptions = {}, initial: View = { x: 1000, y: 2000, pixel: 0.5 }) {
  const { canvas, listeners, count } = fakeCanvas();
  let view: View = initial;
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

  it('keeps the browser from auto-scrolling the page from the pressed wheel, and leaves the other buttons alone', () => {
    const g = attach();
    const pressed = (button: number) => {
      const event = { button, preventDefault: vi.fn() };
      for (const listener of g.listeners.get('mousedown') ?? []) listener(event as never);
      return event.preventDefault;
    };
    expect(pressed(1)).toHaveBeenCalled();
    expect(pressed(0)).not.toHaveBeenCalled();
    expect(pressed(2)).not.toHaveBeenCalled();
    g.detach();
    expect(g.count()).toBe(0);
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

describe('the gestures under a turned view (styles PRD D9, S5)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const quarter: View = { x: 1000, y: 2000, pixel: 0.5, rotation: Math.PI / 2 };
  const near = (a: readonly number[], b: readonly number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 9));

  it('turns CSS pixels into the world and back', () => {
    const { canvas } = fakeCanvas();
    // A quarter turn: the world +Y axis is the screen's right. 20 pixels right of the centre is 10 units north.
    near(worldAt(quarter, canvas, [120, 50]), [1000, 2010]);
    // And 20 pixels below the centre is 10 units east.
    near(worldAt(quarter, canvas, [100, 70]), [1010, 2000]);
    near(cssAt(quarter, canvas, [1000, 2010]), [120, 50]);
    near(cssAt(quarter, canvas, [1010, 2000]), [100, 70]);
  });

  // An overlay maps every point of a selection's outlines in one frame (styles PRD S7): the mapper reads the pixel ratio
  // and the canvas's size once, and gives the points cssAt gives.
  it('maps many points as cssAt does, reading the canvas once', () => {
    const { canvas } = fakeCanvas();
    let reads = 0;
    const counted = {
      get width() {
        reads++;
        return canvas.width;
      },
      get height() {
        reads++;
        return canvas.height;
      },
    };
    const css = cssMapper(quarter, counted);
    const points: [number, number][] = [[1000, 2010], [1010, 2000], [990, 1995]];
    for (const point of points) near(css(point), cssAt(quarter, canvas, point));
    expect(reads).toBe(2);
  });

  it('pans the world with the finger: dragging right moves the drawing right on screen', () => {
    const g = attach({}, quarter);
    g.fire('pointerdown', 1, 60, 70, 'touch');
    g.fire('pointerdown', 2, 110, 70, 'touch');
    g.fire('pointermove', 1, 80, 70, 'touch');
    g.fire('pointermove', 2, 130, 70, 'touch');
    // 20 pixels to the right is 10 units of the world's +Y axis: the view's centre moves the other way, to the south.
    near([g.view().x, g.view().y], [1000, 1990]);
    expect(g.view().rotation).toBe(Math.PI / 2);
    expect(g.view().pixel).toBe(0.5);
  });

  it('zooms about the cursor and keeps its rotation', () => {
    const g = attach({}, quarter);
    const before = worldAt(g.view(), { width: 200, height: 100 }, [30, 20]);
    for (const l of g.listeners.get('wheel') ?? []) l({ clientX: 40, clientY: 40, deltaY: -200, preventDefault: () => undefined } as never);
    expect(g.view().pixel).toBeLessThan(0.5);
    expect(g.view().rotation).toBe(Math.PI / 2);
    near(worldAt(g.view(), { width: 200, height: 100 }, [30, 20]), before);
  });

  it('zooms, pans and zooms to a window in a view from behind, which it stays (docs/mercator_pcb_quality_PRD.md Q-D24)', () => {
    const canvas = { width: 200, height: 100 };
    const g = attach({}, { x: 1000, y: 2000, pixel: 0.5, mirror: true });
    const before = worldAt(g.view(), canvas, [30, 20]);
    expect(before).toEqual([1035, 2015]);
    for (const l of g.listeners.get('wheel') ?? []) l({ clientX: 40, clientY: 40, deltaY: -200, preventDefault: () => undefined } as never);
    near(worldAt(g.view(), canvas, [30, 20]), before);
    expect(g.view().mirror).toBe(true);
    // The drawing goes with the pointer: what was under it when it went down still is.
    const under = worldAt(g.view(), canvas, [50, 50]);
    g.fire('pointerdown', 1, 60, 70);
    g.fire('pointermove', 1, 90, 60);
    g.fire('pointerup', 1, 90, 60);
    near(worldAt(g.view(), canvas, [80, 40]), under);
    expect(g.view().mirror).toBe(true);
  });

  it('keeps the point under the pinch midpoint through a pinch', () => {
    const g = attach({}, quarter);
    const canvas = { width: 200, height: 100 };
    const under = worldAt(g.view(), canvas, [75, 50]);
    g.fire('pointerdown', 1, 60, 70, 'touch');
    g.fire('pointerdown', 2, 110, 70, 'touch');
    g.fire('pointermove', 2, 210, 70, 'touch');
    near(worldAt(g.view(), canvas, [125, 50]), under);
    expect(g.view().rotation).toBe(Math.PI / 2);
  });

  it('picks the world point under a click', () => {
    const g = attach({}, quarter);
    g.fire('pointerdown', 1, 130, 70);
    g.fire('pointerup', 1, 130, 70);
    // CSS (120, 50): 20 pixels right of the centre.
    near(g.picks[0].world, [1000, 2010]);
  });

  it('fits the zoom window as the rectangle it is on the turned screen', () => {
    const { canvas, listeners } = fakeCanvas();
    let view: View = { ...quarter };
    attachZoomWindow(canvas, { getView: () => view, setView: (v) => (view = v) }, { rectangle: () => undefined, done: () => undefined });
    const fire = (type: string, x: number, y: number) => {
      for (const l of listeners.get(type) ?? []) l({ pointerId: 1, clientX: x + 10, clientY: y + 20 } as never);
    };
    // A window of 100 × 50 CSS pixels around the canvas's centre.
    fire('pointerdown', 50, 25);
    fire('pointerup', 150, 75);
    expect(view.rotation).toBe(Math.PI / 2);
    near([view.x, view.y], [1000, 2000]);
    // Half the canvas each way, 5 % to spare.
    expect(view.pixel).toBeCloseTo(0.5 * 0.5 * 1.05, 9);
  });
});
