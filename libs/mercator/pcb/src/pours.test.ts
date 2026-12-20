import { writeFileSync } from 'node:fs';
import { areaMm2, fillContains, fillZones, holeFreePieces, SCALE, solidPieces, zonesMeetingBox, type PourBoard, type PourObstacles, type PourPad, type PourPolygon, type PourZoneInput } from './pours';

const square = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];
const zoneOf = (over: Partial<PourZoneInput> = {}): PourZoneInput => ({
  id: 'z',
  net: 1,
  layer: 'F',
  outline: square(0, 0, 10, 10),
  priority: 0,
  clearance: 0.2,
  minWidth: 0.2,
  connection: 'thermal',
  spokeWidth: 0.4,
  thermalGap: 0.3,
  removeIslands: true,
  ...over,
});
const none = (): PourObstacles => ({ pads: [], vias: [], tracks: [] });
const noBoard: PourBoard = { outline: null, edgeClearance: 0 };
const fill1 = (zone: PourZoneInput, obs: PourObstacles, board: PourBoard = noBoard): PourPolygon[] => fillZones({ zones: [zone], layers: { F: obs }, board }).get('z')!;
const pad = (over: Partial<PourPad> = {}): PourPad => ({ net: 1, x: 5, y: 5, shape: 'rect', w: 1.6, h: 1, ...over });
const extent = (path: { x: number; y: number }[]) => {
  const xs = path.map((p) => p.x / SCALE);
  const ys = path.map((p) => p.y / SCALE);
  return { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
};
const keepVia = { net: 1, x: 1, y: 1, diameter: 0.6 };

describe('obstacles and the clearance', () => {
  it('a via of another net has a hole of the right size; a via of the same net has none', () => {
    const r = fill1(zoneOf({ removeIslands: false }), { ...none(), vias: [{ net: 2, x: 5, y: 5, diameter: 1 }] });
    expect(r).toHaveLength(1);
    expect(r[0].holes).toHaveLength(1);
    const hole = areaMm2([{ outer: r[0].holes[0], holes: [] }]);
    expect(hole).toBeGreaterThan(1.5); // radius 0.5 + clearance 0.2: pi * 0.49 = 1.54
    expect(hole).toBeLessThan(1.7);
    const same = fill1(zoneOf(), { ...none(), vias: [{ net: 1, x: 5, y: 5, diameter: 1 }] });
    expect(same).toHaveLength(1);
    expect(same[0].holes).toHaveLength(0);
    expect(areaMm2(same)).toBeCloseTo(100, 1);
  });

  it('a rotated pad is rotated: a 4 x 1 pad turned by 90 degrees makes a tall hole', () => {
    const o = (rotation: number): PourObstacles => ({ ...none(), vias: [keepVia], pads: [pad({ net: 2, w: 4, h: 1, rotation })] });
    const flat = extent(fill1(zoneOf(), o(0))[0].holes[0]);
    const tall = extent(fill1(zoneOf(), o(90))[0].holes[0]);
    expect(flat.w).toBeCloseTo(4.4, 1);
    expect(flat.h).toBeCloseTo(1.4, 1);
    expect(tall.w).toBeCloseTo(1.4, 1);
    expect(tall.h).toBeCloseTo(4.4, 1);
    const turned = extent(fill1(zoneOf(), o(45))[0].holes[0]);
    expect(turned.w).toBeCloseTo(turned.h, 1);
    expect(turned.w).toBeGreaterThan(2.5);
  });

  it('an oval and a circle pad leave round holes', () => {
    const r = fill1(zoneOf(), { ...none(), vias: [keepVia], pads: [pad({ net: 2, shape: 'circle', w: 1, h: 1 }), pad({ net: 2, x: 8, y: 8, shape: 'oval', w: 3, h: 1 })] });
    expect(r[0].holes).toHaveLength(2);
    const sizes = r[0].holes.map(extent).sort((a, b) => a.w - b.w);
    expect(sizes[0].w).toBeCloseTo(1.4, 1);
    expect(sizes[1].w).toBeCloseTo(3.4, 1);
    expect(sizes[1].h).toBeCloseTo(1.4, 1);
  });

  it('a track keeps its clearance and a sliver narrower than the minimum width is dropped', () => {
    const tracks = [
      { net: 2, a: [-1, 5] as [number, number], b: [11, 5] as [number, number], width: 0.5 },
      { net: 3, a: [-1, 6.2] as [number, number], b: [11, 6.2] as [number, number], width: 0.5 },
    ];
    // The strip between the two clearances is 0.3 mm wide.
    expect(fill1(zoneOf({ minWidth: 0.5, removeIslands: false }), { ...none(), tracks })).toHaveLength(2);
    expect(fill1(zoneOf({ minWidth: 0.2, removeIslands: false }), { ...none(), tracks })).toHaveLength(3);
  });
});

describe('connection: solid, thermal, none', () => {
  const o = (): PourObstacles => ({ ...none(), pads: [pad()] });

  it('thermal: the ring is cleared and four spokes connect the pad', () => {
    const r = fill1(zoneOf(), o());
    expect(r).toHaveLength(1);
    expect(r[0].holes).toHaveLength(4); // the ring, cut into four pockets by the spokes
    expect(fillContains(r, 5.95, 5)).toBe(true); // on the +x spoke (pad half width 0.8, ring to 1.1)
    expect(fillContains(r, 4.05, 5)).toBe(true);
    expect(fillContains(r, 5.5, 5.65)).toBe(false); // in the ring, between two spokes
    expect(fillContains(r, 4.5, 4.35)).toBe(false);
  });

  it('thermal spokes follow the rotation of the pad', () => {
    const r = fill1(zoneOf(), { ...none(), pads: [pad({ rotation: 90 })] });
    expect(r[0].holes).toHaveLength(4);
    expect(fillContains(r, 5, 5.95)).toBe(true);
    expect(fillContains(r, 5.4, 5.4)).toBe(false);
  });

  it('solid: no hole at all, and the pad counts as connected', () => {
    const r = fill1(zoneOf({ connection: 'solid' }), o());
    expect(r).toHaveLength(1);
    expect(r[0].holes).toHaveLength(0);
    expect(areaMm2(r)).toBeCloseTo(100, 1);
  });

  it('none: the pad is cleared by the clearance and nothing connects it', () => {
    const r = fill1(zoneOf({ connection: 'none' }), { ...none(), pads: [pad()], vias: [keepVia] });
    expect(r).toHaveLength(1);
    expect(r[0].holes).toHaveLength(1);
    expect(fillContains(r, 5.95, 5)).toBe(false);
    const hole = extent(r[0].holes[0]);
    expect(hole.w).toBeCloseTo(2.0, 1); // 1.6 + 2 x 0.2
    // The pad is no connection: without the via the whole fill is an island.
    expect(fill1(zoneOf({ connection: 'none' }), o())).toHaveLength(0);
  });
});

describe('islands, on the geometry', () => {
  const wall = (): PourObstacles => ({ ...none(), tracks: [{ net: 2, a: [7, -1], b: [7, 11], width: 0.5 }], vias: [{ net: 1, x: 2, y: 5, diameter: 0.6 }] });

  it('an island behind a track wall is removed, and kept when removal is off', () => {
    const r = fill1(zoneOf(), wall());
    expect(r).toHaveLength(1);
    expect(Math.max(...r[0].outer.map((p) => p.x)) / SCALE).toBeLessThan(6.6);
    expect(fill1(zoneOf({ removeIslands: false }), wall())).toHaveLength(2);
  });

  it('a same-net track that crosses an island without an end or midpoint inside keeps it', () => {
    const o = wall();
    o.tracks.push({ net: 1, a: [8, -3], b: [8, -0.05], width: 0.25 }); // its cap reaches 0.075 mm into the zone
    expect(fill1(zoneOf(), o)).toHaveLength(2);
  });

  it('a neck thinner than the minimum width cuts an island off, and one that is wide enough does not (the S5 order)', () => {
    const o: PourObstacles = {
      ...none(),
      vias: [{ net: 1, x: 2, y: 5, diameter: 0.6 }],
      tracks: [
        { net: 2, a: [5, -1], b: [5, 4.55], width: 0.2 },
        { net: 3, a: [5, 5.45], b: [5, 11], width: 0.2 },
      ],
    }; // the neck between the clearances is 0.9 - 2 x 0.3 = 0.3 mm wide: open for a minimum width of 0.2, closed for 0.5
    expect(fill1(zoneOf({ minWidth: 0.5 }), o)).toHaveLength(1);
    expect(fill1(zoneOf({ minWidth: 0.2 }), o)).toHaveLength(1);
    const wide = fill1(zoneOf({ minWidth: 0.2 }), o);
    expect(Math.max(...wide[0].outer.map((p) => p.x)) / SCALE).toBeGreaterThan(9.9); // joined through the neck
    const cut = fill1(zoneOf({ minWidth: 0.5 }), o);
    expect(Math.max(...cut[0].outer.map((p) => p.x)) / SCALE).toBeLessThan(5); // the right half is gone
  });
});

describe('zone priority', () => {
  const high = zoneOf({ id: 'high', net: 1, priority: 1, outline: square(0, 0, 6, 6), removeIslands: false });
  const low = (over: Partial<PourZoneInput> = {}) => zoneOf({ id: 'low', net: 2, priority: 0, removeIslands: false, ...over });
  const run = (zones: PourZoneInput[]) => fillZones({ zones, layers: { F: none() }, board: noBoard });

  it('a lower zone of another net keeps its clearance from the higher fill', () => {
    const r = run([low(), high]);
    const l = r.get('low')!;
    expect(fillContains(l, 3, 3)).toBe(false);
    expect(fillContains(l, 6.1, 5)).toBe(false); // inside the clearance
    expect(fillContains(l, 6.4, 5)).toBe(true);
    expect(areaMm2(l)).toBeCloseTo(100 - 6.2 * 6.2, 0);
    expect(fillContains(r.get('high')!, 3, 3)).toBe(true);
  });

  it('a lower zone of the same net abuts the higher fill', () => {
    const l = run([low({ net: 1 }), high]).get('low')!;
    expect(fillContains(l, 6.05, 5)).toBe(true);
    expect(fillContains(l, 5.9, 5)).toBe(false);
  });

  it('equal priorities ignore each other, and another layer is not an obstacle', () => {
    expect(fillContains(run([low({ priority: 1 }), high]).get('low')!, 3, 3)).toBe(true);
    expect(fillContains(run([low({ layer: 'B' }), high]).get('low')!, 3, 3)).toBe(true);
  });
});

describe('a fill for DRC, without holes', () => {
  it('cuts a fill with two holes into strips that hold no hole and cover the same copper', () => {
    const fill = fill1(zoneOf({ removeIslands: false }), { ...none(), vias: [{ net: 2, x: 3, y: 5, diameter: 1 }, { net: 2, x: 7, y: 5, diameter: 1 }] });
    expect(fill[0].holes).toHaveLength(2);
    const pieces = holeFreePieces(fill);
    expect(pieces.length).toBeGreaterThanOrEqual(3);
    const area = (flat: number[]) => {
      let twice = 0;
      for (let i = 0; i < flat.length; i += 2) {
        const j = (i + 2) % flat.length;
        twice += flat[i] * flat[j + 1] - flat[j] * flat[i + 1];
      }
      return Math.abs(twice) / 2;
    };
    expect(pieces.reduce((sum, piece) => sum + area(piece), 0)).toBeCloseTo(areaMm2(fill), 3);
    // The vias' centres are in no piece: they were holes, and are notches now.
    const inside = (flat: number[], x: number, y: number) => {
      let odd = false;
      for (let i = 0, j = flat.length - 2; i < flat.length; j = i, i += 2) {
        if (flat[i + 1] > y !== flat[j + 1] > y && x < ((flat[j] - flat[i]) * (y - flat[i + 1])) / (flat[j + 1] - flat[i + 1]) + flat[i]) odd = !odd;
      }
      return odd;
    };
    expect(pieces.some((piece) => inside(piece, 3, 5) || inside(piece, 7, 5))).toBe(false);
    expect(pieces.some((piece) => inside(piece, 5, 5))).toBe(true);
  });

  it('leaves a fill without holes as it is', () => {
    // Islands kept: a zone with no copper of its net is all island.
    expect(holeFreePieces(fill1(zoneOf({ removeIslands: false }), none()))).toHaveLength(1);
  });
});

describe('the board edge', () => {
  it('keeps the edge clearance from the board outline', () => {
    const board: PourBoard = { outline: square(0, 0, 10, 10), edgeClearance: 1 };
    const r = fill1(zoneOf({ removeIslands: false }), none(), board);
    expect(areaMm2(r)).toBeCloseTo(64, 0);
    expect(fillContains(r, 0.5, 5)).toBe(false);
    expect(fillContains(r, 1.5, 5)).toBe(true);
    expect(areaMm2(fill1(zoneOf({ removeIslands: false }), none()))).toBeCloseTo(100, 1);
  });
});

describe('zonesMeetingBox', () => {
  const a = zoneOf({ id: 'a', outline: square(0, 0, 10, 10), priority: 1 });
  const b = zoneOf({ id: 'b', outline: square(9, 0, 20, 10), priority: 0 });
  const c = zoneOf({ id: 'c', outline: square(50, 50, 60, 60), priority: 0 });
  const d = zoneOf({ id: 'd', outline: square(0, 0, 10, 10), priority: 0, layer: 'B' });
  const ids = (zs: PourZoneInput[]) => zs.map((z) => z.id);

  it('returns the zones the box meets, grown by clearance, and the lower zones that meet them', () => {
    expect(ids(zonesMeetingBox([a, b, c, d], { minX: 2, minY: 2, maxX: 3, maxY: 3 }))).toEqual(['a', 'b', 'd']);
    expect(ids(zonesMeetingBox([a, b, c], { minX: 10.1, minY: 5, maxX: 10.2, maxY: 6 }))).toEqual(['a', 'b']); // a's clearance reaches it
    expect(ids(zonesMeetingBox([a, b, c], { minX: 55, minY: 55, maxX: 56, maxY: 56 }))).toEqual(['c']);
    expect(zonesMeetingBox([a, b, c], { minX: 30, minY: 30, maxX: 31, maxY: 31 })).toEqual([]);
  });
});

// ---------------------------------------------------------------- benchmark (the S5 reference: 250-440 ms)

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

describe.runIf(process.env['MERCATOR_BENCH'] === '1')('pour benchmark', () => {
  it('a 100 x 100 mm zone minus 2,000 obstacles and 100 thermal pads', () => {
    const rand = rng(7);
    const net = () => 2 + Math.floor(rand() * 60);
    const at = (margin: number) => margin + rand() * (100 - 2 * margin);
    const o = none();
    for (let i = 0; i < 100; i++) o.pads.push(pad({ net: 1, x: at(2), y: at(2) }));
    for (let i = 0; i < 1900; i++) {
      const k = rand();
      if (k < 0.5) {
        const a: [number, number] = [at(3), at(3)];
        const len = 2 + rand() * 3;
        o.tracks.push({ net: rand() < 0.02 ? 1 : net(), a, b: rand() < 0.5 ? [a[0] + len, a[1]] : [a[0], a[1] + len], width: 0.25 });
      } else if (k < 0.8) o.pads.push(pad({ net: net(), x: at(2), y: at(2), rotation: rand() < 0.5 ? 0 : 90 }));
      else o.vias.push({ net: rand() < 0.02 ? 1 : net(), x: at(2), y: at(2), diameter: 0.6 });
    }
    const z = zoneOf({ outline: square(0, 0, 100, 100) });
    const times: number[] = [];
    let polys: PourPolygon[] = [];
    for (let i = 0; i < 8; i++) {
      const t = performance.now();
      polys = fill1(z, o);
      times.push(performance.now() - t);
    }
    times.shift();
    times.sort((x, y) => x - y);
    writeFileSync(process.env['MERCATOR_POURS_BENCH_OUT'] ?? 'pours-bench.txt', `fill 100x100: p50 ${times[Math.floor(times.length / 2)].toFixed(0)} ms, max ${times[times.length - 1].toFixed(0)} ms, ${polys.length} polygons, ${areaMm2(polys).toFixed(0)} mm2\n`);
    expect(times[Math.floor(times.length / 2)]).toBeLessThan(5000);
  }, 120_000);
});

// §5.7 F3: a glyph's outline (an O: a ring of two contours) on the silkscreen becomes Gerber regions, which have no holes.
describe('solidPieces', () => {
  const shoelace = (p: readonly number[]): number => {
    let a = 0;
    for (let i = 0; i < p.length; i += 2) a += p[i] * p[(i + 3) % p.length] - p[(i + 2) % p.length] * p[i + 1];
    return Math.abs(a / 2);
  };

  it('joins the loops even-odd and cuts the ring into pieces of the same area, none with a hole', () => {
    const ring = solidPieces([[0, 0, 10, 0, 10, 10, 0, 10], [3, 3, 7, 3, 7, 7, 3, 7]]);
    expect(ring.length).toBeGreaterThan(1);
    expect(ring.reduce((sum, piece) => sum + shoelace(piece), 0)).toBeCloseTo(100 - 16, 6);
    expect(solidPieces([[0, 0, 2, 0, 2, 2]])).toHaveLength(1);
    expect(solidPieces([[0, 0, 1, 1]])).toEqual([]);
  });
});

describe('keep-outs', () => {
  const keep = (over: Record<string, unknown> = {}) => ({ outline: square(4, 0, 6, 10) as [number, number][], layers: ['F'], noPours: true, ...over });
  const fillWith = (keepOuts: ReturnType<typeof keep>[], layer = 'F') => fillZones({ zones: [zoneOf({ removeIslands: false, layer })], keepOuts, layers: {}, board: noBoard }).get('z')!;

  it('cuts the fill away from a keep-out that forbids pours, with no clearance added', () => {
    const r = fillWith([keep()]);
    expect(r).toHaveLength(2);
    expect(areaMm2(r)).toBeCloseTo(80, 0);
    expect(fillContains(r, 5, 5)).toBe(false);
    expect(fillContains(r, 3.95, 5)).toBe(true);
    expect(fillContains(r, 6.05, 5)).toBe(true);
  });

  it('ignores a keep-out of another layer, or one that does not forbid pours', () => {
    expect(areaMm2(fillWith([keep({ layers: ['B'] })]))).toBeCloseTo(100, 0);
    expect(areaMm2(fillWith([keep({ noPours: false })]))).toBeCloseTo(100, 0);
  });
});

// docs/mercator_pcb_quality_PRD.md Q-D14: a hole without copper, and the board's cut-outs, are in the way of every pour.
describe('holes and cut-outs', () => {
  const square: [number, number][] = [[0, 0], [20, 0], [20, 20], [0, 20]];
  const zone = (net: number) => ({ id: 'z', net, layer: 'F', outline: square, priority: 0, clearance: 0.2, minWidth: 0.2, connection: 'solid' as const, spokeWidth: 0.3, thermalGap: 0.3, removeIslands: false });
  const pad = { net: 1, x: 5, y: 5, shape: 'circle' as const, w: 2, h: 2 };

  it('keeps clear of a hole without copper, at the distance asked', () => {
    const holes = [{ x: 10, y: 10, diameter: 2, gap: 0.5 }];
    const fill = fillZones({ zones: [zone(1)], layers: { F: { pads: [pad], vias: [], tracks: [], holes } }, board: { outline: square, edgeClearance: 0 } }).get('z')!;
    expect(fillContains(fill, 10, 10)).toBe(false);
    expect(fillContains(fill, 11.45, 10)).toBe(false);
    expect(fillContains(fill, 11.6, 10)).toBe(true);
  });

  it('is not poured over a cut-out, nor up to its edge', () => {
    const cutOuts: [number, number][][] = [[[8, 8], [12, 8], [12, 12], [8, 12]]];
    const fill = fillZones({ zones: [zone(1)], layers: { F: { pads: [pad], vias: [], tracks: [] } }, board: { outline: square, cutOuts, edgeClearance: 0.3 } }).get('z')!;
    expect(fillContains(fill, 10, 10)).toBe(false);
    expect(fillContains(fill, 12.25, 10)).toBe(false);
    expect(fillContains(fill, 12.4, 10)).toBe(true);
  });
});
