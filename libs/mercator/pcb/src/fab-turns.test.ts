import { describe, expect, it } from 'vitest';
import type { FabPad } from './fab-board';
import { drawnPads, fabTurn, partMiddle } from './fab-turns';

// The turns a fab's pick-and-place file adds (docs/mercator_pcb_quality_PRD.md §4.7 Q-D34). The footprints have their pins where KiCad draws them, and
// JLCPCB's numbers are the ones with which its placement viewer showed the part on its pads, pin 1 on pin 1 (§6.1 SP9, 2026-12-19).

type Pad = Pick<FabPad, 'number' | 'x' | 'y' | 'w' | 'h' | 'rotation' | 'polygon'>;

const pad = (number: number | string, x: number, y: number, w = 1, h = 0.6, over: Partial<Pad> = {}): Pad => ({ number: String(number), x, y, w, h, rotation: 0, polygon: [], ...over });
/** Pins under each other from the first down, or up. */
const column = (from: number, count: number, x: number, pitch: number, down: boolean): Pad[] => Array.from({ length: count }, (_, i) => pad(from + i, x, (down ? 1 : -1) * ((count - 1) / 2 - i) * pitch));
const row = (from: number, count: number, y: number, pitch: number, right: boolean): Pad[] => Array.from({ length: count }, (_, i) => pad(from + i, (right ? -1 : 1) * ((count - 1) / 2 - i) * pitch, y, 0.3, 1));
const dual = (pins: number, pitch: number, x: number): Pad[] => [...column(1, pins / 2, -x, pitch, true), ...column(pins / 2 + 1, pins / 2, x, pitch, false)];

const SOT23 = [pad(1, -0.94, 0.95), pad(2, -0.94, -0.95), pad(3, 0.94, 0)];
const SOT223 = [...column(1, 3, -3.15, 2.3, true), pad(4, 3.15, 0, 2, 3.8)];
const TO252 = [pad(1, -5.04, 2.28, 2.2, 1.2), pad(2, 1.26, 0, 6.4, 5.8), pad(3, -5.04, -2.28, 2.2, 1.2)];
const LQFP48 = [...column(1, 12, -4.16, 0.5, true), ...row(13, 12, -4.16, 0.5, true), ...column(25, 12, 4.16, 0.5, false), ...row(37, 12, 4.16, 0.5, false)];
const CRYSTAL = [pad(1, -1.1, -0.85), pad(2, 1.1, -0.85), pad(3, 1.1, 0.85), pad(4, -1.1, 0.85)];
const HEADER = [1, 2, 3, 4].map((n) => pad(n, 0, -(n - 1) * 2.54, 1.7, 1.7));
const HEADER2X5 = Array.from({ length: 10 }, (_, i) => pad(i + 1, (i % 2) * 2.54, -(i >> 1) * 2.54, 1.7, 1.7));
// KiCad's SOT-89 has three pads in a row: the middle one is a lead and the tab behind it.
const SOT89 = [pad(1, -1.95, 1.5, 1.3, 0.9), pad(2, -1.86, 0, 1.5, 0.9, { polygon: [-2.6, -0.45, -1.1, -0.87, 2, -0.87, 2, 0.87, -1.1, 0.87, -2.6, 0.45] }), pad(3, -1.95, -1.5, 1.3, 0.9)];

const packages: readonly (readonly [name: string, pads: Pad[], jlcpcb: number, eurocircuits: number])[] = [
  ['0603', [pad(1, -0.79, 0), pad(2, 0.79, 0)], 0, 0],
  ['0603 with pin 1 at the right', [pad(1, 0.79, 0), pad(2, -0.79, 0)], 180, 180],
  ['0603 standing up', [pad(1, 0, 0.79), pad(2, 0, -0.79)], 270, 270],
  ['SOT-23', SOT23, 180, 270],
  ['SOT-89, the tab a pad of its own', [...column(1, 3, -1.95, 1.5, true), pad(4, 1.3, 0, 2.6, 1.8)], 180, 270],
  ['SOT-89, the tab part of pin 2', SOT89, 180, 270],
  ['SOT-223', SOT223, 180, 270],
  ['TO-252', TO252, 0, 270],
  ['TO-263 with five leads', [...column(1, 5, -7.3, 1.7, true), pad(6, 3, 0, 9.4, 10.8)], 180, 270],
  ['SOT-23-5', [...column(1, 3, -1.14, 0.95, true), pad(4, 1.14, -0.95), pad(5, 1.14, 0.95)], 270, 270],
  ['SOT-23-6', dual(6, 0.95, 1.14), 270, 270],
  ['SOIC-8', dual(8, 1.27, 2.48), 270, 270],
  ['TSSOP-20', dual(20, 0.65, 2.86), 270, 270],
  ['LQFP-48', LQFP48, 270, 270],
  ['QFN with a pad below', [...dual(8, 0.65, 1.5), pad(9, 0, 0, 1.6, 2.4)], 270, 270],
  ['a crystal of four pads', CRYSTAL, 0, 0],
  ['a header', HEADER, 270, 270],
  ['TO-220', [1, 2, 3].map((n) => pad(n, (n - 1) * 2.54, 0)), 0, 0],
  ['a header of two rows', HEADER2X5, 270, 270],
];

