import { describe, expect, it } from 'vitest';
import { easyedaKind, readEasyedaDesign, readEasyedaPart } from './generated/easyeda';
import { ImportedLabelKind } from './generated/importdesign';
import { PackLayerRole, PackPadKind, PackPadShape, PackPinType, PackShapeKind } from './generated/pack';
import { API_FOOTPRINT_STRING, API_SYMBOL, BOARD, BOARD_INNER, FOOTPRINT, PROJECT, SCHEMATIC, SYMBOL } from './easyeda.testing';

// EasyEDA Standard's source JSON into the pack format and into an imported design (Mercator.Pcb/pg/easyeda.pg; docs/mercator_pcb_PRD.md
// §2.4, §5.11 I4). Every fixture is written by hand (easyeda.testing.ts): no file of EasyEDA's is in this repository.

const near = (actual: number, expected: number) => expect(actual).toBeCloseTo(expected, 5);

describe('easyedaKind', () => {
  it('routes a file by what it is', () => {
    expect(easyedaKind(SYMBOL)).toBe('symbol');
    expect(easyedaKind(FOOTPRINT)).toBe('footprint');
    expect(easyedaKind(SCHEMATIC)).toBe('schematic');
    expect(easyedaKind(BOARD)).toBe('board');
    expect(easyedaKind(API_SYMBOL)).toBe('symbol');
    expect(easyedaKind(API_FOOTPRINT_STRING)).toBe('footprint');
    expect(easyedaKind(PROJECT)).toBe('schematic');
  });

  it('answers "" for what is not EasyEDA', () => {
    for (const text of ['', 'not json', '[1]', '{}', '{"a":1}', '{"head":{"docType":"9"},"shape":[]}', '<eagle/>']) expect(easyedaKind(text), text).toBe('');
  });

  it('guesses a file without a document type from its shapes', () => {
    expect(easyedaKind(JSON.stringify({ shape: ['P~show~0~1~0~0~0~a~0^^0~0'] }))).toBe('symbol');
    expect(easyedaKind(JSON.stringify({ shape: ['PAD~RECT~0~0~1~1~1~~1~0~~0~a~0~~Y~0'] }))).toBe('footprint');
    expect(easyedaKind(JSON.stringify({ shape: ['W~0 0 10 0~#000~1~0~none~a~0'] }))).toBe('schematic');
    expect(easyedaKind(JSON.stringify({ shape: ['TRACK~1~1~~0 0 10 0~a~0', 'PAD~RECT~0~0~1~1~1~~1~0~~0~a~0~~Y~0'] }))).toBe('board');
  });
});

describe('readEasyedaPart: a symbol', () => {
  const { library, skipped } = readEasyedaPart(SYMBOL, 'mine');

  it('names the part and makes a component with one gate', () => {
    expect(skipped).toEqual([]);
    expect(library.name).toBe('mine');
    expect(library.source).toBe('own');
    expect(library.symbols.map((s) => s.name)).toEqual(['R']);
    const c = library.components[0];
    expect([c.name, c.prefix]).toEqual(['R', 'R']);
    expect([c.gates[0].name, c.gates[0].symbol]).toEqual(['A', 'mine:R']);
  });

  it('reads its pins about the body, y up, with the body end as the location', () => {
    const [one, two] = library.symbols[0].pins;
    expect([one.number, one.name, one.pinType, one.showName, one.showNumber]).toEqual(['1', 'A', PackPinType.Unspecified, true, true]);
    near(one.x, -2.54);
    near(one.y, 0);
    // Exactly: a rounded angle puts a long pin's end off the grid (#942).
    expect(one.rotation).toBe(Math.PI);
    near(one.length, 5.08);
    expect([two.number, two.name, two.pinType, two.showName]).toEqual(['2', 'B', PackPinType.Bidirectional, false]);
    near(two.x, 2.54);
    near(two.rotation, 0);
  });

  it('reads its graphics: a rectangle, the value text as a placeholder and an arc as lines', () => {
    const shapes = library.symbols[0].shapes;
    expect(shapes.every((s) => s.role === PackLayerRole.Schematic)).toBe(true);
    const rect = shapes.find((s) => s.kind === PackShapeKind.Rect)!;
    expect(rect.points.map((p) => Math.round(p * 100) / 100)).toEqual([-2.54, 2.54, 2.54, -2.54]);
    const text = shapes.find((s) => s.kind === PackShapeKind.Text)!;
    expect(text.text).toBe('{Value}');
    expect(text.alignX).toBe(0);
    near(text.points[1], 3.81);
    expect(shapes.filter((s) => s.kind === PackShapeKind.Line).length).toBeGreaterThan(2);
  });

  it('reads the API wrapper, with its document inside as an object or as text', () => {
    expect(readEasyedaPart(API_SYMBOL, 'a').library.symbols.length).toBe(1);
    expect(readEasyedaPart(API_FOOTPRINT_STRING, 'a').library.footprints.length).toBe(1);
  });
});

