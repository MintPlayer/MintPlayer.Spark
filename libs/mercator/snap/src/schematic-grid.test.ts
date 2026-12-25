import type { Draft } from '@mintplayer/mercator-cad';
import type { Vec2 } from '@mintplayer/mercator-core';
import { describe, expect, it } from 'vitest';
import type { CommandIo } from './command-session';
import { PCB_DESIGN_COMMANDS } from './pcb-schematic-commands';
import { gridStep, nearestJoint, offGridJoints, settleOnGrid, type SheetItem, type StandingSheet } from './schematic-grid';

// docs/mercator_pcb_followups_PRD.md D32: the owner could not wire a capacitor that stood at (103.518…, 118.683…), 2026-12-25.

const EMPTY: StandingSheet = { points: [], wires: [] };
const part = (x: number, y: number, ...pins: Vec2[]): SheetItem => ({ kind: 'whole', anchor: [x, y], points: pins.map(([dx, dy]) => [x + dx, y + dy]) });
const wire = (a: Vec2, b: Vec2): SheetItem => ({ kind: 'line', anchor: a, points: [a, b] });
/** A capacitor's pins, above and below it. */
const capacitor = (x: number, y: number): SheetItem => part(x, y, [0, 3.81], [0, -3.81]);

function moved(items: SheetItem[], standing = EMPTY): Vec2[][] {
  return settleOnGrid(items, standing).map((to, i) => (to.kind === 'line' ? [...to.ends] : items[i].points.map(([x, y]): Vec2 => [x + to.by[0], y + to.by[1]])));
}

function expectAt(points: readonly Vec2[], expected: readonly Vec2[]): void {
  expect(points.length).toBe(expected.length);
  points.forEach(([x, y], i) => {
    expect(x).toBeCloseTo(expected[i][0], 9);
    expect(y).toBeCloseTo(expected[i][1], 9);
  });
}

describe('what an edit moves on a sheet', () => {
  it('goes to the grid by its pins', () => {
    expectAt(moved([capacitor(103.51878485913083, 118.68318499332952)])[0], [[104.14, 121.92], [104.14, 114.3]]);
    expectAt(moved([part(1, 1)])[0], []);
    expect(settleOnGrid([capacitor(104.14, 118.11)], EMPTY)).toEqual([{ kind: 'whole', by: [0, 0] }]);
  });

  it('keeps the pins of one part together when they lie halfway', () => {
    const [pins] = moved([part(0.635, 0.635, [0, 0], [2.54, 0], [5.08, 7.62], [-10.16, 0])]);
    expect(offGridJoints(pins)).toEqual([]);
    expect(pins[1][0] - pins[0][0]).toBeCloseTo(2.54, 9);
    expect(pins[3][0] - pins[0][0]).toBeCloseTo(-10.16, 9);
  });

  it('takes its wires along, and a wire of its own by both ends', () => {
    const [pins, ends] = moved([capacitor(10.5, 10.5), wire([10.5, 14.31], [20.6, 14.31])]);
    expectAt([ends[0]], [pins[0]]);
    expect(ends[1][1]).toBe(ends[0][1]);
    expect(offGridJoints(ends)).toEqual([]);
  });

  it('stays on what it joins, also when that is off the grid', () => {
    // An imported sheet that is off the grid as a whole: the part was put on the end of one of its wires.
    const standing: StandingSheet = { points: [[10.5, 14.31]], wires: [] };
    expect(settleOnGrid([capacitor(10.5, 10.5)], standing)).toEqual([{ kind: 'whole', by: [0, 0] }]);
    expect(settleOnGrid([wire([10.5, 14.31], [12.7, 14.31])], standing)).toEqual([{ kind: 'line', ends: [[10.5, 14.31], [12.7, 14.31]] }]);
  });

  it('slides along a wire of the grid that it was put on', () => {
    const [pins] = moved([capacitor(10.5, 10.16)], { points: [], wires: [[[0, 13.97], [25.4, 13.97]]] });
    expectAt(pins, [[10.16, 13.97], [10.16, 6.35]]);
  });

  it('leaves a part whose pins the grid cannot take together, and its wires straight', () => {
    const turned = part(10.16, 10.16, [3.3, 1.905], [-3.3, -1.905]);
    const [pins, ends] = moved([turned, wire([13.46, 12.065], [20.32, 12.065])]);
    expectAt(pins, turned.points);
    expectAt(ends, [[13.46, 12.065], [20.32, 12.065]]);
  });
});

describe('where a wire goes', () => {
  it('to the grid, or to a pin off it that is nearer', () => {
    expectAt([nearestJoint([10.3, 10.1], [])], [[10.16, 10.16]]);
    expect(nearestJoint([13.46, 12.065], [[13.46, 12.065]])).toEqual([13.46, 12.065]);
    expect(nearestJoint([13.4, 12.1], [[13.46, 12.065]])).toEqual([13.46, 12.065]);
    expectAt([nearestJoint([10.2, 10.2], [[13.46, 12.065]])], [[10.16, 10.16]]);
  });

  it('WIRE and NC draw to such a pin, and the wire’s corner keeps its level', async () => {
    const pin: Vec2 = [13.46, 12.065];
    const run = async (id: string, clicks: Vec2[]): Promise<Draft[]> => {
      const drawn: Draft[] = [];
      const io = new Proxy({} as CommandIo, {
        get: (_target, key) => {
          if (key === 'then' || key === 'inModel' || key === 'snapped') return undefined;
          if (key === 'offGridJoints') return () => [pin];
          if (key === 'point') return async () => clicks.shift() ?? null;
          if (key === 'draw') return (_name: string, drafts: Draft[]) => drawn.push(...drafts);
          throw new Error(`asked ${String(key)}`);
        },
      });
      await PCB_DESIGN_COMMANDS.find((command) => command.id === id)!.run(io);
      return drawn;
    };
    const [first, second] = (await run('pcbWire', [[13.4, 12.1], [20.3, 20.3]])) as unknown as { at: Vec2; pcb: { to: Vec2 } }[];
    expect(first.at).toEqual(pin);
    expectAt([first.pcb.to, second.at, second.pcb.to], [[20.32, 12.065], [20.32, 12.065], [20.32, 20.32]]);
    const [flag] = (await run('pcbNoConnect', [[13.4, 12.1]])) as unknown as { at: Vec2 }[];
    expect(flag.at).toEqual(pin);
  });
});

it('a paste steps by whole steps of the grid, and at least one', () => {
  expect(gridStep(0.5)).toBe(1.27);
  expect(gridStep(1.27)).toBe(1.27);
  expect(gridStep(2)).toBe(2.54);
});
