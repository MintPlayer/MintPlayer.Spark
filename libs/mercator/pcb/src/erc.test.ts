import { describe, expect, it } from 'vitest';
import { ErcGate, ErcPart, ErcSeverity, Schematic, SheetLabelKind, erc, netlist } from './index';
import { bus, junction, label, noConnect, pin, sheetSymbol, wire } from './schematic.testing';

// The electrical rules check (docs/mercator_pcb_PRD.md §5.5 C7, D13).

const PASSIVE = 0;
const INPUT = 1;
const OUTPUT = 2;
const BIDIR = 3;
const TRISTATE = 4;
const POWER_IN = 5;
const POWER_OUT = 6;
const OC = 7;
const OE = 8;
const NC = 9;
const UNSPEC = 10;

function check(s: Schematic, parts: [number, string, boolean][] = []) {
  const list = parts.map(([part, designator, hasFootprint]) => Object.assign(new ErcPart(), { part, designator, hasFootprint }));
  return erc(s, netlist(s), list);
}

const codes = (s: Schematic, parts: [number, string, boolean][] = []) => check(s, parts).map((m) => m.code);

// Two pins joined by a wire, parts given so that the part rules stay quiet.
function pair(a: number, b: number) {
  const s = new Schematic();
  pin(s, 1, 0, 0, 'U1', '1', a, 1);
  pin(s, 1, 10, 0, 'U2', '1', b, 2);
  wire(s, 1, 0, 0, 10, 0);
  return s;
}

const parts12: [number, string, boolean][] = [
  [1, 'U1', true],
  [2, 'U2', true]
];

