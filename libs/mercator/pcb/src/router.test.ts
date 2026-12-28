import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { benchRouter, random, RouterScene, TOP } from './router-bench';
import { offsetPolyline, pairLengths, polylineLength } from './generated/meander';

// The router kernel (docs/mercator_pcb_PRD.md D14, spike S6). Clearance 0.2, tracks 0.2 wide unless a test says otherwise.

const CLEAR = 0.2;

function expectClean(scene: RouterScene, result: { ok: boolean; lines: never[] } | any): void {
  expect(scene.worstViolation(result)).toBeLessThanOrEqual(1e-4);
}

function minDistanceToPoint(points: number[], x: number, y: number): number {
  let best = Infinity;
  for (let i = 0; i + 3 < points.length; i += 2) {
    const [ax, ay, bx, by] = [points[i], points[i + 1], points[i + 2], points[i + 3]];
    const l2 = (bx - ax) ** 2 + (by - ay) ** 2;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / l2)) : 0;
    best = Math.min(best, Math.hypot(ax + t * (bx - ax) - x, ay + t * (by - ay) - y));
  }
  return best;
}

describe('walkaround', () => {
  it('walks a head round a pad at the clearance', () => {
    const scene = new RouterScene(CLEAR);
    scene.capsule(2, 5, 0, 5, 0, 0.5);
    const result = scene.router.route(100, TOP, 1, 0.2, 0, 0, 10, 0, false, true);
    expect(result.ok).toBe(true);
    expect(result.complete).toBe(true);
    expect(result.detours).toBeGreaterThan(0);
    const points = result.lines[0].points;
    expect([points[0], points[1], points[points.length - 2], points[points.length - 1]]).toEqual([0, 0, 10, 0]);
    // The pad's radius + the clearance + half the track: the octagon's flat is that far, its corners 8 % further.
    const closest = minDistanceToPoint(points, 5, 0);
    expect(closest).toBeGreaterThanOrEqual(0.8 - 1e-6);
    expect(closest).toBeLessThanOrEqual(0.8 / Math.cos(Math.PI / 8) + 1e-6);
    expectClean(scene, result);
  });

  it('walks round a polygon pad, both ways, and keeps the shorter', () => {
    const scene = new RouterScene(CLEAR);
    scene.polygon(2, [4, -0.125, 6, -0.125, 6, 1.5, 4, 1.5]);
    const result = scene.router.route(100, TOP, 1, 0.2, 0, 0, 10, 0, false, true);
    expect(result.ok).toBe(true);
    // The pad is mostly above the line, so the short way is below it.
    expect(Math.min(...result.lines[0].points.filter((_, i) => i % 2 === 1))).toBeLessThan(0);
    expectClean(scene, result);
  });

  it('stops at an obstacle that holds the cursor', () => {
    const scene = new RouterScene(CLEAR);
    scene.capsule(2, 5, 0, 5, 0, 0.5);
    const result = scene.router.route(100, TOP, 1, 0.2, 0, 0, 5, 0, false, true);
    expect(result.ok).toBe(true);
    expect(result.complete).toBe(false);
    expectClean(scene, result);
  });

  it('keeps the head octilinear', () => {
    const scene = new RouterScene(CLEAR);
    scene.capsule(2, 3, 1, 3, 1, 0.4);
    const result = scene.router.route(100, TOP, 1, 0.2, 0, 0, 9, 4, false, false);
    expect(result.ok).toBe(true);
    const p = result.lines[0].points;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const dx = Math.abs(p[i + 2] - p[i]);
      const dy = Math.abs(p[i + 3] - p[i + 1]);
      expect(dx < 1e-6 || dy < 1e-6 || Math.abs(dx - dy) < 1e-6).toBe(true);
    }
    expectClean(scene, result);
  });
});

