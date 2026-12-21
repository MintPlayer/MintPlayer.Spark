import { PcbPadKind, PcbPadShape } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import type { BoardPadItem } from './pcb-board-items';
import { fabPadOf } from './pcb-fab-board';

// A pad of the board's reader as the fab files take it (docs/mercator_pcb_PRD.md §5.7 F3): its shape as a fab flashes it, and the
// mask and paste openings a pad's kind has.

const pad = (members: Partial<BoardPadItem>): BoardPadItem =>
  ({
    designator: 'R1',
    number: '1',
    net: 1,
    x: 10,
    y: 20,
    w: 1,
    h: 0.5,
    rotation: 0,
    round: false,
    oval: false,
    polygon: [],
    layers: 1,
    drill: 0,
    plated: false,
    kind: PcbPadKind.Smd,
    shape: PcbPadShape.Rect,
    cornerRatio: 0.25,
    maskExpansion: 0.05,
    pasteExpansion: -0.02,
    pinInPaste: false,
    ...members,
  }) as BoardPadItem;

const names = (net: number): string => (net === 1 ? 'GND' : '');

describe('a pad in the fab files', () => {
  it('is a rect, a circle or an oval as the reader has it, with its net’s name', () => {
    expect(fabPadOf(pad({}), names)).toMatchObject({ shape: 'rect', net: 'GND', w: 1, h: 0.5, x: 10, y: 20 });
    expect(fabPadOf(pad({ round: true, shape: PcbPadShape.Round }), names).shape).toBe('circle');
    expect(fabPadOf(pad({ oval: true, shape: PcbPadShape.Oblong }), names).shape).toBe('oval');
  });

  it('flashes a round rectangle as a polygon with rounded corners inside its size, placed and turned', () => {
    const flashed = fabPadOf(pad({ shape: PcbPadShape.RoundRect, rotation: 90 }), names);
    expect(flashed.shape).toBe('polygon');
    const xs = flashed.polygon.filter((_, i) => i % 2 === 0);
    const ys = flashed.polygon.filter((_, i) => i % 2 === 1);
    // Turned a quarter: 0.5 wide along x, 1 along y, round the pad's centre.
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(0.5, 6);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(1, 6);
    expect((Math.max(...xs) + Math.min(...xs)) / 2).toBeCloseTo(10, 6);
    expect(flashed.polygon.length).toBe(4 * 7 * 2);
  });

  it('flashes an octagon as eight corners', () => {
    expect(fabPadOf(pad({ shape: PcbPadShape.Octagon, w: 2, h: 2 }), names).polygon).toHaveLength(16);
  });

  it('has paste only on a surface pad, or a plated hole that goes through reflow', () => {
    expect(fabPadOf(pad({}), names).pasteExpansion).toBe(-0.02);
    const hole = { kind: PcbPadKind.ThroughHole, layers: 3, drill: 0.8, plated: true, shape: PcbPadShape.Round, round: true };
    expect(fabPadOf(pad(hole), names).pasteExpansion).toBeNull();
    expect(fabPadOf(pad({ ...hole, pinInPaste: true }), names).pasteExpansion).toBe(-0.02);
  });

  it('opens no mask and no paste for a hole without copper', () => {
    const npth = fabPadOf(pad({ kind: PcbPadKind.Hole, layers: 0, drill: 3.2, round: true }), names);
    expect([npth.maskExpansion, npth.pasteExpansion]).toEqual([null, null]);
  });
});
