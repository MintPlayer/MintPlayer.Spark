import { CaseFastening } from '@mintplayer/mercator-cad';
import type { FabPad, Item3D } from '@mintplayer/mercator-pcb';
import { meshBounds, meshDefects } from '@mintplayer/mercator-view3d';
import { describe, expect, it } from 'vitest';
import { inRow } from './arrange';
import { boardBody, mountingHoles } from './boards';
import { cableBand, cableEnd } from './cables';
import { fastenerFor, fastenerForHole } from './fasteners';
import { areaOf, circle, distanceTo, hull, offset, roundedBox } from './rings';
import { rect } from './testing';

const color = [0, 0, 0, 1] as const;

describe('outlines', () => {
  it('are moved out with round corners and in with square ones, and are gone when nothing is left', () => {
    expect(areaOf(offset(rect(0, 0, 10, 10), 1)!)).toBeCloseTo(100 + 40 + Math.PI, 0);
    expect(areaOf(offset(rect(0, 0, 10, 10), -1)!)).toBeCloseTo(64, 3);
    expect(offset(rect(0, 0, 10, 10), -6)).toBeNull();
    // Drawn clockwise, it comes out the same.
    expect(areaOf(offset([0, 0, 0, 10, 10, 10, 10, 0], -1)!)).toBeCloseTo(64, 3);
  });

  it('know how far a point is, and the outline round points', () => {
    expect([distanceTo(rect(0, 0, 10, 10), 5, 5), distanceTo(rect(0, 0, 10, 10), 13, 14)]).toEqual([0, 5]);
    expect(areaOf(hull([[0, 0], [4, 0], [2, 1], [4, 4], [0, 4]]))).toBe(16);
    expect(roundedBox([0, 0, 10, 10], 0)).toHaveLength(8);
    expect(areaOf(roundedBox([0, 0, 10, 10], 5, 64))).toBeCloseTo(Math.PI * 25, 1);
  });
});

describe('what holds a screw', () => {
  it('is an insert, or the thread a screw cuts itself', () => {
    expect(fastenerFor(3, CaseFastening.Insert)).toEqual({ screw: 3, hole: 4, depth: 6.7, post: 7.2 });
    expect(fastenerFor(3.2, CaseFastening.Screw)).toEqual({ screw: 3, hole: 2.75, depth: 8, post: 7 });
  });

  it.each([[1.5, undefined], [2.2, 2], [2.7, 2.5], [3.2, 3], [4.3, 4]] as const)('a hole of %d mm takes an M%d', (diameter, screw) => {
    expect(fastenerForHole(diameter, CaseFastening.Insert)?.screw).toBe(screw);
  });
});

describe('a board as a case needs it', () => {
  const pad = (change: Partial<FabPad>): FabPad => ({
    designator: '', number: '1', net: '', x: 0, y: 0, shape: 'circle', w: 1, h: 1, rotation: 0, polygon: [], layers: 1, drill: 0, plated: false, maskExpansion: null, pasteExpansion: null, ...change,
  });

  it('is screwed on at its loose holes and at those of a mounting hole, not at the pegs of a connector', () => {
    const pads = [
      pad({ x: 1, drill: 3.2 }),
      pad({ x: 2, drill: 3.2, designator: 'H1', plated: true }),
      pad({ x: 2, drill: 0.5, designator: 'H1', plated: true }),
      pad({ x: 3, drill: 3.2, designator: 'J1' }),
      pad({ x: 4, drill: 0.9, designator: 'J1', plated: true }),
      pad({ x: 5, drill: 0.8 }),
      pad({ x: 6, drill: 8 }),
    ];
    expect(mountingHoles({ pads }).map(({ x }) => x)).toEqual([1, 2]);
  });

  it('has its parts and their pins, and the connectors that look out over its edge', () => {
    const items: Item3D[] = [
      { kind: 'slab', layer: 'board', pieces: [[[...rect(0, 0, 40, 30)]]], z0: 0, z1: 1.6, color },
      { kind: 'body', layer: 'parts', designator: 'J1', pieces: [[[...rect(1, 10, 8, 14)]]], z0: 1.65, z1: 4, color },
      { kind: 'body', layer: 'parts', designator: 'J1', pieces: [[[...rect(1, 14, 8, 20)]]], z0: 1.65, z1: 5, color },
      { kind: 'tube', layer: 'parts', designator: 'J1', x: 5, y: 12, outer: 0.4, inner: 0, z0: -1.5, z1: 3, color },
      { kind: 'body', layer: 'parts', designator: 'J2', pieces: [[[...rect(20, 10, 25, 15)]]], z0: 1.65, z1: 5, color },
      { kind: 'tube', layer: 'copper', x: 5, y: 12, outer: 0.5, inner: 0.4, z0: 0, z1: 1.6, color },
    ];
    const body = boardBody({ outlines: [rect(0, 0, 40, 30)], pads: [] }, { items, thickness: 1.6 }, new Set(['J2']));
    expect(body.parts).toHaveLength(4);
    expect(body.parts.filter(({ lead }) => lead)).toEqual([{ designator: 'J1', lead: true, ring: rect(4.6, 11.6, 5.4, 12.4), z0: -1.5, z1: 3 }]);
    expect(body.connectors).toEqual([
      { designator: 'J1', box: [1, 10, 8, 20], z0: 1.65, z1: 5, inside: false, faces: [[-1, 0]] },
      { designator: 'J2', box: [20, 10, 25, 15], z0: 1.65, z1: 5, inside: true, faces: [] },
    ]);
  });
});

