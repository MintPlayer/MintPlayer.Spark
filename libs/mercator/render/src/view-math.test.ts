import { describe, expect, it } from 'vitest';
import {
  boxTouchesView,
  deviceRectToWorldPolygon,
  deviceToWorld,
  dragToWorld,
  viewMatrix,
  viewRotation,
  viewWorldBox,
  worldToDevice,
} from './view-math';
import { fitPoints } from './navigation';
import type { View } from './renderer';

const close = (actual: readonly number[], expected: readonly number[], digits = 9): void => {
  expect(actual.length).toBe(expected.length);
  expected.forEach((e, i) => expect(actual[i]).toBeCloseTo(e, digits));
};

// A canvas of 200 × 100 device pixels, centred on (1000, 2000), half a unit per pixel.
const W = 200;
const H = 100;
const plain: View = { x: 1000, y: 2000, pixel: 0.5 };
const quarter: View = { ...plain, rotation: Math.PI / 2 };
const below: View = { ...plain, mirror: true };

describe('the view from behind (docs/mercator_pcb_quality_PRD.md Q-D24)', () => {
  it('swaps left and right, and keeps up', () => {
    close(Array.from(viewMatrix(below, W, H)), [-1 / 50, 0, 0, 1 / 25], 7);
    for (const entry of viewMatrix(below, W, H).slice(1, 3)) expect(Object.is(entry, -0)).toBe(false);
    expect(worldToDevice(below, W, H, [950, 2025])).toEqual([200, 0]);
    expect(deviceToWorld(below, W, H, [0, 0])).toEqual([1050, 2025]);
  });

  it('agrees with the shaders\' matrix, and converts there and back, turned too', () => {
    for (const rotation of [0, 0.3, Math.PI / 2, -2.1]) {
      const view: View = { ...below, rotation };
      const m = viewMatrix(view, W, H);
      for (const world of [[1000, 2000], [1013.5, 1980.25], [900, 2100]] as const) {
        const device = worldToDevice(view, W, H, world);
        close(deviceToWorld(view, W, H, device), world);
        const [dx, dy] = [world[0] - view.x, world[1] - view.y];
        const clip = [m[0] * dx + m[2] * dy, m[1] * dx + m[3] * dy];
        close([(device[0] / W) * 2 - 1, 1 - (device[1] / H) * 2], clip, 5);
      }
    }
  });

  it('mirrors the turned view about its upright axis', () => {
    const turned: View = { ...plain, rotation: 0.4 };
    const [x, y] = worldToDevice(turned, W, H, [1012, 2007]);
    close(worldToDevice({ ...turned, mirror: true }, W, H, [1012, 2007]), [W - x, y]);
  });

  it('drags the drawing with the pointer', () => {
    // A drag of ten pixels to the right moves what is under it five units to the drawing's left.
    close(dragToWorld(below, 10, 0), [-5, 0]);
    close(dragToWorld(below, 0, 10), [0, -5]);
  });

  it('sees the same box and the same tiles', () => {
    expect(viewWorldBox(below, W, H)).toEqual(viewWorldBox(plain, W, H));
    const slanted: View = { ...plain, rotation: Math.PI / 4 };
    // A box off the turned canvas at its right, which the canvas seen from behind has at its left.
    for (const box of [[1060, 2000, 1070, 2010], [940, 1990, 950, 2000], [1000, 2000, 1001, 2001]] as const) {
      expect(boxTouchesView({ ...slanted, mirror: true }, W, H, box)).toBe(boxTouchesView(slanted, W, H, box));
    }
  });

  it('gives a window as the rectangle it is in the drawing', () => {
    const polygon = deviceRectToWorldPolygon(below, W, H, [0, 0, 50, 50]);
    close(polygon.flat(), [1050, 2000, 1025, 2000, 1025, 2025, 1050, 2025]);
  });
});

