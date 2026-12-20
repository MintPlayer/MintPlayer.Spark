import { describe, expect, it } from 'vitest';
import { meshBounds } from './mesh';
import { threeMfFiles, writeStl } from './print';
import { meshDefects, meshVolume, prismSolid, type Prism } from './prisms';

// A solid from blocks that are added and cut (docs/mercator_multi_board_PRD.md D20, S7): it must be closed whatever the blocks are.

const rect = (x0: number, y0: number, x1: number, y1: number): number[] => [x0, y0, x1, y0, x1, y1, x0, y1];
const circle = (x: number, y: number, r: number, steps = 32): number[] =>
  Array.from({ length: steps }, (_, i) => [x + r * Math.cos((2 * Math.PI * i) / steps), y + r * Math.sin((2 * Math.PI * i) / steps)]).flat();
const closed = { open: 0, crowded: 0 };

/** A random sequence that is the same in every run. */
function sequence(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

describe('prismSolid', () => {
  it('makes a box of one block', () => {
    const mesh = prismSolid([{ ring: rect(0, 0, 10, 20), z0: 1, z1: 4 }]);
    expect(mesh.indices.length / 3).toBe(12);
    expect(meshDefects(mesh)).toEqual(closed);
    expect(meshVolume(mesh)).toBeCloseTo(600, 3);
    expect(meshBounds(mesh)).toEqual({ min: [0, 0, 1], max: [10, 20, 4] });
  });

  it('takes a block out of another, and what comes later wins', () => {
    const open: Prism[] = [
      { ring: rect(0, 0, 10, 10), z0: 0, z1: 10 },
      { ring: rect(1, 1, 9, 9), z0: 1, z1: 10, cut: true },
    ];
    expect(meshVolume(prismSolid(open))).toBeCloseTo(1000 - 64 * 9, 2);
    const withPost = prismSolid([...open, { ring: circle(5, 5, 2), z0: 0, z1: 6 }, { ring: circle(5, 5, 1), z0: 2, z1: 6, cut: true }]);
    expect(meshDefects(withPost)).toEqual(closed);
    // A circle of 32 sides has an area a little under that of a round one.
    const area = (r: number): number => 16 * r * r * Math.sin(Math.PI / 16);
    expect(meshVolume(withPost)).toBeCloseTo(1000 - 64 * 9 + area(2) * 5 - area(1) * 4, 2);
  });

  it('is closed where outlines cross at any angle, share an edge, or lie on each other', () => {
    const turned = (ring: number[], angle: number): number[] =>
      ring.map((_, i) => (i % 2 === 0 ? ring[i] * Math.cos(angle) - ring[i + 1] * Math.sin(angle) : ring[i - 1] * Math.sin(angle) + ring[i] * Math.cos(angle)));
    for (const angle of [0, 0.3, 1.1]) {
      const mesh = prismSolid([
        { ring: turned(rect(0, 0, 50, 30), angle), z0: 0, z1: 20 },
        { ring: turned(rect(2, 2, 48, 28), angle), z0: 2, z1: 20, cut: true },
        // Through the wall, up to its top; and one beside it that shares an edge.
        { ring: turned(rect(-1, 10, 3, 20), angle), z0: 8, z1: 20, cut: true },
        { ring: turned(rect(-1, 20, 3, 24), angle), z0: 8, z1: 15, cut: true },
        { ring: turned(rect(0, 0, 50, 30), angle), z0: 0, z1: 1 },
      ]);
      expect(meshDefects(mesh)).toEqual(closed);
    }
  });

  it('never leaves an edge open, whatever is added and cut', () => {
    const next = sequence(7);
    for (let run = 0; run < 60; run++) {
      const prisms = Array.from({ length: 7 }, (_, at): Prism => {
        const [x, y, size] = [next() * 20, next() * 20, 2 + next() * 12];
        const ring = next() < 0.5 ? rect(x, y, x + size, y + size * next() + 1) : circle(x, y, size / 2, 6 + Math.floor(next() * 12));
        const z = Math.floor(next() * 5);
        return { ring, z0: z, z1: z + 1 + Math.floor(next() * 6), cut: at > 0 && next() < 0.4 };
      });
      expect(meshDefects(prismSolid(prisms)).open).toBe(0);
    }
  });

  it('is empty when nothing is left, and leaves out a block that is none', () => {
    expect(prismSolid([]).indices).toHaveLength(0);
    expect(prismSolid([{ ring: rect(0, 0, 1, 1), z0: 0, z1: 1 }, { ring: rect(-1, -1, 2, 2), z0: -1, z1: 2, cut: true }]).indices).toHaveLength(0);
    expect(prismSolid([{ ring: rect(0, 0, 1, 1), z0: 1, z1: 1 }, { ring: [0, 0, 1, 1], z0: 0, z1: 1 }]).indices).toHaveLength(0);
  });
});

describe('meshDefects', () => {
  it('sees a side that is missing', () => {
    const { positions, normals, indices } = prismSolid([{ ring: rect(0, 0, 1, 1), z0: 0, z1: 1 }]);
    expect(meshDefects({ positions, normals, indices: indices.slice(3) }).open).toBe(3);
  });
});

describe('files for a printer', () => {
  const mesh = prismSolid([{ ring: rect(0, 0, 10, 20), z0: 0, z1: 4 }]);

  it('writes a binary STL: each triangle with its normal and corners', () => {
    const bytes = writeStl(mesh);
    const view = new DataView(bytes.buffer);
    expect(bytes).toHaveLength(84 + 50 * 12);
    expect(new TextDecoder().decode(bytes.slice(0, 5))).not.toBe('solid');
    expect(view.getUint32(80, true)).toBe(12);
    for (let t = 0; t < 12; t++) {
      const value = (at: number): number => view.getFloat32(84 + 50 * t + 4 * at, true);
      // The normal points away from the middle of the box.
      const out = [0, 1, 2].reduce((sum, d) => sum + value(d) * (value(3 + d) - [5, 10, 2][d]), 0);
      expect(out).toBeGreaterThan(0);
      expect(Math.hypot(value(0), value(1), value(2))).toBeCloseTo(1, 6);
    }
  });

  it('writes a 3MF in millimetres, with each part once, its corners shared and its name safe', () => {
    const files = threeMfFiles([
      { name: 'Case <A>', mesh },
      { name: 'Lid', mesh, at: [30, 0, 0] },
    ]);
    expect(files.map(({ name }) => name)).toEqual(['[Content_Types].xml', '_rels/.rels', '3D/3dmodel.model']);
    const model = files[2].content;
    expect(model).toContain('unit="millimeter"');
    expect(model).toContain('name="Case &lt;A&gt;"');
    expect(model.match(/<vertex /g)).toHaveLength(16);
    expect(model.match(/<triangle /g)).toHaveLength(24);
    expect(model).toContain('<item objectid="2" transform="1 0 0 0 1 0 0 0 1 30 0 0"/>');
  });
});
