import { describe, expect, it } from 'vitest';
import { readEagleDesign, readEagleLibrary } from './generated/eagle';
import { ImportedLabelKind } from './generated/importdesign';
import { PackAssembly, PackLayerRole, PackPadKind, PackPadShape, PackPinType, PackShapeKind } from './generated/pack';
import { BRD, LBR, SCH } from './eagle.testing';

// EAGLE's files into the pack format and into an imported design (Mercator.Pcb/pg/eagle.pg; docs/mercator_pcb_PRD.md §2.4, §5.4). Every
// fixture is written by hand (eagle.testing.ts): no file of an EAGLE library is in this repository.

const near = (actual: number, expected: number) => expect(actual).toBeCloseTo(expected, 6);

describe('readEagleLibrary', () => {
  const { library, skipped } = readEagleLibrary(LBR, 'test');

  it('names the library and keeps no licence of its own', () => {
    expect(library.name).toBe('test');
    expect(library.source).toBe('own');
    expect(library.licence).toBe('');
    expect(library.symbols.length).toBe(1);
    expect(library.footprints.map((f) => f.name)).toEqual(['R0603', 'DIP2']);
    expect(library.components.length).toBe(1);
  });

  it('reads a symbol: its graphics, text placeholders and pins turned about the body', () => {
    const symbol = library.symbols[0];
    expect(symbol.shapes.filter((s) => s.kind === PackShapeKind.Line).length).toBe(4);
    expect(symbol.shapes.every((s) => s.role === PackLayerRole.Schematic)).toBe(true);
    const texts = symbol.shapes.filter((s) => s.kind === PackShapeKind.Text);
    expect(texts.map((t) => t.text)).toEqual(['{Designator}', '{Value}']);
    expect(texts[0].alignX).toBe(0);
    expect(texts[0].alignY).toBe(-1);
    expect(texts[0].height).toBe(1.778);
    // The pin's x, y is its free end: 1 at (-5.08, 0) runs 2.54 to the body at (-2.54, 0), and points back out to the left.
    const [one, two] = symbol.pins;
    expect([one.number, one.name, one.pinType]).toEqual(['1', '1', PackPinType.Passive]);
    near(one.x, -2.54);
    near(one.y, 0);
    near(one.rotation, Math.PI);
    near(one.length, 2.54);
    expect(one.showName).toBe(false);
    expect(one.showNumber).toBe(false);
    near(two.x, 2.54);
    near(two.rotation, 0);
  });

  it('reads an SMD package: pads, rounded corners, layers by number, text placeholders and an arc', () => {
    const fp = library.footprints[0];
    expect(fp.description).toBe('RESISTOR 0603');
    expect(fp.pads.length).toBe(2);
    const [p1, p2] = fp.pads;
    expect([p1.number, p1.kind, p1.shape, p1.bottom]).toEqual(['1', PackPadKind.Smd, PackPadShape.RoundRect, false]);
    near(p1.cornerRatio, 0.125);
    near(p1.sizeX, 0.9);
    near(p1.sizeY, 0.95);
    near(p1.x, -0.8);
    expect(p2.shape).toBe(PackPadShape.Rect);
    const roles = fp.shapes.map((s) => s.role);
    expect(roles).toContain(PackLayerRole.FabTop);
    expect(roles).toContain(PackLayerRole.CourtyardTop);
    expect(roles).toContain(PackLayerRole.SilkTop);
    const arc = fp.shapes.find((s) => s.kind === PackShapeKind.Arc)!;
    expect(arc.role).toBe(PackLayerRole.SilkTop);
    // A 90 degree arc over a chord of 0.6 has the radius 0.6 / sqrt(2), and its centre below the chord.
    near(arc.radius, 0.6 / Math.SQRT2);
    near(arc.points[0], 0);
    near(arc.points[1], 0.9);
    near(arc.endAngle - arc.startAngle, Math.PI / 2);
    expect(fp.shapes.filter((s) => s.kind === PackShapeKind.Text).map((s) => s.text)).toEqual(['{Designator}', '{Value}']);
    expect(fp.assembly).toBe(PackAssembly.Auto);
  });

  it('reads a through-hole package: square, long and auto-sized pads, a hole, a disc, a polygon', () => {
    const fp = library.footprints[1];
    const [a, b, hole] = fp.pads;
    expect([a.kind, a.shape]).toEqual([PackPadKind.ThroughHole, PackPadShape.Rect]);
    near(a.drill, 0.8);
    // No diameter: the drill and a ring of a quarter of it, at least 10 mil.
    near(a.sizeX, 0.8 + 2 * 0.254);
    expect(b.shape).toBe(PackPadShape.Oblong);
    near(b.sizeX, 3.2);
    near(b.sizeY, 1.6);
    near(b.rotation, Math.PI / 2);
    expect([hole.kind, hole.shape]).toEqual([PackPadKind.Hole, PackPadShape.Round]);
    near(hole.drill, 1.2);
    expect(fp.shapes.find((s) => s.kind === PackShapeKind.Circle)!.filled).toBe(false);
    expect(fp.shapes.find((s) => s.kind === PackShapeKind.Polygon)!.points.length).toBe(6);
    expect(fp.shapes.find((s) => s.kind === PackShapeKind.Rect)!.role).toBe(PackLayerRole.KeepOut);
  });

  it('reads a device set: gates, the pin-to-pad map, the prefix and the parameters', () => {
    const [set] = library.components;
    expect([set.name, set.prefix]).toEqual(['R', 'R']);
    expect(set.description).toBe('Resistor');
    expect(set.gates.map((g) => [g.name, g.symbol])).toEqual([['G$1', 'test:R']]);
    expect(set.footprints.length).toBe(1);
    expect(set.footprints[0].footprint).toBe('test:R0603');
    expect(set.footprints[0].pinPads.map((m) => [m.gate, m.pin, m.pads])).toEqual([
      ['G$1', '1', ['1']],
      ['G$1', '2', ['2']],
    ]);
    expect(set.parameters.map((p) => [p.name, p.value])).toEqual([['Value', ''], ['MPN', 'RC0603']]);
  });

  it('lists what it left out, and never drops a part silently', () => {
    expect(skipped.map((s) => [s.name, s.kind, s.reason])).toEqual([['DIP2', 'footprint', "converted without a 'dimension' element"]]);
  });

  it('skips a component whose gate names a missing symbol, with the reason', () => {
    const broken = LBR.replace('<gate name="G$1" symbol="R"', '<gate name="G$1" symbol="Q"');
    const result = readEagleLibrary(broken, 'test');
    expect(result.library.components.length).toBe(0);
    expect(result.skipped.some((s) => s.kind === 'component' && s.reason.includes("names the symbol 'Q'"))).toBe(true);
  });

  it('refuses a binary file of EAGLE 5, a file of version 5, text that is not EAGLE and a file of the wrong kind, with the reason', () => {
    const reason = (text: string) => readEagleLibrary(text, 'x').skipped[0].reason;
    expect(reason('\u0010\u0080\u0000\u0000binary')).toContain('binary EAGLE file, from EAGLE 5 or before');
    expect(reason('<?xml version="1.0"?><eagle version="5.12.0"><drawing/></eagle>')).toContain('Only version 6 and later write XML');
    expect(reason('<html/>')).toContain('not an EAGLE file');
    expect(reason('not xml at all')).toContain('not XML');
    expect(reason('')).toContain('empty');
    expect(reason(SCH)).toContain('not an EAGLE library file');
  });
});

