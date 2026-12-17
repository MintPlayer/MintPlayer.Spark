import { describe, expect, it } from 'vitest';
import { Schematic, SheetLabelKind, SchematicPinType, junctionsNeeded, netlist } from './index';
import { junction, label, noConnect, pin, wire } from './schematic.testing';
import { PackPinType } from './generated/pack';

// The netlist of a design's sheets (docs/mercator_pcb_PRD.md §5.5 C5).

const names = (s: Schematic) => netlist(s).nets.map((n) => n.name);

describe('the netlist', () => {
  it('a resistor divider across two sheets, joined by a global label', () => {
    const s = new Schematic();
    // Sheet 1: R1 pin 1 to a VIN port; R1 pin 2 to R2 pin 1 and a global MID label.
    const r1a = pin(s, 1, 0, 0, 'R1', '1');
    const r1b = pin(s, 1, 10, 0, 'R1', '2');
    const r2a = pin(s, 1, 20, 0, 'R2', '1');
    wire(s, 1, 10, 0, 20, 0);
    wire(s, 1, 10, 0, 10, 5);
    label(s, 1, 10, 5, 'MID', SheetLabelKind.Global);
    label(s, 1, 0, 0, 'VIN', SheetLabelKind.Power);
    // Sheet 2: a load pin on a global MID label.
    const c1 = pin(s, 2, 5, 5, 'C1', '1');
    label(s, 2, 5, 5, 'MID', SheetLabelKind.Global);

    const list = netlist(s).nets;
    const byName = (name: string) => list.find((n) => n.name === name)!;
    expect(list.map((n) => n.name)).toEqual(['MID', 'VIN']);
    expect(byName('MID').named).toBe(true);
    expect(byName('MID').pins.sort()).toEqual([r1b, r2a, c1].sort());
    expect(byName('VIN').pins).toEqual([r1a]);
    expect(list.map((n) => n.index)).toEqual([0, 1]);
  });

  it('a wire end on another wire is a T, and crossing wires do not join', () => {
    const t = new Schematic();
    const a = pin(t, 1, 0, 0, 'R1', '1');
    const b = pin(t, 1, 10, 10, 'R2', '1');
    wire(t, 1, 0, 0, 10, 0);
    wire(t, 1, 5, 0, 5, 10);
    wire(t, 1, 5, 10, 10, 10);
    expect(netlist(t).nets.length).toBe(1);
    expect(netlist(t).nets[0].pins.sort()).toEqual([a, b].sort());

    const x = new Schematic();
    pin(x, 1, 0, 0, 'R1', '1');
    pin(x, 1, 5, 10, 'R2', '1');
    wire(x, 1, 0, 0, 10, 0);
    wire(x, 1, 5, -5, 5, 10);
    expect(netlist(x).nets.length).toBe(2);
  });

  it('a label in the middle of a wire joins the wire', () => {
    const s = new Schematic();
    pin(s, 1, 0, 0, 'R1', '1');
    wire(s, 1, 0, 0, 10, 0);
    label(s, 1, 5, 0, 'SIG');
    const nets = netlist(s).nets;
    expect(nets.length).toBe(1);
    expect(nets[0].name).toBe('SIG');
    expect(nets[0].labels.length).toBe(1);
  });

  it('local labels join on their own sheet only; global ones everywhere', () => {
    const s = new Schematic();
    pin(s, 1, 0, 0, 'R1', '1');
    label(s, 1, 0, 0, 'A');
    pin(s, 1, 10, 0, 'R2', '1');
    label(s, 1, 10, 0, 'A');
    pin(s, 2, 0, 0, 'R3', '1');
    label(s, 2, 0, 0, 'A');
    const list = netlist(s).nets;
    expect(list.map((n) => n.pins.length).sort()).toEqual([1, 2]);
  });

  it('power ports name a net before global labels, and global before local; alphabetical within a rank', () => {
    const s = new Schematic();
    pin(s, 1, 0, 0, 'U1', '1');
    label(s, 1, 0, 0, 'ZED', SheetLabelKind.Power);
    label(s, 1, 0, 0, 'AAA', SheetLabelKind.Global);
    label(s, 1, 0, 0, 'AAB');
    pin(s, 1, 20, 0, 'U1', '2');
    label(s, 1, 20, 0, 'B', SheetLabelKind.Global);
    label(s, 1, 20, 0, 'A', SheetLabelKind.Global);
    label(s, 1, 20, 0, 'AA');
    pin(s, 1, 40, 0, 'U1', '3');
    label(s, 1, 40, 0, 'LOC');
    const nets = netlist(s).nets;
    expect(nets.map((n) => n.name)).toEqual(['A', 'LOC', 'ZED']);
    const zed = nets.find((n) => n.name === 'ZED')!;
    expect(zed.names).toEqual(['AAA', 'AAB', 'ZED']);
  });

  it('a power port and a global label of one name are the same net', () => {
    const s = new Schematic();
    pin(s, 1, 0, 0, 'U1', '1');
    label(s, 1, 0, 0, 'GND', SheetLabelKind.Power);
    pin(s, 2, 0, 0, 'U2', '1');
    label(s, 2, 0, 0, 'GND', SheetLabelKind.Global);
    expect(names(s)).toEqual(['GND']);
  });

  it('unnamed nets are named after their first pin in natural order, nets without pins by the order of their items', () => {
    const s = new Schematic();
    pin(s, 1, 0, 0, 'R10', '1');
    pin(s, 1, 0, 0, 'R2', '10');
    pin(s, 1, 0, 0, 'R2', '9');
    pin(s, 1, 50, 0, 'C1', '1');
    wire(s, 1, 100, 0, 110, 0);
    wire(s, 1, 200, 0, 210, 0);
    const nets = netlist(s).nets;
    expect(nets.map((n) => n.name)).toEqual(['Net-(C1-1)', 'Net-(R2-9)', 'Net-1', 'Net-2']);
    expect(nets.every((n) => !n.named)).toBe(true);
  });

  it('a lone pin is a net of one', () => {
    const s = new Schematic();
    pin(s, 1, 0, 0, 'R1', '1');
    expect(netlist(s).nets.length).toBe(1);
  });

  it('finds the wire ends that touch nothing', () => {
    const s = new Schematic();
    pin(s, 1, 0, 0, 'R1', '1');
    const w1 = wire(s, 1, 0, 0, 10, 0);
    const w2 = wire(s, 1, 10, 0, 10, 10);
    wire(s, 1, 5, 0, 5, -5);
    const dangling = netlist(s).dangling.map((d) => [d.wire, d.end, d.x, d.y]);
    expect(dangling).toEqual([
      [w2, 1, 10, 10],
      [w2 + 1, 1, 5, -5]
    ]);
    expect(w1).toBeLessThan(w2);
  });

  it('a junction, a label or a no-connect at a wire end is not dangling', () => {
    const s = new Schematic();
    wire(s, 1, 0, 0, 10, 0);
    junction(s, 1, 0, 0);
    label(s, 1, 10, 0, 'X');
    expect(netlist(s).dangling.length).toBe(0);
    const t = new Schematic();
    wire(t, 1, 0, 0, 10, 0);
    noConnect(t, 1, 10, 0);
    expect(netlist(t).dangling.length).toBe(1);
  });

  it('mirrors the CAD library pin types by value', () => {
    expect(SchematicPinType.Output).toBe(PackPinType.Output);
    expect(SchematicPinType.PowerIn).toBe(PackPinType.PowerIn);
    expect(SchematicPinType.NotConnected).toBe(PackPinType.NotConnected);
    expect(SchematicPinType.Unspecified).toBe(PackPinType.Unspecified);
  });
});

