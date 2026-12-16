import { appendFileSync, writeFileSync } from 'node:fs';
import earcut from 'earcut';
import { areaMm2, clearanceSlack, opts, fillPour, fillPourKicad, loopsOf, SCALE, type PourObstacles, type PourPolygon, type PourZone } from './pours';

const square = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];
const zoneOf = (outline: [number, number][], over: Partial<PourZone> = {}): PourZone => ({
  outline,
  net: 0,
  clearance: 0.2,
  minWidth: 0.2,
  thermal: { spokeWidth: 0.4, gap: 0.3, spokes: 4 },
  removeIslands: true,
  ...over,
});
const none = (): PourObstacles => ({ tracks: [], pads: [], vias: [] });

describe('pour fill (S5)', () => {
  it('a zone with one via of another net has a hole of the right size', () => {
    const z = zoneOf(square(0, 0, 10, 10), { removeIslands: false });
    const r = fillPour(z, { ...none(), vias: [{ net: 1, x: 5, y: 5, diameter: 1 }] });
    expect(r.polygons).toHaveLength(1);
    expect(r.polygons[0].holes).toHaveLength(1);
    const hole = areaMm2([{ outer: r.polygons[0].holes[0], holes: [] }]);
    // radius 0.5 + 0.2 clearance = 0.7 mm: pi r^2 = 1.539 mm2 (the 16-gon is circumscribed, so it is a little larger)
    expect(hole).toBeGreaterThan(1.5);
    expect(hole).toBeLessThan(1.7);
    expect(areaMm2(r.polygons)).toBeCloseTo(100 - hole, 2);
  });

  it('a same-net pad gets four spokes', () => {
    const z = zoneOf(square(0, 0, 10, 10));
    const pad = { net: 0, x: 5, y: 5, w: 1.6, h: 1 };
    const solid = fillPour({ ...z, thermal: null }, { ...none(), pads: [pad] });
    const r = fillPour(z, { ...none(), pads: [pad] });
    // Ring (pad + gap) cleared, then 4 spokes back: the hole is the ring minus the spokes' area, and the ring is connected to the fill by 4 gaps in it.
    expect(r.polygons).toHaveLength(1);
    expect(r.polygons[0].holes.length).toBe(4 + 0); // the ring is cut into four pockets by the spokes
    expect(r.removed).toBe(0);
    expect(areaMm2(r.polygons)).toBeLessThan(areaMm2(solid.polygons) + 1e-9);
    expect(solid.polygons[0].holes).toHaveLength(0);
  });

  it('an island cut off by a track wall is removed', () => {
    const z = zoneOf(square(0, 0, 10, 10));
    // A wall of another net's track across x = 7, with a same-net via on the left side only.
    const o: PourObstacles = { tracks: [{ net: 1, a: [7, -1], b: [7, 11], width: 0.5 }], pads: [], vias: [{ net: 0, x: 2, y: 5, diameter: 0.6 }] };
    const r = fillPour(z, o);
    expect(r.removed).toBe(1);
    expect(r.polygons).toHaveLength(1);
    const maxX = Math.max(...r.polygons[0].outer.map((p) => p.x)) / SCALE;
    expect(maxX).toBeLessThan(7 - 0.25 - 0.2 + 1e-3);
    const keep = fillPour({ ...z, removeIslands: false }, o);
    expect(keep.polygons).toHaveLength(2);
  });

  it('thin slivers narrower than the minimum width are dropped', () => {
    const z = zoneOf(square(0, 0, 10, 10), { minWidth: 0.5, removeIslands: false });
    // Two tracks leave a 0.3 mm strip between their clearances (0.5/2+0.2 = 0.45 each; centres 1.2 apart: gap 0.3).
    const o: PourObstacles = { ...none(), tracks: [{ net: 1, a: [-1, 5], b: [11, 5], width: 0.5 }, { net: 2, a: [-1, 6.2], b: [11, 6.2], width: 0.5 }] };
    const r = fillPour(z, o);
    expect(r.polygons).toHaveLength(2);
  });
});