describe('the electrical rules check', () => {
  it('a clean schematic gives no markers', () => {
    const s = pair(OUTPUT, INPUT);
    expect(check(s, parts12)).toEqual([]);
  });

  it('unconnectedPin: a pin alone in its net, unless flagged or of type NotConnected', () => {
    const s = new Schematic();
    pin(s, 1, 0, 0, 'U1', '1', PASSIVE, 1);
    pin(s, 1, 10, 0, 'U1', '2', PASSIVE, 1);
    noConnect(s, 1, 10, 0);
    pin(s, 1, 20, 0, 'U1', '3', NC, 1);
    const found = check(s, [[1, 'U1', true]]);
    expect(found.map((m) => m.code)).toEqual(['unconnectedPin']);
    expect(found[0].severity).toBe(ErcSeverity.Error);
    expect(found[0].args).toEqual(['U1', '1', 'P1']);
    expect([found[0].sheet, found[0].x, found[0].y]).toEqual([1, 0, 0]);
  });

  it('noConnectAlone and noConnectConnected', () => {
    const alone = new Schematic();
    noConnect(alone, 1, 5, 5);
    expect(codes(alone)).toEqual(['noConnectAlone']);

    const wired = new Schematic();
    pin(wired, 1, 0, 0, 'U1', '1', PASSIVE, 1);
    pin(wired, 1, 10, 0, 'U2', '1', PASSIVE, 2);
    wire(wired, 1, 0, 0, 10, 0);
    noConnect(wired, 1, 0, 0);
    const found = check(wired, parts12);
    expect(found.map((m) => m.code)).toEqual(['noConnectConnected']);
    expect(found[0].args).toEqual(['U1', '1']);
  });

  it('pinConflict follows the matrix, one marker per pair, at the second pin', () => {
    const expectLevel = (a: number, b: number, level: ErcSeverity | null) => {
      const found = check(pair(a, b), parts12).filter((m) => m.code === 'pinConflict');
      if (level === null) {
        expect(found.length, `${a}-${b}`).toBe(0);
      } else {
        expect(found.length, `${a}-${b}`).toBe(1);
        expect(found[0].severity, `${a}-${b}`).toBe(level);
      }
    };
    const E = ErcSeverity.Error;
    const W = ErcSeverity.Warning;
    expectLevel(OUTPUT, OUTPUT, E);
    expectLevel(OUTPUT, POWER_OUT, E);
    expectLevel(POWER_OUT, OUTPUT, E);
    expectLevel(POWER_OUT, POWER_OUT, E);
    expectLevel(OUTPUT, OC, E);
    expectLevel(OE, OUTPUT, E);
    expectLevel(TRISTATE, OUTPUT, W);
    expectLevel(POWER_OUT, TRISTATE, E);
    expectLevel(BIDIR, POWER_OUT, W);
    expectLevel(NC, INPUT, E);
    expectLevel(PASSIVE, NC, E);
    expectLevel(UNSPEC, OUTPUT, W);
    expectLevel(PASSIVE, UNSPEC, W);
    expectLevel(PASSIVE, OUTPUT, null);
    expectLevel(INPUT, OUTPUT, null);
    expectLevel(BIDIR, OUTPUT, null);
    expectLevel(BIDIR, BIDIR, null);
    expectLevel(INPUT, PASSIVE, null);
    expectLevel(OC, OC, null);
    expectLevel(TRISTATE, TRISTATE, null);

    const found = check(pair(OUTPUT, POWER_OUT), parts12).find((m) => m.code === 'pinConflict')!;
    expect(found.args).toEqual(['U1-1', 'U2-1', 'Output', 'PowerOut']);
    expect(found.x).toBe(10);
  });

  it('three outputs on a net give three conflicting pairs', () => {
    const s = pair(OUTPUT, OUTPUT);
    pin(s, 1, 20, 0, 'U3', '1', OUTPUT, 3);
    wire(s, 1, 10, 0, 20, 0);
    expect(codes(s, [...parts12, [3, 'U3', true]]).filter((c) => c === 'pinConflict').length).toBe(3);
  });

  it('undrivenPowerInput, unless a power output or a power port is on the net', () => {
    expect(codes(pair(POWER_IN, PASSIVE), parts12)).toEqual(['undrivenPowerInput']);
    expect(codes(pair(POWER_IN, POWER_OUT), parts12)).toEqual([]);
    const s = pair(POWER_IN, PASSIVE);
    label(s, 1, 5, 0, 'VCC', SheetLabelKind.Power);
    label(s, 1, 6, 0, 'VCC', SheetLabelKind.Power);
    expect(codes(s, parts12)).toEqual([]);
  });

  it('undrivenInput: a net of inputs only, once, at its first pin', () => {
    const s = pair(INPUT, INPUT);
    const found = check(s, parts12);
    expect(found.map((m) => m.code)).toEqual(['undrivenInput']);
    expect(found[0].args).toEqual(['U1', '1']);
    expect(codes(pair(INPUT, PASSIVE), parts12)).toEqual([]);
  });

  it('duplicateDesignator, unannotated and noFootprint', () => {
    const s = new Schematic();
    pin(s, 1, 0, 0, 'R1', '1', PASSIVE, 1);
    pin(s, 1, 10, 0, 'R1', '1', PASSIVE, 2);
    wire(s, 1, 0, 0, 10, 0);
    const parts: [number, string, boolean][] = [
      [1, 'R1', true],
      [2, 'R1', false],
      [3, 'R?', true],
      [4, 'R?', true]
    ];
    const found = check(s, parts);
    expect(found.map((m) => m.code).sort()).toEqual(['duplicateDesignator', 'noFootprint', 'unannotated', 'unannotated']);
    const dup = found.find((m) => m.code === 'duplicateDesignator')!;
    expect(dup.items).toEqual([2]);
    expect(dup.severity).toBe(ErcSeverity.Error);
    // A part without a pin is on no sheet.
    expect(found.find((m) => m.code === 'unannotated')!.sheet).toBe(0);
  });

  it('singleLabel: once per name, locals per sheet, power ports exempt', () => {
    const s = new Schematic();
    label(s, 1, 0, 0, 'A');
    label(s, 1, 10, 0, 'B');
    label(s, 2, 0, 0, 'B');
    label(s, 1, 20, 0, 'G', SheetLabelKind.Global);
    label(s, 1, 30, 0, 'P', SheetLabelKind.Power);
    label(s, 1, 40, 0, 'S', SheetLabelKind.Global);
    label(s, 2, 40, 0, 'S', SheetLabelKind.Global);
    const found = check(s).filter((m) => m.code === 'singleLabel');
    expect(found.map((m) => m.args[0]).sort()).toEqual(['A', 'B', 'B', 'G']);
  });

  it('multipleNames: two names of the top rank on one net', () => {
    const s = new Schematic();
    wire(s, 1, 0, 0, 10, 0);
    label(s, 1, 0, 0, 'X', SheetLabelKind.Global);
    label(s, 1, 10, 0, 'Y', SheetLabelKind.Global);
    label(s, 1, 5, 0, 'Z');
    const found = check(s).filter((m) => m.code === 'multipleNames');
    expect(found.length).toBe(1);
    expect(found[0].args).toEqual(['X', 'Y']);
    const ok = new Schematic();
    wire(ok, 1, 0, 0, 10, 0);
    label(ok, 1, 0, 0, 'X', SheetLabelKind.Global);
    label(ok, 1, 10, 0, 'Y');
    expect(check(ok).filter((m) => m.code === 'multipleNames').length).toBe(0);
  });

  it('danglingWire, and the markers are sorted by severity, sheet, y descending, x', () => {
    const s = new Schematic();
    wire(s, 1, 0, 0, 10, 0);
    junction(s, 1, 0, 0);
    noConnect(s, 1, 50, 50);
    const found = check(s);
    expect(found.map((m) => m.code)).toEqual(['noConnectAlone', 'danglingWire']);
    expect([found[0].y, found[1].y]).toEqual([50, 0]);
    expect(found.every((m) => m.severity === ErcSeverity.Warning)).toBe(true);
  });
});

