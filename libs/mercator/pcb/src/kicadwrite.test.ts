import { describe, expect, it } from 'vitest';
import { readKicadFootprint, readKicadSymbols } from './generated/kicad';
import {
  KicadOutBoard,
  KicadOutDesign,
  KicadOutFootprint,
  KicadOutInstance,
  KicadOutKeepOut,
  KicadOutLabel,
  KicadOutNet,
  KicadOutNetClass,
  KicadOutPadNet,
  KicadOutPolygon,
  KicadOutPoint,
  KicadOutProperty,
  KicadOutSheet,
  KicadOutSheetPort,
  KicadOutSheetSymbol,
  KicadOutSymbol,
  KicadOutText,
  KicadOutTrack,
  KicadOutVia,
  KicadOutWire,
  KicadOutZone,
  kicadCopperName,
  writeKicadProject,
} from './generated/kicadwrite';
import { PackAssembly, PackFootprint, PackLayerRole, PackPad, PackPadKind, PackPadShape, PackPin, PackPinType, PackShape, PackShapeKind, PackSymbol } from './generated/pack';
import { parseSExpr, SExpr } from './generated/sexpr';

// The KiCad 8 project writer (Mercator.Pcb/pg/kicadwrite.pg; #851 P8 I1). The design is written by hand here; the part files are read
// back with L3's readers, and the schematic and board with the S-expression parser.

const near = (actual: number, expected: number) => expect(actual).toBeCloseTo(expected, 6);

function assign<T extends object>(target: T, values: Partial<T>): T {
  return Object.assign(target, values);
}

function pin(number: string, name: string, x: number, y: number, rotation: number, pinType = PackPinType.Passive): PackPin {
  return assign(new PackPin(), { number, name, x, y, rotation, pinType, length: 2.54 });
}

function shape(values: Partial<PackShape>): PackShape {
  return assign(new PackShape(), values);
}

// A resistor: a box, two pins up and down, texts for the designator and the value.
function resistor(): KicadOutSymbol {
  const unit = assign(new PackSymbol(), { name: 'R' });
  unit.shapes.push(shape({ kind: PackShapeKind.Rect, role: PackLayerRole.Schematic, points: [-1.016, -2.54, 1.016, 2.54], width: 0.254 }));
  unit.shapes.push(shape({ kind: PackShapeKind.Text, role: PackLayerRole.Schematic, points: [2, 0], text: '{Designator}' }));
  unit.pins.push(pin('1', '~', 0, 2.54, Math.PI / 2));
  unit.pins.push(pin('2', '~', 0, -2.54, -Math.PI / 2));
  return assign(new KicadOutSymbol(), { name: 'R', prefix: 'R', description: 'Resistor', footprint: 'R_0603', units: [unit] });
}

// An op-amp of two gates: A has the inputs and the output, B too, so the units differ by their pin numbers.
function opamp(): KicadOutSymbol {
  const make = (inverting: string, plus: string, out: string) => {
    const unit = assign(new PackSymbol(), { name: 'OPA' });
    unit.shapes.push(shape({ kind: PackShapeKind.Polygon, role: PackLayerRole.Schematic, points: [-5.08, 5.08, 5.08, 0, -5.08, -5.08], width: 0.254, filled: true }));
    unit.pins.push(pin(plus, '+', -5.08, 2.54, Math.PI, PackPinType.Input));
    unit.pins.push(pin(inverting, '-', -5.08, -2.54, Math.PI, PackPinType.Input));
    unit.pins.push(pin(out, '~', 5.08, 0, 0, PackPinType.Output));
    return unit;
  };
  return assign(new KicadOutSymbol(), { name: 'OPA2', prefix: 'U', units: [make('2', '3', '1'), make('6', '5', '7')] });
}

function pad(values: Partial<PackPad>): PackPad {
  return assign(new PackPad(), values);
}

