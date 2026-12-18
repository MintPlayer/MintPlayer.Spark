import { describe, expect, it } from 'vitest';
import { netsByTouch, type CopperPiece } from './copper-nets';

// docs/mercator_command_ui_PRD.md D34, D35: copper drawn without a net belongs to the net it touches.

const TOP = 1;
const BOTTOM = 2;
const stroke = (id: number, net: number, points: number[], layers = TOP, width = 0.25): CopperPiece => ({ id, net, layers, points, width });
const area = (id: number, net: number, points: number[], layers = TOP): CopperPiece => ({ id, net, layers, points, width: null });
/** A round pad of 1 mm. */
const pad = (id: number, net: number, x: number, y: number, layers = TOP): CopperPiece => stroke(id, net, [x, y], layers, 1);
const square = (x: number, y: number, size: number): number[] => [x, y, x + size, y, x + size, y + size, x, y + size];

const nets = (...pieces: CopperPiece[]): Record<number, number> => Object.fromEntries(netsByTouch(pieces));

describe('netsByTouch', () => {
  it('gives a line from pad to pad their net', () => {
    expect(nets(pad(1, 7, 0, 0), pad(2, 7, 10, 0), stroke(3, 0, [0, 0, 10, 0]))).toEqual({ 3: 7 });
  });

  it('gives none to a line between two nets, nor to one that touches nothing', () => {
    expect(nets(pad(1, 7, 0, 0), pad(2, 8, 10, 0), stroke(3, 0, [0, 0, 10, 0]))).toEqual({});
    expect(nets(pad(1, 7, 0, 0), stroke(3, 0, [5, 5, 10, 5]))).toEqual({});
  });

  it('goes on through other copper without a net', () => {
    expect(nets(pad(1, 7, 0, 0), stroke(2, 0, [0, 0, 5, 0]), stroke(3, 0, [5, 0, 5, 9]), stroke(4, 0, [4, 9, 8, 9]))).toEqual({ 2: 7, 3: 7, 4: 7 });
  });

  it('counts the width of both: edges that meet, not centres', () => {
    // A pad of radius 0.5 and a track of half width 0.125: they meet up to 0.625 between their centres.
    expect(nets(pad(1, 7, 0, 0), stroke(2, 0, [0.62, 0, 5, 0]))).toEqual({ 2: 7 });
    expect(nets(pad(1, 7, 0, 0), stroke(2, 0, [0.63, 0, 5, 0]))).toEqual({});
  });

  it('keeps the layers apart', () => {
    expect(nets(pad(1, 7, 0, 0, TOP), stroke(2, 0, [0, 0, 5, 0], BOTTOM))).toEqual({});
    expect(nets(pad(1, 7, 0, 0, TOP | BOTTOM), stroke(2, 0, [0, 0, 5, 0], BOTTOM))).toEqual({ 2: 7 });
  });

  it('knows an area by its edge, by what lies inside it, and by another area', () => {
    expect(nets(area(1, 7, square(0, 0, 10)), stroke(2, 0, [10.1, 5, 15, 5]))).toEqual({ 2: 7 });
    expect(nets(pad(1, 7, 5, 5), area(2, 0, square(0, 0, 10)))).toEqual({ 2: 7 });
    expect(nets(area(1, 7, square(0, 0, 10)), area(2, 0, square(2, 2, 3)))).toEqual({ 2: 7 });
    expect(nets(area(1, 7, square(0, 0, 10)), area(2, 0, square(8, 8, 10)))).toEqual({ 2: 7 });
    expect(nets(area(1, 7, square(0, 0, 10)), area(2, 0, square(20, 20, 3)))).toEqual({});
  });
});
