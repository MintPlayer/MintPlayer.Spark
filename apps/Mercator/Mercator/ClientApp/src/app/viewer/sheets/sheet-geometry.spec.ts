import { describe, expect, it } from 'vitest';
import type { ViewportView } from '@mintplayer/mercator-render';
import {
  anchorOf,
  distanceToFrame,
  gripPoints,
  movedView,
  pannedView,
  resizedBox,
  resizedView,
  scaleChoices,
  scaleDenominator,
  scaleText,
  zoomedView,
  type Box,
} from './sheet-geometry';

const view = (patch: Partial<ViewportView> = {}): ViewportView => ({
  box: [10, 20, 110, 80],
  centre: [1000, 2000],
  scale: 2,
  frozenLayers: [],
  twisted: false,
  twist: 0,
  clip: null,
  correction: 1,
  ...patch,
});

/** The model point under a paper point, as the renderer's viewport pass puts it. */
function modelAt(v: ViewportView, at: readonly [number, number]): [number, number] {
  const [mx, my] = [(v.box[0] + v.box[2]) / 2, (v.box[1] + v.box[3]) / 2];
  const [du, dv] = [at[0] - mx, at[1] - my];
  const [c, s] = [Math.cos(-v.twist), Math.sin(-v.twist)];
  return [v.centre[0] + v.scale * (c * du - s * dv), v.centre[1] + v.scale * (s * du + c * dv)];
}

describe('a frame and its grips', () => {
  it('has eight grips round it and one in the middle', () => {
    const points = gripPoints([0, 0, 10, 4]);
    expect(points.nw).toEqual([0, 4]);
    expect(points.se).toEqual([10, 0]);
    expect(points.n).toEqual([5, 4]);
    expect(points.move).toEqual([5, 2]);
  });

  it('keeps the opposite corner, or the middle of the opposite side, still', () => {
    const box: Box = [0, 0, 10, 4];
    expect(anchorOf(box, 'ne')).toEqual([0, 0]);
    expect(anchorOf(box, 'e')).toEqual([0, 2]);
    expect(anchorOf(box, 's')).toEqual([5, 4]);
  });

  it('drags the sides the grip touches, and no others', () => {
    const box: Box = [0, 0, 10, 4];
    expect(resizedBox(box, 'se', [14, -3], 1)).toEqual([0, -3, 14, 4]);
    expect(resizedBox(box, 'n', [99, 9], 1)).toEqual([0, 0, 10, 9]);
    expect(resizedBox(box, 'w', [-5, 99], 1)).toEqual([-5, 0, 10, 4]);
  });

  it('never lets a side cross the other', () => {
    const box: Box = [0, 0, 10, 4];
    expect(resizedBox(box, 'e', [-20, 0], 2)).toEqual([0, 0, 2, 4]);
    expect(resizedBox(box, 'n', [0, -20], 2)).toEqual([0, 0, 10, 2]);
  });

  it('measures how far a point is from the outline, inside or outside', () => {
    const box: Box = [0, 0, 10, 4];
    expect(distanceToFrame(box, [5, 4])).toBe(0);
    expect(distanceToFrame(box, [5, 3])).toBe(1);
    expect(distanceToFrame(box, [13, 4])).toBe(3);
    expect(distanceToFrame(box, [13, 8])).toBe(5);
  });
});

describe('moving, resizing, panning and zooming a view', () => {
  it('moves the frame and the clip, and shows the same part of the drawing', () => {
    const clipped = view({ clip: [10, 20, 110, 20, 60, 80] });
    const moved = movedView(clipped, [5, -2]);
    expect(moved.box).toEqual([15, 18, 115, 78]);
    expect(moved.clip).toEqual([15, 18, 115, 18, 65, 78]);
    expect(moved.centre).toEqual(clipped.centre);
    expect(moved.scale).toBe(clipped.scale);
  });

  it('resizes with the scale and the point under the anchor kept', () => {
    for (const twist of [0, Math.PI / 6, -1.2]) {
      const v = view({ twist, twisted: twist !== 0 });
      const anchor = anchorOf(v.box, 'ne');
      const box = resizedBox(v.box, 'ne', [140, 100], 1);
      const next = resizedView(v, box, anchor);
      expect(next.scale).toBe(v.scale);
      const was = modelAt(v, anchor);
      const now = modelAt(next, anchor);
      expect(now[0]).toBeCloseTo(was[0], 9);
      expect(now[1]).toBeCloseTo(was[1], 9);
    }
  });

  it('pans so that the drawing follows the pointer, turned or not', () => {
    for (const twist of [0, 0.7, Math.PI]) {
      const v = view({ twist });
      const point: [number, number] = [40, 50];
      const before = modelAt(v, point);
      const next = pannedView(v, [7, -3]);
      // What was under the point is now under the point moved by the same vector.
      const after = modelAt(next, [point[0] + 7, point[1] - 3]);
      expect(after[0]).toBeCloseTo(before[0], 9);
      expect(after[1]).toBeCloseTo(before[1], 9);
    }
  });

  it('zooms about a point that stays where it is', () => {
    for (const twist of [0, 0.4]) {
      const v = view({ twist });
      const about: [number, number] = [90, 30];
      const before = modelAt(v, about);
      const next = zoomedView(v, 2, about);
      expect(next.scale).toBe(1);
      const after = modelAt(next, about);
      expect(after[0]).toBeCloseTo(before[0], 9);
      expect(after[1]).toBeCloseTo(before[1], 9);
    }
  });

  it('leaves a view alone for a factor that is no positive number', () => {
    const v = view();
    expect(zoomedView(v, 0, [0, 0])).toBe(v);
    expect(zoomedView(v, Number.NaN, [0, 0])).toBe(v);
  });
});

describe('the scale as the surveyor says it', () => {
  it('is 1:n from the model units per paper unit, whatever the units are', () => {
    // A drawing in metres on a sheet in millimetres: 0.5 m per mm is 1:500.
    expect(scaleDenominator(0.5, 1, 1)).toBeCloseTo(500, 9);
    // The same sheet drawn in metres of paper (1 unit = 1000 mm): 500 m of ground per paper metre is 1:500.
    expect(scaleDenominator(500, 1000, 1)).toBeCloseTo(500, 9);
    // A drawing in millimetres (1000 units to the metre) on a sheet in millimetres: 500 units per mm is 1:500.
    expect(scaleDenominator(500, 1, 1000)).toBeCloseTo(500, 9);
    expect(scaleDenominator(0, 1, 1)).toBeNull();
  });

  it('writes a scale, and lists a view\'s own among the offered ones', () => {
    expect(scaleText(500)).toBe('1:500');
    expect(scaleText(12.5)).toBe('1:12.5');
    expect(scaleText(null)).toBe('');
    expect(scaleChoices([100, 500, 1000], 500)).toEqual([100, 500, 1000]);
    expect(scaleChoices([100, 500, 1000], 750)).toEqual([100, 500, 750, 1000]);
    expect(scaleChoices([100, 500], null)).toEqual([100, 500]);
  });
});
