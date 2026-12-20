import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AutoInput, AutoKeepout, AutoNetRule, Autorouter, AutoTrack, type AutoResult } from './generated/autoroute';
import { circlePad, drcOf, generateBoard, openLinks, pair, polygon, rectangle, rectPad, routingErrors, runAll } from './autoroute.testing';
import { benchAutoroute, benchBoards } from './autoroute-bench';

// The autorouter (docs/mercator_pcb_PRD.md §5.9 A2, D14, S9).

function input(w = 30, h = 20): AutoInput {
  const i = new AutoInput();
  i.outlines.push(polygon(rectangle(0, 0, w, h)));
  return i;
}

function expectClean(i: AutoInput, r: ReturnType<typeof runAll>['result']): void {
  const bad = routingErrors(drcOf(i, r));
  expect(bad.map(m => `${m.code}@${m.x.toFixed(2)},${m.y.toFixed(2)}`)).toEqual([]);
}

const lengthOf = ({ tracks }: AutoResult): number =>
  tracks.reduce((sum, { points: p }) => {
    let length = sum;
    for (let k = 0; k + 3 < p.length; k += 2) length += Math.hypot(p[k + 2] - p[k], p[k + 3] - p[k + 1]);
    return length;
  }, 0);

describe('autorouter', () => {
  it('routes a two-pad net straight', () => {
    const i = input();
    const a = circlePad(i, 1, 5, 10, 1.2);
    const b = circlePad(i, 1, 25, 10, 1.2);
    pair(i, 1, a, b);
    const { result } = runAll(i);
    expect(result.routed).toBe(1);
    expect(result.unrouted.length).toBe(0);
    expect(result.vias.length).toBe(0);
    expect(result.tracks.length).toBe(1);
    const p = result.tracks[0].points;
    expect([p[0], p[1], p[p.length - 2], p[p.length - 1]]).toEqual([5, 10, 25, 10]);
    expectClean(i, result);
  });

  it('derives the connections of a net from its pads when none are given', () => {
    const i = input();
    circlePad(i, 1, 5, 5, 1.2);
    circlePad(i, 1, 15, 5, 1.2);
    circlePad(i, 1, 25, 5, 1.2);
    const { result } = runAll(i);
    expect(result.total).toBe(2);
    expect(result.routed).toBe(2);
    expectClean(i, result);
  });

  it('routes a net round an obstacle on the same layer, octilinear', () => {
    const i = input();
    const a = circlePad(i, 1, 5, 10, 1.2);
    const b = circlePad(i, 1, 25, 10, 1.2);
    // A wall of another net's pads across the way, on both layers' worth of top copper only: the track must leave the line.
    rectPad(i, 2, 15, 10, 1.5, 9, 1);
    pair(i, 1, a, b);
    const { result } = runAll(i);
    expect(result.routed).toBe(1);
    for (const t of result.tracks) {
      for (let k = 0; k + 3 < t.points.length; k += 2) {
        const dx = Math.abs(t.points[k + 2] - t.points[k]);
        const dy = Math.abs(t.points[k + 3] - t.points[k + 1]);
        expect(dx < 1e-6 || dy < 1e-6 || Math.abs(dx - dy) < 1e-6).toBe(true);
      }
    }
    expectClean(i, result);
  });

  it('uses a via when two nets cross on two layers', () => {
    const i = input(30, 12);
    // Net 1 runs left to right and net 2 top to bottom, every pad against the board's edge, so that neither can go round the other
    // on the top layer: one of them must change layer.
    i.edgeClearance = 0;
    const a = circlePad(i, 1, 0.6, 6, 1.2);
    const b = circlePad(i, 1, 29.4, 6, 1.2);
    const c = circlePad(i, 2, 15, 0.6, 1.2);
    const d = circlePad(i, 2, 15, 11.4, 1.2);
    pair(i, 1, a, b);
    pair(i, 2, c, d);
    const { result } = runAll(i);
    expect(result.routed).toBe(2);
    expect(result.vias.length).toBeGreaterThan(0);
    expectClean(i, result);
  });

  it('respects a keep-out', () => {
    const i = input();
    const a = circlePad(i, 1, 5, 10, 1.2);
    const b = circlePad(i, 1, 25, 10, 1.2);
    const k = new AutoKeepout();
    k.points = rectangle(12, 5, 18, 15);
    k.layers = 3;
    i.keepouts.push(k);
    pair(i, 1, a, b);
    const { result } = runAll(i);
    expect(result.routed).toBe(1);
    for (const t of result.tracks) {
      for (let q = 0; q + 1 < t.points.length; q += 2) {
        const x = t.points[q];
        const y = t.points[q + 1];
        expect(x > 12 && x < 18 && y > 5 && y < 15).toBe(false);
      }
    }
    // Neither a segment's middle: sample along each.
    for (const t of result.tracks) {
      for (let q = 0; q + 3 < t.points.length; q += 2) {
        for (let s = 0; s <= 10; s++) {
          const x = t.points[q] + ((t.points[q + 2] - t.points[q]) * s) / 10;
          const y = t.points[q + 1] + ((t.points[q + 3] - t.points[q + 1]) * s) / 10;
          expect(x > 12 && x < 18 && y > 5 && y < 15).toBe(false);
        }
      }
    }
    expectClean(i, result);
  });

  it('reports an impossible connection as unrouted and still routes the others', () => {
    const i = input();
    const a = circlePad(i, 1, 5, 4, 1.2);
    const b = circlePad(i, 1, 25, 4, 1.2);
    // Net 2's second pad is walled in by a keep-out on every layer.
    const c = circlePad(i, 2, 5, 15, 1.2);
    const d = circlePad(i, 2, 25, 15, 1.2);
    const k = new AutoKeepout();
    k.points = rectangle(22, 12, 28, 18);
    k.layers = 3;
    // A ring wall round pad d: the pad is inside, and no copper may enter.
    i.keepouts.push(k);
    i.pads.find(p => p.id === d)!;
    pair(i, 1, a, b);
    pair(i, 2, c, d);
    const { result } = runAll(i);
    expect(result.routed).toBe(1);
    expect(result.unrouted.length).toBe(1);
    expect(result.unrouted[0].net).toBe(2);
    expectClean(i, result);
  });

  it('uses the rules of the net: a wide net keeps its width', () => {
    const i = input();
    const a = circlePad(i, 1, 5, 10, 1.6);
    const b = circlePad(i, 1, 25, 10, 1.6);
    const r = new AutoNetRule();
    Object.assign(r, { net: 1, width: 0.5, clearance: 0.2, viaDiameter: 0.8, viaDrill: 0.4 });
    i.rules.push(r);
    pair(i, 1, a, b);
    const { result } = runAll(i);
    expect(result.routed).toBe(1);
    expect(result.tracks[0].width).toBe(0.5);
    expectClean(i, result);
  });

  it('steps, reports its progress, and keeps what is clean when stopped', () => {
    const i = input();
    for (let n = 0; n < 4; n++) {
      pair(i, n + 1, circlePad(i, n + 1, 4, 3 + n * 4, 1.2), circlePad(i, n + 1, 26, 3 + n * 4, 1.2));
    }
    const router = new Autorouter();
    router.start(i);
    expect(router.progress().total).toBe(4);
    expect(router.step()).toBe(true);
    expect(router.progress().pass).toBe(1);
    // Stopped after one step: the connections not yet tried are reported as they are, and nothing unclean is kept.
    const early = router.result();
    expect(early.total).toBe(4);
    expect(router.step()).toBe(false);
    expectClean(i, early);
  });

  it('routes a small realistic board, DRC clean', () => {
    const board = generateBoard(10, 45, 24, 3);
    const { result } = runAll(board.input);
    expect(result.total).toBeGreaterThanOrEqual(20);
    expect(result.routed).toBeGreaterThanOrEqual(Math.floor(result.total * 0.9));
    expectClean(board.input, result);
  }, 30000);

  // Followups PRD D6 (#893): the tracks are pulled tight after routing, and never at a clearance's cost.
  it('pulls a free track tight: its shortest octilinear way, a 45° leg and a straight one', () => {
    const i = input();
    const a = circlePad(i, 1, 4, 4, 1.2);
    const b = circlePad(i, 1, 26, 14, 1.2);
    pair(i, 1, a, b);
    const { result } = runAll(i);
    expect(result.routed).toBe(1);
    const tracks = result.tracks.filter(t => t.net === 1);
    expect(tracks).toHaveLength(1);
    const p = tracks[0].points;
    const length = p.slice(0, -2).reduce((sum, _, k) => (k % 2 === 0 ? sum + Math.hypot(p[k + 2] - p[k], p[k + 3] - p[k + 1]) : sum), 0);
    // dx 22, dy 10: 10 mm at 45° and 12 straight, and no zig-zag left.
    expect(length).toBeCloseTo(10 * Math.SQRT2 + 12, 3);
    expect(p.length / 2).toBeLessThanOrEqual(3);
    expectClean(i, result);
  });

  it('keeps every clearance when it pulls tracks tight round obstacles', () => {
    const i = input();
    const a = circlePad(i, 1, 4, 4, 1.2);
    const b = circlePad(i, 1, 26, 16, 1.2);
    // Another net's pads in the straight way: the track bends round them, and pulling it tight must not cut their corners.
    rectPad(i, 2, 12, 9, 1.5, 6, 1);
    rectPad(i, 2, 19, 11, 1.5, 6, 1);
    pair(i, 1, a, b);
    const { result } = runAll(i);
    expect(result.routed).toBe(1);
    expectClean(i, result);
  });

  // docs/mercator_pcb_quality_PRD.md Q-D26 to Q-D33.
  it('branches off a track of its own net where that is shorter than from pad to pad', () => {
    const i = input();
    const a = circlePad(i, 1, 5, 5);
    const b = circlePad(i, 1, 25, 5);
    const c = circlePad(i, 1, 20, 15);
    pair(i, 1, a, b);
    pair(i, 1, a, c);
    const { result } = runAll(i);
    expect(result.routed).toBe(2);
    // From pad to pad it would be 39 mm.
    expect(lengthOf(result)).toBeLessThan(30.5);
    expectClean(i, result);
    expect(openLinks(drcOf(i, result))).toBe(0);
  });

  it('joins the copper that is there already', () => {
    const i = input();
    const a = circlePad(i, 1, 5, 10);
    const b = circlePad(i, 1, 25, 10);
    i.tracks.push(Object.assign(new AutoTrack(), { id: 900, net: 1, layer: 0, width: 0.2, points: [25, 10, 10, 10] }));
    pair(i, 1, a, b);
    const { result } = runAll(i);
    expect(result.routed).toBe(1);
    expect(lengthOf(result)).toBeLessThan(5.5);
    expectClean(i, result);
    expect(openLinks(drcOf(i, result))).toBe(0);
  });

  it('finds a way for both of two nets that shut each other out, on one layer', () => {
    const i = input();
    i.copperLayers = 1;
    const a = circlePad(i, 1, 5, 10);
    const b = circlePad(i, 1, 25, 10);
    // In the middle of the other's straight way, one on each side.
    const c = circlePad(i, 2, 15, 13);
    const d = circlePad(i, 2, 15, 7);
    pair(i, 1, a, b);
    pair(i, 2, c, d);
    const { result } = runAll(i);
    expect(result.routed).toBe(2);
    expect(result.vias).toHaveLength(0);
    expectClean(i, result);
  });

  it('says which nets are in the way of one it leaves open, and when there is no way at all', () => {
    const crossed = input(30, 12);
    crossed.copperLayers = 1;
    crossed.edgeClearance = 0;
    const a = circlePad(crossed, 1, 0.6, 6, 1.2);
    const b = circlePad(crossed, 1, 29.4, 6, 1.2);
    const c = circlePad(crossed, 2, 15, 0.6, 1.2);
    const d = circlePad(crossed, 2, 15, 11.4, 1.2);
    pair(crossed, 1, a, b);
    pair(crossed, 2, c, d);
    const one = runAll(crossed).result;
    expect(one.routed).toBe(1);
    expect(one.unrouted.map(({ net, reason, inWay }) => [net, reason, [...inWay]])).toEqual([one.tracks[0].net === 2 ? [1, 'no room', [2]] : [2, 'no room', [1]]]);

    const shut = input();
    const e = circlePad(shut, 2, 5, 15, 1.2);
    const f = circlePad(shut, 2, 25, 15, 1.2);
    shut.keepouts.push(Object.assign(new AutoKeepout(), { points: rectangle(22, 12, 28, 18), layers: 3, noTracks: true, noVias: true }));
    pair(shut, 2, e, f);
    expect(runAll(shut).result.unrouted.map(({ reason, inWay }) => [reason, [...inWay]])).toEqual([['no path', []]]);
  });

  it('keeps a via as far from another hole as the rules ask, whatever the nets', () => {
    const i = input(30, 12);
    i.edgeClearance = 0;
    i.holeToHole = 2;
    const a = circlePad(i, 1, 0.6, 6, 1.2);
    const b = circlePad(i, 1, 29.4, 6, 1.2);
    const c = circlePad(i, 2, 15, 0.6, 1.2);
    const d = circlePad(i, 2, 15, 11.4, 1.2);
    // Holes of a third net, where the vias would like to be.
    for (const x of [12, 18]) {
      circlePad(i, 3, x, 6, 1.2, 3);
      i.pads.at(-1)!.drill = 0.8;
    }
    pair(i, 1, a, b);
    pair(i, 2, c, d);
    const { result } = runAll(i);
    expect(result.routed).toBe(2);
    expect(result.vias.length).toBeGreaterThan(0);
    for (const { x, y, drill } of result.vias) {
      for (const at of [12, 18]) expect(Math.hypot(x - at, y - 6) - drill / 2 - 0.4).toBeGreaterThanOrEqual(2 - 1e-6);
    }
    expectClean(i, result);
  });

  it('keeps the larger clearance of two nets', () => {
    const i = input();
    for (const net of [1, 2, 3]) pair(i, net, circlePad(i, net, 5, 6 + 2 * net), circlePad(i, net, 25, 6 + 2 * net));
    i.rules.push(Object.assign(new AutoNetRule(), { net: 2, width: 0.2, clearance: 0.9, viaDiameter: 0.6, viaDrill: 0.3 }));
    const { result } = runAll(i);
    expect(result.routed).toBe(3);
    expectClean(i, result);
  });

  it('shows its best board while it goes on, and each one it tells of is better than the last', () => {
    const { input: i } = generateBoard(8, 35, 16, 3);
    i.patience = 2;
    const router = new Autorouter();
    router.start(i);
    expect(router.soFar().tracks).toHaveLength(0);
    const costs: number[] = [];
    for (let seen = 0; router.step(); ) {
      const { boards, cost } = router.progress();
      if (boards === seen) continue;
      seen = boards;
      const board = router.soFar();
      expect(board.cost).toBe(cost);
      expect(board.routed + board.unrouted.length).toBe(board.total);
      if (costs.length === 0) expectClean(i, board);
      costs.push(cost);
    }
    expect(costs.length).toBeGreaterThan(0);
    expect(costs).toEqual([...costs].sort((a, b) => b - a));
    const result = router.result();
    expect(result.cost).toBeLessThanOrEqual(costs.at(-1)!);
    expectClean(i, result);
  }, 60_000);

  it('makes the same board twice from the same seed', () => {
    const { input: i } = generateBoard(6, 30, 10, 5);
    i.patience = 2;
    const [one, two] = [runAll(i).result, runAll(i).result];
    expect(two.tracks.map(({ points }) => [...points])).toEqual(one.tracks.map(({ points }) => [...points]));
    expect(two.cost).toBe(one.cost);
  }, 60_000);

  // What the boards of Q4 were about: pads at 0.5 mm with gaps of 0.2, and a board made by hand, with tracks of 0.6 mm and rivets of 3 mm for vias.
  for (const board of ['fine-loose', 'hand-made']) {
    it(`routes the whole board "${board}"`, () => {
      const i = benchBoards[board]();
      i.patience = 1;
      const { result } = runAll(i);
      expect(result.unrouted).toEqual([]);
      expectClean(i, result);
      expect(openLinks(drcOf(i, result))).toBe(0);
    }, 120_000);
  }

  // MERCATOR_BENCH_BOARDS picks some ("s9-4,dense"), MERCATOR_BENCH_SECONDS how long each takes at most.
  it.runIf(process.env['MERCATOR_BENCH'] === '1')('the bench', () => {
    const out = process.env['MERCATOR_BENCH_OUT'];
    const boards = process.env['MERCATOR_BENCH_BOARDS']?.split(',') ?? Object.keys(benchBoards);
    const rows = boards.map((board) => benchAutoroute(board, Number(process.env['MERCATOR_BENCH_SECONDS'] ?? 60)));
    console.table(rows);
    if (out) writeFileSync(out, JSON.stringify(rows, null, 2));
    for (const { board, errors, open, links } of rows) expect({ board, errors, links }).toEqual({ board, errors: 0, links: open });
  }, 3_600_000);
});
