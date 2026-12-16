import { appendFileSync } from 'node:fs';
import { areaPaths, difference, EndType, FillRule, inflatePaths, JoinType, makePath, union, type Paths64 } from 'clipper2-ts';
import { describe, expect, it } from 'vitest';
import { pointSegment, segmentSegment } from '../generated/connectivity';

// Spike S4 (docs/mercator_pcb_PRD.md): precision of Clipper2 scales, Float32 tile offsets, DRC epsilon, storage and display.

const BENCH = process.env['MERCATOR_BENCH'] === '1';
const OUT = process.env['MERCATOR_BENCH_OUT'];
const out = (line: string): void => {
  if (OUT) appendFileSync(OUT, line + '\n');
};

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rect = (S: number, x0: number, y0: number, x1: number, y1: number) =>
  makePath([x0, y0, x1, y0, x1, y1, x0, y1].map((v) => Math.round(v * S)));
const verts = (paths: Paths64): string[][] => paths.map((p) => p.map((q) => `${q.x},${q.y}`).sort());
const key = (S: number, ...xy: number[]): string => xy.map((v) => Math.round(v * S)).join(',');
const sameVerts = (paths: Paths64, expected: string[]): boolean => {
  const got = verts(paths);
  return got.length === 1 && JSON.stringify(got[0]) === JSON.stringify([...expected].sort());
};

describe('S4 clipper2 exactness', () => {
  for (const S of [1e6, 1e5]) {
    it(`axis-aligned union, difference and miter inflate are exact at ${1e6 / S} nm`, () => {
      // 300 x 300 mm board, shapes spread over it.
      const a = rect(S, 10, 10, 210, 210);
      const b = rect(S, 110, 110, 290, 290);
      const u = union([a], [b], FillRule.NonZero);
      expect(u.length).toBe(1);
      expect(u[0].length).toBe(8);
      const d = difference([a], [b], FillRule.NonZero);
      expect(d.length).toBe(1);
      expect(d[0].length).toBe(6);
      expect(verts(d)[0]).toContain(key(S, 110, 210));
      expect(verts(d)[0]).toContain(key(S, 210, 110));
      expect(verts(d)[0]).toContain(key(S, 110, 110));
      const inf = inflatePaths([rect(S, 10, 10, 290, 290)], 0.301 * S, JoinType.Miter, EndType.Polygon, 2);
      expect(sameVerts(inf, [key(S, 9.699, 9.699), key(S, 290.301, 9.699), key(S, 290.301, 290.301), key(S, 9.699, 290.301)])).toBe(true);
    });

    it(`45 degree diamonds: union has the hand-computed vertex and inflate is within 1 unit at ${1e6 / S} nm`, () => {
      const diamond = (cx: number, cy: number, r: number) => makePath([cx + r, cy, cx, cy + r, cx - r, cy, cx, cy - r].map((v) => Math.round(v * S)));
      const u = union([diamond(100, 100, 50)], [diamond(140, 100, 50)], FillRule.NonZero);
      const all = verts(u).flat();
      expect(all).toContain(key(S, 120, 130));
      expect(all).toContain(key(S, 120, 70));
      // Hand area: 2 x 5000 - 1800 = 8200 mm2.
      expect(areaPaths(u)).toBe(8200 * S * S);
      // A miter inflate of a diamond by d moves each vertex by d * sqrt(2): rounding is at most 1 unit.
      const d = 0.25;
      const inf = inflatePaths([diamond(150, 150, 100)], d * S, JoinType.Miter, EndType.Polygon, 2);
      const xs = inf[0].map((p) => p.x).sort((x, y) => x - y);
      const expectMax = Math.round((250 + d * Math.SQRT2) * S);
      expect(Math.abs(xs[xs.length - 1] - expectMax)).toBeLessThanOrEqual(1);
    });
  }
});

describe('S4 float32 tile offsets', () => {
  it('Float32 offsets from a 512-unit tile are within 2^-16 units', () => {
    // render/src/scene.ts TILE_SIZE = 512; offsets are in [0, 512), so the largest ulp is 2^-15 and the error half of it.
    let worst = 0;
    const r = rng(7);
    for (let i = 0; i < 200000; i++) {
      const off = Math.round(r() * 512 * 1000) / 1000;
      worst = Math.max(worst, Math.abs(Math.fround(off) - off));
    }
    expect(worst).toBeLessThanOrEqual(2 ** -16);
  });
});