describe('shove', () => {
  it('pushes a parallel track by the right amount and keeps its ends', () => {
    const scene = new RouterScene(CLEAR);
    const victim = scene.track(2, 0.2, [-10, 1, 10, 1]);
    const result = scene.router.route(100, TOP, 1, 0.2, 0, -5, 0, 0.9, true, true);
    expect(result.ok).toBe(true);
    expect(result.shoved).toBe(true);
    expect(result.lines).toHaveLength(2);
    const pushed = result.lines[1];
    expect(pushed.id).toBe(victim);
    expect(pushed.points.slice(0, 2)).toEqual([-10, 1]);
    expect(pushed.points.slice(-2)).toEqual([10, 1]);
    // The head ends at y = 0.9; the victim's centre must clear it by 0.2 + 0.1 + 0.1.
    expect(Math.max(...pushed.points.filter((_, i) => i % 2 === 1))).toBeCloseTo(1.3, 6);
    expectClean(scene, result);
  });

  it('commits only on request', () => {
    const scene = new RouterScene(CLEAR);
    const victim = scene.track(2, 0.2, [-10, 1, 10, 1]);
    const before = scene.router.trackPoints(victim).join();
    const result = scene.router.route(100, TOP, 1, 0.2, 0, -5, 0, 0.9, true, true);
    expect(scene.router.trackPoints(victim).join()).toBe(before);
    scene.commit(result);
    expect(scene.router.trackPoints(victim).join()).not.toBe(before);
    expect(scene.router.trackPoints(100).length).toBeGreaterThan(0);
  });

  it('shoves a chain of three parallel tracks through', () => {
    const scene = new RouterScene(CLEAR);
    const ids = [scene.track(2, 0.2, [-10, 1, 10, 1]), scene.track(3, 0.2, [-10, 1.4, 10, 1.4]), scene.track(4, 0.2, [-10, 1.8, 10, 1.8])];
    const result = scene.router.route(100, TOP, 1, 0.2, 0, -5, 0, 0.9, true, true);
    expect(result.ok).toBe(true);
    expect(result.shoved).toBe(true);
    expect(result.lines.map(l => l.id).sort()).toEqual([100, ...ids].sort());
    for (const line of result.lines.slice(1)) {
      expect(line.points.slice(0, 2)[0]).toBe(-10);
      expect(line.points.slice(-2)[0]).toBe(10);
    }
    // Each track sits 0.4 above the one below at the bump.
    const tops = ids.map(id => Math.max(...result.lines.find(l => l.id === id)!.points.filter((_, i) => i % 2 === 1)));
    expect(tops[0]).toBeCloseTo(1.3, 6);
    expect(tops[1]).toBeGreaterThanOrEqual(1.7 - 1e-6);
    expect(tops[2]).toBeGreaterThanOrEqual(2.1 - 1e-6);
    expectClean(scene, result);
  });

  it('fails over to walkaround when the push cannot be done', () => {
    const scene = new RouterScene(CLEAR);
    scene.track(2, 0.2, [-3, 1, 3, 1]);
    // A pad right behind the track: the track would have to go over it, far round.
    scene.capsule(3, 0, 1.8, 0, 1.8, 0.3);
    scene.router.maxGrow = 1.0;
    const result = scene.router.route(100, TOP, 1, 0.2, 0, -5, 0, 0.9, true, true);
    expect(result.ok).toBe(true);
    // Either the whole shove failed over to a walk, or the head stopped short of the track (or shoved it a little, within the limit).
    expect(result.limited || !result.shoved).toBe(true);
    expect(result.failure).not.toBe('');
    expectClean(scene, result);
  });

  it('fails over when a pushed track would end inside the hull', () => {
    const scene = new RouterScene(CLEAR);
    scene.track(2, 0.2, [0, 1, 6, 1]);
    const result = scene.router.route(100, TOP, 1, 0.2, 0, -5, 0.1, 0.9, true, true);
    expect(result.shoved).toBe(false);
    expect(result.failure).not.toBe('');
    expectClean(scene, result);
  });
});

describe('drag', () => {
  it('keeps the neighbours angles', () => {
    const scene = new RouterScene(CLEAR);
    const id = scene.track(1, 0.2, [0, 0, 4, 0, 4, 4, 8, 4]);
    const result = scene.router.dragSegment(id, 1, 2, false);
    expect(result.ok).toBe(true);
    expect(result.lines[0].points).toEqual([0, 0, 2, 0, 2, 4, 8, 4]);
    expectClean(scene, result);
  });

  it('keeps 45 degree neighbours', () => {
    const scene = new RouterScene(CLEAR);
    const id = scene.track(1, 0.2, [0, 0, 2, 0, 4, 2, 4, 6, 6, 8, 10, 8]);
    const result = scene.router.dragSegment(id, 2, 1, false);
    expect(result.ok).toBe(true);
    const p = result.lines[0].points;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const dx = Math.abs(p[i + 2] - p[i]);
      const dy = Math.abs(p[i + 3] - p[i + 1]);
      expect(dx < 1e-6 || dy < 1e-6 || Math.abs(dx - dy) < 1e-6).toBe(true);
    }
    expect(p.slice(0, 2)).toEqual([0, 0]);
    expect(p.slice(-2)).toEqual([10, 8]);
    expectClean(scene, result);
  });

  it('shoves a track out of the way of a dragged segment', () => {
    const scene = new RouterScene(CLEAR);
    const id = scene.track(1, 0.2, [0, 0, 8, 0]);
    const victim = scene.track(2, 0.2, [-5, 1.2, 13, 1.2]);
    const result = scene.router.dragSegment(id, 0, 1, true);
    expect(result.ok).toBe(true);
    expect(result.shoved).toBe(true);
    const pushed = result.lines.find(l => l.id === victim)!;
    expect(pushed.points.slice(0, 2)).toEqual([-5, 1.2]);
    expect(pushed.points.slice(-2)).toEqual([13, 1.2]);
    expect(Math.max(...pushed.points.filter((_, i) => i % 2 === 1))).toBeCloseTo(1.4, 6);
    expectClean(scene, result);
  });
});

