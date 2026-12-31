import { describe, expect, it } from 'vitest';
import { Schematic, SheetLabelKind, SchematicPinType, busMembers, junctionsNeeded, netlist, takesSymbol, wireRuns } from './index';
import { bus, junction, label, noConnect, pin, sheetSymbol, terminal, wire } from './schematic.testing';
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

  it('a net is ground when a power port with the ground glyph is on it, whatever it is called', () => {
    const s = new Schematic();
    label(s, 1, 0, 0, 'EARTH', SheetLabelKind.Power, true);
    label(s, 2, 0, 0, 'EARTH', SheetLabelKind.Power, false);
    label(s, 1, 10, 0, 'GND', SheetLabelKind.Power, false);
    label(s, 1, 20, 0, 'GNDA', SheetLabelKind.Global, true);
    label(s, 1, 30, 0, 'AGND', SheetLabelKind.Power, true);
    expect(netlist(s).nets.map((n) => [n.name, n.ground])).toEqual([['AGND', true], ['EARTH', true], ['GND', false], ['GNDA', false]]);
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

const HIER = SheetLabelKind.Hierarchical;

// A parent sheet 1 with R1 wired to a sheet symbol pin SIG, and a child sheet 2 whose hierarchical label SIG is wired to U1.
function twoLevels() {
  const s = new Schematic();
  const r1 = pin(s, 1, 0, 0, 'R1', '1');
  wire(s, 1, 0, 0, 10, 0);
  const sym = sheetSymbol(s, 1, 2, [['SIG', 10, 0]]);
  const u1 = pin(s, 2, 5, 0, 'U1', '1');
  wire(s, 2, 0, 0, 5, 0);
  const hl = label(s, 2, 0, 0, 'SIG', HIER);
  return { s, r1, u1, sym, hl };
}

describe('hierarchical sheets in the netlist', () => {
  it('a sheet pin joins the parent wire to the child net, and the hierarchical label names it', () => {
    const { s, r1, u1, sym } = twoLevels();
    const nets = netlist(s).nets;
    expect(nets.length).toBe(1);
    expect(nets[0].pins.slice().sort()).toEqual([r1, u1].sort());
    expect(nets[0].sheetPins).toEqual(sym.pins);
    expect(nets[0].name).toBe('SIG');
    expect(nets[0].named).toBe(true);
  });

  it('a hierarchical label with no sheet pin of its name stays on its own sheet', () => {
    const { s, r1, u1 } = twoLevels();
    s.symbols[0].pins[0].name = 'OTHER';
    const nets = netlist(s).nets;
    expect(nets.length).toBe(2);
    expect(nets.find((n) => n.pins.includes(r1))!.pins).toEqual([r1]);
    expect(nets.find((n) => n.pins.includes(u1))!.name).toBe('SIG');
  });

  it('a local label of the parent outranks the hierarchical name', () => {
    const { s } = twoLevels();
    label(s, 1, 5, 0, 'PARENT');
    expect(names(s)).toEqual(['PARENT']);
    expect(netlist(s).nets[0].names).toEqual(['PARENT', 'SIG']);
  });

  it('two child sheets keep their local labels apart', () => {
    const s = new Schematic();
    sheetSymbol(s, 1, 2, []);
    sheetSymbol(s, 1, 3, []);
    const a = pin(s, 2, 0, 0, 'U1', '1');
    label(s, 2, 0, 0, 'X');
    const b = pin(s, 3, 0, 0, 'U2', '1');
    label(s, 3, 0, 0, 'X');
    const nets = netlist(s).nets;
    expect(nets.length).toBe(2);
    expect(nets.map((n) => n.pins)).toEqual([[a], [b]]);
  });

  it('hierarchical labels of one name on two child sheets stay apart too', () => {
    const s = new Schematic();
    sheetSymbol(s, 1, 2, []);
    sheetSymbol(s, 1, 3, []);
    pin(s, 2, 0, 0, 'U1', '1');
    label(s, 2, 0, 0, 'X', HIER);
    pin(s, 3, 0, 0, 'U2', '1');
    label(s, 3, 0, 0, 'X', HIER);
    expect(netlist(s).nets.length).toBe(2);
  });

  it('a global label still joins across the hierarchy', () => {
    const { s, r1, u1 } = twoLevels();
    const p3 = pin(s, 3, 0, 0, 'U3', '1');
    label(s, 3, 0, 0, 'BUS_G', SheetLabelKind.Global);
    label(s, 1, 0, 0, 'BUS_G', SheetLabelKind.Global);
    const nets = netlist(s).nets;
    expect(nets.length).toBe(1);
    expect(nets[0].pins.slice().sort()).toEqual([r1, u1, p3].sort());
    expect(nets[0].name).toBe('BUS_G');
  });

  it('the second use of a child sheet is left out of the netlist, the lowest id counts', () => {
    const { s, r1, u1 } = twoLevels();
    const r2 = pin(s, 1, 0, 20, 'R2', '1');
    wire(s, 1, 0, 20, 10, 20);
    const second = sheetSymbol(s, 1, 2, [['SIG', 10, 20]]);
    const nets = netlist(s).nets;
    expect(nets.find((n) => n.pins.includes(r2))!.pins).toEqual([r2]);
    expect(nets.find((n) => n.pins.includes(r1))!.pins.slice().sort()).toEqual([r1, u1].sort());
    expect(nets.some((n) => n.sheetPins.includes(second.pins[0]))).toBe(false);
  });

  it('is deterministic whatever order the items come in', () => {
    const a = twoLevels().s;
    const b = twoLevels().s;
    b.symbols.reverse();
    b.labels.reverse();
    b.wires.reverse();
    expect(netlist(b).nets.map((n) => n.name)).toEqual(netlist(a).nets.map((n) => n.name));
  });
});

describe('buses', () => {
  it('expands a range in either direction', () => {
    expect(busMembers('D[0..7]')).toEqual(['D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7']);
    expect(busMembers('D[7..0]')).toEqual(['D7', 'D6', 'D5', 'D4', 'D3', 'D2', 'D1', 'D0']);
    expect(busMembers('A[3..3]')).toEqual(['A3']);
    expect(busMembers('ADDR[10..12]')).toEqual(['ADDR10', 'ADDR11', 'ADDR12']);
  });

  it('lists the members of a braced group', () => {
    expect(busMembers('{SDA SCL}')).toEqual(['SDA', 'SCL']);
    expect(busMembers('{ SDA   SCL SDA }')).toEqual(['SDA', 'SCL']);
  });

  it('gives none for plain or malformed text', () => {
    for (const text of ['', 'D', 'D3', 'D[]', 'D[0..]', 'D[..7]', 'D[a..b]', 'D[0.7]', '[0..7]', 'D[0..7', 'D0..7]', '{SDA', '{}', '{A {B}}', 'D[0..7]x', 'D[0..99999]', 'D[0..2000]']) {
      expect(busMembers(text), text).toEqual([]);
    }
  });

  it('joins nothing: a bus label is no net, and a bus does not connect the wires that end on it', () => {
    const s = new Schematic();
    bus(s, 1, [[0, 10, 20, 10]]);
    label(s, 1, 10, 10, 'D[0..1]');
    const a = pin(s, 1, 0, 0, 'U1', '1');
    wire(s, 1, 0, 0, 5, 5);
    wire(s, 1, 5, 5, 5, 10);
    const b = pin(s, 1, 10, 0, 'U2', '1');
    wire(s, 1, 10, 0, 15, 5);
    wire(s, 1, 15, 5, 15, 10);
    const nets = netlist(s).nets;
    expect(nets.length).toBe(2);
    expect(nets.map((n) => n.labels.length)).toEqual([0, 0]);
    expect(nets.map((n) => n.pins).sort()).toEqual([[a], [b]].sort());
  });
});

describe('an instrument\'s terminal', () => {
  it('is a place where a wire may end, and joins nothing', () => {
    const s = new Schematic();
    const [a] = [wire(s, 1, 0, 0, 10, 0), wire(s, 1, 5, -5, 5, 5)];
    expect(netlist(s).dangling).toHaveLength(4);
    terminal(s, 1, 10, 0);
    terminal(s, 1, 5, 0);
    terminal(s, 2, 0, 0);
    const { nets, dangling } = netlist(s);
    // The two wires still only cross, though a terminal is on the crossing.
    expect([nets.length, dangling.filter((end) => end.wire === a).map(({ end }) => end)]).toEqual([2, [0]]);
  });

  it('has a way through it that no board connection symbol fits on', () => {
    const s = new Schematic();
    wire(s, 1, 0, 0, 10, 0);
    s.wires[0].through = true;
    const [net] = netlist(s).nets;
    expect(wireRuns(s, net).map(takesSymbol)).toEqual([false]);
  });
});
