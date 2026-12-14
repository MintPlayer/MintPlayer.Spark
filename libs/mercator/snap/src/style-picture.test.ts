import type { Draft } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { joinBoxes, pictureBox, picturePaths, type PictureShape, type StylePicture } from './style-picture';

const shape = (draft: Draft, color: number | null = null, filled = false): PictureShape => ({ draft, color, filled });
const symbol = (...drafts: Draft[]): StylePicture => ({ kind: 'symbol', shapes: drafts.map((d) => shape(d)), points: [[0, 0]] });

describe('picturePaths', () => {
  it('draws a line, y flipped', () => {
    const picture = symbol({ kind: 'line', from: [0, 0], to: [10, 10] });
    const result = picturePaths(picture)!;
    expect(result.paths).toHaveLength(1);
    const [from, to] = result.paths[0].d.split('L').map((s) => s.replace('M', '').split(' ').map(Number));
    expect(from[0]).toBeLessThan(to[0]);
    expect(from[1]).toBeGreaterThan(to[1]);
    expect(result.viewBox).toBe('0 0 100 100');
  });

  it('draws every kind a style item can hold', () => {
    const drafts: Draft[] = [
      { kind: 'point', at: [1, 1] },
      { kind: 'circle', center: [0, 0], radius: 2 },
      { kind: 'arc', center: [0, 0], radius: 2, start: 0, end: Math.PI },
      { kind: 'polyline', vertices: [[0, 0, 0.5], [2, 0, 0], [2, 2, 0]], closed: true },
      { kind: 'ellipse', center: [0, 0], major: [3, 0], ratio: 0.5, start: 0, end: 2 * Math.PI },
      { kind: 'spline', fit: [[0, 0], [1, 2], [2, 0]], closed: false },
    ];
    const result = picturePaths(symbol(...drafts))!;
    expect(result.paths).toHaveLength(drafts.length);
    expect(result.paths[1].d).toContain('A');
    expect(result.paths[2].d).toContain('A');
    expect(result.paths[3].d).toMatch(/A.*Z$/);
    expect(result.paths[3].d).not.toMatch(/NaN/);
  });

  it('skips a ray and an xline', () => {
    const picture = symbol({ kind: 'ray', from: [0, 0], direction: [1, 0] }, { kind: 'line', from: [0, 0], to: [1, 0] });
    expect(picturePaths(picture)!.paths).toHaveLength(1);
  });

  it('leaves a NaN shape out and gives null when nothing is left', () => {
    const picture = symbol({ kind: 'line', from: [0, 0], to: [NaN, 1] }, { kind: 'line', from: [0, 0], to: [1, 1] });
    expect(picturePaths(picture)!.paths).toHaveLength(1);
    expect(picturePaths({ kind: 'symbol', shapes: [], points: [] })).toBeNull();
    expect(picturePaths({ kind: 'symbol', shapes: [shape({ kind: 'line', from: [0, 0], to: [NaN, 1] })], points: [] })).toBeNull();
  });

  it('copes with an item that is one point, and with a straight horizontal line', () => {
    expect(picturePaths(symbol({ kind: 'point', at: [0, 0] }))!.viewBox).toBe('0 0 100 100');
    const flat = picturePaths({ kind: 'lineStyle', shapes: [shape({ kind: 'line', from: [0, 0], to: [1, 0] })], points: [[0, 0], [2, 0]] })!;
    expect(flat.viewBox).not.toMatch(/NaN|Infinity/);
  });

  it('keeps the numbers short for Lambert coordinates', () => {
    const base = 1.5e5 + 0.123456789;
    const picture: StylePicture = { kind: 'symbol', shapes: [shape({ kind: 'line', from: [base, 2e5], to: [base + 1, 2e5 + 1] })], points: [[base, 2e5]] };
    const result = picturePaths(picture)!;
    expect(result.paths[0].d.length).toBeLessThan(40);
    expect(result.marks[0][0]).toBeGreaterThan(0);
    expect(result.marks[0][0]).toBeLessThan(100);
  });

  it('shows three periods of a line style and one tile of a pattern', () => {
    const line: StylePicture = { kind: 'lineStyle', shapes: [shape({ kind: 'line', from: [0, 1], to: [1, 1] })], points: [[0, 0], [4, 0]] };
    expect(picturePaths(line)!.paths).toHaveLength(3);
    expect(picturePaths(line)!.marks).toHaveLength(2);
    const pattern: StylePicture = { kind: 'pattern', shapes: [shape({ kind: 'line', from: [0, 1], to: [1, 1] })], points: [[0, 0], [4, 4]] };
    expect(picturePaths(pattern)!.paths).toHaveLength(1);
  });

  it('carries the colour and the fill, and marks the insertion point', () => {
    const picture: StylePicture = { kind: 'symbol', shapes: [shape({ kind: 'polyline', vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], closed: true }, 0xff0000, true)], points: [[0, 0]] };
    const result = picturePaths(picture)!;
    expect(result.paths[0].color).toBe(0xff0000);
    expect(result.paths[0].filled).toBe(true);
    expect(result.marks).toHaveLength(1);
    expect(result.markSize).toBeGreaterThan(0);
  });

  it('uses a given box, so two pictures share a scale', () => {
    const small = symbol({ kind: 'line', from: [0, 0], to: [1, 0] });
    const large = symbol({ kind: 'line', from: [0, 0], to: [10, 0] });
    const box = joinBoxes(pictureBox(small), pictureBox(large));
    const a = picturePaths(small, box)!;
    const b = picturePaths(large, box)!;
    expect(a.viewBox).toBe(b.viewBox);
    const length = (d: string) => Number(d.split('L')[1].split(' ')[0]) - Number(d.slice(1).split('L')[0].split(' ')[0]);
    expect(length(b.paths[0].d) / length(a.paths[0].d)).toBeCloseTo(10, 0);
  });
});

describe('pictureBox', () => {
  it('is square for a symbol and null for nothing', () => {
    const box = pictureBox(symbol({ kind: 'line', from: [0, 0], to: [10, 2] }))!;
    expect(box.width).toBeCloseTo(box.height);
    expect(pictureBox({ kind: 'symbol', shapes: [], points: [] })).toBeNull();
  });
});
