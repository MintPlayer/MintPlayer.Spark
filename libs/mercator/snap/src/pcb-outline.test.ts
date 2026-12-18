import { arcOf, polylineArea, segmentsOf, type PolylineVertex } from '@mintplayer/mercator-core';
import { describe, expect, it } from 'vitest';
import { cell, drive, near, typed } from './command-drive.testing';
import type { Modification } from './command-session';
import { outlineCommand, roundedOutline, roundOutline } from './pcb-board-commands';

// OUTLINE's shapes (docs/mercator_command_ui_PRD.md D38); its Drawing option is in `link-shapes.test.ts`.

const verticesOf = ({ change }: { readonly change: Modification }): readonly PolylineVertex[] => {
  if (change.kind !== 'pcb' || change.op.op !== 'outline') throw new Error(`not an outline: ${change.kind}`);
  return change.op.vertices;
};

describe('OUTLINE', () => {
  it('draws a rectangle from two corners, its sides straight', async () => {
    const { modified } = await drive(outlineCommand, [typed('0,0'), typed('50,30')]);
    expect(verticesOf(modified[0])).toEqual([[0, 0, 0], [50, 0, 0], [50, 30, 0], [0, 30, 0]]);
  });

  it('draws a circle from its centre and radius', async () => {
    const { modified } = await drive(outlineCommand, [typed('C'), typed('20,10'), typed('15')]);
    expect(verticesOf(modified[0])).toEqual(roundOutline([20, 10], 15));
    expect(polylineArea(roundOutline([20, 10], 15))).toBeCloseTo(Math.PI * 225, 6);
  });

  it('draws a rectangle with round corners, 3 mm unless another radius is given', async () => {
    const usual = await drive(outlineCommand, [typed('R'), (s) => s.enter(), typed('50,30'), typed('0,0')]);
    expect(verticesOf(usual.modified[0])).toEqual(roundedOutline([0, 0], [50, 30], 3));
    const { modified } = await drive(outlineCommand, [typed('R'), typed('5'), typed('0,0'), typed('50,30')]);
    const vertices = verticesOf(modified[0]);
    expect(vertices).toHaveLength(8);
    near([polylineArea(vertices)], [50 * 30 - (4 - Math.PI) * 25]);
    for (const arc of segmentsOf(vertices, true).map((s) => arcOf(s)).filter((found) => found !== null)) near([arc.radius, arc.sweep], [5, Math.PI / 2]);
  });

  it('rounds no more than half of the shorter side, and draws nothing without a size', () => {
    const slot = roundedOutline([0, 0], [20, 10], 50)!;
    expect(slot).toHaveLength(6);
    expect(polylineArea(slot)).toBeCloseTo(100 + Math.PI * 25, 6);
    expect(roundedOutline([0, 0], [0, 10], 3)).toBeNull();
  });

  it('takes shapes that are drawn already', async () => {
    const where = cell([[0, 0, 10, 0], [10, 0, 10, 10]]);
    const { modified } = await drive(outlineCommand, [typed('S'), (s) => s.pick([5, 0], where), (s) => s.pick([10, 5], where), (s) => s.enter()]);
    expect(modified).toMatchObject([{ name: 'pcbOutline', entities: [{ handle: '1' }, { handle: '2' }], change: { kind: 'pcb', op: { op: 'outlineShapes' } } }]);
  });
});