describe('S4 DRC epsilon', () => {
  const rot = (x: number, y: number, cx: number, cy: number, a: number): [number, number] => {
    const c = a === 90 ? 0 : a === 180 ? -1 : a === 0 ? 1 : Math.cos((a * Math.PI) / 180);
    const s = a === 90 ? 1 : a === 180 ? 0 : a === 0 ? 0 : Math.sin((a * Math.PI) / 180);
    return [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c];
  };

  function run(cases: number): { touchMax: number; clearMax: number; fn: number } {
    const r = rng(42);
    const grids = [1.27, 0.0254, 0.1, 0.05, 0.25, 0.5, 1, 0.001];
    const angles = [0, 90, 180, 45, 135, 225, 315, 30];
    let touchMax = 0;
    let clearMax = 0;
    let fn = 0;
    for (let i = 0; i < cases; i++) {
      const g = grids[Math.floor(r() * grids.length)];
      const snap = (v: number): number => Math.round(v / g) * g;
      const ang = angles[Math.floor(r() * angles.length)];
      const cx = snap(r() * 500);
      const cy = snap(r() * 500);
      const a = [snap(r() * 500), snap(r() * 500)];
      const L = (1 + Math.floor(r() * 40)) * g;
      // Horizontal pad edge from (a) to (a + L, 0); a track end touching it at a grid x on the edge (the track comes from above).
      const tx = a[0] + Math.floor(r() * (L / g + 1)) * g;
      const tx2 = Math.min(tx, a[0] + L);
      const P = (x: number, y: number): [number, number] => rot(x, y, cx, cy, ang);
      const e0 = P(a[0], a[1]);
      const e1 = P(a[0] + L, a[1]);
      const t1 = P(tx2, a[1]);
      // Touch: the track end point lies exactly on the edge.
      touchMax = Math.max(touchMax, pointSegment(t1[0], t1[1], e0[0], e0[1], e1[0], e1[1]));
      // Two tracks at exactly the clearance c: centrelines separated by w + c (both widths w), parallel, overlapping in length.
      const w = [0.1524, 0.2, 0.254, 0.3][Math.floor(r() * 4)];
      const c = [0.127, 0.15, 0.2, 0.254][Math.floor(r() * 4)];
      const gap = w + c;
      const f0 = P(a[0], a[1]);
      const f1 = P(a[0] + L, a[1]);
      const h0 = P(a[0], a[1] + gap);
      const h1 = P(a[0] + L, a[1] + gap);
      const dist = segmentSegment(f0[0], f0[1], f1[0], f1[1], h0[0], h0[1], h1[0], h1[1]) - w;
      clearMax = Math.max(clearMax, Math.abs(dist - c));
      // Missed touch: a true gap of 1 nm must still show as a violation under the candidate epsilon (1e-7 mm).
      const gap1 = gap + 1e-6;
      const k0 = P(a[0], a[1] + gap1);
      const k1 = P(a[0] + L, a[1] + gap1);
      const d1 = segmentSegment(f0[0], f0[1], f1[0], f1[1], k0[0], k0[1], k1[0], k1[1]) - w;
      // The pair is 1 nm clear of the rule, so it must NOT be flagged by `d < c - eps`.
      if (d1 < c - 1e-7) fn++;
      // And a pair 1 nm too close must be flagged.
      const m0 = P(a[0], a[1] + gap - 1e-6);
      const m1 = P(a[0] + L, a[1] + gap - 1e-6);
      const d2 = segmentSegment(f0[0], f0[1], f1[0], f1[1], m0[0], m0[1], m1[0], m1[1]) - w;
      if (!(d2 < c - 1e-7)) fn++;
    }
    return { touchMax, clearMax, fn };
  }

  it('touching shapes read as touching within 1e-9 mm over 2,000 random cases', () => {
    const { touchMax, clearMax } = run(2000);
    expect(touchMax).toBeLessThan(1e-9);
    expect(clearMax).toBeLessThan(1e-9);
  });

  it.runIf(BENCH)('measures the DRC error over 10,000 cases', () => {
    const { touchMax, clearMax, fn } = run(10000);
    out(`Q3 10000 cases: max touch distance (should be 0) = ${touchMax.toExponential(3)} mm; max |clearance error| = ${clearMax.toExponential(3)} mm; 1 nm misjudged at eps 1e-7 = ${fn}`);
  });
});

