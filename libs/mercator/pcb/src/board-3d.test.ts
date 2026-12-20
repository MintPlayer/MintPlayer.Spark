import { describe, expect, it } from 'vitest';
import { flatPolygon } from '@mintplayer/mercator-view3d';
import { makePath } from 'clipper2-ts';
import { board3d, coveredCopperColor, holeFreePieces, LIT_COPPER, litCopper, MASK_ALPHA, MASK_ALPHA_OVER_COPPER, maskedLooks, MASK_COLORS, SILK_COLORS, SCALE, type PourPolygon, type Board3DOptions, type FabBoard, type FabPad, type Item3D, type Part3D } from './index';

// The board's 3D description (docs/mercator_pcb_PRD.md §5.10 T3), from small boards made by hand.

const rect = (x0: number, y0: number, x1: number, y1: number) => [x0, y0, x1, y0, x1, y1, x0, y1];

function pad(over: Partial<FabPad>): FabPad {
  const x = over.x ?? 0;
  const y = over.y ?? 0;
  const w = over.w ?? 1;
  const h = over.h ?? 1;
  return {
    designator: '',
    number: '',
    net: '',
    x,
    y,
    shape: 'rect',
    w,
    h,
    rotation: 0,
    polygon: rect(x - w / 2, y - h / 2, x + w / 2, y + h / 2),
    layers: 1,
    drill: 0,
    plated: false,
    maskExpansion: 0.05,
    pasteExpansion: null,
    ...over,
  };
}

function boardOf(over: Partial<FabBoard> = {}): FabBoard {
  return {
    name: 't',
    copperCount: 2,
    thickness: 1.6,
    outerCopperOz: 1,
    innerCopperOz: 0.5,
    finish: 'enig',
    clearance: 0.2,
    trackWidth: 0.2,
    outlines: [rect(0, 0, 20, 10)],
    pads: [],
    tracks: [],
    vias: [],
    regions: [],
    strokes: [],
    fills: [],
    parts: [],
    ...over,
  };
}

const options = (over: Partial<Board3DOptions> = {}): Board3DOptions => ({ thickness: 1.6, maskColor: 'green', silkColor: 'white', parts: [], ...over });

const flats = (items: readonly Item3D[], layer: string, side: number) => items.filter((i) => i.kind === 'flat' && i.layer === layer && i.side === side) as Extract<Item3D, { kind: 'flat' }>[];
const areaOf = (ring: readonly number[]) => {
  let s = 0;
  for (let i = 0; i < ring.length; i += 2) s += ring[i] * ring[(i + 3) % ring.length] - ring[(i + 2) % ring.length] * ring[i + 1];
  return Math.abs(s / 2);
};
const total = (item: { pieces: readonly (readonly (readonly number[])[])[] }) => item.pieces.reduce((t, p) => t + areaOf(p[0]) - p.slice(1).reduce((h, r) => h + areaOf(r), 0), 0);

/** Column-major 4x4 on a point. */
const apply = (m: readonly number[], x: number, y: number, z: number) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
const near = (got: number[], want: number[]) => got.forEach((v, i) => expect(v).toBeCloseTo(want[i], 6));

const part = (over: Partial<Part3D>): Part3D => ({ designator: 'U1', placement: [1, 0, 0, 1, 0, 0], side: 0, outline: rect(-1, -1, 1, 1), height: 2, model: null, ...over });