describe('pour fill, KiCad order (S5)', () => {
  it('agrees with the first order on area and keeps the clearance', () => {
    const z = zoneOf(square(0, 0, 30, 30));
    const o = board(60, 30, 5, 3);
    opts.arcTolMm = 0.0005;
    const a = fillPour(z, o);
    const b = fillPourKicad(z, o);
    const slack = clearanceSlack(z, o, b.polygons);
    opts.arcTolMm = 0.01;
    expect(Math.abs(areaMm2(a.polygons) - areaMm2(b.polygons)) / areaMm2(a.polygons)).toBeLessThan(0.02);
    expect(slack).toBeLessThanOrEqual(3e-3);
  });
});

// ---------------------------------------------------------------- benchmark

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** A realistic mix: ~50% tracks 0.25 mm of 2-5 mm, ~30% pads 1.6 x 1, ~20% vias 0.6; most on foreign nets. */
function board(n: number, size: number, sameNetPads: number, seed: number): PourObstacles {
  const rand = rng(seed);
  const o: PourObstacles = { tracks: [], pads: [], vias: [] };
  const net = () => 1 + Math.floor(rand() * 60);
  const at = (margin: number) => margin + rand() * (size - 2 * margin);
  for (let i = 0; i < sameNetPads; i++) o.pads.push({ net: 0, x: at(2), y: at(2), w: 1.6, h: 1 });
  for (let i = 0; i < n; i++) {
    const k = rand();
    if (k < 0.5) {
      const a: [number, number] = [at(3), at(3)];
      const horizontal = rand() < 0.5;
      const len = 2 + rand() * 3;
      o.tracks.push({ net: rand() < 0.02 ? 0 : net(), a, b: horizontal ? [a[0] + len, a[1]] : [a[0], a[1] + len], width: 0.25 });
    } else if (k < 0.8) o.pads.push({ net: net(), x: at(2), y: at(2), w: 1.6, h: 1 });
    else o.vias.push({ net: rand() < 0.02 ? 0 : net(), x: at(2), y: at(2), diameter: 0.6 });
  }
  return o;
}

const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))];
const keys = ['inflate', 'difference', 'thermals', 'islands', 'minWidth', 'total'] as const;

function measure(label: string, run: () => { timings: Record<(typeof keys)[number], number> }[], runs: number): string {
  run(); // warm up
  const all = Array.from({ length: runs }, () => run());
  const lines = [`${label} (${runs} runs)`];
  for (const k of keys) {
    const xs = all.map((rs) => rs.reduce((t, r) => t + r.timings[k], 0));
    lines.push(`  ${k.padEnd(11)} p50 ${pct(xs, 0.5).toFixed(1)} ms   p95 ${pct(xs, 0.95).toFixed(1)} ms`);
  }
  return lines.join('\n');
}