function r0603(): PackFootprint {
  const fp = assign(new PackFootprint(), { name: 'R_0603', description: 'Resistor 0603', keywords: 'R res', assembly: PackAssembly.Smd });
  fp.pads.push(pad({ number: '1', x: -0.825, y: 0, sizeX: 0.8, sizeY: 0.95, shape: PackPadShape.RoundRect, cornerRatio: 0.25 }));
  fp.pads.push(pad({ number: '2', x: 0.825, y: 0, sizeX: 0.8, sizeY: 0.95, shape: PackPadShape.RoundRect, cornerRatio: 0.25 }));
  fp.shapes.push(shape({ kind: PackShapeKind.Line, role: PackLayerRole.SilkTop, points: [-0.2, 0.7, 0.2, 0.7], width: 0.12 }));
  fp.shapes.push(shape({ kind: PackShapeKind.Rect, role: PackLayerRole.CourtyardTop, points: [-1.5, 0.8, 1.5, -0.8], width: 0.05 }));
  fp.shapes.push(shape({ kind: PackShapeKind.Text, role: PackLayerRole.FabTop, points: [0, 0], text: '{Designator}', height: 0.5, alignX: 0, alignY: 0 }));
  fp.shapes.push(shape({ kind: PackShapeKind.Text, role: PackLayerRole.SilkTop, points: [0, -1.5], text: '{Value}', height: 1, alignX: 0, alignY: 0 }));
  return fp;
}

// A header with a plated round hole, a slot, a custom and an octagon pad, an arc and a circle.
function odd(): PackFootprint {
  const fp = assign(new PackFootprint(), { name: 'ODD:1', assembly: PackAssembly.ThroughHole, inheritMask: false, maskExpansion: 0.05 });
  fp.pads.push(pad({ number: '1', kind: PackPadKind.ThroughHole, x: 0, y: 0, shape: PackPadShape.Round, sizeX: 1.7, sizeY: 1.7, drill: 1 }));
  fp.pads.push(pad({ number: '2', kind: PackPadKind.ThroughHole, x: 2.54, y: 0, shape: PackPadShape.Oblong, sizeX: 2.4, sizeY: 1.2, drill: 0.8, slotLength: 1.6 }));
  fp.pads.push(pad({ number: '3', x: 5, y: 1, shape: PackPadShape.Custom, sizeX: 1, sizeY: 1, outline: [-0.5, 0.5, -0.5, -0.5, 0.5, -0.5, 0.2, 0.5] }));
  fp.pads.push(pad({ number: '4', x: 7, y: 0, shape: PackPadShape.Octagon, sizeX: 1.5, sizeY: 1.5 }));
  fp.pads.push(pad({ number: '', kind: PackPadKind.Hole, x: 9, y: 0, shape: PackPadShape.Round, sizeX: 2, sizeY: 2, drill: 2 }));
  fp.pads.push(pad({ number: '5', x: 11, y: 0, bottom: true, sizeX: 1, sizeY: 1, rotation: Math.PI / 2 }));
  fp.shapes.push(shape({ kind: PackShapeKind.Circle, role: PackLayerRole.FabTop, points: [1, 1], radius: 0.5, width: 0.1, filled: true }));
  fp.shapes.push(shape({ kind: PackShapeKind.Arc, role: PackLayerRole.SilkTop, points: [0, 0], radius: 2, startAngle: 0, endAngle: Math.PI / 2, width: 0.1 }));
  fp.shapes.push(shape({ kind: PackShapeKind.Polygon, role: PackLayerRole.CourtyardTop, points: [0, 0, 1, 0, 1, 1], width: 0.05 }));
  fp.shapes.push(shape({ kind: PackShapeKind.Text, role: PackLayerRole.SilkTop, points: [3, 3], text: 'Hello "world"', height: 1.2, rotation: Math.PI / 2 }));
  return fp;
}

function point(x: number, y: number): KicadOutPoint {
  return assign(new KicadOutPoint(), { x, y });
}

function wire(x0: number, y0: number, x1: number, y1: number): KicadOutWire {
  return assign(new KicadOutWire(), { x0, y0, x1, y1 });
}