describe('the view\'s rotation (styles PRD D9, S5)', () => {
  it('is 0 when a view does not say', () => {
    expect(viewRotation(plain)).toBe(0);
    expect(viewRotation(quarter)).toBe(Math.PI / 2);
  });

  it('maps a world offset to clip space: the view\'s scale when unturned', () => {
    // One pixel is half a unit; the canvas is 200 pixels wide, so a clip unit is 100 pixels = 50 units across, 25 up.
    const m = viewMatrix(plain, W, H);
    close(Array.from(m), [1 / 50, 0, 0, 1 / 25], 7);
    expect(Object.is(m[1], -0)).toBe(false);
  });

  it('turns the world under the view: rotation θ puts the world direction at angle θ to the screen\'s right', () => {
    // Rotation θ puts the world direction at angle θ on screen-right: for 90° the world +Y axis is the screen's right.
    const m = viewMatrix(quarter, W, H);
    const apply = (x: number, y: number): [number, number] => [m[0] * x + m[2] * y, m[1] * x + m[3] * y];
    close(apply(0, 50), [1, 0], 6);
    // The world +X axis then points down the screen.
    close(apply(25, 0), [0, -1], 6);
  });

  it('puts the world point of a rotation-free view where it was', () => {
    expect(worldToDevice(plain, W, H, [1000, 2000])).toEqual([100, 50]);
    expect(worldToDevice(plain, W, H, [950, 2025])).toEqual([0, 0]);
    expect(deviceToWorld(plain, W, H, [0, 0])).toEqual([950, 2025]);
    expect(deviceToWorld(plain, W, H, [100, 50])).toEqual([1000, 2000]);
  });

  it('converts to the screen and back at any rotation', () => {
    for (const rotation of [0.3, Math.PI / 2, 2.5, -1.2, Math.PI]) {
      const view: View = { ...plain, rotation };
      for (const world of [[1000, 2000], [1013.5, 1980.25], [900, 2100]] as const) {
        const device = worldToDevice(view, W, H, world);
        close(deviceToWorld(view, W, H, device), world);
      }
      // The view's centre is always the canvas's centre.
      close(worldToDevice(view, W, H, [1000, 2000]), [100, 50]);
    }
  });

  it('keeps the world\'s direction on screen: a quarter turn puts world +Y to the screen\'s right', () => {
    close(worldToDevice(quarter, W, H, [1000, 2010]), [100 + 10 / 0.5, 50]);
    close(worldToDevice(quarter, W, H, [1010, 2000]), [100, 50 + 10 / 0.5]);
  });
});

describe('what a turned view shows of the world', () => {
  it('is the canvas\'s own box when unturned, with the margin', () => {
    expect(viewWorldBox(plain, W, H)).toEqual([950, 1975, 1050, 2025]);
    expect(viewWorldBox(plain, W, H, 1, 3)).toEqual([947, 1972, 1053, 2028]);
    // A ring around the view: twice its size.
    expect(viewWorldBox(plain, W, H, 2)).toEqual([900, 1950, 1100, 2050]);
  });

  it('is the turned canvas\'s bounding box: a quarter turn swaps the sides', () => {
    close(viewWorldBox(quarter, W, H), [975, 1950, 1025, 2050]);
  });

  it('grows at 45° to the sum of the projections', () => {
    const view: View = { ...plain, rotation: Math.PI / 4 };
    const half = (100 * Math.SQRT1_2 + 50 * Math.SQRT1_2) / 2 * 1; // (halfW c + halfH s) in units: (50 + 25) * √½
    const box = viewWorldBox(view, W, H);
    expect(box[2] - 1000).toBeCloseTo((50 + 25) * Math.SQRT1_2, 9);
    expect(1000 - box[0]).toBeCloseTo((50 + 25) * Math.SQRT1_2, 9);
    expect(half).toBeGreaterThan(0);
  });

  it('contains every corner of the canvas, whatever the rotation', () => {
    for (const rotation of [0.2, 1, 2, 3.5, -0.7]) {
      const view: View = { ...plain, rotation };
      const box = viewWorldBox(view, W, H);
      for (const device of [[0, 0], [W, 0], [W, H], [0, H]] as const) {
        const [x, y] = deviceToWorld(view, W, H, device);
        expect(x).toBeGreaterThanOrEqual(box[0] - 1e-9);
        expect(x).toBeLessThanOrEqual(box[2] + 1e-9);
        expect(y).toBeGreaterThanOrEqual(box[1] - 1e-9);
        expect(y).toBeLessThanOrEqual(box[3] + 1e-9);
      }
    }
  });
});

