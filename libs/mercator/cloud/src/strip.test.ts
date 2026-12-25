import { mat4Identity, mat4Translate, stripBox, stripFrame, type PointBlock, type Vec3 } from '@mintplayer/mercator-view3d';
import { describe, expect, it } from 'vitest';
import { StripPoints } from './strip';
import { random } from './testing';

// The points of a strip, laid flat (docs/mercator_3d_views_PRD.md D45).

const FAR: Vec3 = [150_000, 170_000, 20];
/** A wall along x of 4 by 3 m, 0.1 m behind the line, with a window from 1 to 2 m and from 1 to 2 m high whose glass lies 0.3 m deeper. */
const inWindow = (x: number, z: number): boolean => x > 1 && x < 2 && z > 1 && z < 2;
function wall(count: number, seed = 1): PointBlock {
  const next = random(seed);
  const positions = new Float32Array(3 * count);
  const colors = new Uint8Array(3 * count);
  for (let i = 0; i < count; i++) {
    const [x, z] = [4 * next(), 3 * next()];
    positions.set([x, inWindow(x, z) ? 0.4 : 0.1, z], 3 * i);
    colors.set(inWindow(x, z) ? [0, 0, 250] : [200, 100, 50], 3 * i);
  }
  return { origin: FAR, positions, colors };
}
const frame = stripFrame(stripBox({ from: [FAR[0], FAR[1]], to: [FAR[0] + 4, FAR[1]], front: 0.2, back: 0.6, low: FAR[2], high: FAR[2] + 3 }));