function design(): KicadOutDesign {
  const child = assign(new KicadOutSheet(), { name: 'Power', file: 'demo_power.kicad_sch' });
  child.instances.push(
    assign(new KicadOutInstance(), {
      reference: 'R1',
      value: '10k',
      symbol: 'R',
      footprint: 'R_0603',
      x: 50,
      y: 50,
      rotation: 90,
      fields: [assign(new KicadOutProperty(), { name: 'Tolerance', value: '1%' })],
    }),
  );
  child.instances.push(assign(new KicadOutInstance(), { reference: 'U1', value: 'OPA2', symbol: 'OPA2', unit: 2, x: 80, y: 50 }));
  child.wires.push(wire(50, 52.54, 60, 52.54), wire(60, 52.54, 60, 60));
  child.buses.push(wire(10, 10, 10, 20));
  child.busEntries.push(point(10, 12));
  child.junctions.push(point(60, 52.54));
  child.noConnects.push(point(70, 60));
  child.labels.push(
    assign(new KicadOutLabel(), { name: 'LOCAL', kind: 'local', x: 55, y: 52.54 }),
    assign(new KicadOutLabel(), { name: 'VCC', kind: 'global', shape: 'input', x: 60, y: 60, rotation: 90 }),
    assign(new KicadOutLabel(), { name: 'SIG', kind: 'hierarchical', shape: 'output', x: 20, y: 30, rotation: 180 }),
  );

  const root = assign(new KicadOutSheet(), { name: 'Root' });
  root.sheetSymbols.push(
    assign(new KicadOutSheetSymbol(), {
      name: 'Power',
      file: 'demo_power.kicad_sch',
      x: 20,
      y: 20,
      ports: [assign(new KicadOutSheetPort(), { name: 'SIG', shape: 'output', x: 45.4, y: 25, rotation: 0 })],
    }),
  );

  const board = new KicadOutBoard();
  board.copperCount = 4;
  board.thickness = 1.2;
  board.nets.push(assign(new KicadOutNet(), { id: 1, name: 'GND' }), assign(new KicadOutNet(), { id: 2, name: 'VCC' }));
  board.netClasses.push(assign(new KicadOutNetClass(), { name: 'Power', clearance: 0.3, trackWidth: 0.5, viaDiameter: 0.8, viaDrill: 0.4, nets: ['VCC'] }));
  board.footprints.push(
    assign(new KicadOutFootprint(), {
      reference: 'R1',
      value: '10k',
      footprint: 'R_0603',
      x: 20,
      y: 10,
      rotation: 90,
      padNets: [assign(new KicadOutPadNet(), { pad: '1', net: 1 }), assign(new KicadOutPadNet(), { pad: '2', net: 2 })],
    }),
  );
  board.footprints.push(assign(new KicadOutFootprint(), { reference: 'J1', value: 'HDR', footprint: 'ODD:1', x: 40, y: 30, bottom: true }));
  board.tracks.push(
    assign(new KicadOutTrack(), { net: 1, layer: kicadCopperName(0, 4), width: 0.25, x0: 19, y0: 10, x1: 30, y1: 10 }),
    assign(new KicadOutTrack(), { net: 2, layer: kicadCopperName(3, 4), width: 0.5, x0: 30, y0: 10, x1: 35, y1: 15, arc: true, mx: 33, my: 11 }),
  );
  board.vias.push(assign(new KicadOutVia(), { net: 1, x: 30, y: 10 }), assign(new KicadOutVia(), { net: 2, x: 31, y: 11, fromCopper: 0, toCopper: 1 }), assign(new KicadOutVia(), { net: 2, x: 32, y: 11, fromCopper: 0, toCopper: 1, micro: true }));
  board.zones.push(assign(new KicadOutZone(), { net: 1, copper: -1, points: [0, 0, 50, 0, 50, 40, 0, 40], priority: 1, clearance: 0.3, minWidth: 0.2, connection: 'solid' }));
  board.keepOuts.push(assign(new KicadOutKeepOut(), { points: [5, 5, 10, 5, 10, 10], copper: [0] }));
  board.outlines.push(assign(new KicadOutPolygon(), { points: [0, 0, 50, 0, 50, 40, 0, 40] }), assign(new KicadOutPolygon(), { points: [10, 10, 20, 10, 20, 20, 10, 20] }));
  board.texts.push(assign(new KicadOutText(), { layer: 'B.SilkS', text: 'REV A', x: 5, y: 35, height: 1.5 }));

  const out = assign(new KicadOutDesign(), { name: 'demo', sheets: [root, child], board });
  out.symbols.push(resistor(), opamp());
  out.footprints.push(r0603(), odd());
  return out;
}

