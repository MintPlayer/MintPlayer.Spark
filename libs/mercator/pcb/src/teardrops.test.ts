import { describe, expect, it } from 'vitest';
import { Board, BoardPad, BoardTrack, BoardVia, BoardZoneFill, DrcRules, drc } from './generated/drc';
import { makeTeardrops, type Teardrop, type TeardropInput, type TeardropPad, type TeardropTrack, type TeardropVia } from './teardrops';

// Teardrops (docs/mercator_pcb_PRD.md §5.9 A6): shape, the cases that get none, and the result under the design rule check.

const circlePad = (over: Partial<TeardropPad> = {}): TeardropPad => ({ id: 1, net: 1, x: 10, y: 10, shape: 'circle', w: 1, h: 1, layers: ['F'], ...over });
const rectPad = (over: Partial<TeardropPad> = {}): TeardropPad => ({ id: 1, net: 1, x: 10, y: 10, shape: 'rect', w: 1.6, h: 0.6, layers: ['F'], ...over });
const trk = (over: Partial<TeardropTrack> = {}): TeardropTrack => ({ id: 10, net: 1, layer: 'F', a: [10, 10], b: [15, 10], width: 0.25, ...over });
const input = (over: Partial<TeardropInput> = {}): TeardropInput => ({ tracks: [], pads: [], vias: [], clearance: 0.127, ...over });

const xs = (t: Teardrop) => t.points.filter((_, i) => i % 2 === 0);
const ys = (t: Teardrop) => t.points.filter((_, i) => i % 2 === 1);

/** The board as the design rule check sees it: the pads, the tracks, the teardrops as zone fills, and the neighbours given. */
function checked(i: TeardropInput, drops: Teardrop[], extra: (b: Board) => void = () => undefined): string[] {
  const b = new Board();
  let next = 1000;
  for (const p of i.pads) {
    const d = new BoardPad();
    const rect = p.shape === 'rect' ? [p.x - p.w / 2, p.y - p.h / 2, p.x + p.w / 2, p.y - p.h / 2, p.x + p.w / 2, p.y + p.h / 2, p.x - p.w / 2, p.y + p.h / 2] : [];
    Object.assign(d, { id: next++, part: 1, designator: 'R1', number: '1', net: p.net, x: p.x, y: p.y, shape: p.shape === 'rect' ? 1 : 0, size: p.w, points: rect, layers: 1, drill: 0 });
    b.pads.push(d);
  }
  for (const v of i.vias) {
    const d = new BoardVia();
    Object.assign(d, { id: next++, net: v.net, x: v.x, y: v.y, diameter: v.diameter, drill: 0.3, fromLayer: 0, toLayer: 1 });
    b.vias.push(d);
  }
  for (const t of i.tracks) {
    const d = new BoardTrack();
    Object.assign(d, { id: next++, layer: 0, net: t.net, x0: t.a[0], y0: t.a[1], x1: t.b[0], y1: t.b[1], width: t.width });
    b.tracks.push(d);
  }
  for (const t of drops) {
    const z = new BoardZoneFill();
    Object.assign(z, { id: next++, net: t.net, layer: 0, points: t.points, teardrop: true });
    b.zones.push(z);
  }
  extra(b);
  return drc(b, new DrcRules()).map((m) => m.code);
}
const neighbour = (net: number, x0: number, y: number, x1: number): TeardropTrack => ({ id: 99, net, layer: 'F', a: [x0, y], b: [x1, y], width: 0.25 });

