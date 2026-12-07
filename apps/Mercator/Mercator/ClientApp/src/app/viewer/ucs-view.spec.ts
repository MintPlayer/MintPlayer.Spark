import { describe, expect, it } from 'vitest';
import type { View } from '@mintplayer/mercator-render';
import { arrowRotations, axesOverlay, gridPath, isTurned, readoutPoint, windowPolygon } from './ucs-view';

const canvas = { width: 800, height: 600, ratio: 1 };
const view: View = { x: 0, y: 0, pixel: 1 };
const turned: View = { ...view, rotation: Math.PI / 2 };

describe('ucs-view', () => {
  it('draws the arrows as the view shows the axes', () => {
    const plain = arrowRotations(view, canvas, { name: null, origin: [0, 0], angle: 0 });
    expect(plain.x).toBeCloseTo(0);
    expect(plain.y).toBeCloseTo(0);
    const along = arrowRotations(view, canvas, { name: 'A', origin: [0, 0], angle: Math.PI / 2 });
    expect(Math.abs(along.x)).toBeCloseTo(90);
  });

  it('turns an unturned window into a rectangle and a turned one into a polygon', () => {
    expect(isTurned(view)).toBe(false);
    expect(isTurned(turned)).toBe(true);
    expect(windowPolygon(turned, canvas, [100, 100], [200, 160])).toHaveLength(4);
  });

  it('puts the axes through the origin and labels them inside the canvas', () => {
    const axes = axesOverlay(view, canvas, { name: null, origin: [0, 0], angle: 0 });
    expect(axes.x).toMatch(/^M/);
    expect(axes.xLabel[0]).toBeGreaterThan(0);
    expect(axes.yLabel[1]).toBeGreaterThan(0);
  });

  it('draws a grid, coarser by tens where its lines would be too close, and none without a spacing', () => {
    const world = { name: null, origin: [0, 0] as [number, number], angle: 0 };
    expect(gridPath(view, canvas, 50, world)).not.toBe('');
    // gridPoints (snap's tracking.ts) widens a step too fine to see rather than dropping the grid.
    const coarse = gridPath({ ...view, pixel: 100 }, canvas, 0.001, world);
    expect(coarse).not.toBe('');
    expect(coarse.split('M').length - 1).toBeLessThanOrEqual(30);
    expect(gridPath(view, canvas, 0, world)).toBe('');
  });

  it('reads a point in the system', () => {
    const [x, y] = readoutPoint({ name: 'B', origin: [10, 0], angle: Math.PI / 2 }, [10, 5]);
    expect(x).toBeCloseTo(5);
    expect(y).toBeCloseTo(0);
  });
});