describe('readEagleDesign', () => {
  it('reads a schematic: the libraries it uses, its parts, and a sheet', () => {
    const { design, error, skipped } = readEagleDesign(SCH, '', 'Test');
    expect(error).toBe('');
    expect(skipped).toEqual([]);
    expect(design.name).toBe('Test');
    expect(design.board).toBeNull();
    expect(design.libraries.map((l) => l.name)).toEqual(['rcl', 'supply1']);
    // The ground symbol is a power label, not a part.
    expect(design.parts.map((p) => [p.designator, p.value, p.component, p.footprint])).toEqual([
      ['R1', '10k', 'rcl:R', 'rcl:R0603'],
      ['R2', 'R0603', 'rcl:R', 'rcl:R0603'],
    ]);
    expect(design.sheets.length).toBe(1);
    const sheet = design.sheets[0];
    expect(sheet.name).toBe('Sheet 1');
    expect(sheet.instances.map((i) => [i.part, i.gate, i.x, i.y, i.mirrored])).toEqual([
      ['R1', 'G$1', 50.8, 25.4, false],
      ['R2', 'G$1', 76.2, 25.4, true],
    ]);
    near(sheet.instances[0].rotation, Math.PI / 2);
    expect(sheet.wires.length).toBe(5);
    expect(sheet.junctions.map((j) => [j.x, j.y])).toEqual([[50.8, 38.1]]);
    expect(sheet.graphics.length).toBe(1);
    expect(sheet.graphics[0].text).toBe('Test sheet');
  });

  // docs/mercator_pcb_quality_PRD.md §4.7 Q-D38: a maker's number is mostly a device's, in the technology the part has.
  it('gives a part the attributes of its device, its own in their place, and leaves those of every device with the component', () => {
    const second = `<device name="0402" package="R0603"><connects><connect gate="G$1" pin="1" pad="1"/><connect gate="G$1" pin="2" pad="2"/></connects>
<technologies><technology name=""><attribute name="MPN" value="RC0402"/><attribute name="MF" value="YAGEO"/></technology></technologies></device>
</devices>`;
    const sheet = SCH.replace('<attribute name="MPN" value="RC0603"/>', '<attribute name="MPN" value="RC0603"/><attribute name="MF" value="YAGEO"/>')
      .replace('</devices>', () => second)
      .replace('<part name="R2" library="rcl" deviceset="R" device="0603"/>', '<part name="R2" library="rcl" deviceset="R" device="0402"/><part name="R3" library="rcl" deviceset="R" device="0402"><attribute name="MPN" value="MY-OWN"/></part>');
    const { design, error } = readEagleDesign(sheet, '', 'Test');
    expect(error).toBe('');
    const fields = (parameters: readonly { name: string; value: string }[]) => parameters.filter(({ name }) => name !== 'Value').map(({ name, value }) => [name, value]);
    expect(design.parts.map((p) => [p.designator, fields(p.parameters)])).toEqual([
      ['R1', [['MPN', 'RC0603']]],
      ['R2', [['MPN', 'RC0402']]],
      ['R3', [['MPN', 'MY-OWN']]],
    ]);
    expect(fields(design.libraries[0].components[0].parameters)).toEqual([['MF', 'YAGEO']]);
  });

  it('reads the attributes a board gives to a part', () => {
    const board = BRD.replace('<element name="C9" library="rcl" package="DIP2" value="" x="20" y="20"/>', '<element name="C9" library="rcl" package="DIP2" value="" x="20" y="20"><attribute name="NAME" x="1" y="1" size="1" layer="25"/><attribute name="MPN" value="X7R" x="1" y="1" size="1" layer="27"/></element>');
    const { design, error } = readEagleDesign('', board, 'Test');
    expect(error).toBe('');
    expect(design.parts.find(({ designator }) => designator === 'C9')!.parameters.filter(({ name }) => name !== 'Value').map(({ name, value }) => [name, value])).toEqual([['MPN', 'X7R']]);
  });

  it('turns a supply symbol into a power label at its pin, and names a net that no label names', () => {
    const { design } = readEagleDesign(SCH, '', 'Test');
    const labels = design.sheets[0].labels.map((l) => [l.name, l.kind, l.x, l.y]);
    // GND: the supply's pin end (the symbol's pin, at its origin). The named net SIG has no label: its first wire starts one. The
    // auto-named N$1 gets none.
    expect(labels).toEqual([
      ['GND', ImportedLabelKind.Power, 50.8, 10.16],
      ['GND', ImportedLabelKind.Local, 50.8, 20.32],
      ['SIG', ImportedLabelKind.Local, 81.28, 25.4],
    ]);
  });

  it('reads a board: placements, nets, tracks, vias, zones, holes, keep-outs, outline and rules', () => {
    const { design, error, skipped } = readEagleDesign('', BRD, 'Test');
    expect(error).toBe('');
    expect(skipped).toEqual([]);
    const board = design.board!;
    expect(board.copperCount).toBe(2);
    expect(board.outline.length).toBe(8);
    expect(board.cutouts.length).toBe(0);
    // R1 is mirrored: on the bottom.
    expect(board.placements.map((p) => [p.part, p.x, p.y, p.bottom, p.locked])).toEqual([
      ['R1', 12, 10, true, false],
      ['R2', 30, 10, false, true],
      ['C9', 20, 20, false, false],
    ]);
    near(board.placements[0].rotation, Math.PI / 2);
    // A board without its schematic: the parts have a footprint and a component of their own.
    expect(design.parts.map((p) => [p.designator, p.footprint, p.component])).toEqual([
      ['R1', 'rcl:R0603', 'rcl:R0603'],
      ['R2', 'rcl:R0603', 'rcl:R0603'],
      ['C9', 'rcl:DIP2', 'rcl:DIP2'],
    ]);
    expect(design.libraries[0].components.map((c) => [c.name, c.prefix])).toEqual([['R0603', 'R'], ['DIP2', 'C']]);
    expect(board.padNets.map((p) => [p.net, p.part, p.pad])).toEqual([
      ['GND', 'R1', '1'],
      ['GND', 'C9', '1'],
      ['N$1', 'R1', '2'],
      ['N$1', 'R2', '1'],
    ]);
    expect(board.tracks.map((t) => [t.net, t.copper, t.width, t.points])).toEqual([
      ['GND', 0, 0.25, [12, 10, 20, 10]],
      ['N$1', 1, 0.25, [12, 12, 30, 12]],
    ]);
    expect(board.vias.map((v) => [v.net, v.x, v.y, v.fromCopper, v.toCopper])).toEqual([['GND', 20, 10, 0, 1]]);
    near(board.vias[0].diameter, 0.3 + 2 * 0.254);
    expect(board.zones.length).toBe(1);
    const zone = board.zones[0];
    expect([zone.net, zone.copper, zone.priority, zone.clearance, zone.minWidth, zone.thermal]).toEqual(['GND', 1, 2, 0.3, 0.2, true]);
    expect(zone.points.length).toBe(8);
    expect(board.holes.map((h) => [h.x, h.y, h.drill])).toEqual([[3, 3, 3.2]]);
    expect(board.keepouts.length).toBe(1);
    expect(board.keepouts[0]).toMatchObject({ noTracks: true, noPours: true, noVias: false, noParts: false, copper: 1 });
    expect(board.graphics.map((g) => [g.kind, g.role])).toEqual([
      [PackShapeKind.Line, PackLayerRole.SilkTop],
      [PackShapeKind.Text, PackLayerRole.SilkTop],
    ]);
    near(board.rules.clearance, 8 * 0.0254);
    near(board.rules.minTrackWidth, 0.15);
    near(board.rules.minDrill, 0.3);
    near(board.rules.minAnnularRing, 0.254);
  });

  it('reads both files as one design: the parts of the schematic with their footprints on the board', () => {
    const { design, error } = readEagleDesign(SCH, BRD, 'Test');
    expect(error).toBe('');
    expect(design.sheets.length).toBe(1);
    // R1 and R2 are the schematic's parts; C9 is only on the board.
    expect(design.parts.map((p) => p.designator)).toEqual(['R1', 'R2', 'C9']);
    expect(design.parts[0].component).toBe('rcl:R');
    expect(design.parts[0].value).toBe('10k');
    expect(design.parts[2].component).toBe('rcl:DIP2');
    expect(design.board!.placements.length).toBe(3);
    expect(design.libraries.map((l) => l.name)).toEqual(['rcl', 'supply1']);
    expect(design.libraries[0].footprints.map((f) => f.name)).toEqual(['R0603', 'DIP2']);
  });

  it('makes equal net names global when there are several sheets', () => {
    const second = SCH.replace('</sheets>', `${SCH.slice(SCH.indexOf('<sheet>'), SCH.indexOf('</sheets>'))}</sheets>`);
    const { design } = readEagleDesign(second, '', 'Test');
    expect(design.sheets.length).toBe(2);
    const kinds = design.sheets[1].labels.map((l) => l.kind);
    expect(kinds).toEqual([ImportedLabelKind.Power, ImportedLabelKind.Global, ImportedLabelKind.Global]);
  });

  it('chains an outline with an arc and a round cut-out, and flattens a curved track', () => {
    const brd = BRD.replace('<wire x1="40" y1="30" x2="0" y2="30" width="0" layer="20"/>', '<wire x1="40" y1="30" x2="0" y2="30" width="0" layer="20" curve="90"/>')
      .replace('<hole x="3" y="3" drill="3.2"/>', '<circle x="20" y="15" radius="2" width="0" layer="20"/>')
      .replace('<wire x1="12" y1="10" x2="20" y2="10" width="0.25" layer="1"/>', '<wire x1="12" y1="10" x2="20" y2="10" width="0.25" layer="1" curve="45"/>');
    const { design } = readEagleDesign('', brd, 'Test');
    const board = design.board!;
    expect(board.cutouts.length).toBe(1);
    expect(board.cutouts[0].points.length).toBe(64);
    // The arc is flattened to short chords: more than the 4 corners.
    expect(board.outline.length).toBeGreaterThan(8);
    expect(board.tracks[0].points.length).toBeGreaterThan(4);
    expect(board.tracks[0].points.slice(-2)).toEqual([20, 10]);
  });

  it('uses inner copper layers a signal draws on', () => {
    const brd = BRD.replace('<wire x1="12" y1="12" x2="30" y2="12" width="0.25" layer="16"/>', '<wire x1="12" y1="12" x2="30" y2="12" width="0.25" layer="2"/><wire x1="12" y1="13" x2="30" y2="13" width="0.25" layer="16"/>');
    const { design } = readEagleDesign('', brd, 'Test');
    const board = design.board!;
    expect(board.copperCount).toBe(3);
    expect(board.tracks.map((t) => t.copper)).toEqual([0, 1, 2]);
    expect(board.zones[0].copper).toBe(2);
    expect(board.vias[0].toCopper).toBe(2);
  });

  it('reports what it leaves out, and refuses a file of the wrong kind or EAGLE 5', () => {
    const noted = readEagleDesign('', BRD.replace('<polygon width="0.2" layer="16" isolate="0.3" rank="2">', '<polygon width="0.2" layer="16" pour="hatch" isolate="0.3" rank="2">'), 'T');
    expect(noted.skipped.map((s) => s.reason)).toEqual(['converted without a hatched pour (it is poured solid)']);
    expect(readEagleDesign('', '', 'T').error).toContain('no file');
    expect(readEagleDesign(LBR, '', 'T').error).toContain('The schematic: The file is not an EAGLE schematic file');
    expect(readEagleDesign('', '\u0010\u0080binary', 'T').error).toContain('The board: This is a binary EAGLE file');
  });
});