describe('whether a box is in a turned view', () => {
  it('is the canvas\'s box when unturned, margin included', () => {
    expect(boxTouchesView(plain, W, H, [1049, 2000, 1060, 2010])).toBe(true);
    expect(boxTouchesView(plain, W, H, [1051, 2000, 1060, 2010])).toBe(false);
    expect(boxTouchesView(plain, W, H, [1051, 2000, 1060, 2010], 2)).toBe(true);
  });

  it('leaves out a box in the turned view\'s bounding box that its rectangle misses', () => {
    // A strip 400 × 4 pixels, turned 45°: a box at its bounding box's corner is far from the strip.
    const strip: View = { x: 0, y: 0, pixel: 1, rotation: Math.PI / 4 };
    expect(viewWorldBox(strip, 400, 4)[2]).toBeGreaterThan(140);
    expect(boxTouchesView(strip, 400, 4, [130, -140, 140, -130])).toBe(false);
    // On its axis, both ends in.
    expect(boxTouchesView(strip, 400, 4, [140, 140, 150, 150])).toBe(true);
    expect(boxTouchesView(strip, 400, 4, [-150, -150, -140, -140])).toBe(true);
    // Past its end.
    expect(boxTouchesView(strip, 400, 4, [300, 300, 310, 310])).toBe(false);
  });
});

describe('a screen rectangle in the world (the selection window, the zoom window)', () => {
  it('is its four corners, counter-clockwise from the bottom left on screen', () => {
    const polygon = deviceRectToWorldPolygon(plain, W, H, [0, 0, 100, 50]);
    // Device y runs down: (0,0) is the top left of the canvas, so the corners start at the bottom left of the rectangle.
    expect(polygon).toEqual([
      [950, 2000],
      [1000, 2000],
      [1000, 2025],
      [950, 2025],
    ]);
  });

  it('turns with the view: not an axis-aligned box in the world', () => {
    const polygon = deviceRectToWorldPolygon({ ...plain, rotation: Math.PI / 4 }, W, H, [60, 20, 140, 80]);
    const [a, b] = polygon;
    // The bottom edge of the screen rectangle runs along the screen's right: 45° in the world.
    expect(Math.atan2(b[1] - a[1], b[0] - a[0])).toBeCloseTo(Math.PI / 4, 9);
    expect(Math.hypot(b[0] - a[0], b[1] - a[1])).toBeCloseTo(80 * 0.5, 9);
  });

  it('accepts a rectangle dragged in any direction', () => {
    const a = deviceRectToWorldPolygon(quarter, W, H, [140, 80, 60, 20]);
    const b = deviceRectToWorldPolygon(quarter, W, H, [60, 20, 140, 80]);
    expect(a).toEqual(b);
  });
});

describe('a fit under rotation', () => {
  it('fits a polygon in the turned screen: the same size as unturned when the polygon is the screen\'s own rectangle', () => {
    const view: View = { ...plain, rotation: 0.6 };
    const polygon = deviceRectToWorldPolygon(view, W, H, [40, 20, 160, 80]);
    const fitted = fitPoints(polygon, W, H, 0.6);
    expect(fitted.rotation).toBe(0.6);
    expect(fitted.x).toBeCloseTo(1000, 9);
    expect(fitted.y).toBeCloseTo(2000, 9);
    // 120 × 60 pixels at half a unit in a 200 × 100 canvas: 0.6 of the canvas, so the pixel is 0.6 × 0.5, with 5 % to spare.
    expect(fitted.pixel).toBeCloseTo(0.5 * 0.6 * 1.05, 9);
  });

  it('leaves no rotation on an unturned view', () => {
    expect(fitPoints([[0, 0], [10, 10]], W, H, 0)).not.toHaveProperty('rotation');
  });
});
