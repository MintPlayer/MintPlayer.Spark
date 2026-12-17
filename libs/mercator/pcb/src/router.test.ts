import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { benchRouter, random, RouterScene, TOP } from './router-bench';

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