/** A bus of 16 tracks on a 0.4 mm pitch (exactly the clearance apart), three segments each, as the benchmark's. */
function busScene(): { scene: RouterScene; bus: number[] } {
  const scene = new RouterScene(CLEAR);
  const bus: number[] = [];
  for (let k = 0; k < 16; k++) bus.push(scene.track(200 + k, 0.2, [-25, 7 + 0.4 * k, -5, 7 + 0.4 * k, 5, 7 + 0.4 * k, 25, 7 + 0.4 * k]));
  return { scene, bus };
}

describe('B5: a head into a bus (docs/mercator_pcb_PRD.md section 5.6)', () => {
  it('shoves the bus ahead of a head that has crossed three of its tracks, instead of failing over', () => {
    const { scene } = busScene();
    const result = scene.router.route(9000, TOP, 999, 0.2, -1.25, 6, -1.25, 8.1, true, true);
    expect(result.ok).toBe(true);
    expect(result.shoved).toBe(true);
    expect(result.lines.length).toBeGreaterThan(4);
    expectClean(scene, result);
  });

  it('stops the head where a shove cannot go on, clean and marked limited, with the head cut short rather than walked round the bus', () => {
    const { scene } = busScene();
    const result = scene.router.route(9000, TOP, 999, 0.2, -1.25, 6, -1.25, 12, true, true);
    expect(result.ok).toBe(true);
    expect(result.limited || result.complete).toBe(true);
    if (result.limited) {
      expect(result.complete).toBe(false);
      expect(result.shoved).toBe(true);
      expect(result.failure).not.toBe('');
    }
    // Never walked round the end of the bus (that would be a path of tens of mm).
    const head = result.lines[0].points;
    expect(Math.abs(head[head.length - 2] - -1.25)).toBeLessThan(5);
    expectClean(scene, result);
  });

  it('is incremental: committing every move keeps each shove small and reaches further than one jump', () => {
    const { scene } = busScene();
    let last = 0;
    for (let y = 6.5; y <= 9.5; y += 0.25) {
      const result = scene.router.route(9000, TOP, 999, 0.2, -1.25, 6, -1.25, y, true, true);
      expect(result.ok).toBe(true);
      expectClean(scene, result);
      expect(result.pushes).toBeLessThanOrEqual(scene.router.pushLimit);
      scene.commit(result);
      last = y;
    }
    expect(last).toBe(9.5);
    expect(scene.router.trackPoints(9000).length).toBeGreaterThan(0);
  });
});

describe('B5: a stub on its pad', () => {
  it('bends a shoved stub near its pad, its end sliding to the pad centre, where it used to be refused', () => {
    const scene = new RouterScene(CLEAR);
    scene.polygon(7, [-0.125, -0.4, 0.125, -0.4, 0.125, 0.4, -0.125, 0.4]);
    const stub = scene.track(7, 0.2, [0, 0.4, 0, 1.8]);
    // The head ends over the stub's end, within the clearance of it but clear of the pad.
    const result = scene.router.route(100, TOP, 1, 0.2, -3, 0.7, 0.05, 0.7, true, true);
    expect(result.ok).toBe(true);
    expect(result.shoved).toBe(true);
    const pushed = result.lines.find(l => l.id === stub)!;
    expect(pushed.points.slice(0, 2)).toEqual([0, 0]);
    expect(pushed.points.slice(-2)).toEqual([0, 1.8]);
    expectClean(scene, result);
  });
});

describe('B5: dragging a segment', () => {
  it('in walkaround mode goes as far as it can round the other tracks and stops, instead of failing', () => {
    const { scene, bus } = busScene();
    for (const offset of [1.4, -1.4, 3]) {
      const result = scene.router.dragSegment(bus[3], 1, offset, false);
      expect(result.ok).toBe(true);
      expectClean(scene, result);
      if (!result.complete) {
        expect(result.limited).toBe(true);
        expect(result.legal).toBe(false);
      }
    }
  });

  it('in shove mode shoves the neighbours or goes as far as it can', () => {
    const { scene, bus } = busScene();
    const result = scene.router.dragSegment(bus[3], 1, 1.4, true);
    expect(result.ok).toBe(true);
    expect(result.shoved || result.limited).toBe(true);
    expectClean(scene, result);
  });
});