describe('readEasyedaPart: a footprint', () => {
  const { library, skipped } = readEasyedaPart(FOOTPRINT, 'mine');
  const fp = library.footprints[0];

  it('names it from its package and lists what it left out', () => {
    expect(fp.name).toBe('DIP2');
    expect(skipped.map((s) => [s.kind, s.reason])).toEqual([['footprint', "converted without the footprint's 3D model"]]);
  });

  it('reads a plated round pad, an oblong slot pad, a polygon pad and a hole', () => {
    expect(fp.pads.length).toBe(4);
    const [a, b, c, hole] = fp.pads;
    expect([a.number, a.kind, a.shape]).toEqual(['1', PackPadKind.ThroughHole, PackPadShape.Round]);
    near(a.sizeX, 2.032);
    near(a.drill, 1.016);
    near(a.x, 0);
    expect([b.shape, b.kind]).toEqual([PackPadShape.Oblong, PackPadKind.ThroughHole]);
    near(b.x, 12.7);
    near(b.sizeX, 3.048);
    near(b.slotLength, 1.016);
    expect([c.kind, c.shape]).toEqual([PackPadKind.Smd, PackPadShape.Custom]);
    near(c.x, 6.35);
    near(c.y, -5.08);
    expect(c.outline.map((v) => Math.round(v * 100) / 100)).toEqual([-1.27, 1.27, 1.27, 1.27, 1.27, -1.27, -1.27, -1.27]);
    near(c.sizeX, 2.54);
    expect(hole.kind).toBe(PackPadKind.Hole);
    near(hole.drill, 1.016);
    near(hole.y, 5.08);
  });

  it('reads the silkscreen circle on its layer', () => {
    const circle = fp.shapes.find((s) => s.kind === PackShapeKind.Circle)!;
    expect(circle.role).toBe(PackLayerRole.SilkTop);
    near(circle.radius, 1.27);
    near(circle.width, 0.254);
  });
});

describe('readEasyedaPart: what it refuses', () => {
  it('skips a file that is not EasyEDA, with the reason', () => {
    const r = readEasyedaPart('not json', 'x');
    expect(r.library.symbols.length + r.library.footprints.length).toBe(0);
    expect(r.skipped.length).toBe(1);
    expect(r.skipped[0].reason).toContain('Not an EasyEDA file');
    expect(readEasyedaPart('{"a":1}', 'x').skipped[0].reason).toContain('Not an EasyEDA document');
  });

  it('skips a design file, which is imported as a design', () => {
    expect(readEasyedaPart(SCHEMATIC, 'x').skipped[0].reason).toContain('schematic');
    expect(readEasyedaPart(BOARD, 'x').skipped[0].reason).toContain('board');
  });
});

describe('readEasyedaDesign: a schematic', () => {
  const conv = readEasyedaDesign(SCHEMATIC, '', 'demo');
  const d = conv.design;

  it('reads the parts, once per symbol, with the designators and values of their texts', () => {
    expect(conv.error).toBe('');
    expect(d.name).toBe('demo');
    expect(d.board).toBeNull();
    expect(d.libraries.length).toBe(1);
    expect(d.libraries[0].symbols.length).toBe(1);
    expect(d.libraries[0].components.map((c) => [c.name, c.prefix])).toEqual([['R', 'R']]);
    expect(d.parts.map((p) => [p.designator, p.value, p.component])).toEqual([
      ['R1', '10k', 'demo:R'],
      ['R2', '4k7', 'demo:R'],
    ]);
    expect(d.parts[0].parameters.map((p) => p.name)).toEqual([]);
  });

  it('places the gates, and the wires, labels, flag and junction in mm, y up', () => {
    expect(d.sheets.length).toBe(1);
    const sheet = d.sheets[0];
    const [i1, i2] = sheet.instances;
    near(i1.x, 127);
    near(i1.y, -76.2);
    near(i2.x, 152.4);
    expect([i1.gate, i1.part, i1.mirrored]).toEqual(['A', 'R1', false]);
    expect(sheet.wires.length).toBe(1);
    near(sheet.wires[0].x1, 134.62);
    near(sheet.wires[0].x2, 144.78);
    near(sheet.wires[0].y1, -76.2);
    expect(sheet.labels.map((l) => [l.name, l.kind])).toEqual([
      ['NET1', ImportedLabelKind.Local],
      ['GND', ImportedLabelKind.Power],
    ]);
    expect(sheet.junctions.length).toBe(1);
    near(sheet.junctions[0].x, 139.7);
    expect(sheet.graphics.map((g) => g.text)).toEqual(['Hello']);
  });

  it('puts a pin where the wire ends: the instance plus the symbol pin end', () => {
    const pin = d.libraries[0].symbols[0].pins[1];
    // R1's pin 2 has its free end at (530, 300): the body end -2.54 + length 5.08 along the pin's outward direction.
    near(d.sheets[0].instances[0].x + pin.x + Math.cos(pin.rotation) * pin.length, 134.62);
  });

  it('reports what it left out', () => {
    expect(conv.skipped.map((s) => s.reason)).toEqual(['converted without a bus']);
    expect(conv.skipped[0].kind).toBe('design');
  });
});