const fileOf = (files: { name: string; text: string }[], name: string): string => {
  const found = files.find((file) => file.name === name);
  expect(found, name).toBeDefined();
  return found!.text;
};

function rootOf(text: string): SExpr {
  const parsed = parseSExpr(text);
  expect(parsed.error).toBe('');
  return parsed.root!;
}

describe('writeKicadProject', () => {
  const files = writeKicadProject(design());

  it('writes every file of the project', () => {
    expect(files.map((file) => file.name)).toEqual([
      'demo.kicad_pro',
      'demo.kicad_sch',
      'demo_power.kicad_sch',
      'demo.kicad_pcb',
      'demo.kicad_sym',
      'demo.pretty/R_0603.kicad_mod',
      'demo.pretty/ODD_1.kicad_mod',
      'sym-lib-table',
      'fp-lib-table',
    ]);
  });

  it('writes the same files twice', () => {
    expect(writeKicadProject(design())).toEqual(files);
  });

  it('writes a project file that is JSON, with the net classes, the patterns and the sheets', () => {
    const pro = JSON.parse(fileOf(files, 'demo.kicad_pro'));
    expect(pro.meta).toEqual({ filename: 'demo.kicad_pro', version: 1 });
    expect(pro.net_settings.classes.map((c: { name: string }) => c.name)).toEqual(['Default', 'Power']);
    expect(pro.net_settings.classes[1].track_width).toBe(0.5);
    expect(pro.net_settings.netclass_patterns).toEqual([{ netclass: 'Power', pattern: 'VCC' }]);
    expect(pro.board.design_settings.rules.min_clearance).toBe(0.127);
    expect(pro.sheets.map((s: string[]) => s[1])).toEqual(['Root', 'Power']);
  });

  it('writes the symbol library so that the reader gets the symbols back', () => {
    const conv = readKicadSymbols(fileOf(files, 'demo.kicad_sym'), 'demo');
    expect(conv.skipped.map((s) => s.reason)).toEqual([]);
    expect(conv.library.components.map((c) => c.name)).toEqual(['R', 'OPA2']);
    const r = conv.library.symbols.find((s) => s.name === 'R')!;
    expect(r.pins.map((p) => p.number)).toEqual(['1', '2']);
    // Pin 1 meets the body at (0, 2.54) and points to its free end (up, 90 degrees).
    near(r.pins[0].x, 0);
    near(r.pins[0].y, 2.54);
    near(r.pins[0].rotation, Math.PI / 2);
    near(r.pins[0].length, 2.54);
    const box = r.shapes.find((s) => s.kind === PackShapeKind.Rect)!;
    expect(box.points.map((v) => Math.round(v * 1000) / 1000)).toEqual([-1.016, -2.54, 1.016, 2.54]);
    near(box.width, 0.254);
    const component = conv.library.components.find((c) => c.name === 'R')!;
    expect(component.prefix).toBe('R');
    expect(component.description).toBe('Resistor');
    expect(component.footprints[0].footprint).toBe('demo:R_0603');
    // The two gates of the op-amp are two symbols, each with its pins.
    const gates = conv.library.symbols.filter((s) => s.name.startsWith('OPA2_'));
    expect(gates.map((g) => g.pins.map((p) => p.number))).toEqual([['3', '2', '1'], ['5', '6', '7']]);
    expect(gates[0].pins[2].pinType).toBe(PackPinType.Output);
    const triangle = gates[0].shapes.find((s) => s.kind === PackShapeKind.Polygon)!;
    expect(triangle.filled).toBe(true);
    expect(triangle.points.length).toBe(6);
  });

  it('writes footprint files that the reader gets back', () => {
    const conv = readKicadFootprint(fileOf(files, 'demo.pretty/R_0603.kicad_mod'), 'demo');
    expect(conv.skipped.map((s) => s.reason)).toEqual([]);
    const fp = conv.library.footprints[0];
    expect(fp.name).toBe('R_0603');
    expect(fp.description).toBe('Resistor 0603');
    expect(fp.keywords).toBe('R res');
    expect(fp.assembly).toBe(PackAssembly.Smd);
    expect(fp.pads.map((p) => [p.number, p.kind, p.shape])).toEqual([
      ['1', PackPadKind.Smd, PackPadShape.RoundRect],
      ['2', PackPadKind.Smd, PackPadShape.RoundRect],
    ]);
    near(fp.pads[0].x, -0.825);
    near(fp.pads[0].sizeY, 0.95);
    near(fp.pads[0].cornerRatio, 0.25);
    const line = fp.shapes.find((s) => s.role === PackLayerRole.SilkTop && s.kind === PackShapeKind.Line)!;
    // y is flipped in the file and flipped back by the reader.
    expect(line.points).toEqual([-0.2, 0.7, 0.2, 0.7]);
    const texts = fp.shapes.filter((s) => s.kind === PackShapeKind.Text).map((s) => [s.text, s.role]);
    expect(texts).toEqual([
      ['{Designator}', PackLayerRole.FabTop],
      ['{Value}', PackLayerRole.SilkTop],
    ]);
    expect(fp.shapes.find((s) => s.role === PackLayerRole.CourtyardTop)!.points).toEqual([-1.5, 0.8, 1.5, -0.8]);
  });

  it('writes the odd pads, the arc, the circle and the text so that the reader gets them back', () => {
    const conv = readKicadFootprint(fileOf(files, 'demo.pretty/ODD_1.kicad_mod'), 'demo');
    expect(conv.skipped.map((s) => s.reason)).toEqual([]);
    const fp = conv.library.footprints[0];
    expect(fp.name).toBe('ODD:1');
    expect(fp.assembly).toBe(PackAssembly.ThroughHole);
    expect(fp.inheritMask).toBe(false);
    near(fp.maskExpansion, 0.05);
    const [round, slot, custom, octagon, hole, bottom] = fp.pads;
    expect([round.kind, round.shape]).toEqual([PackPadKind.ThroughHole, PackPadShape.Round]);
    near(round.drill, 1);
    expect([slot.shape, slot.drill, slot.slotLength]).toEqual([PackPadShape.Oblong, 0.8, 1.6]);
    expect(custom.shape).toBe(PackPadShape.Custom);
    expect(custom.outline).toEqual([-0.5, 0.5, -0.5, -0.5, 0.5, -0.5, 0.2, 0.5]);
    // KiCad has no octagon: it is a custom pad of eight corners.
    expect(octagon.shape).toBe(PackPadShape.Custom);
    expect(octagon.outline.length).toBe(16);
    expect(hole.kind).toBe(PackPadKind.Hole);
    near(hole.drill, 2);
    expect(bottom.bottom).toBe(true);
    near(bottom.rotation, Math.PI / 2);
    const circle = fp.shapes.find((s) => s.kind === PackShapeKind.Circle)!;
    expect(circle.points).toEqual([1, 1]);
    near(circle.radius, 0.5);
    expect(circle.filled).toBe(true);
    const arc = fp.shapes.find((s) => s.kind === PackShapeKind.Arc)!;
    // The centre is found again from three rounded points.
    expect(arc.points[0]).toBeCloseTo(0, 4);
    expect(arc.radius).toBeCloseTo(2, 4);
    expect(arc.startAngle).toBeCloseTo(0, 4);
    expect(arc.endAngle).toBeCloseTo(Math.PI / 2, 4);
    const text = fp.shapes.find((s) => s.text === 'Hello "world"')!;
    expect(text.points).toEqual([3, 3]);
    near(text.height, 1.2);
    near(text.rotation, Math.PI / 2);
    expect(fp.shapes.find((s) => s.kind === PackShapeKind.Polygon)!.points).toEqual([0, 0, 1, 0, 1, 1]);
  });

  it('writes the root sheet with its sheet symbol and the child with its items', () => {
    const root = rootOf(fileOf(files, 'demo.kicad_sch'));
    expect(root.head()).toBe('kicad_sch');
    expect(root.childText('version')).toBe('20231120');
    expect(root.childText('generator')).toBe('mercator');
    expect(root.childText('paper')).toBe('A4');
    const sheet = root.child('sheet')!;
    expect(sheet.children('property').map((p) => [p.text(1), p.text(2)])).toEqual([
      ['Sheetname', 'Power'],
      ['Sheetfile', 'demo_power.kicad_sch'],
    ]);
    const port = sheet.child('pin')!;
    expect([port.text(1), port.text(2)]).toEqual(['SIG', 'output']);
    // y is negated in the file.
    near(sheet.child('at')!.number(2, 0), -20);
    near(port.child('at')!.number(2, 0), -25);
    expect(root.child('sheet_instances')!.child('path')!.childText('page')).toBe('1');

    const child = rootOf(fileOf(files, 'demo_power.kicad_sch'));
    const used = child.child('lib_symbols')!.children('symbol').map((s) => s.text(1));
    expect(used).toEqual(['demo:R', 'demo:OPA2']);
    const symbols = child.children('symbol');
    expect(symbols.length).toBe(2);
    const r1 = symbols[0];
    expect(r1.child('lib_id')!.text(1)).toBe('demo:R');
    expect([r1.child('at')!.number(1, 0), r1.child('at')!.number(2, 0), r1.child('at')!.number(3, 0)]).toEqual([50, -50, 90]);
    const fields = new Map(r1.children('property').map((p) => [p.text(1), p.text(2)]));
    expect(fields.get('Reference')).toBe('R1');
    expect(fields.get('Value')).toBe('10k');
    expect(fields.get('Footprint')).toBe('demo:R_0603');
    expect(fields.get('Tolerance')).toBe('1%');
    expect(r1.children('pin').map((p) => p.text(1))).toEqual(['1', '2']);
    expect(symbols[1].child('unit')!.text(1)).toBe('2');
    expect(symbols[1].children('pin').map((p) => p.text(1))).toEqual(['5', '6', '7']);
    // The instance's path leads through the sheet symbol of the root.
    const path = r1.child('instances')!.child('project')!.child('path')!;
    const sheetUuid = sheet.childText('uuid');
    expect(path.text(1)).toBe(`/${root.childText('uuid')}/${sheetUuid}`);
    expect(path.childText('reference')).toBe('R1');

    expect(child.children('wire').length).toBe(2);
    const first = child.child('wire')!.child('pts')!.children('xy');
    expect([first[0].number(1, 0), first[0].number(2, 0), first[1].number(1, 0), first[1].number(2, 0)]).toEqual([50, -52.54, 60, -52.54]);
    expect(child.children('bus').length).toBe(1);
    expect(child.children('bus_entry').length).toBe(1);
    expect(child.children('junction').length).toBe(1);
    expect(child.children('no_connect').length).toBe(1);
    expect(child.children('label').map((l) => l.text(1))).toEqual(['LOCAL']);
    const global = child.child('global_label')!;
    expect([global.text(1), global.child('shape')!.text(1), global.child('at')!.number(3, 0)]).toEqual(['VCC', 'input', 90]);
    expect(global.child('property')!.text(2)).toBe('${INTERSHEET_REFS}');
    expect(child.child('hierarchical_label')!.text(1)).toBe('SIG');
    expect(child.child('sheet_instances')!.child('path')!.childText('page')).toBe('2');
  });

  it('writes the board with its layers, nets, footprints, tracks, vias, zones and edge', () => {
    const board = rootOf(fileOf(files, 'demo.kicad_pcb'));
    expect(board.head()).toBe('kicad_pcb');
    expect(board.childText('version')).toBe('20240108');
    expect(board.childText('generator')).toBe('mercator');
    near(board.child('general')!.child('thickness')!.number(1, 0), 1.2);
    const layers = board.child('layers')!.items.filter((item) => item.isList).map((item) => item.text(1));
    expect(layers.slice(0, 4)).toEqual(['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu']);
    expect(layers).toContain('Edge.Cuts');
    expect(board.child('layers')!.items[2].head()).toBe('1');
    expect(board.children('net').map((n) => [n.text(1), n.text(2)])).toEqual([['0', ''], ['1', 'GND'], ['2', 'VCC']]);

    const [r1, j1] = board.children('footprint');
    expect(r1.text(1)).toBe('demo:R_0603');
    expect(r1.childText('layer')).toBe('F.Cu');
    expect([r1.child('at')!.number(1, 0), r1.child('at')!.number(2, 0), r1.child('at')!.number(3, 0)]).toEqual([20, -10, 90]);
    const refs = new Map(r1.children('property').map((p) => [p.text(1), p.text(2)]));
    expect(refs.get('Reference')).toBe('R1');
    expect(refs.get('Value')).toBe('10k');
    const pads = r1.children('pad');
    expect(pads.map((p) => [p.text(1), p.child('net')!.text(1), p.child('net')!.text(2)])).toEqual([['1', '1', 'GND'], ['2', '2', 'VCC']]);
    // A pad's angle on the board includes the footprint's turn.
    expect(pads[0].child('at')!.number(3, 0)).toBe(90);
    expect(pads[0].child('layers')!.items.slice(1).map((l) => l.atom)).toEqual(['F.Cu', 'F.Paste', 'F.Mask']);
    expect(j1.childText('layer')).toBe('B.Cu');
    // A footprint on the bottom has its layers swapped and its x mirrored.
    expect(j1.child('fp_circle')!.childText('layer')).toBe('B.Fab');
    expect(j1.children('pad')[1].child('at')!.number(1, 0)).toBe(-2.54);
    expect(j1.children('pad')[5].child('layers')!.items.slice(1).map((l) => l.atom)).toEqual(['F.Cu', 'F.Paste', 'F.Mask']);

    const [t1, arc] = [board.child('segment')!, board.child('arc')!];
    expect([t1.childText('layer'), t1.child('width')!.number(1, 0), t1.child('net')!.number(1, 0)]).toEqual(['F.Cu', 0.25, 1]);
    expect(arc.child('mid')!.number(2, 0)).toBe(-11);
    expect(arc.childText('layer')).toBe('B.Cu');
    const [through, blind, micro] = board.children('via');
    expect([micro.has('micro'), micro.has('blind')]).toEqual([true, false]);
    expect(through.has('blind')).toBe(false);
    expect(blind.has('blind')).toBe(true);
    expect(blind.child('layers')!.items.slice(1).map((l) => l.atom)).toEqual(['F.Cu', 'In1.Cu']);

    const [zone, keepout] = board.children('zone');
    expect([zone.childText('net_name'), zone.childText('layer')]).toEqual(['GND', 'B.Cu']);
    expect(zone.child('priority')!.text(1)).toBe('1');
    expect(zone.child('connect_pads')!.text(1)).toBe('yes');
    expect(zone.child('polygon')!.child('pts')!.children('xy').length).toBe(4);
    expect(keepout.child('keepout')!.child('tracks')!.text(1)).toBe('not_allowed');
    expect(keepout.child('layers')!.text(1)).toBe('F.Cu');

    // The edge and the cut-out are lines on Edge.Cuts: four each.
    const edge = board.children('gr_line').filter((line) => line.childText('layer') === 'Edge.Cuts');
    expect(edge.length).toBe(8);
    const text = board.child('gr_text')!;
    expect([text.text(1), text.childText('layer')]).toEqual(['REV A', 'B.SilkS']);
    expect(text.child('effects')!.child('justify')!.has('mirror')).toBe(true);
  });

  it('writes a part on the bottom, a quarter turn round, so that each pad is where the board has it', () => {
    const turned = design();
    Object.assign(turned.board!.footprints[1], { rotation: 90 });
    const written = rootOf(fileOf(writeKicadProject(turned), 'demo.kicad_pcb')).children('footprint')[1];
    const numbers = (at: SExpr): number[] => [1, 2, 3].map((index) => at.number(index, 0));
    const [x, y, angle] = numbers(written.child('at')!);
    const a = (angle * Math.PI) / 180;
    const pads = written.children('pad').map((item) => {
      const [px, py] = numbers(item.child('at')!);
      // KiCad's y runs down, and its angles go counter-clockwise on the screen.
      return [x + px * Math.cos(a) + py * Math.sin(a), -(y - px * Math.sin(a) + py * Math.cos(a))];
    });
    // Mirrored about its upright axis, then turned: (px, py) of the footprint goes to (-py, -px) from its place (40, 30).
    odd().pads.forEach((drawn, at) => {
      near(pads[at][0], 40 - drawn.y);
      near(pads[at][1], 30 - drawn.x);
    });
  });

  // docs/mercator_pcb_quality_PRD.md §4.7 Q-D38: what AISLER reads from the board alone.
  describe('for who reads the board alone', () => {
    const footprints = (change: (board: KicadOutBoard) => void): SExpr[] => {
      const made = design();
      change(made.board!);
      return rootOf(fileOf(writeKicadProject(made), 'demo.kicad_pcb')).children('footprint');
    };
    const attributesOf = (footprint: SExpr): string[] => footprint.child('attr')?.items.slice(1).map((item) => item.atom) ?? [];

    it('has the fields of a part, and none in the place of KiCad\'s own', () => {
      const fields = [['MPN', 'RC0603FR-0710KL'], ['Value', 'no'], ['Reference', 'no']].map(([name, value]) => assign(new KicadOutProperty(), { name, value }));
      const [r1] = footprints((board) => Object.assign(board.footprints[0], { fields }));
      expect(r1.children('property').filter((p) => ['MPN', 'Value', 'Reference'].includes(p.text(1))).map((p) => [p.text(1), p.text(2)])).toEqual([['Reference', 'R1'], ['Value', '10k'], ['MPN', 'RC0603FR-0710KL']]);
    });

    it('says which part is not placed, beside how it is mounted', () => {
      const [placed] = footprints(() => undefined);
      const [left] = footprints((board) => Object.assign(board.footprints[0], { dnp: true }));
      expect(attributesOf(placed)).not.toContain('dnp');
      expect(attributesOf(left)).toEqual([...attributesOf(placed), 'dnp']);
    });

    it('says that a mounting hole is no part', () => {
      const [hole] = footprints((board) => Object.assign(board.footprints[0], { boardOnly: true, reference: '' }));
      expect(attributesOf(hole)).toEqual(['board_only', 'exclude_from_pos_files', 'exclude_from_bom']);
    });
  });

  it('writes the library tables that point at the project\'s own library', () => {
    expect(fileOf(files, 'sym-lib-table')).toContain('${KIPRJMOD}/demo.kicad_sym');
    expect(fileOf(files, 'fp-lib-table')).toContain('${KIPRJMOD}/demo.pretty');
    expect(rootOf(fileOf(files, 'fp-lib-table')).head()).toBe('fp_lib_table');
  });

  it('writes a project for an empty design without throwing', () => {
    const empty = writeKicadProject(new KicadOutDesign());
    expect(empty.map((f) => f.name)).toEqual(['design.kicad_pro', 'design.kicad_sch', 'design.kicad_pcb', 'design.kicad_sym', 'sym-lib-table', 'fp-lib-table']);
    for (const file of empty) {
      if (file.name.startsWith('design.kicad_s') || file.name.endsWith('.kicad_pcb')) expect(parseSExpr(file.text).error).toBe('');
    }
    expect(JSON.parse(empty[0].text).meta.version).toBe(1);
  });
});
