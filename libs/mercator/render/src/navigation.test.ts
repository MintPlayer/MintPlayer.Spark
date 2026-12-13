import { CadDocument, View as CadView, XY, XYZ } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { attachZoomWindow, type GestureCanvas } from './gestures';
import { boxInView, fitView, namedViewsOf } from './navigation';
import type { View } from './renderer';

function cadView(name: string, centre: [number, number], width: number, height: number, change: (view: CadView) => void = () => undefined): CadView {
  const view = new CadView(name);
  view.center = new XY(centre[0], centre[1]);
  view.width = width;
  view.height = height;
  view.direction = new XYZ(0, 0, 1);
  change(view);
  return view;
}

/** A canvas of 400 × 200 device pixels at (10, 20) on the page, at a device pixel ratio of 1, that records its listeners. */
function fakeCanvas() {
  const listeners = new Map<string, ((e: never) => void)[]>();
  const canvas: GestureCanvas = {
    width: 400,
    height: 200,
    getBoundingClientRect: () => ({ left: 10, top: 20 }),
    setPointerCapture: () => undefined,
    addEventListener: (type: string, listener: (e: never) => void) => listeners.set(type, [...(listeners.get(type) ?? []), listener]),
    removeEventListener: (type: string, listener: (e: never) => void) => listeners.set(type, (listeners.get(type) ?? []).filter((l) => l !== listener)),
  } as GestureCanvas;
  const fire = (type: string, x: number, y: number) => {
    for (const listener of listeners.get(type) ?? []) listener({ pointerId: 1, clientX: x + 10, clientY: y + 20 } as never);
  };
  return { canvas, fire, listening: () => [...listeners.values()].reduce((n, l) => n + l.length, 0) };
}

describe('fitView', () => {
  it('shows the whole box, centred, by its tighter side, with 5 % to spare', () => {
    const wide = fitView([0, 0, 200, 100], 1000, 1000);
    expect([wide.x, wide.y]).toEqual([100, 50]);
    expect(wide.pixel).toBeCloseTo(0.21, 10);
    expect(fitView([0, 0, 100, 400], 1000, 1000).pixel).toBeCloseTo(0.42, 10);
  });

  it('keeps a box without area on screen', () => {
    const point = fitView([5, 5, 5, 5], 100, 100);
    expect([point.x, point.y]).toEqual([5, 5]);
    expect(point.pixel).toBeGreaterThan(0);
  });
});

describe('boxInView', () => {
  const view = { x: 100, y: 100, pixel: 1 } as View;

  it('is true when any of the box is on the canvas, also one that holds the whole canvas', () => {
    expect(boxInView(view, [140, 110, 500, 500], 100, 50)).toBe(true);
    expect(boxInView(view, [-1000, -1000, 1000, 1000], 100, 50)).toBe(true);
    expect(boxInView(view, [100, 100, 100, 100], 100, 50)).toBe(true);
  });

  it('is false beside the canvas and above it', () => {
    expect(boxInView(view, [151, 90, 160, 110], 100, 50)).toBe(false);
    expect(boxInView(view, [90, 126, 110, 140], 100, 50)).toBe(false);
  });

  it('looks along a turned view', () => {
    const turned = { ...view, rotation: Math.PI / 2 } as View;
    expect(boxInView(turned, [90, 126, 110, 140], 100, 50)).toBe(true);
    expect(boxInView(turned, [140, 90, 160, 110], 100, 50)).toBe(false);
  });
});

describe('namedViewsOf', () => {
  it('lists the model-space views that look straight down, at their target plus their centre', () => {
    const document = new CadDocument();
    document.views.add(cadView('PERCEEL', [10, 20], 30, 15, (v) => (v.target = new XYZ(150000, 200000, 0))));
    document.views.add(cadView('GEDRAAID', [0, 0], 8, 4, (v) => (v.angle = Math.PI / 6)));
    document.views.add(cadView('PAPIER', [5, 5], 10, 10, (v) => (v.flags = 1)));
    document.views.add(cadView('SCHUIN', [5, 5], 10, 10, (v) => (v.direction = new XYZ(1, 1, 1))));
    expect(namedViewsOf(document)).toEqual([
      { name: 'PERCEEL', box: [150000 + 10 - 15, 200000 + 20 - 7.5, 150000 + 10 + 15, 200000 + 20 + 7.5], twisted: false },
      { name: 'GEDRAAID', box: [-4, -2, 4, 2], twisted: true },
    ]);
  });

  it('lists the paper-space views for the layouts (§5.23)', () => {
    const document = new CadDocument();
    document.views.add(cadView('PERCEEL', [10, 20], 30, 15));
    document.views.add(cadView('PAPIER', [5, 5], 10, 10, (v) => (v.flags = 1)));
    expect(namedViewsOf(document, 'paper')).toEqual([{ name: 'PAPIER', box: [0, 0, 10, 10], twisted: false }]);
  });
});

describe('attachZoomWindow', () => {
  it('fits the window the pointer drags, once, and reports the rectangle while it moves', () => {
    const { canvas, fire, listening } = fakeCanvas();
    let view: View = { x: 0, y: 0, pixel: 1 };
    const rectangles: (readonly number[] | null)[] = [];
    let ended = 0;
    attachZoomWindow(canvas, { getView: () => view, setView: (v) => (view = v) }, {
      rectangle: (r) => rectangles.push(r),
      done: () => ended++,
    });
    fire('pointerdown', 100, 50);
    fire('pointermove', 300, 150);
    expect(rectangles.at(-1)).toEqual([100, 50, 300, 150]);
    fire('pointerup', 300, 150);
    // The window is 200 × 100 device pixels around the canvas centre (200, 100): world (-100, -50) to (100, 50).
    expect(view.x).toBeCloseTo(0, 10);
    expect(view.y).toBeCloseTo(0, 10);
    expect(view.pixel).toBeCloseTo(1.05 / 2, 10);
    expect(rectangles.at(-1)).toBeNull();
    expect(ended).toBe(1);
    expect(listening()).toBe(0);
  });

  it('turns y down on the page into y up in the world', () => {
    const { canvas, fire } = fakeCanvas();
    let view: View = { x: 0, y: 0, pixel: 1 };
    attachZoomWindow(canvas, { getView: () => view, setView: (v) => (view = v) }, { rectangle: () => undefined, done: () => undefined });
    fire('pointerdown', 200, 0);
    fire('pointerup', 400, 100);
    expect(view.x).toBeCloseTo(100, 10);
    expect(view.y).toBeCloseTo(50, 10);
  });

  it('leaves the view alone after a drag under 4 pixels, and can be cancelled', () => {
    const { canvas, fire, listening } = fakeCanvas();
    let view: View = { x: 7, y: 8, pixel: 2 };
    let ended = 0;
    const stop = attachZoomWindow(canvas, { getView: () => view, setView: (v) => (view = v) }, { rectangle: () => undefined, done: () => ended++ });
    fire('pointerdown', 100, 50);
    fire('pointerup', 102, 52);
    expect(view).toEqual({ x: 7, y: 8, pixel: 2 });
    expect(ended).toBe(1);
    expect(listening()).toBe(0);
    stop();
    const second = fakeCanvas();
    const cancel = attachZoomWindow(second.canvas, { getView: () => view, setView: (v) => (view = v) }, { rectangle: () => undefined, done: () => ended++ });
    cancel();
    expect(second.listening()).toBe(0);
    expect(ended).toBe(2);
  });
});