describe('board3d', () => {
  it('cuts the cut-outs and the drills out of the board slab', () => {
    const board = boardOf({
      outlines: [rect(0, 0, 20, 10), rect(12, 2, 16, 6)],
      pads: [pad({ designator: 'J1', x: 4, y: 5, shape: 'circle', w: 2, h: 2, drill: 1, plated: true, layers: 3 })],
    });
    const out = board3d(board, options());
    const slab = out.items.find((i) => i.kind === 'slab' && i.layer === 'board') as Extract<Item3D, { kind: 'slab' }>;
    expect(slab.z0).toBe(0);
    expect(slab.z1).toBe(1.6);
    // One piece: the cut-out is a notch-free hole, and so is the drill.
    expect(slab.pieces).toHaveLength(1);
    expect(slab.pieces[0]).toHaveLength(3);
    expect(total(slab)).toBeCloseTo(200 - 16 - Math.PI * 0.25, 1);
    expect(out.min).toEqual([0, 0, 0]);
    expect(out.max).toEqual([20, 10, 1.6]);
  });

  it('makes a barrel per plated drill and none for an unplated one', () => {
    const board = boardOf({
      pads: [
        pad({ designator: 'J1', x: 4, y: 5, shape: 'circle', w: 2, h: 2, drill: 1, plated: true, layers: 3 }),
        pad({ x: 10, y: 5, shape: 'circle', w: 3, h: 3, drill: 3, plated: false, layers: 0 }),
      ],
    });
    const tubes = board3d(board, options()).items.filter((i) => i.kind === 'tube');
    expect(tubes).toHaveLength(1);
    const t = tubes[0] as Extract<Item3D, { kind: 'tube' }>;
    expect([t.x, t.y, t.outer, t.z0, t.z1]).toEqual([4, 5, 0.5, 0, 1.6]);
    expect(t.inner).toBeLessThan(0.5);
    expect(t.color[0]).toBeGreaterThan(t.color[2]); // gold, the board's finish
  });

  it('exposes a pad and covers a track, top and bottom', () => {
    const board = boardOf({
      pads: [pad({ x: 5, y: 5, layers: 1 }), pad({ x: 15, y: 5, layers: 2 })],
      tracks: [
        { net: '', layer: 0, width: 0.4, points: [8, 2, 12, 2] },
        { net: '', layer: 1, width: 0.4, points: [8, 8, 12, 8] },
      ],
    });
    const items = board3d(board, options()).items;
    const [topExposed, topCovered] = [flats(items, 'copper', 0).find((i) => i.z > 1.6 + 0.03)!, flats(items, 'copper', 0).find((i) => i.z < 1.6 + 0.03)!];
    expect(topExposed.z).toBeCloseTo(1.635, 6);
    // Covered copper sits a little higher than it did, so it reads as a ridge under the mask (followups PRD D9, #886).
    expect(topCovered.z).toBeCloseTo(1.624, 6);
    expect(total(topExposed)).toBeCloseTo(1, 2); // the pad itself, inside its opening
    expect(total(topCovered)).toBeCloseTo(4 * 0.4 + Math.PI * 0.04, 1);
    const bottom = flats(items, 'copper', 1);
    expect(bottom.map((i) => i.z).sort()).toEqual([-0.035, -0.024].sort());
    expect(bottom.every((i) => i.z < 0)).toBe(true);
    // The top shows no pad of the bottom (at x 15).
    expect([topExposed].flatMap((i) => i.pieces).every((p) => p[0].every((v, k) => k % 2 === 1 || v < 10))).toBe(true);
  });

  it('gives a covered pad no opening', () => {
    const board = boardOf({ pads: [pad({ x: 5, y: 5, maskExpansion: null })] });
    const items = board3d(board, options()).items;
    expect(flats(items, 'copper', 0).filter((i) => i.z > 1.63)).toHaveLength(0);
    expect(flats(items, 'copper', 0)).toHaveLength(1);
    // The mask is whole: the part over the covered copper (more transparent) and the rest.
    const mask = flats(items, 'mask', 0);
    expect(mask).toHaveLength(2);
    expect(mask[0].color[3]).toBeCloseTo(MASK_ALPHA, 6);
    expect(mask[1].color[3]).toBeCloseTo(MASK_ALPHA_OVER_COPPER, 6);
    expect(total(mask[0]) + total(mask[1])).toBeCloseTo(200, 3);
    expect(total(mask[1])).toBeCloseTo(1, 3);
  });

  it('opens the mask by the pad grown by its expansion, and clips the silk off it', () => {
    const board = boardOf({
      pads: [pad({ x: 5, y: 5, maskExpansion: 0.25 })],
      strokes: [
        { layer: 'silk', side: 0, x0: 3, y0: 5, x1: 8, y1: 5, width: 0.2 },
        { layer: 'fab', side: 0, x0: 3, y0: 8, x1: 8, y1: 8, width: 0.2 },
      ],
    });
    const items = board3d(board, options()).items;
    const mask = flats(items, 'mask', 0)[0];
    expect(mask.z).toBeCloseTo(1.63, 6);
    expect(mask.color[3]).toBeCloseTo(0.9, 6);
    // The opening is the 1 mm pad grown by 0.25 with round corners.
    expect(total(mask)).toBeCloseTo(200 - (1 + 4 * 0.25 + Math.PI * 0.0625), 1);
    const silk = flats(items, 'silk', 0);
    expect(silk).toHaveLength(1);
    expect(silk[0].z).toBeCloseTo(1.645, 6);
    // The stroke is 5 mm long and 0.2 wide; the opening (1.5 mm wide) takes 1.5 mm of it, and the 'fab' stroke is not drawn.
    expect(total(silk[0])).toBeCloseTo(5 * 0.2 + Math.PI * 0.01 - 1.5 * 0.2, 1);
    expect(flats(items, 'silk', 1)).toHaveLength(0);
  });

  it('has no body for a dnp part, and a body from the surface for the others', () => {
    const board = boardOf({
      parts: [
        { designator: 'R1', component: '', value: '', footprint: '', x: 0, y: 0, rotation: 0, side: 0, parameters: {}, dnp: true },
        { designator: 'R2', component: '', value: '', footprint: '', x: 0, y: 0, rotation: 0, side: 0, parameters: {}, dnp: false },
      ],
    });
    const out = board3d(board, options({ parts: [part({ designator: 'R1' }), part({ designator: 'R2', placement: [1, 0, 0, 1, 5, 5] }), part({ designator: 'R3', side: 1, placement: [-1, 0, 0, 1, 10, 5] })] }));
    const bodies = out.items.filter((i) => i.kind === 'body') as Extract<Item3D, { kind: 'body' }>[];
    expect(bodies.map((b) => b.designator)).toEqual(['R2', 'R3']);
    near([bodies[0].z0, bodies[0].z1], [1.65, 3.65]);
    near([bodies[1].z0, bodies[1].z1], [-2.05, -0.05]);
    expect(bodies[0].pieces[0][0]).toEqual([4, 4, 6, 4, 6, 6, 4, 6]);
    expect(out.max[2]).toBeCloseTo(3.65, 6);
    expect(out.min[2]).toBeCloseTo(-2.05, 6);
  });

  it('shrinks the pads bounds by 10 percent for a body without an outline, and leads a through-hole pad', () => {
    const board = boardOf({
      pads: [
        pad({ designator: 'J1', x: 5, y: 4, shape: 'circle', w: 2, h: 2, drill: 1, plated: true, layers: 3, polygon: [] }),
        pad({ designator: 'J1', x: 5, y: 8, shape: 'circle', w: 2, h: 2, drill: 1, plated: true, layers: 3, polygon: [] }),
      ],
    });
    // Circles give no polygon: the bounds come from the size (a quarter turn leaves them as they are).
    const out = board3d(board, options({ parts: [part({ designator: 'J1', outline: [], placement: [1, 0, 0, 1, 5, 6], height: 4 })] }));
    const body = out.items.find((i) => i.kind === 'body') as Extract<Item3D, { kind: 'body' }>;
    const ring = body.pieces[0][0];
    // Pads span x 4..6 and y 3..9: shrunk by 10 % about the middle.
    expect(Math.min(...ring.filter((_, k) => k % 2 === 0))).toBeCloseTo(4.1, 6);
    expect(Math.max(...ring.filter((_, k) => k % 2 === 1))).toBeCloseTo(8.7, 6);
    const leads = out.items.filter((i) => i.kind === 'tube' && i.layer === 'parts') as Extract<Item3D, { kind: 'tube' }>[];
    expect(leads).toHaveLength(2);
    expect(leads[0].outer).toBeCloseTo(0.35, 6);
    expect(leads[0].z0).toBe(-1.5);
    expect(leads[0].z1).toBeGreaterThan(1.65);
  });

  it('hangs a part on the bottom under the board, its leads through its holes and out at the top', () => {
    const lead = (x: number) => pad({ designator: 'J1', x, y: 4, shape: 'circle', w: 2, h: 2, drill: 1, plated: true, layers: 3, polygon: [] });
    // Its body is to the right of its place as drawn, and so to the left of it once it is turned over.
    const out = board3d(boardOf({ pads: [lead(5), lead(3)] }), options({ parts: [part({ designator: 'J1', side: 1, outline: rect(-1, -1, 3, 1), placement: [-1, 0, 0, 1, 5, 4], height: 4 })] }));
    const body = out.items.find((i) => i.kind === 'body') as Extract<Item3D, { kind: 'body' }>;
    const xs = body.pieces[0][0].filter((_, k) => k % 2 === 0);
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([2, 6]);
    expect(Math.max(body.z0, body.z1)).toBeLessThanOrEqual(0);
    expect(Math.min(body.z0, body.z1)).toBeLessThan(-3.9);
    const leads = out.items.filter((i) => i.kind === 'tube' && i.layer === 'parts') as Extract<Item3D, { kind: 'tube' }>[];
    expect(leads.map(({ x, y }) => [x, y])).toEqual([[5, 4], [3, 4]]);
    for (const { z0, z1 } of leads) {
      expect(z0).toBeLessThan(-1);
      expect(z1).toBeCloseTo(1.6 + 1.5, 6);
    }
  });

  it('places a rotated top model on the surface', () => {
    const c = Math.cos(Math.PI / 2);
    const s = Math.sin(Math.PI / 2);
    const model = { key: 'k', offset: [1, 0, 0.5] as [number, number, number], rotation: [0, 0, 90] as [number, number, number], scale: 2 };
    const out = board3d(boardOf(), options({ parts: [part({ designator: 'C1', placement: [c, s, -s, c, 10, 5], model })] }));
    const m = out.items.find((i) => i.kind === 'model') as Extract<Item3D, { kind: 'model' }>;
    expect(m.key).toBe('k');
    expect(m.matrix).toHaveLength(16);
    // Model point (1, 0, 0): scaled 2, turned 90 degrees to (0, 2), offset by 1 along x, then the part (turned 90 degrees) to (-2 ... ).
    // model (1,0,0) -> S (2,0,0) -> Rz (0,2,0) -> offset (1,2,0.5) -> placement (a=0,b=1,c=-1,d=0): (-2, 1) + (10, 5).
    near(apply(m.matrix, 1, 0, 0), [8, 6, 1.6 + 0.5]);
    // model (0,0,1) -> scaled (0,0,2) -> offset (1,0,2.5) -> placement: x' = a = 0, y' = b = 1.
    near(apply(m.matrix, 0, 0, 1), [10, 6, 1.6 + 2.5]);
  });

  it('keeps a modelled part its box, named by the model, as the stand-in while the model is not read, without leads', () => {
    const model = { key: 'k', offset: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], scale: 1 };
    const board = boardOf({ pads: [pad({ designator: 'C1', x: 10, y: 5, shape: 'circle', w: 2, h: 2, drill: 1, plated: true, layers: 3 })] });
    const out = board3d(board, options({ parts: [part({ designator: 'C1', placement: [1, 0, 0, 1, 10, 5], model })] }));
    const body = out.items.find((i) => i.kind === 'body') as Extract<Item3D, { kind: 'body' }>;
    expect(body.designator).toBe('C1');
    expect(body.model).toBe('k');
    expect(out.items.some((i) => i.kind === 'model' && i.key === 'k')).toBe(true);
    expect(out.items.some((i) => i.kind === 'tube' && i.layer === 'parts')).toBe(false);
  });

  it('hangs a mirrored bottom model below the board, turned and not mirrored', () => {
    const model = { key: 'k', offset: [0, 0, 1] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], scale: 1 };
    const out = board3d(boardOf(), options({ parts: [part({ designator: 'C1', side: 1, placement: [-1, 0, 0, 1, 10, 5], model })] }));
    const m = (out.items.find((i) => i.kind === 'model') as Extract<Item3D, { kind: 'model' }>).matrix;
    near(apply(m, 0, 0, 0), [10, 5, 1 * -1]); // the model's 1 mm up is 1 mm below the bottom
    near(apply(m, 0, 0, 1), [10, 5, -2]);
    near(apply(m, 1, 0, 0), [9, 5, -1]);
    near(apply(m, 0, 1, 0), [10, 6, -1]);
    // The rotation part has a positive determinant: a turned part, not a mirrored one.
    const det =
      m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);
    expect(det).toBeGreaterThan(0);
  });

  it('colours the finish and the mask', () => {
    const copperColor = (finish: string) => (flats(board3d(boardOf({ finish, pads: [pad({ x: 5, y: 5 })] }), options()).items, 'copper', 0).find((i) => i.z > 1.63)!).color;
    expect(copperColor('enig')[0]).toBeGreaterThan(copperColor('enig')[2] + 0.4); // gold
    expect(copperColor('hasl')).toEqual(copperColor('immersionTin'));
    expect(copperColor('hasl')).toEqual(copperColor('haslLeadFree'));
    expect(copperColor('osp')).not.toEqual(copperColor('hasl'));
    expect(copperColor('osp')[0]).toBeGreaterThan(copperColor('osp')[2]);
    for (const name of MASK_COLORS) {
      const mask = flats(board3d(boardOf(), options({ maskColor: name })).items, 'mask', 0)[0];
      expect(mask.color[3]).toBeCloseTo(0.9, 6);
    }
    const green = flats(board3d(boardOf(), options({ maskColor: 'green' })).items, 'mask', 0)[0].color;
    const red = flats(board3d(boardOf(), options({ maskColor: 'red' })).items, 'mask', 0)[0].color;
    expect(green[1]).toBeGreaterThan(green[0]);
    expect(red[0]).toBeGreaterThan(red[1]);
    expect(MASK_COLORS).toContain('matteBlack');
    expect(SILK_COLORS).toEqual(['white', 'black', 'yellow']);
  });

  it('reads #rrggbb for the mask and the silk', () => {
    const board = boardOf({ strokes: [{ layer: 'silk', side: 0, x0: 3, y0: 5, x1: 8, y1: 5, width: 0.2 }] });
    const items = board3d(board, options({ maskColor: '#ff8000', silkColor: '#0000ff' })).items;
    const mask = flats(items, 'mask', 0)[0].color;
    expect([mask[0], mask[1], mask[2]].map((v) => Math.round(v * 255))).toEqual([255, 128, 0]);
    expect(flats(items, 'silk', 0)[0].color).toEqual([0, 0, 1, 1]);
  });

  // Followups PRD D8 (#885): a full-board pour with a grid of clearance holes reaches the mesh whole.
  it('keeps a full-board pour with many clearance holes, down to its triangles', () => {
    const circleHole = (cx: number, cy: number, r: number) => {
      const flat: number[] = [];
      for (let i = 0; i < 24; i++) flat.push(Math.round((cx + Math.cos((i / 24) * Math.PI * 2) * r) * SCALE), Math.round((cy + Math.sin((i / 24) * Math.PI * 2) * r) * SCALE));
      return makePath(flat);
    };
    const holes: ReturnType<typeof makePath>[] = [];
    // 13 x 10 = 130 holes of 0.8 mm radius on a 3.5 mm grid.
    for (let i = 0; i < 13; i++) for (let j = 0; j < 10; j++) holes.push(circleHole(4 + i * 3.5, 4.5 + j * 3.5, 0.8));
    const polygon: PourPolygon = { outer: makePath([1, 1, 49, 1, 49, 39, 1, 39].map((v) => v * SCALE)), holes };
    const circleArea = (24 / 2) * 0.8 * 0.8 * Math.sin((2 * Math.PI) / 24);
    const expected = 48 * 38 - holes.length * circleArea;

    const pieces = holeFreePieces([polygon]);
    expect(pieces.length).toBeGreaterThan(holes.length / 10);
    const board = boardOf({ outlines: [rect(0, 0, 50, 40)], regions: pieces.map((points) => ({ net: 'GND', layer: 0, points })) });
    const covered = flats(board3d(board, options()).items, 'copper', 0);
    expect(covered).toHaveLength(1);
    // The pieces that reach the builders: their area is the pour's, and the holes are holes.
    expect(total(covered[0])).toBeCloseTo(expected, 0);
    expect(covered[0].pieces.reduce((n, p) => n + p.length - 1, 0)).toBeGreaterThanOrEqual(holes.length);

    // The triangles that reach the mesh: none of a piece is dropped, so their area is the same.
    let triangles = 0;
    let meshArea = 0;
    for (const piece of covered[0].pieces) {
      const mesh = flatPolygon(piece, covered[0].z, true);
      triangles += mesh.indices.length / 3;
      for (let i = 0; i < mesh.indices.length; i += 3) {
        const [a, b, c] = [mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2]];
        meshArea += Math.abs((mesh.positions[b * 3] - mesh.positions[a * 3]) * (mesh.positions[c * 3 + 1] - mesh.positions[a * 3 + 1]) - (mesh.positions[c * 3] - mesh.positions[a * 3]) * (mesh.positions[b * 3 + 1] - mesh.positions[a * 3 + 1])) / 2;
      }
    }
    expect(triangles).toBeGreaterThan(holes.length * 12);
    expect(meshArea).toBeCloseTo(expected, 0);
  });

  it('lights the copper of some nets, over the mask of their own side (multi-board PRD D45)', () => {
    const board = boardOf({
      pads: [pad({ x: 5, y: 5, net: 'GND' }), pad({ x: 9, y: 5, net: 'VCC' })],
      tracks: [{ net: 'GND', layer: 0, width: 1, points: [5, 5, 15, 5] }, { net: 'VCC', layer: 1, width: 1, points: [2, 8, 18, 8] }],
    });
    expect(litCopper(board, new Set(), 1.6)).toEqual([]);
    const lit = litCopper(board, new Set(['GND']), 1.6);
    expect(lit.length).toBeGreaterThan(0);
    expect(new Set(lit.map(({ layer }) => layer))).toEqual(new Set(['copper']));
    // The track under the mask, and the pad that lies open in it.
    const top = flats(lit, 'copper', 0);
    expect(top.map(({ color }) => color)).toEqual([LIT_COPPER, LIT_COPPER]);
    expect(Math.min(...top.map(({ z }) => z))).toBeGreaterThan(flats(board3d(board, options()).items, 'mask', 0)[0].z);
    expect(flats(lit, 'copper', 1)).toEqual([]);
  });

  it('draws covered copper copper-toned and lets it show under every mask colour', () => {
    for (const name of MASK_COLORS) {
      const look = maskedLooks(name);
      const dist = Math.hypot(look.overCopper[0] - look.plain[0], look.overCopper[1] - look.plain[1], look.overCopper[2] - look.plain[2]);
      expect(dist, name).toBeGreaterThan(0.04);
    }
    const mask = flats(board3d(boardOf({ tracks: [{ net: '', layer: 0, width: 1, points: [2, 5, 18, 5] }] }), options({ maskColor: 'green' })).items, 'mask', 0);
    const copper = flats(board3d(boardOf({ tracks: [{ net: '', layer: 0, width: 1, points: [2, 5, 18, 5] }] }), options({ maskColor: 'green' })).items, 'copper', 0)[0];
    // The copper is a blend of the mask's colour and copper (more red than the green mask), below the mask, and the mask over it is lighter.
    expect(copper.color[0]).toBeGreaterThan(mask[0].color[0] + 0.3);
    expect(copper.color).toEqual(coveredCopperColor(mask[0].color));
    expect(copper.z).toBeLessThan(mask[0].z);
    expect(mask).toHaveLength(2);
    expect(mask[1].color[3]).toBeLessThan(mask[0].color[3]);
  });
});
