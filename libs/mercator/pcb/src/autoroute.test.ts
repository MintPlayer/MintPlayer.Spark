import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AutoInput, AutoKeepout, AutoNetRule, Autorouter } from './generated/autoroute';
import { circlePad, drcOf, generateBoard, pair, polygon, rectangle, rectPad, routingErrors, runAll } from './autoroute.testing';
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