describe('readEasyedaDesign: a board', () => {
  const conv = readEasyedaDesign('', BOARD, 'b');
  const d = conv.design;
  const board = d.board!;

  it('reads its edge, tracks, via, hole, pour and rules in mm', () => {
    expect(conv.error).toBe('');
    expect(board.copperCount).toBe(2);
    const xs = board.outline.filter((_, i) => i % 2 === 0);
    const ys = board.outline.filter((_, i) => i % 2 === 1);
    near(Math.min(...xs), 1016);
    near(Math.max(...xs), 1041.4);
    near(Math.max(...ys), -762);
    near(Math.min(...ys), -787.4);
    expect(board.tracks.length).toBe(1);
    const t = board.tracks[0];
    expect([t.net, t.copper]).toEqual(['NET1', 0]);
    near(t.width, 0.508);
    expect(t.points.map((p) => Math.round(p * 100) / 100)).toEqual([1018.54, -764.54, 1028.7, -764.54]);
    const v = board.vias[0];
    near(v.diameter, 0.762);
    near(v.drill, 0.6096);
    expect([v.fromCopper, v.toCopper]).toEqual([0, 1]);
    near(board.holes[0].drill, 0.762);
    const z = board.zones[0];
    expect([z.net, z.copper, z.thermal]).toEqual(['GND', 1, true]);
    near(z.clearance, 2.54);
    near(board.rules.clearance, 1.524);
  });

  it('keeps one footprint for two placements of a package, the bottom one mirrored back', () => {
    expect(d.libraries[0].footprints.map((f) => f.name)).toEqual(['R0603']);
    const fp = d.libraries[0].footprints[0];
    expect(fp.pads.map((p) => [p.number, p.bottom])).toEqual([
      ['1', false],
      ['2', false],
    ]);
    near(fp.pads[1].x, 5.08);
    near(fp.pads[0].sizeY, 3.048);
    const [p1, p2] = board.placements;
    expect([p1.part, p1.bottom, p2.part, p2.bottom]).toEqual(['R1', false, 'R2', true]);
    near(p1.x, 1023.62);
    near(p1.y, -764.54);
    near(p1.rotation, -Math.PI / 2);
    expect(d.parts.map((p) => [p.designator, p.component, p.footprint])).toEqual([
      ['R1', '', 'b:R0603'],
      ['R2', '', 'b:R0603'],
    ]);
    expect(board.padNets.map((n) => [n.net, n.part, n.pad])).toEqual([
      ['NET1', 'R1', '1'],
      ['NET1', 'R2', '1'],
    ]);
  });

  it('counts the inner copper layers it finds', () => {
    const inner = readEasyedaDesign('', BOARD_INNER, 'b').design.board!;
    expect(inner.copperCount).toBe(4);
    expect(inner.tracks.map((t) => t.copper)).toEqual([0, 1]);
    expect(inner.vias[0].toCopper).toBe(3);
  });
});

describe('readEasyedaDesign: both files', () => {
  it('joins a part of the schematic to its footprint on the board by designator', () => {
    const conv = readEasyedaDesign(SCHEMATIC, BOARD, 'd');
    const d = conv.design;
    expect(conv.error).toBe('');
    expect(d.parts.map((p) => [p.designator, p.component, p.footprint])).toEqual([
      ['R1', 'd:R', 'd:R0603'],
      ['R2', 'd:R', 'd:R0603'],
    ]);
    expect(d.libraries.length).toBe(1);
    expect(d.sheets.length).toBe(1);
    expect(d.board!.placements.length).toBe(2);
  });

  it('reads a project file given as either argument', () => {
    const d = readEasyedaDesign(PROJECT, '', 'p').design;
    expect(d.sheets.length).toBe(1);
    expect(d.board).not.toBeNull();
    expect(d.parts.length).toBe(2);
  });
});

describe('readEasyedaDesign: what it refuses', () => {
  it('gives an error with its reason, never throws', () => {
    expect(readEasyedaDesign('', '', 'x').error).toContain('no file');
    expect(readEasyedaDesign('{', '', 'x').error).toMatch(/^The schematic: /);
    expect(readEasyedaDesign('', '[1]', 'x').error).toMatch(/^The board: /);
    expect(readEasyedaDesign(SYMBOL, '', 'x').error).toContain('no schematic and no board');
    expect(readEasyedaDesign('', '{"a":1}', 'x').error).toContain('Not an EasyEDA document');
  });
});
