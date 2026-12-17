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
    expect(result.shoved).toBe(false);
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