describe('junctionsNeeded', () => {
  it('three ends meeting need one, two do not', () => {
    const s = new Schematic();
    wire(s, 1, 0, 0, 10, 0);
    wire(s, 1, 10, 0, 10, 10);
    expect(junctionsNeeded(s, 1).length).toBe(0);
    wire(s, 1, 10, 0, 20, 0);
    const j = junctionsNeeded(s, 1);
    expect(j.length).toBe(1);
    expect([j[0].x, j[0].y]).toEqual([10, 0]);
  });

  it('a wire end on another wire (a T) needs one; a crossing needs none', () => {
    const s = new Schematic();
    wire(s, 1, 0, 0, 10, 0);
    wire(s, 1, 5, 0, 5, 10);
    expect(junctionsNeeded(s, 1).length).toBe(1);
    const x = new Schematic();
    wire(x, 1, 0, 0, 10, 0);
    wire(x, 1, 5, -5, 5, 5);
    expect(junctionsNeeded(x, 1).length).toBe(0);
  });

  it('a pin end counts, other sheets do not, and the result is sorted by x then y', () => {
    const s = new Schematic();
    wire(s, 1, 20, 5, 30, 5);
    wire(s, 1, 20, 5, 20, 15);
    pin(s, 1, 20, 5, 'R1', '1');
    wire(s, 1, 0, 0, 10, 0);
    wire(s, 1, 5, 0, 5, 10);
    wire(s, 2, 0, 0, 10, 0);
    wire(s, 2, 5, 0, 5, 10);
    const j = junctionsNeeded(s, 1).map((p) => [p.x, p.y]);
    expect(j).toEqual([
      [5, 0],
      [20, 5]
    ]);
  });
});