describe('teardrops', () => {
  it('makes one on a round pad: as wide as the pad at the pad, as wide as the track at the tip, half a pad size beyond the pad', () => {
    const i = input({ pads: [circlePad()], tracks: [trk()] });
    const drops = makeTeardrops(i);
    expect(drops).toHaveLength(1);
    const t = drops[0];
    expect([t.net, t.layer, t.trackId, t.padId, t.viaId, t.end]).toEqual([1, 'F', 10, 1, null, 0]);
    expect(Math.min(...xs(t))).toBeCloseTo(10, 2);
    expect(Math.max(...xs(t))).toBeCloseTo(11, 2); // the pad's edge at 10.5, then 0.5 (half the 1 mm pad)
    expect(Math.max(...ys(t)) - Math.min(...ys(t))).toBeCloseTo(1, 2);
    const tip = t.points.map((v, k) => [v, k] as const).filter(([v, k]) => k % 2 === 0 && v > 10.99).map(([, k]) => t.points[k + 1]);
    expect(Math.max(...tip) - Math.min(...tip)).toBeCloseTo(0.25, 2);
    expect(checked(i, drops)).toEqual([]);
  });

  it('makes one on a rectangular SMD pad, from the pad edge, sized by the smaller side, and caps the length', () => {
    const i = input({ pads: [rectPad()], tracks: [trk()] });
    const drops = makeTeardrops(i);
    expect(drops).toHaveLength(1);
    expect(Math.max(...xs(drops[0]))).toBeCloseTo(11.1, 2); // edge at 10.8, 0.5 * 0.6 further
    expect(Math.max(...ys(drops[0])) - Math.min(...ys(drops[0]))).toBeCloseTo(0.6, 2);
    expect(checked(i, drops)).toEqual([]);
    const big = makeTeardrops(input({ pads: [circlePad({ w: 4, h: 4 })], tracks: [trk()] }), { lengthRatio: 1, maxLength: 0.7 });
    expect(Math.max(...xs(big[0]))).toBeCloseTo(12.7, 2); // edge at 12, capped at 0.7
  });

  it('follows a diagonal track, and a track that ends in a via, at either end', () => {
    const via: TeardropVia = { id: 7, net: 1, x: 20, y: 20, diameter: 0.9, layers: ['F', 'B'] };
    const i = input({ vias: [via], tracks: [trk({ a: [15, 15], b: [20, 20] })] });
    const drops = makeTeardrops(i);
    expect(drops).toHaveLength(1);
    expect([drops[0].viaId, drops[0].padId, drops[0].end]).toEqual([7, null, 1]);
    // It lies along the diagonal: its farthest point from the via is about 0.45 + 0.45 along it.
    const farthest = Math.max(...drops[0].points.map((v, k) => (k % 2 === 0 ? Math.hypot(v - 20, drops[0].points[k + 1] - 20) : 0)));
    expect(farthest).toBeGreaterThan(0.85);
    expect(farthest).toBeLessThan(1.0);
    expect(checked(i, drops).filter((c) => c !== 'danglingVia')).toEqual([]); // the via has no copper on its other layer here
  });

  it('makes none where a neighbour is too close, and one once it is far enough', () => {
    const near = input({ pads: [circlePad()], tracks: [trk(), neighbour(2, 10.6, 10.45, 15)] });
    expect(makeTeardrops(near)).toEqual([]);
    const far = input({ pads: [circlePad()], tracks: [trk(), neighbour(2, 10.6, 11.2, 15)] });
    const drops = makeTeardrops(far);
    expect(drops).toHaveLength(1);
    expect(checked(far, drops)).toEqual([]);
  });

  it('makes a teardrop that keeps the clearance from a neighbour pad the width of the clearance away, clean under the check', () => {
    const i = input({ pads: [circlePad(), circlePad({ id: 2, net: 2, x: 12.2, y: 10.9, w: 0.8, h: 0.8 })], tracks: [trk()] });
    const drops = makeTeardrops(i);
    expect(drops).toHaveLength(1);
    expect(checked(i, drops)).toEqual([]);
  });

  it('makes none for a track as wide as the pad, for one on another layer, another net, or ending in the open or inside the pad', () => {
    expect(makeTeardrops(input({ pads: [circlePad({ w: 0.25, h: 0.25 })], tracks: [trk()] }))).toEqual([]);
    expect(makeTeardrops(input({ pads: [circlePad()], tracks: [trk({ layer: 'B' })] }))).toEqual([]);
    expect(makeTeardrops(input({ pads: [circlePad()], tracks: [trk({ net: 2 })] }))).toEqual([]);
    expect(makeTeardrops(input({ pads: [circlePad()], tracks: [trk({ a: [12, 10], b: [15, 10] })] }))).toEqual([]);
    expect(makeTeardrops(input({ pads: [circlePad()], tracks: [trk({ b: [10.2, 10] })] }))).toEqual([]);
    expect(makeTeardrops(input({ pads: [circlePad({ net: 0 })], tracks: [trk({ net: 0 })] }))).toEqual([]);
  });

  it('shortens the teardrop to a short track, and makes one at each end of a track between two pads', () => {
    const i = input({ pads: [circlePad(), circlePad({ id: 2, x: 12, y: 10 })], tracks: [trk({ b: [12, 10] })] });
    const drops = makeTeardrops(i);
    expect(drops.map((d) => [d.padId, d.end]).sort()).toEqual([[1, 0], [2, 1]]);
    const first = drops.find((d) => d.padId === 1)!;
    expect(Math.max(...xs(first))).toBeLessThanOrEqual(11.01);
    expect(checked(i, drops)).toEqual([]);
    const short = makeTeardrops(input({ pads: [circlePad()], tracks: [trk({ b: [10.8, 10] })] }));
    expect(Math.max(...xs(short[0]))).toBeCloseTo(10.8, 2); // only 0.3 of track is left outside the pad
  });
});