describe('S4 storage and display', () => {
  it('a JSON round trip keeps every finite double', () => {
    const r = rng(3);
    for (let i = 0; i < 20000; i++) {
      const v = (r() - 0.5) * 1000 * (i % 2 ? 1 : 0.001);
      expect(JSON.parse(JSON.stringify(v))).toBe(v);
    }
  });

  it.runIf(BENCH)('measures the units', () => {
    // 1. Grid multiples: k * 1.27 against the typed value.
    let drift = 0;
    const driftList: string[] = [];
    for (let k = -400; k <= 400; k++) {
      const typed = Number((Math.round(k * 127) / 100).toFixed(2));
      const computed = k * 1.27;
      if (computed !== typed) {
        drift++;
        if (driftList.length < 6) driftList.push(`${k}*1.27=${computed} (typed ${typed})`);
      }
      if (JSON.parse(JSON.stringify(computed)) !== computed) out('JSON round trip FAILED for ' + computed);
    }
    out(`Q4 k*1.27 (k -400..400): ${drift} of 801 differ from the typed decimal; e.g. ${driftList.join('; ')}`);
    // 2. Snapping: round(x/g)*g against the integer-nm value.
    let snapDiffer = 0;
    for (let k = -400; k <= 400; k++) {
      const x = k * 1.27 + 0.1;
      const snapped = Math.round(x / 1.27) * 1.27;
      const nm = Math.round(snapped * 1e6) / 1e6;
      if (snapped !== nm) snapDiffer++;
    }
    out(`Q4 snap round(x/1.27)*1.27: ${snapDiffer} of 801 differ from the same value rounded to 1 nm`);
    // 3. Rounded to 1 nm at output (D10): is it the typed value?
    let nmDiffer = 0;
    for (let k = -400; k <= 400; k++) {
      const typed = Number((Math.round(k * 127) / 100).toFixed(2));
      const stored = Math.round(k * 1.27 * 1e6) / 1e6;
      if (stored !== typed) nmDiffer++;
    }
    out(`Q4 k*1.27 rounded to 1 nm: ${nmDiffer} of 801 differ from the typed decimal`);
    // 4. Display: 4 decimals in the unit typed, parsed back.
    const r = rng(11);
    let mmFail = 0;
    let milFail = 0;
    const milToMmFail: string[] = [];
    let milToMmCount = 0;
    for (let i = 0; i < 20000; i++) {
      const mm = Math.round(r() * 500 * 1e4) / 1e4;
      if (Number(mm.toFixed(4)) !== mm) mmFail++;
      const mil = Math.round(r() * 20000 * 1e3) / 1e3;
      const stored = mil * 0.0254;
      // Typed in mil (3 decimals), shown in mil: stored / 0.0254 to 4 decimals.
      if (Number((stored / 0.0254).toFixed(4)) !== mil) milFail++;
      // Typed in mil, shown in mm at 4 decimals, parsed back as mm: not the same board value.
      if (Number(stored.toFixed(4)) !== Math.round(stored * 1e6) / 1e6) {
        milToMmCount++;
        if (milToMmFail.length < 4) milToMmFail.push(`${mil} mil = ${stored} mm shows ${stored.toFixed(4)}`);
      }
    }
    out(`Q4 mm typed 4 decimals, shown 4 decimals in mm, parsed back: ${mmFail} of 20000 fail`);
    out(`Q4 mil typed 3 decimals, shown 4 decimals in mil, parsed back: ${milFail} of 20000 fail`);
    out(`Q4 mil typed 3 decimals, shown in mm at 4 decimals: ${milToMmCount} of 20000 do not parse back to the value (e.g. ${milToMmFail.join('; ')})`);
    // 5. Common mil values and their mm.
    const common = [1, 5, 6, 8, 10, 25, 50, 100, 5.5].map((m) => `${m} mil=${m * 0.0254}`);
    out(`Q4 common mil values: ${common.join(', ')}`);
    expect(true).toBe(true);
  });
});

describe('S4 long edges (BigInt path)', () => {
  it.runIf(BENCH)('times 600 long tracks (150-290 mm), whose cross products pass 2^53 at 1 nm', () => {
    for (const S of [1e5, 1e6]) {
      const r = rng(5);
      const polys: Paths64 = [];
      for (let i = 0; i < 600; i++) {
        const x0 = 5 + r() * 20;
        const y0 = 5 + r() * 290;
        const x1 = 275 + r() * 20;
        const y1 = 5 + r() * 290;
        polys.push(...inflatePaths([makePath([x0, y0, x1, y1].map((v) => Math.round(v * S)))], 0.3 * S, JoinType.Round, EndType.Round, 2, 0.001 * S));
      }
      const t = (): number => {
        const t0 = performance.now();
        const u = union(polys, FillRule.NonZero);
        return performance.now() - t0 + 0 * u.length;
      };
      t();
      const ms = [t(), t(), t()].sort((a, b) => a - b)[1];
      out(`Q1 long tracks scale ${1e6 / S} nm/unit: union of 600 long inflated tracks ${ms.toFixed(0)} ms`);
    }
    expect(true).toBe(true);
  }, 120000);
});