describe('a cable', () => {
  const same = Float64Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
  const end = (x: number, below = false) => cableEnd(same, { x, y: 0, top: 10, below, along: [0, 1] });

  it('is a closed band between its two plugs, as wide as its conductors', () => {
    const band = cableBand(end(0), end(60), 12.7);
    expect(meshDefects(band)).toEqual({ open: 0, crowded: 0 });
    const { min, max } = meshBounds(band)!;
    expect(max[1] - min[1]).toBeCloseTo(12.7, 3);
    expect(min[0]).toBeCloseTo(0, 0);
    expect(max[0]).toBeCloseTo(60, 0);
    expect(max[2]).toBeGreaterThan(20);
  });

  it('hangs wider when it is longer', () => {
    const top = (length: number): number => meshBounds(cableBand(end(0), end(60), 12.7, length))!.max[2];
    expect(top(200)).toBeGreaterThan(top(100));
    expect(top(10)).toBe(top(0));
  });

  it('leaves a flat connector along the board, and is as thin as its foil', () => {
    const from = cableEnd(same, { x: 0, y: 0, top: 1, below: false, along: [0, 1], out: [1, 0] });
    const to = cableEnd(same, { x: 60, y: 0, top: 1, below: false, along: [0, 1], out: [-1, 0] });
    expect([...from.up]).toEqual([1, 0, 0]);
    const { min, max } = meshBounds(cableBand(from, to, 5, 0, 0.3))!;
    expect(max[2] - min[2]).toBeCloseTo(0.3, 3);
    expect(max[0] - min[0]).toBeCloseTo(60, 3);
  });

  it('turns over when the plugs stand the other way round', () => {
    const other = { ...end(60), along: [0, -1, 0] as [number, number, number] };
    expect(meshDefects(cableBand(end(0), other, 12.7)).open).toBe(0);
  });
});

describe('the enclosures of a project in a row', () => {
  const item = (key: string, at: readonly [number, number] | null = null) => ({ key, box: [5, 5, 105, 55] as const, at });

  it('stand beside each other, those with a cable between them together', () => {
    const moves = inRow([item('a'), item('b'), item('c')], [['c', 'a']]);
    expect([...moves.keys()]).toEqual(['a', 'c', 'b']);
    expect([...moves.values()].map(([x, y]) => [x + 5, y + 30])).toEqual([[0, 0], [130, 0], [260, 0]]);
  });

  it('leave one where the user put it, and stand clear of it', () => {
    const moves = inRow([item('a'), item('b', [40, 70])], []);
    expect(moves.get('b')).toEqual([35, 65]);
    expect(moves.get('a')![0] + 5).toBe(170);
  });
});
