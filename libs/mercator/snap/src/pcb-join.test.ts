import { describe, expect, it } from 'vitest';
import { joinOf, type JoinNet } from './pcb-join';

// docs/mercator_command_ui_PRD.md D48: the labels that join on the schematic what a track joined on the board.

const net = (name: string, over: Partial<JoinNet> = {}): JoinNet => ({ name, named: false, rank: -1, pins: [{ id: 1, sheet: 1 }], sheets: [], ...over });
const r1 = net('Net-(R1-1)');
const r2 = net('Net-(R2-1)', { pins: [{ id: 2, sheet: 1 }] });
const far = net('Net-(R9-1)', { pins: [{ id: 9, sheet: 2 }] });

describe('joining two nets on the schematic', () => {
  it('names two loose pins with the first name nothing has', () => {
    expect(joinOf([r1, r2], new Set(['GND', 'NET1']))).toEqual({ name: 'NET2', global: false, at: [{ id: 1, sheet: 1 }, { id: 2, sheet: 1 }] });
  });

  it('takes a label that reaches every sheet when the pins are on two', () => {
    expect(joinOf([r1, far], new Set())).toMatchObject({ name: 'NET1', global: true });
  });

  it('gives a loose pin the name of the net it joins', () => {
    const ground = net('GND', { named: true, rank: 2, pins: [{ id: 5, sheet: 1 }] });
    expect(joinOf([ground, far], new Set(['GND']))).toEqual({ name: 'GND', global: true, at: [{ id: 9, sheet: 2 }] });
    const local = net('SDA', { named: true, rank: 0, pins: [{ id: 6, sheet: 1 }], sheets: [1] });
    expect(joinOf([r2, local], new Set(['SDA']))).toEqual({ name: 'SDA', global: false, at: [{ id: 2, sheet: 1 }] });
  });

  it('adds a label to a net whose own does not reach the other sheet, and to one that has none', () => {
    const local = net('SDA', { named: true, rank: 0, pins: [{ id: 6, sheet: 1 }], sheets: [1] });
    expect(joinOf([local, far], new Set(['SDA']))).toEqual({ name: 'SDA', global: true, at: [{ id: 6, sheet: 1 }, { id: 9, sheet: 2 }] });
    const wired = net('Net-(C1-1)', { pins: [{ id: 7, sheet: 1 }, { id: 8, sheet: 1 }] });
    expect(joinOf([wired, r2], new Set())).toEqual({ name: 'NET1', global: false, at: [{ id: 7, sheet: 1 }, { id: 2, sheet: 1 }] });
  });

  it('leaves two named nets apart, and a net without a pin', () => {
    const a = net('SDA', { named: true, rank: 0, sheets: [1] });
    const b = net('SCL', { named: true, rank: 0, sheets: [1] });
    expect(joinOf([a, b], new Set())).toBeNull();
    expect(joinOf([r1, net('Net-1', { pins: [] })], new Set())).toBeNull();
  });
});