describe('S4 float32 and clipper measurements', () => {
  it.runIf(BENCH)('measures float32 offsets', () => {
    const r = rng(5);
    let worst = 0;
    for (let i = 0; i < 1e6; i++) {
      const off = Math.round(r() * 512 * 1000) / 1000;
      worst = Math.max(worst, Math.abs(Math.fround(off) - off));
    }
    // The renderer's u_origin = tile origin minus view centre, in Float64, then to a Float32 uniform: up to the board size.
    let worstUniform = 0;
    for (let i = 0; i < 1e6; i++) {
      const o = Math.round((r() * 1000 - 500) * 1000) / 1000;
      worstUniform = Math.max(worstUniform, Math.abs(Math.fround(o) - o));
    }
    out(`Q2 tile 512 units, mm, 0.001 grid: worst vertex offset error = ${worst.toExponential(3)} mm (bound 2^-16 = ${(2 ** -16).toExponential(3)}); worst u_origin error over +-500 mm = ${worstUniform.toExponential(3)} mm (bound 2^-15 = ${(2 ** -15).toExponential(3)}); sum = ${((worst + worstUniform) * 1e6).toFixed(1)} nm vs the 1000 nm resolution`);
    // If a tile were the whole 500 mm board with an origin at its centre the vertex offset is up to 250: same ulp class.
    out(`Q2 fround(255.999)-255.999 = ${(Math.fround(255.999) - 255.999).toExponential(2)}; fround(499.999)-499.999 = ${(Math.fround(499.999) - 499.999).toExponential(2)} mm (a vertex relative to a board corner origin, no tiles)`);
    out(`Q2 if board coordinates were Float32 absolute at 500 mm: ulp = ${(Math.fround(500.0000001) - 500).toExponential(2)} mm`);
    expect(true).toBe(true);
  });

  it.runIf(BENCH)('times a union of 2,000 inflated tracks', () => {
    const mk = (S: number) => {
      const r = rng(99);
      const tracks: number[][] = [];
      for (let i = 0; i < 2000; i++) {
        const x = 10 + r() * 280;
        const y = 10 + r() * 280;
        const ang = [0, 90, 45, 135][Math.floor(r() * 4)];
        const len = 2 + r() * 30;
        const dx = Math.cos((ang * Math.PI) / 180) * len;
        const dy = Math.sin((ang * Math.PI) / 180) * len;
        tracks.push([x, y, Math.min(299, Math.max(1, x + dx)), Math.min(299, Math.max(1, y + dy))].map((v) => Math.round(v * S)));
      }
      return tracks;
    };
    const arcTol = 0.001; // mm
    for (const S of [1e3, 1e5, 1e6]) {
      const tracks = mk(S);
      const delta = 0.3 * S; // half width 0.1 + clearance 0.2
      const runOnce = () => {
        const t0 = performance.now();
        const polys: Paths64 = [];
        for (const t of tracks) polys.push(...inflatePaths([makePath(t)], delta, JoinType.Round, EndType.Round, 2, arcTol * S));
        const t1 = performance.now();
        const u = union(polys, FillRule.NonZero);
        const t2 = performance.now();
        const all = inflatePaths(tracks.map((t) => makePath(t)), delta, JoinType.Round, EndType.Round, 2, arcTol * S);
        const t3 = performance.now();
        let pts = 0;
        for (const p of u) pts += p.length;
        return { inflate: t1 - t0, union: t2 - t1, oneShot: t3 - t2, polys: polys.length, outPaths: u.length, pts, area: areaPaths(u) / (S * S) };
      };
      runOnce();
      const res = [runOnce(), runOnce(), runOnce()];
      const med = (f: (x: (typeof res)[0]) => number): number => [...res.map(f)].sort((a, b) => a - b)[1];
      out(
        `Q1 scale ${1e6 / S} nm/unit: 2000 tracks, delta ${delta} units: per-track inflate ${med((x) => x.inflate).toFixed(0)} ms, union of 2000 polygons ${med((x) => x.union).toFixed(0)} ms, one-shot inflate of all ${med((x) => x.oneShot).toFixed(0)} ms; output ${res[0].outPaths} paths, ${res[0].pts} points, area ${res[0].area.toFixed(3)} mm2`,
      );
    }
    out('Q1 BigInt threshold: crossProductSign/crossProduct take the BigInt path when a coordinate difference reaches floor(sqrt(2^53)) = 94,906,265 units: 94.9 mm at 1 nm, 949 mm at 10 nm (never on a 300 mm board).');
    expect(true).toBe(true);
  }, 120000);
});
