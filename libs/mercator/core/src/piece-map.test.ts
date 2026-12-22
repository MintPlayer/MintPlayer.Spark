import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Vec2 } from './geometry';
import { loadBd72Grid } from './bd72-grid';
import { applyPieceMap, PieceLattice, pieceMap } from './piece-map';
import { BD72_GRID_FILE, bd72GridLoaded, transformPoint } from './transforms';

/**
 * D41's map of a piece (docs/mercator_field_scans_PRD.md, S22): a member in another system is drawn piece by piece, each through the affine map
 * that fits the exact conversion over it. Lambert 72 to Lambert 2008, the two systems Mercator knows, at made-up places in Belgium.
 */
/** NGI's grid, read once: every test that needs it asks, for it may run alone. */
async function readGrid(): Promise<void> {
  if (bd72GridLoaded()) return;
  const bytes = readFileSync(fileURLToPath(new URL(`../grids/${BD72_GRID_FILE}`, import.meta.url)));
  await loadBd72Grid(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
}

describe('pieceMap (D41)', () => {
  const L72 = 'EPSG:31370';
  const L08 = 'EPSG:3812';
  /** The farthest the map puts a point of a dense lattice over the box from its exact conversion, in metres. */
  const off = (box: readonly [number, number, number, number]): number => {
    const map = pieceMap(L72, L08, box)!;
    const [left, bottom, right, top] = box;
    let worst = 0;
    for (let i = 0; i <= 20; i++)
      for (let j = 0; j <= 20; j++) {
        const p: Vec2 = [left + ((right - left) * i) / 20, bottom + ((top - bottom) * j) / 20];
        const [x, y] = applyPieceMap(map, p);
        const exact = transformPoint(L72, L08, p).point;
        worst = Math.max(worst, Math.hypot(x - exact[0], y - exact[1]));
      }
    return worst;
  };
  const square = ([x, y]: Vec2, size: number): [number, number, number, number] => [x - size / 2, y - size / 2, x + size / 2, y + size / 2];

  it('leaves a piece in the same system as it is', () => {
    const map = pieceMap(L72, L72, [150000, 170000, 150100, 170050])!;
    expect(map).toEqual({ from: [150050, 170025], to: [150050, 170025], linear: [1, 0, 0, 1], worst: 0, approximate: false });
  });

  it('says that it is approximate until NGI\'s grid is read', () => {
    expect(pieceMap(L72, L08, square([150000, 170000], 100))!.approximate).toBe(true);
    expect(new PieceLattice(L72, L08).approximate).toBe(true);
    expect(new PieceLattice(L72, L72).approximate).toBe(false);
  });

  it('is within 0.35 mm of the exact conversion over a piece of 100 m, and says how far it is', async () => {
    await readGrid();
    for (const place of [[150000, 170000], [50000, 200000], [250000, 100000]] as Vec2[]) {
      const box = square(place, 100);
      const map = pieceMap(L72, L08, box)!;
      expect(map.approximate).toBe(false);
      // S22 found 0.28 mm at four other places.
      expect(off(box)).toBeLessThan(0.00035);
      expect(map.worst).toBeLessThanOrEqual(off(box) + 1e-9);
      // Lambert 2008 is turned and scaled against Lambert 72 (S22: 25", 12 ppm): no shift alone.
      expect(Math.abs(map.linear[1])).toBeGreaterThan(1e-5);
    }
  });

  it("doesn't fit a large member as one piece", async () => {
    await readGrid();
    const [small, large] = [off(square([150000, 170000], 100)), off(square([150000, 170000], 2000))];
    expect(large).toBeGreaterThan(10 * small);
  });

  it('gives a point or a line a map too, and none where the projection has no answer', () => {
    const point = pieceMap(L72, L08, [150000, 170000, 150000, 170000])!;
    expect(point.from).toEqual([150000, 170000]);
    expect(Number.isFinite(point.linear[0])).toBe(true);
    expect(pieceMap(L72, L08, [NaN, NaN, NaN, NaN])).toBeNull();
  });
});

describe('PieceLattice (D41)', () => {
  const L72 = 'EPSG:31370';
  const L08 = 'EPSG:3812';

  it('puts every point of a member within a tenth of a millimetre of its exact conversion, in the member\'s own unit', async () => {
    await readGrid();
    // A drawing in millimetres, 3 km across, at a made-up place.
    const lattice = new PieceLattice(L72, L08, 0.001);
    expect(lattice.approximate).toBe(false);
    let worst = 0;
    for (let k = 0; k < 2000; k++) {
      // Evenly spread, and the same every run.
      const [x, y] = [148_500 + ((k * 7919) % 3000) + (k % 7) / 7, 168_500 + ((k * 104_729) % 3000) + (k % 11) / 11];
      const exact = transformPoint(L72, L08, [x, y]).point;
      const [mx, my] = lattice.point(x * 1000, y * 1000);
      worst = Math.max(worst, Math.hypot(mx / 1000 - exact[0], my / 1000 - exact[1]));
    }
    expect(worst).toBeLessThan(0.0001);
  });

  it('converts a block of points as it converts each, counted from where their origin goes, and leaves their heights', async () => {
    await readGrid();
    const lattice = new PieceLattice(L72, L08);
    const origin: Vec2 = [150_000, 170_000];
    // Across several pieces, and one with no answer, which keeps its numbers.
    const positions = new Float32Array([0, 0, 12.5, 30, -40, 3, 260.25, 175.5, -2, NaN, 0, 7]);
    const converted = lattice.points(origin, positions);
    expect(converted.origin).toEqual(lattice.point(...origin));
    for (let i = 0; i < 9; i += 3) {
      const [x, y] = lattice.point(origin[0] + positions[i], origin[1] + positions[i + 1]);
      expect(converted.positions[i]).toBeCloseTo(x - converted.origin[0], 2);
      expect(converted.positions[i + 1]).toBeCloseTo(y - converted.origin[1], 2);
      expect(converted.positions[i + 2]).toBe(positions[i + 2]);
    }
    expect(Number.isNaN(converted.positions[9])).toBe(true);
    expect(converted.positions[11]).toBe(7);
    // Lambert 2008 is about 500 km east and north of Lambert 72.
    expect(converted.origin[0] - origin[0]).toBeGreaterThan(400_000);
  });
});