const HIER = SheetLabelKind.Hierarchical;
const only = (s: Schematic, code: string) => check(s).filter((m) => m.code === code);

// Sheet 1 has a sheet symbol for sheet 2 with the pin SIG; sheet 2 has the hierarchical label SIG.
function hierarchy(pinName = 'SIG', labelName = 'SIG') {
  const s = new Schematic();
  const sym = sheetSymbol(s, 1, 2, [[pinName, 10, 0]]);
  label(s, 2, 0, 0, labelName, HIER);
  return { s, sym };
}

describe('the ERC of hierarchical sheets', () => {
  it('a matching pin and label are clean, and a lone hierarchical label is no singleLabel', () => {
    const { s } = hierarchy();
    const found = check(s).map((m) => m.code);
    expect(found).not.toContain('sheetPinUnmatched');
    expect(found).not.toContain('hierarchicalLabelUnmatched');
    expect(found).not.toContain('singleLabel');
    expect(found).not.toContain('sheetUsedTwice');
  });

  it('sheetPinUnmatched and hierarchicalLabelUnmatched, as errors', () => {
    const { s, sym } = hierarchy('SIG', 'OTHER');
    const pinMarker = only(s, 'sheetPinUnmatched');
    expect(pinMarker.length).toBe(1);
    expect(pinMarker[0].args).toEqual(['SIG', '2']);
    expect(pinMarker[0].severity).toBe(ErcSeverity.Error);
    expect(pinMarker[0].items).toEqual(sym.pins);
    expect([pinMarker[0].sheet, pinMarker[0].x, pinMarker[0].y]).toEqual([1, 10, 0]);
    const labelMarker = only(s, 'hierarchicalLabelUnmatched');
    expect(labelMarker.length).toBe(1);
    expect(labelMarker[0].args).toEqual(['OTHER', '2']);
    expect(labelMarker[0].sheet).toBe(2);
    expect(labelMarker[0].severity).toBe(ErcSeverity.Error);
  });

  it('a hierarchical label on a sheet no symbol uses is not checked', () => {
    const s = new Schematic();
    label(s, 2, 0, 0, 'SIG', HIER);
    expect(only(s, 'hierarchicalLabelUnmatched').length).toBe(0);
  });

  it('sheetUsedTwice marks the later symbol', () => {
    const { s } = hierarchy();
    const second = sheetSymbol(s, 3, 2, [['SIG', 1, 1]]);
    const found = only(s, 'sheetUsedTwice');
    expect(found.length).toBe(1);
    expect(found[0].items).toEqual([second.id]);
    expect(found[0].args).toEqual(['2']);
    expect(found[0].severity).toBe(ErcSeverity.Error);
  });
});