describe('the turn of a fab\'s own parts', () => {
  it.each(packages)('%s', (_, pads, jlcpcb, eurocircuits) => {
    const drawn = drawnPads({ x: 0, y: 0, rotation: 0, side: 0 }, pads);
    expect([fabTurn('jlcpcb', drawn), fabTurn('eurocircuits', drawn)]).toEqual([jlcpcb, eurocircuits]);
    // Their people look at the silkscreen, or at the board itself.
    expect([fabTurn('pcbway', drawn), fabTurn('aisler', drawn), fabTurn('generic', drawn)]).toEqual([null, null, null]);
  });

  it.each([
    ['one pad', [pad(1, 0, 0)]],
    ['pads without a number', [pad('', -1, 0), pad('', 1, 0)]],
    ['pads with letters', [pad('A', -1, 0), pad('K', 1, 0)]],
    ['pin 1 in the middle of a side', [pad(1, 0, 2), ...column(2, 3, -2, 1, true), ...row(5, 3, -2, 1, true), ...column(8, 3, 2, 1, false)]],
    ['pin 1 in the middle of a row', [pad(2, -2, 0), pad(1, 0, 0), pad(3, 2, 0)]],
    ['a TO-92, its middle pin across from the others', [pad(1, -1.27, 0), pad(2, 0, 1.27), pad(3, 1.27, 0)]],
    ['pins that count the other way round', dual(8, 1.27, 2.48).map((each) => ({ ...each, x: -each.x }))],
  ])('is not known for %s', (_, pads) => {
    expect(fabTurn('jlcpcb', drawnPads({ x: 0, y: 0, rotation: 0, side: 0 }, pads))).toBeNull();
  });
});

describe('a part on the board', () => {
  const turned = (x: number, y: number, degrees: number): [number, number] => {
    const a = (degrees * Math.PI) / 180;
    return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
  };
  /** The pads of a part as the board has them. */
  const placed = (pads: readonly Pad[], at: { x: number; y: number; rotation: number; side: number }): Pad[] => {
    const put = (x: number, y: number): [number, number] => {
      const [dx, dy] = turned(at.side === 1 ? -x : x, y, at.rotation);
      return [at.x + dx, at.y + dy];
    };
    return pads.map((each) => {
      const [x, y] = put(each.x, each.y);
      return { ...each, x, y, rotation: at.rotation, polygon: each.polygon.flatMap((v, i, all) => (i % 2 === 0 ? put(v, all[i + 1]) : [])) };
    });
  };

  it.each([0, 90, 180, 270, 45].flatMap((rotation) => [0, 1].map((side) => [rotation, side] as const)))('has its footprint\'s own turn, turned %i° on side %i', (rotation, side) => {
    const at = { x: 12.5, y: -3, rotation, side };
    for (const [name, pads, jlcpcb] of packages) expect(fabTurn('jlcpcb', drawnPads(at, placed(pads, at))), name).toBe(jlcpcb);
  });

  it.each([
    // Where the fab's machine holds it is the middle of the pads' middles, wherever its footprint has its origin.
    ['a header with its origin at pin 1', HEADER, [0, -3.81]],
    ['a package with a big tab', TO252, [-1.89, 0]],
    ['a SOT-23', SOT23, [0, 0]],
    // Three leads in a row, and the middle of the copper across them: the tab is one of the leads.
    ['a SOT-89 whose tab is part of its middle lead', SOT89, [-0.3, 0]],
  ] as const)('is held at the middle of its pads: %s', (_, pads, [mx, my]) => {
    for (const rotation of [0, 90, 180, 30]) {
      for (const side of [0, 1]) {
        const at = { x: 5, y: 7, rotation, side };
        const [dx, dy] = turned(side === 1 ? -mx : mx, my, rotation);
        const [x, y] = partMiddle(at, placed(pads, at));
        expect(x).toBeCloseTo(5 + dx, 6);
        expect(y).toBeCloseTo(7 + dy, 6);
      }
    }
  });

  it('is held at its origin when it has no pads', () => {
    expect(partMiddle({ x: 3, y: 4, rotation: 90, side: 0 }, [])).toEqual([3, 4]);
  });
});
