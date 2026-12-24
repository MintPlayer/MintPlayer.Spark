import { PcbPad, PcbPadKind, PcbPin, PcbPinType, XYZ, draftEntity } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { drive, typed } from './command-drive.testing';
import { CommandRegistry } from '@mintplayer/mercator-core';
import { DRAFTING_COMMANDS } from './drafting-commands';
import { isOnGrid, nextNumber, onGrid, PCB_COMMANDS, PCB_PAD_DIALOG, PCB_PIN_DIALOG, pinEnd, pinsOffGrid } from './pcb-commands';
import { selectionProperties, applyProperties } from './properties';

const run = (id: string) => PCB_COMMANDS.find((command) => command.id === id)!.run;

describe('the PCB part tools (PRD §5.4 L6)', () => {
  it('answer to names no other command has', () => {
    expect(() => new CommandRegistry([...DRAFTING_COMMANDS, ...PCB_COMMANDS])).not.toThrow();
  });

  it('numbers on from the last number, and snaps to a grid', () => {
    expect(['1', '9', 'A9', 'P01', 'GND'].map(nextNumber)).toEqual(['2', '10', 'A10', 'P02', 'GND']);
    expect(onGrid([1.3, -2.6], 1.27)).toEqual([1.27, -2.54]);
    expect(onGrid([0.123, 0.987], 0)).toEqual([0.123, 0.987]);
    expect(onGrid([0.123, 0.987], 0.05)[0]).toBeCloseTo(0.1, 9);
  });

  it('lists the pins whose free end is off the 50 mil grid', () => {
    const on = Object.assign(new PcbPin(), { number: '1', name: 'A', location: new XYZ(0, 2.54, 0), rotation: Math.PI, length: 2.54 });
    const off = Object.assign(new PcbPin(), { number: '2', name: 'B', location: new XYZ(0, 0, 0), rotation: 0, length: 2.5 });
    expect(pinsOffGrid([on, off]).map((pin) => pin.number)).toEqual(['2']);
    expect(isOnGrid(3.81, 1.27)).toBe(true);
    expect(isOnGrid(3.8, 1.27)).toBe(false);
  });

  it('PCBPIN asks the pin, snaps each pin to the 50 mil grid and numbers on', async () => {
    const { drawn, session } = await drive(run('pcbPin'), [
      (s) => {
        expect(s.request).toMatchObject({ kind: 'dialog', dialog: PCB_PIN_DIALOG });
        s.submit({ number: '1', name: 'IN', pinType: PcbPinType.Input, length: 2.54, rotation: 0 });
      },
      typed('1.3,2.6'),
      typed('0,0'),
      (s) => s.enter(),
    ]);
    expect(session.done).toBe(true);
    expect(drawn).toHaveLength(2);
    expect(drawn[0][0]).toMatchObject({ kind: 'point', at: [1.27, 2.54], pcb: { kind: 'pin', members: { number: '1', name: 'IN', pinType: PcbPinType.Input } } });
    expect(drawn[1][0]).toMatchObject({ at: [0, 0], pcb: { members: { number: '2' } } });
    const made = draftEntity(drawn[0][0]);
    expect(made).toBeInstanceOf(PcbPin);
    expect((made as PcbPin).location.x).toBe(1.27);
  });

  it('PCBPAD asks the pad, and a bottom pad goes on the bottom copper', async () => {
    const { drawn } = await drive(run('pcbPad'), [
      (s) => s.submit({ grid: 0.05, members: { number: '1', kind: PcbPadKind.ThroughHole, drill: 0.8, bottom: true } }),
      typed('1.234,0.5'),
      (s) => s.enter(),
    ]);
    expect(drawn[0][0]).toMatchObject({ kind: 'point', pcb: { kind: 'pad', copper: -1, members: { number: '1', drill: 0.8 } } });
    const made = draftEntity(drawn[0][0]) as PcbPad;
    expect(made).toBeInstanceOf(PcbPad);
    expect(made.location.x).toBeCloseTo(1.25, 9);
    expect(PCB_PAD_DIALOG).toBe('pcbPad');
  });

  it('the placeholders and the pin 1 marker draw a text and a circle', async () => {
    const text = await drive(run('pcbPlaceholder'), [(s) => s.type('v', () => null), typed('1,1'), (s) => s.enter()]);
    expect(draftEntity(text.drawn[0][0]).objectName()).toBe('TEXT');
    expect(text.drawn[0][0]).toMatchObject({ pcb: { kind: 'text', value: '{Value}' } });
    const marker = await drive(run('pcbPin1'), [typed('0,0')]);
    expect(draftEntity(marker.drawn[0][0]).objectName()).toBe('CIRCLE');
  });
});

describe('a pin\'s free end (#942)', () => {
  it('is exact at a quarter turn, also when the angle was stored with six decimals', () => {
    expect(pinEnd([151.13, 88.9], 3.141593, 3.81)[1]).toBe(88.9);
    expect(pinEnd([10, 20], 1.570796, 3.81)[0]).toBe(10);
    expect(pinEnd([10, 20], 4.712389, 3.81)[0]).toBe(10);
    expect(pinEnd([10, 20], -1.570796, 3.81)).toEqual([10, 20 - 3.81]);
  });

  it('follows any other angle', () => {
    const [x, y] = pinEnd([0, 0], Math.PI / 4, 2);
    expect(x).toBeCloseTo(Math.SQRT2, 12);
    expect(y).toBeCloseTo(Math.SQRT2, 12);
  });
});

describe('the properties rows of a pin and a pad', () => {
  it('show a pin\'s members, edit them, and refuse a lookup that is none', () => {
    const pin = Object.assign(new PcbPin(), { number: '3', name: 'CLK', pinType: PcbPinType.Input, length: 2.54 });
    const rows = new Map(selectionProperties([pin]).map((row) => [row.key, row]));
    expect(rows.get('pinNumber')?.value).toBe('3');
    expect(rows.get('pinType')?.value).toBe('Input');
    const tables = { layer: () => null, lineType: () => null };
    expect(applyProperties(pin, [{ key: 'pinType', value: 'PowerIn' }, { key: 'pinLength', value: 5.08 }], tables)).toEqual([]);
    expect(pin.pinType).toBe(PcbPinType.PowerIn);
    expect(pin.length).toBe(5.08);
    expect(applyProperties(pin, [{ key: 'pinType', value: 'Nonsense' }], tables).length).toBeGreaterThan(0);
  });

  it('show a pad\'s kind, shape and stack members', () => {
    const pad = Object.assign(new PcbPad(), { number: '1', kind: PcbPadKind.ThroughHole, drill: 0.8 });
    const rows = new Map(selectionProperties([pad]).map((row) => [row.key, row]));
    expect(rows.get('padKind')?.value).toBe('ThroughHole');
    expect(rows.get('padDrill')?.value).toBe(0.8);
    expect(rows.get('padInheritMask')?.value).toBe(true);
  });
});