describe('the ERC of buses', () => {
  // A bus along y = 10 named D[0..1], and a wire from (5, 5) down to it carrying `name`.
  function onBusWire(name: string) {
    const s = new Schematic();
    bus(s, 1, [[0, 10, 20, 10]]);
    label(s, 1, 10, 10, 'D[0..1]');
    wire(s, 1, 5, 5, 5, 10);
    label(s, 1, 5, 5, name);
    return s;
  }

  it('busMemberUnknown fires for a name the bus does not list', () => {
    const found = only(onBusWire('D5'), 'busMemberUnknown');
    expect(found.length).toBe(1);
    expect(found[0].args).toEqual(['D5']);
    expect(found[0].severity).toBe(ErcSeverity.Error);
    expect(only(onBusWire('D1'), 'busMemberUnknown').length).toBe(0);
  });

  it('busMemberUnknown follows a braced list, and ignores a bus with no member label', () => {
    const s = new Schematic();
    bus(s, 1, [[0, 10, 20, 10]]);
    label(s, 1, 10, 10, '{SDA SCL}');
    wire(s, 1, 5, 5, 5, 10);
    label(s, 1, 5, 5, 'SCL');
    expect(only(s, 'busMemberUnknown').length).toBe(0);
    const unlabelled = new Schematic();
    bus(unlabelled, 1, [[0, 10, 20, 10]]);
    wire(unlabelled, 1, 5, 5, 5, 10);
    label(unlabelled, 1, 5, 5, 'ANY');
    expect(only(unlabelled, 'busMemberUnknown').length).toBe(0);
  });

  it('busLabelNotOnBus fires for a vector label on a plain wire, not on a bus', () => {
    const plain = new Schematic();
    wire(plain, 1, 0, 0, 10, 0);
    label(plain, 1, 5, 0, 'D[0..7]');
    const found = only(plain, 'busLabelNotOnBus');
    expect(found.length).toBe(1);
    expect(found[0].args).toEqual(['D[0..7]']);
    expect(found[0].severity).toBe(ErcSeverity.Error);
    expect(only(onBusWire('D0'), 'busLabelNotOnBus').length).toBe(0);
  });

  it('a bus label is no singleLabel', () => {
    expect(only(onBusWire('D0'), 'singleLabel').map((m) => m.args[0])).toEqual(['D0']);
  });
});

describe('the ERC of multi-unit parts', () => {
  const gate = (name: string, placed: boolean, hasPads = true) => Object.assign(new ErcGate(), { name, placed, hasPads });
  const part = (gates: ErcGate[]) => Object.assign(new ErcPart(), { part: 1, designator: 'U1', hasFootprint: true, gates });
  const run = (gates: ErcGate[]) => erc(new Schematic(), netlist(new Schematic()), [part(gates)]).filter((m) => m.code === 'unitNotPlaced');

  it('unitNotPlaced warns for an unplaced gate with pads', () => {
    const found = run([gate('A', true), gate('B', false)]);
    expect(found.length).toBe(1);
    expect(found[0].args).toEqual(['U1', 'B']);
    expect(found[0].severity).toBe(ErcSeverity.Warning);
  });

  it('is quiet when every gate is placed, or the unplaced one has no pads', () => {
    expect(run([gate('A', true), gate('B', true)]).length).toBe(0);
    expect(run([gate('A', true), gate('P', false, false)]).length).toBe(0);
    expect(run([]).length).toBe(0);
  });
});