describe('B5: the start', () => {
  it('snaps a start inside another net clearance to the nearest legal point', () => {
    const scene = new RouterScene(CLEAR);
    scene.capsule(2, 5, 0, 5, 0, 0.5);
    // The pad's hull reaches 0.8 from its centre; the start is 0.6 away.
    const result = scene.router.route(100, TOP, 1, 0.2, 5.6, 0, 10, 0, false, true);
    expect(result.ok).toBe(true);
    expect(result.snapped).toBe(true);
    const head = result.lines[0].points;
    expect(Math.hypot(head[0] - 5, head[1])).toBeGreaterThanOrEqual(0.8 - 1e-6);
    expect(head.slice(-2)).toEqual([10, 0]);
    expectClean(scene, result);
  });

  it('leaves a start that is legal where it is', () => {
    const scene = new RouterScene(CLEAR);
    scene.capsule(2, 5, 0, 5, 0, 0.5);
    const result = scene.router.route(100, TOP, 1, 0.2, 0, 0, 10, 0, false, true);
    expect(result.snapped).toBe(false);
    expect(result.lines[0].points.slice(0, 2)).toEqual([0, 0]);
  });
});

describe('B5: the ROUTE command API', () => {
  it('highlights what a straight head collides with (mode 0) and proposes a walk (1) and a shove (2)', () => {
    const scene = new RouterScene(CLEAR);
    const pad = scene.capsule(2, 5, 0, 5, 0, 0.5);
    const track = scene.track(3, 0.2, [-10, 1, 10, 1]);
    const hit = scene.router.propose(100, TOP, 1, 0.2, 0, -5, 10, -5, 0, 2);
    expect(hit.ok).toBe(true);
    expect(hit.legal).toBe(true);
    expect(hit.collisions).toEqual([]);
    const crash = scene.router.propose(100, TOP, 1, 0.2, 0, 0.7, 10, 0.7, 0, 2);
    expect(crash.ok).toBe(false);
    expect(crash.legal).toBe(false);
    expect(Array.from(crash.collisions).sort()).toEqual([pad, track].sort());
    const walk = scene.router.propose(100, TOP, 1, 0.2, 0, -5, 0, 2, 1, 0);
    expect(walk.ok).toBe(true);
    expect(walk.shoved).toBe(false);
    expectClean(scene, walk);
    const shove = scene.router.propose(100, TOP, 1, 0.2, 0, -5, 0, 0.9, 2, 0);
    expect(shove.shoved).toBe(true);
    expect(shove.legal).toBe(true);
    expect(shove.endX).toBeCloseTo(0, 9);
    expect(shove.endY).toBeCloseTo(0.9, 9);
    expectClean(scene, shove);
  });

  it('keeps the 90 degree posture and its corner side', () => {
    const scene = new RouterScene(CLEAR);
    const horizontalFirst = scene.router.propose(100, TOP, 1, 0.2, 0, 0, 4, 3, 1, 2);
    expect(Array.from(horizontalFirst.lines[0].points)).toEqual([0, 0, 4, 0, 4, 3]);
    const verticalFirst = scene.router.propose(100, TOP, 1, 0.2, 0, 0, 4, 3, 1, 3);
    expect(Array.from(verticalFirst.lines[0].points)).toEqual([0, 0, 0, 3, 4, 3]);
    const diagonalLast = scene.router.propose(100, TOP, 1, 0.2, 0, 0, 4, 3, 1, 1);
    expect(Array.from(diagonalLast.lines[0].points)).toEqual([0, 0, 1, 0, 4, 3]);
  });

  it('starts from a track end and switches layer with a via that commit makes real', () => {
    const scene = new RouterScene(CLEAR);
    const t = scene.track(1, 0.2, [0, 0, 4, 0]);
    const end = scene.router.trackEnd(t, false);
    expect(Array.from(end)).toEqual([4, 0]);
    const head = scene.router.propose(101, TOP, 1, 0.2, end[0], end[1], 8, 0, 1, 0);
    const withVia = scene.router.insertVia(head, 102, 0.3, 2);
    expect(withVia.legal).toBe(true);
    expect(withVia.vias).toHaveLength(1);
    expect(withVia.endX).toBe(8);
    expect(withVia.endLayers).toBe(2);
    scene.router.commit(withVia);
    // The via now blocks both layers: a track of another net on layer 2 has to keep out of it.
    const other = scene.router.propose(103, 2, 9, 0.2, 8, -3, 8, 3, 1, 0);
    expect(other.ok).toBe(true);
    expect(other.detours).toBeGreaterThan(0);
    // A via on top of another net's copper is illegal.
    scene.capsule(5, 20, 0, 20, 0, 0.5);
    const crowded = scene.router.insertVia(scene.router.propose(104, TOP, 1, 0.2, 14, 0, 19.7, 0, 1, 0), 105, 0.3, 2);
    expect(crowded.legal).toBe(false);
  });
});