describe.runIf(process.env['MERCATOR_BENCH'] === '1')('pour benchmark (S5)', () => {
  const out = process.env['MERCATOR_BENCH_OUT'] ?? 'pours-bench.txt';
  const log = (s: string) => appendFileSync(out, s + '\n');
  beforeAll(() => writeFileSync(out, ''));

  it('a) one 100 x 100 mm zone minus 2,000 obstacles, 100 thermal pads', () => {
    const z = zoneOf(square(0, 0, 100, 100));
    const o = board(1900, 100, 100, 7);
    log(`(a) obstacles: ${o.tracks.length} tracks, ${o.pads.length} pads (100 same net), ${o.vias.length} vias`);
    log(measure('(a) refill', () => [fillPour(z, o)], 15));
    log(measure('(a) refill, KiCad order', () => [fillPourKicad(z, o)], 15));
    const k = fillPourKicad(z, o);
    opts.arcTolMm = 0.0005;
    const kf = fillPourKicad(z, o);
    const of = fillPour(z, o);
    log(`(a) clearance check at arc tolerance 0.0005 mm: slack needed KiCad order ${clearanceSlack(z, o, kf.polygons)} mm, first order ${clearanceSlack(z, o, of.polygons)} mm; area ${areaMm2(kf.polygons).toFixed(0)} / ${areaMm2(of.polygons).toFixed(0)}`);
    log(measure('(a) refill, KiCad order, arc tol 0.0005', () => [fillPourKicad(z, o)], 8));
    opts.arcTolMm = 0.01;
    log(`(a) KiCad order: ${k.polygons.length} polygons, ${k.removed} islands removed, ${areaMm2(k.polygons).toFixed(0)} mm2 (first order ${areaMm2(fillPour(z, o).polygons).toFixed(0)})`);
    const r = fillPour(z, o);
    const verts = r.polygons.reduce((t, p) => t + p.outer.length + p.holes.reduce((h, x) => h + x.length, 0), 0);
    log(`(a) result: ${r.polygons.length} polygons, ${r.polygons.reduce((t, p) => t + p.holes.length, 0)} holes, ${verts} vertices, ${r.removed} islands removed, ${areaMm2(r.polygons).toFixed(0)} mm2`);
    // Render path: what the renderer's triangulateFill does per polygon (flat loops, first boundary, then holes), earcut only.
    const tri = (polys: PourPolygon[]) => {
      let triangles = 0;
      for (const p of polys) {
        const loops = loopsOf(p);
        const coords: number[] = [];
        const holes: number[] = [];
        loops.forEach((l, i) => {
          if (i > 0) holes.push(coords.length / 2);
          coords.push(...l);
        });
        triangles += earcut(coords, holes.length ? holes : undefined, 2).length / 3;
      }
      return triangles;
    };
    const times: number[] = [];
    let triangles = 0;
    for (let i = 0; i < 15; i++) {
      const t = performance.now();
      triangles = tri(r.polygons);
      times.push(performance.now() - t);
    }
    log(`(a) earcut of the result: p50 ${pct(times, 0.5).toFixed(1)} ms  p95 ${pct(times, 0.95).toFixed(1)} ms  (${triangles} triangles)`);
  }, 120_000);

  it('b) a 4-layer 200 x 200 mm board, about 8,000 obstacles, 4 pours', () => {
    const size = 200;
    const vias = board(0, size, 0, 1);
    const rand = rng(99);
    for (let i = 0; i < 1500; i++) vias.vias.push({ net: rand() < 0.1 ? 0 : 1 + Math.floor(rand() * 60), x: 2 + rand() * (size - 4), y: 2 + rand() * (size - 4), diameter: 0.6 });
    // Top and bottom: 2,500 obstacles each (the through vias are on every layer: 1,500 on the two inner planes, so 8,000 in all counting each once per layer it is on is more; this counts distinct items per layer).
    const top = board(2500, size, 100, 11);
    const bottom = board(2500, size, 100, 12);
    const inner = { tracks: [], pads: [], vias: vias.vias } as PourObstacles;
    const zones = [
      { z: zoneOf(square(0, 0, size, size)), o: top },
      { z: zoneOf(square(0, 0, size, size)), o: inner },
      { z: zoneOf(square(0, 0, size, size), { net: 1 }), o: inner },
      { z: zoneOf(square(0, 0, size, size)), o: bottom },
    ];
    const total = top.tracks.length + top.pads.length + top.vias.length + bottom.tracks.length + bottom.pads.length + bottom.vias.length + 2 * inner.vias.length;
    log(`(b) obstacles over 4 layers: ${total}`);
    log(measure('(b) 4 layers', () => zones.map(({ z, o }) => fillPour(z, o)), 8));
    log(measure('(b) 4 layers, KiCad order', () => zones.map(({ z, o }) => fillPourKicad(z, o)), 8));
  }, 120_000);
});