describe('StripPoints', () => {
  it('keeps one real point for each cell, as a count of every point says', () => {
    const block = wall(20_000);
    const strip = new StripPoints(frame, 0.05);
    strip.add(block, mat4Identity());
    const cells = new Set<string>();
    for (let i = 0; i < block.positions.length; i += 3) cells.add(`${Math.min(79, Math.floor(block.positions[i] / 0.05))} ${Math.min(59, Math.floor(block.positions[i + 2] / 0.05))}`);
    expect([strip.seen, strip.kept]).toEqual([20_000, cells.size]);
    const { x, y, depth, cell } = strip.points();
    expect([x.length, cell]).toEqual([cells.size, 0.05]);
    // The front of the strip is 0.2 before the line.
    for (let i = 0; i < x.length; i++) if (Math.abs(x[i] - 1.5) < 0.4 && Math.abs(y[i] - 1.5) < 0.4) expect(depth[i]).toBeCloseTo(0.6, 4);
    expect(Math.min(...depth)).toBeCloseTo(0.3, 4);
  });

  it('leaves out what is beside, before and behind the strip, wherever the cloud is put', () => {
    const strip = new StripPoints(frame, 0.05);
    const at = (x: number, y: number, z: number): PointBlock => ({ origin: [0, 0, 0], positions: Float32Array.from([x, y, z]) });
    const place = mat4Translate(...FAR);
    for (const [x, y, z] of [[-0.01, 0, 1], [4.01, 0, 1], [1, -0.21, 1], [1, 0.61, 1], [1, 0, -0.01], [1, 0, 3.01]]) strip.add(at(x, y, z), place);
    expect(strip.seen).toBe(0);
    strip.add(at(1.2345, 0, 2.5), place);
    const { x, y, colors } = strip.points();
    // Within a 256th of a cell.
    expect([Math.abs(x[0] - 1.2345) < 0.0002, Math.abs(y[0] - 2.5) < 0.0002, [...colors]]).toEqual([true, true, [170, 170, 170]]);
  });

  it('takes of one cell what is in front, or what is nearest to the middle of the strip', () => {
    const depths = [0.7, 0.05, 0.42].map((d) => d - 0.2);
    const positions = Float32Array.from(depths.flatMap((y) => [1, y, 1]));
    const kept = [0, 0.4].map((wanted) => {
      const strip = new StripPoints(frame, 0.05, wanted);
      strip.add({ origin: FAR, positions }, mat4Identity());
      return strip.points().depth;
    });
    expect([kept[0].length, kept[1].length]).toEqual([1, 1]);
    expect(kept[0][0]).toBeCloseTo(0.05, 5);
    expect(kept[1][0]).toBeCloseTo(0.42, 5);
  });

  it('gives no more points than asked, spread over all of it', () => {
    const strip = new StripPoints(frame, 0.01);
    strip.add(wall(60_000), mat4Identity());
    const few = strip.points(2_000);
    expect(few.x.length).toBeLessThanOrEqual(2_000);
    expect(few.x.length).toBeGreaterThan(400);
    expect([Math.min(...few.x) < 0.2, Math.max(...few.x) > 3.8, Math.max(...few.y) > 2.8]).toEqual([true, true, true]);
  });

  it('makes a picture at true scale, the right way up, with the window where it is', () => {
    const strip = new StripPoints(frame, 0.05);
    // One dense in the middle of each cell.
    const positions: number[] = [];
    const colors: number[] = [];
    for (let i = 0; i < 80; i++)
      for (let j = 0; j < 60; j++) {
        const [x, z] = [(i + 0.5) * 0.05, (j + 0.5) * 0.05];
        if (x > 3 && z > 2.5) continue;
        positions.push(x, 0.1, z);
        colors.push(...(inWindow(x, z) ? [0, 0, 250] : [200, 100, 50]));
      }
    strip.add({ origin: FAR, positions: Float32Array.from(positions), colors: Uint8Array.from(colors) }, mat4Identity());
    const { width, height, pixel, data } = strip.picture();
    expect([width, height, pixel]).toEqual([80, 60, 0.05]);
    const color = (x: number, y: number): number[] => [...data.slice(4 * (y * width + x), 4 * (y * width + x) + 4)];
    // The gap is at the right top.
    expect([color(79, 0), color(79, 59), color(0, 0), color(30, 30)]).toEqual([[0, 0, 0, 0], [200, 100, 50, 255], [200, 100, 50, 255], [0, 0, 250, 255]]);
    expect([color(19, 30)[2], color(20, 30)[2], color(39, 30)[2], color(40, 30)[2]]).toEqual([50, 250, 250, 50]);
    const smaller = strip.picture(40);
    expect([smaller.width, smaller.height, smaller.pixel]).toEqual([40, 30, 0.1]);
  });

  it('closes the holes between the points of a wall in a picture, and leaves a window open and as large as it is', () => {
    // A point in one of every five cells or so.
    const next = random(3);
    const positions: number[] = [];
    for (let i = 0; i < 60_000; i++) {
      const [x, z] = [4 * next(), 3 * next()];
      if (!inWindow(x, z)) positions.push(x, 0.1, z);
    }
    const strip = new StripPoints(frame, 0.0065);
    strip.add({ origin: FAR, positions: Float32Array.from(positions) }, mat4Identity());
    const { width, height, pixel, data } = strip.picture();
    expect(strip.kept / (width * height)).toBeLessThan(0.25);
    const filled = (x0: number, x1: number, y0: number, y1: number): number => {
      let [some, all] = [0, 0];
      for (let x = Math.ceil(x0 / pixel); x < Math.floor(x1 / pixel); x++)
        for (let y = Math.ceil(y0 / pixel); y < Math.floor(y1 / pixel); y++, all++) if (data[4 * ((height - 1 - y) * width + x) + 3] === 255) some++;
      return some / all;
    };
    expect(filled(2.2, 3.8, 0.2, 2.8)).toBeGreaterThan(0.99);
    // A corner's two sides can close a little of it.
    expect(filled(1.05, 1.95, 1.05, 1.95)).toBe(0);
    expect(filled(1, 2, 1, 2)).toBeLessThan(0.03);
  });
});