describe('no result ever breaks the clearance', () => {
  // 960 routes over 12 random boards: the time is the work itself, not a wait. CI's run with coverage took 9.2 s (PR #866's Angular
  // suites, 2026-12-17), past vitest's default 5 s, so the bound is the work's own.
  it('on random boards, in both modes', { timeout: 60_000 }, () => {
    const rnd = random(42);
    let ok = 0;
    let shoved = 0;
    const fails: Record<string, number> = {};
    for (let board = 0; board < 12; board++) {
      const scene = new RouterScene(CLEAR);
      for (let i = 0; i < 25; i++) scene.capsule(2 + (i % 5), rnd() * 20, rnd() * 20, rnd() * 20, rnd() * 20, 0.2 + rnd() * 0.3);
      for (let i = 0; i < 6; i++) {
        const y = 2 + rnd() * 16;
        scene.track(10 + i, 0.2, [0, y, 8 + rnd() * 4, y + (rnd() - 0.5) * 3, 20, y]);
      }
      for (let m = 0; m < 40; m++) {
        const [sx, sy, cx, cy] = [rnd() * 20, rnd() * 20, rnd() * 20, rnd() * 20];
        for (const shove of [false, true]) {
          const result = scene.router.route(500, TOP, 1, 0.2, sx, sy, cx, cy, shove, m % 2 === 0);
          if (shove) fails[result.failure || 'none'] = (fails[result.failure || 'none'] ?? 0) + 1;
          if (!result.ok) continue;
          ok++;
          if (result.shoved) shoved++;
          // A track, not an empty line: that breaks no clearance either.
          expect(result.lines[0].points.length).toBeGreaterThanOrEqual(4);
          expect(scene.worstViolation(result)).toBeLessThanOrEqual(1e-4);
        }
      }
    }
    if (process.env['MERCATOR_FUZZ_OUT']) writeFileSync(process.env['MERCATOR_FUZZ_OUT'], JSON.stringify({ ok, shoved, fails }));
    expect(ok).toBeGreaterThan(100);
  });
});

describe('measures S6', () => {
  it.runIf(process.env['MERCATOR_BENCH'] === '1')('router: pointer moves on a QFN fan-out with a bus', () => {
    const out = process.env['MERCATOR_BENCH_OUT'];
    const result = benchRouter(5000);
    if (out) writeFileSync(out, JSON.stringify(result, null, 2));
    expect(result.rows.length).toBeGreaterThan(0);
  }, 600_000);
});

// ---- Differential pairs and length tuning (docs/mercator_pcb_PRD.md §5.9 A3) ----

/** The distance from a point to a polyline. */
function distanceToLine(points: number[], x: number, y: number): number {
  return minDistanceToPoint(points, x, y);
}

/** Points along a polyline: every vertex and the middle of every segment. */
function samples(points: number[]): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i + 3 < points.length; i += 2) {
    out.push([points[i], points[i + 1]], [(points[i] + points[i + 2]) / 2, (points[i + 1] + points[i + 3]) / 2]);
  }
  out.push([points[points.length - 2], points[points.length - 1]]);
  return out;
}

/** The part of a polyline that is the coupled run: from the first vertex that is at the pair's offset (after the fan-in). */
function runOf(points: number[], fromX: number): number[] {
  const out: number[] = [];
  for (let i = 0; i + 1 < points.length; i += 2) if (points[i] >= fromX - 1e-9) out.push(points[i], points[i + 1]);
  return out;
}

describe('pure helpers', () => {
  it('measures a polyline and a pair', () => {
    expect(polylineLength([0, 0, 3, 4, 3, 10])).toBeCloseTo(11, 9);
    expect(polylineLength([1, 1])).toBe(0);
    const [a, b, skew] = pairLengths([0, 0, 10, 0], [0, 1, 4, 1]);
    expect([a, b, skew]).toEqual([10, 4, 6]);
  });

  it('offsets a polyline with mitred corners', () => {
    const left = offsetPolyline([0, 0, 10, 0, 10, 10], 1);
    expect(left.map(v => Math.round(v * 1e6) / 1e6)).toEqual([0, 1, 9, 1, 9, 10]);
    const right = offsetPolyline([0, 0, 10, 0, 10, 10], -1);
    expect(right.map(v => Math.round(v * 1e6) / 1e6)).toEqual([0, -1, 11, -1, 11, 10]);
    // A turn back on itself cannot be offset.
    expect(offsetPolyline([0, 0, 10, 0, 0, 0.0001], 1)).toEqual([]);
  });
});

describe('differential pairs', () => {
  const W = 0.2;
  const GAP = 0.2;
  const PITCH = W + GAP;

  it('routes a pair straight with a constant gap', () => {
    const scene = new RouterScene(CLEAR);
    const result = scene.router.routePair(10, 11, TOP, 1, 2, W, GAP, 0, PITCH / 2, 0, -PITCH / 2, 20, 0, false, true);
    expect(result.ok).toBe(true);
    expect(result.legal).toBe(true);
    expect(result.lines.map(l => l.id)).toEqual([10, 11]);
    const [a, b] = [result.lines[0].points, result.lines[1].points];
    expect(a.slice(-2)).toEqual([20, PITCH / 2]);
    expect(b.slice(-2)).toEqual([20, -PITCH / 2]);
    for (const [x, y] of samples(a)) expect(distanceToLine(b, x, y)).toBeCloseTo(PITCH, 6);
    expect(scene.router.violates(result)).toBe(false);
  });

  it('routes a pair round an obstacle, the gap constant along the run', () => {
    const scene = new RouterScene(CLEAR);
    const pad = scene.capsule(3, 10, 0.1, 10, 0.1, 0.6);
    const result = scene.router.routePair(10, 11, TOP, 1, 2, W, GAP, 0, PITCH / 2, 0, -PITCH / 2, 20, 0, false, true);
    expect(result.ok).toBe(true);
    expect(result.complete).toBe(true);
    expect(result.detours).toBeGreaterThan(0);
    const [a, b] = [result.lines[0].points, result.lines[1].points];
    expect(a.length).toBeGreaterThan(6);
    for (const [x, y] of samples(a)) {
      const d = distanceToLine(b, x, y);
      // At a straight stretch the two are exactly one pitch apart; at a mitred corner the vertex is a little further from the other line.
      expect(d).toBeGreaterThanOrEqual(PITCH - 1e-6);
      expect(d).toBeLessThanOrEqual(PITCH * Math.SQRT2 + 1e-6);
    }
    // Both tracks keep the clearance from the pad.
    for (const line of [a, b]) expect(minDistanceToPoint(line, 10, 0.1)).toBeGreaterThanOrEqual(CLEAR + 0.6 + W / 2 - 1e-6);
    // The edge to edge gap of the two tracks is below the clearance with a narrower gap, and still clean: the pair does not count against itself.
    expect(scene.router.violates(result)).toBe(false);
    expect(pad).toBeGreaterThan(0);
    // Octilinear.
    for (const line of [a, b]) {
      for (let i = 0; i + 3 < line.length; i += 2) {
        const dx = Math.abs(line[i + 2] - line[i]);
        const dy = Math.abs(line[i + 3] - line[i + 1]);
        expect(dx < 1e-6 || dy < 1e-6 || Math.abs(dx - dy) < 1e-6).toBe(true);
      }
    }
  });

  it('lets the two tracks sit closer than the clearance', () => {
    const scene = new RouterScene(0.2);
    const result = scene.router.routePair(10, 11, TOP, 1, 2, 0.1, 0.1, 0, 0.1, 0, -0.1, 12, 0, false, true);
    expect(result.ok).toBe(true);
    expect(scene.router.violates(result)).toBe(false);
    // A plain check of the same two lines against each other would call that a violation.
    expect(scene.worstViolation(result)).toBeGreaterThan(0);
  });

  it('starts from pads with a fan-in to the coupled position', () => {
    const scene = new RouterScene(CLEAR);
    // Two pads of the pair, 1.27 apart, and a pair that couples at 0.4 pitch after them.
    scene.capsule(1, 0, 0.635, 0, 0.635, 0.3);
    scene.capsule(2, 0, -0.635, 0, -0.635, 0.3);
    const result = scene.router.routePair(10, 11, TOP, 1, 2, W, GAP, 0, 0.635, 0, -0.635, 15, 0, false, true);
    expect(result.ok).toBe(true);
    const [a, b] = [result.lines[0].points, result.lines[1].points];
    expect(a.slice(0, 2)).toEqual([0, 0.635]);
    expect(b.slice(0, 2)).toEqual([0, -0.635]);
    expect(a[2]).toBeCloseTo(0, 9);
    expect(a[3]).toBeCloseTo(PITCH / 2, 9);
    // After the fan-in the two run PITCH apart to the end.
    const runA = a.slice(2);
    const runB = b.slice(2);
    for (const [x, y] of samples(runA)) expect(distanceToLine(runB, x, y)).toBeCloseTo(PITCH, 6);
    expect(scene.router.violates(result)).toBe(false);
  });

  it('shoves a third track out of the way', () => {
    const scene = new RouterScene(CLEAR);
    const victim = scene.track(3, 0.2, [-5, 0.55, 25, 0.55]);
    const result = scene.router.routePair(10, 11, TOP, 1, 2, W, GAP, 0, PITCH / 2, 0, -PITCH / 2, 20, 0, true, true);
    expect(result.ok).toBe(true);
    expect(result.shoved).toBe(true);
    expect(result.lines.map(l => l.id).sort()).toEqual([10, 11, victim].sort());
    const pushed = result.lines.find(l => l.id === victim)!;
    expect(pushed.points.slice(0, 2)).toEqual([-5, 0.55]);
    expect(pushed.points.slice(-2)).toEqual([25, 0.55]);
    expect(Math.max(...pushed.points.filter((_, i) => i % 2 === 1))).toBeGreaterThan(0.55);
    expect(scene.router.violates(result)).toBe(false);
    // The pair itself is still one pitch apart.
    for (const [x, y] of samples(result.lines[0].points)) expect(distanceToLine(result.lines[1].points, x, y)).toBeGreaterThanOrEqual(PITCH - 1e-6);
  });

  it('commits both tracks into the world', () => {
    const scene = new RouterScene(CLEAR);
    const result = scene.router.routePair(10, 11, TOP, 1, 2, W, GAP, 0, PITCH / 2, 0, -PITCH / 2, 20, 0, false, true);
    scene.commit(result);
    expect(scene.router.trackPoints(10).length).toBeGreaterThan(0);
    expect(scene.router.trackPoints(11).length).toBeGreaterThan(0);
    // Another net may not come close to either.
    const other = scene.router.route(12, TOP, 5, 0.2, 10, 3, 10, -3, false, true);
    expect(other.ok).toBe(true);
    expect(other.detours).toBeGreaterThan(0);
  });
});

describe('length tuning', () => {
  it('meanders a straight track to a target length', () => {
    const scene = new RouterScene(CLEAR);
    const id = scene.track(1, 0.2, [0, 0, 30, 0]);
    const result = scene.router.tune(id, -1, 36, 2, 0.6, 0);
    expect(result.ok).toBe(true);
    expect(result.reached).toBe(true);
    expect(result.legal).toBe(true);
    expect(Math.abs(result.length - 36)).toBeLessThan(0.05);
    expect(polylineLength(result.lines[0].points)).toBeCloseTo(result.length, 9);
    expect(result.lines[0].points.slice(0, 2)).toEqual([0, 0]);
    expect(result.lines[0].points.slice(-2)).toEqual([30, 0]);
    expect(scene.router.violates(result)).toBe(false);
    expectClean(scene, result);
    // The track is not changed until it is committed, and the commit makes it so.
    expect(scene.router.trackLength(id)).toBeCloseTo(30, 9);
    scene.commit(result);
    expect(scene.router.trackLength(id)).toBeCloseTo(result.length, 9);
  });

  it('keeps every segment octilinear and the amplitude within the maximum', () => {
    const scene = new RouterScene(CLEAR);
    const id = scene.track(1, 0.2, [0, 0, 30, 0]);
    const result = scene.router.tune(id, 0, 33, 1.5, 0.6, 0);
    const p = result.lines[0].points;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const dx = Math.abs(p[i + 2] - p[i]);
      const dy = Math.abs(p[i + 3] - p[i + 1]);
      expect(dx < 1e-6 || dy < 1e-6 || Math.abs(dx - dy) < 1e-6).toBe(true);
    }
    expect(Math.max(...p.filter((_, i) => i % 2 === 1).map(Math.abs))).toBeLessThanOrEqual(1.5 + 1e-6);
  });

  it('shrinks a bump to the room a neighbour leaves, and never crosses it', () => {
    const scene = new RouterScene(CLEAR);
    const id = scene.track(1, 0.2, [0, 0, 30, 0]);
    // Close on both sides: only 0.4 mm of room each way beyond the clearance.
    scene.track(2, 0.2, [-2, 0.8, 32, 0.8]);
    scene.track(3, 0.2, [-2, -0.8, 32, -0.8]);
    const result = scene.router.tune(id, -1, 31, 3, 0.6, 0);
    expect(result.ok).toBe(true);
    expect(result.reached).toBe(true);
    expect(Math.abs(result.length - 31)).toBeLessThan(0.05);
    // 0.8 - 0.2 (clearance) - 0.2 (two half widths) = 0.4.
    expect(Math.max(...result.lines[0].points.filter((_, i) => i % 2 === 1).map(Math.abs))).toBeLessThanOrEqual(0.4 + 1e-6);
    expect(scene.router.violates(result)).toBe(false);
    expectClean(scene, result);
  });

  it('puts the bumps on the side that has room', () => {
    const scene = new RouterScene(CLEAR);
    const id = scene.track(1, 0.2, [0, 0, 30, 0]);
    scene.track(2, 0.2, [-2, 0.6, 32, 0.6]);
    const result = scene.router.tune(id, -1, 34, 2, 0.6, 0);
    expect(result.reached).toBe(true);
    expect(Math.min(...result.lines[0].points.filter((_, i) => i % 2 === 1))).toBeLessThan(-0.5);
    expect(Math.max(...result.lines[0].points.filter((_, i) => i % 2 === 1))).toBeLessThanOrEqual(0.2 + 1e-6);
  });

  it('makes trombone bumps with square corners', () => {
    const scene = new RouterScene(CLEAR);
    const id = scene.track(1, 0.2, [0, 0, 30, 0]);
    const result = scene.router.tune(id, -1, 36, 3, 0.6, 1);
    expect(result.ok).toBe(true);
    expect(result.reached).toBe(true);
    expect(Math.abs(result.length - 36)).toBeLessThan(0.05);
    const p = result.lines[0].points;
    for (let i = 0; i + 3 < p.length; i += 2) {
      expect(Math.abs(p[i + 2] - p[i]) < 1e-6 || Math.abs(p[i + 3] - p[i + 1]) < 1e-6).toBe(true);
    }
  });

  it('spreads over the whole track, the longest segment first', () => {
    const scene = new RouterScene(CLEAR);
    const id = scene.track(1, 0.2, [0, 0, 5, 0, 5, 20]);
    const result = scene.router.tune(id, -1, 31, 2, 0.6, 0);
    expect(result.reached).toBe(true);
    expect(Math.abs(result.length - 31)).toBeLessThan(0.05);
    expect(scene.router.violates(result)).toBe(false);
  });

  it('reports when the target does not fit in the room', () => {
    const scene = new RouterScene(CLEAR);
    const id = scene.track(1, 0.2, [0, 0, 4, 0]);
    const result = scene.router.tune(id, -1, 30, 1, 0.6, 0);
    expect(result.ok).toBe(true);
    expect(result.reached).toBe(false);
    expect(result.legal).toBe(false);
    expect(result.length).toBeGreaterThan(4.5);
    expect(result.length).toBeLessThan(30);
    expect(result.failure).toContain('room');
    expect(scene.router.violates(result)).toBe(false);
  });

  it('reports a track that is already too long, and an unknown one', () => {
    const scene = new RouterScene(CLEAR);
    const id = scene.track(1, 0.2, [0, 0, 10, 0]);
    const long = scene.router.tune(id, -1, 5, 1, 0.6, 0);
    expect(long.reached).toBe(false);
    expect(long.lines[0].points).toEqual([0, 0, 10, 0]);
    const none = scene.router.tune(999, -1, 5, 1, 0.6, 0);
    expect(none.ok).toBe(false);
  });

  it('tunes the shorter side of a pair only', () => {
    const scene = new RouterScene(CLEAR);
    const a = scene.track(1, 0.2, [0, 0.2, 30, 0.2]);
    const b = scene.track(2, 0.2, [0, -0.2, 20, -0.2, 22, -2.2, 30, -2.2]);
    const before = [scene.router.trackLength(a), scene.router.trackLength(b)];
    expect(before[0]).toBeLessThan(before[1]);
    const result = scene.router.tunePair(a, b, 0.05, 1.5, 0.6, 0);
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0].id).toBe(a);
    expect(result.reached).toBe(true);
    expect(Math.abs(result.skew)).toBeLessThanOrEqual(0.05);
    expect(scene.router.violates(result)).toBe(false);
    // A pair that is level needs nothing.
    scene.commit(result);
    const again = scene.router.tunePair(a, b, 0.05, 1.5, 0.6, 0);
    expect(again.lines).toHaveLength(0);
    expect(again.reached).toBe(true);
  });
});
