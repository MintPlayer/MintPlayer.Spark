import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AttributeDefinition,
  Hatch,
  Insert,
  Line,
  LwPolyline,
  PcbJunction,
  PcbLabel,
  PcbLabelKind,
  PcbLayerRole,
  PcbPad,
  PcbPadKind,
  PcbPin,
  PcbRules,
  PcbVia,
  readDxf,
  fromRecords,
  toRecords,
  type CadDocument,
} from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { importedDesignToDrawing } from './design-drawing';
import { BRD, SCH } from './eagle.testing';
import { readEagleDesign } from './generated/eagle';

// A PCB design drawing from an imported EAGLE design (src/design-drawing.ts; docs/mercator_pcb_PRD.md D3-D5, §2.4, issue #851 P8).

const template = (): CadDocument => readDxf(new Uint8Array(readFileSync(join(__dirname, '..', '..', 'cad', 'templates', 'new-drawing.dxf')))).document;

const build = (schematic: string, board: string): CadDocument => {
  const { design, error } = readEagleDesign(schematic, board, 'Test');
  expect(error).toBe('');
  return importedDesignToDrawing(template(), design);
};

const paper = (document: CadDocument, index = 0) => document.layouts().filter((layout) => layout.isPaperSpace()).sort((a, b) => a.tabOrder - b.tabOrder)[index].associatedBlock!;
const near = (actual: number, expected: number) => expect(actual).toBeCloseTo(expected, 6);

describe('importedDesignToDrawing', () => {
  const document = build(SCH, BRD);
  const design = document.header.pcb!;

  it('makes a design: its header, the copies of its components and the blocks they name (D5)', () => {
    expect(design.kind).toBe('Design');
    expect(design.components.map((c) => [c.name, c.prefix, c.source])).toEqual([
      ['R', 'R', 'own'],
      ['DIP2', 'C', 'own'],
    ]);
    const [resistor] = design.components;
    expect(resistor.gates.map((g) => [g.name, g.symbolBlock])).toEqual([['G$1', 'rcl_R']]);
    expect(resistor.footprints.map((f) => f.block)).toEqual(['rcl_R0603']);
    expect(resistor.footprints[0].pinPads.map((m) => [m.gate, m.pin, m.pads])).toEqual([
      ['G$1', '1', ['1']],
      ['G$1', '2', ['2']],
    ]);
    expect(resistor.parameters.map((p) => p.name)).toEqual(['Value', 'MPN']);
    const symbol = document.blockRecords.get('rcl_R')!;
    expect(symbol.entities.filter((e) => e instanceof PcbPin).length).toBe(2);
    expect(symbol.entities.filter((e) => e instanceof AttributeDefinition).map((e) => (e as AttributeDefinition).tagName)).toEqual(['DESIGNATOR', 'VALUE']);
    const footprint = document.blockRecords.get('rcl_R0603')!;
    expect(footprint.entities.filter((e) => e instanceof PcbPad).length).toBe(2);
    expect(document.blockRecords.get('rcl_DIP2')!.entities.filter((e) => e instanceof PcbPad).length).toBe(3);
    // The ids are the design's own and never reused.
    const ids = [...design.components.map((c) => c.id), ...design.nets.map((n) => n.id)];
    expect(new Set(ids).size).toBe(ids.length);
    expect(design.nextId).toBeGreaterThan(Math.max(...ids));
  });

  it('keeps the rules the file states', () => {
    const [{ rules }] = design.boards;
    near(rules.clearance, 8 * 0.0254);
    // Whoever made it there is nobody here: a board's limits are its maker's (docs/mercator_pcb_capabilities_PRD.md C-D11).
    const unmade = new PcbRules();
    expect([rules.minClearance, rules.minTrackWidth, rules.minDrill, rules.minAnnularRing]).toEqual([unmade.minClearance, unmade.minTrackWidth, unmade.minDrill, unmade.minAnnularRing]);
  });

  it('names the nets the board has, by id', () => {
    expect(design.nets.map((n) => n.name)).toEqual(['GND', 'N$1']);
  });

  it('puts the schematic on a sheet: wires, junctions, labels and the placed gates with their parts and attributes', () => {
    const sheet = paper(document);
    expect(sheet.entities.filter((e) => e instanceof Line && e.pcb?.wire === true).length).toBe(5);
    expect(sheet.entities.filter((e) => e instanceof PcbJunction).length).toBe(1);
    const labels = sheet.entities.filter((e): e is PcbLabel => e instanceof PcbLabel);
    expect(labels.map((l) => [l.name, l.kind])).toEqual([
      ['GND', PcbLabelKind.Power],
      ['GND', PcbLabelKind.Local],
      ['SIG', PcbLabelKind.Local],
    ]);
    const inserts = sheet.entities.filter((e): e is Insert => e instanceof Insert && e.pcb?.part != null);
    expect(inserts.map((i) => [i.pcb!.part!.designator, i.pcb!.part!.gate, i.block!.name])).toEqual([
      ['R1', 'G$1', 'rcl_R'],
      ['R2', 'G$1', 'rcl_R'],
    ]);
    const [r1, r2] = inserts;
    near(r1.insertPoint.x, 50.8);
    near(r1.rotation, Math.PI / 2);
    expect(r2.xScale).toBe(-1);
    expect(r1.attributes.map((a) => [a.tagName, a.value])).toEqual([['DESIGNATOR', 'R1'], ['VALUE', '10k']]);
    // One part: its id is shared with its footprint on the board.
    const board = document.modelSpace()!.entities.filter((e): e is Insert => e instanceof Insert && e.pcb?.part != null);
    const footprint = board.find((i) => i.pcb!.part!.designator === 'R1')!;
    expect(footprint.pcb!.part!.id).toBe(r1.pcb!.part!.id);
    expect(footprint.pcb!.part!.component).toBe(design.components[0].id);
    expect(r1.pcb!.part!.footprint).toBe('rcl_R0603');
    expect(r1.pcb!.part!.parameters.map((p) => [p.name, p.value])).toEqual([['Value', '10k']]);
  });

  it('puts the board in model space: footprints with their pad nets, tracks, a via, a pour, a hole, a keep-out and the edge', () => {
    const entities = document.modelSpace()!.entities;
    const netId = (name: string) => design.nets.find((n) => n.name === name)!.id;
    const footprints = entities.filter((e): e is Insert => e instanceof Insert && e.pcb?.part != null);
    expect(footprints.map((i) => [i.pcb!.part!.designator, i.block!.name, i.pcb!.part!.bottom, i.xScale, i.pcb!.locked])).toEqual([
      ['R1', 'rcl_R0603', true, -1, false],
      ['R2', 'rcl_R0603', false, 1, true],
      ['C9', 'rcl_DIP2', false, 1, false],
    ]);
    expect(footprints[0].pcb!.part!.padNets.map((p) => [p.pad, p.net])).toEqual([['1', netId('GND')], ['2', netId('N$1')]]);
    expect(footprints[0].layer!.pcb!.role).toBe(PcbLayerRole.FabBottom);
    expect(footprints[1].attributes.map((a) => [a.tagName, a.value])).toEqual([['DESIGNATOR', 'R2'], ['VALUE', 'R0603']]);

    const tracks = entities.filter((e): e is LwPolyline => e instanceof LwPolyline && e.layer?.pcb?.role === PcbLayerRole.Copper);
    expect(tracks.map((t) => [t.pcb!.net, t.layer!.name, t.constantWidth, t.vertices.length])).toEqual([
      [netId('GND'), 'F.Cu', 0.25, 2],
      [netId('N$1'), 'B.Cu', 0.25, 2],
    ]);
    const via = entities.find((e): e is PcbVia => e instanceof PcbVia)!;
    expect([via.pcb!.net, via.fromCopper, via.toCopper]).toEqual([netId('GND'), 0, 1]);
    const pour = entities.find((e): e is Hatch => e instanceof Hatch)!;
    expect([pour.pcb!.net, pour.pcb!.zone!.priority, pour.pcb!.zone!.clearance, pour.layer!.name]).toEqual([netId('GND'), 2, 0.3, 'B.Cu']);
    const hole = entities.find((e): e is PcbPad => e instanceof PcbPad)!;
    expect([hole.kind, hole.drill]).toEqual([PcbPadKind.Hole, 3.2]);
    const edge = entities.find((e): e is LwPolyline => e instanceof LwPolyline && e.layer?.pcb?.role === PcbLayerRole.Outline)!;
    expect(edge.isClosed).toBe(true);
    expect(edge.vertices.length).toBe(4);
    const keepOut = entities.find((e) => e.pcb?.keepOut != null)!;
    expect(keepOut.pcb!.keepOut).toMatchObject({ noTracks: true, noPours: true, noVias: false, noParts: false, copper: 1 });
    expect(keepOut.layer!.pcb!.role).toBe(PcbLayerRole.KeepOut);
  });

  it('survives the records round trip the app stores it by', () => {
    const again = fromRecords(toRecords(document));
    expect(again.header.pcb!.kind).toBe('Design');
    expect(again.header.pcb!.components.map((c) => c.name)).toEqual(['R', 'DIP2']);
    expect(again.header.pcb!.nets.length).toBe(2);
    expect(again.modelSpace()!.entities.filter((e) => e instanceof Insert).length).toBe(3);
  });

  it('builds from one file alone, and a board of more copper layers', () => {
    const sheetOnly = build(SCH, '');
    expect(sheetOnly.header.pcb!.nets.length).toBe(0);
    expect(sheetOnly.modelSpace()!.entities.length).toBe(0);
    expect(sheetOnly.header.pcb!.components.map((c) => c.name)).toEqual(['R']);

    const boardOnly = build('', BRD);
    expect(boardOnly.header.pcb!.components.map((c) => c.name)).toEqual(['R0603', 'DIP2']);
    expect(boardOnly.modelSpace()!.entities.filter((e) => e instanceof Insert).length).toBe(3);

    const inner = build('', BRD.replace('<wire x1="12" y1="12" x2="30" y2="12" width="0.25" layer="16"/>', '<wire x1="12" y1="12" x2="30" y2="12" width="0.25" layer="2"/>'));
    const names = inner.layers.entries().filter((l) => l.pcb?.role === PcbLayerRole.Copper).map((l) => [l.name, l.pcb!.copper]);
    expect(names).toEqual([['F.Cu', 0], ['B.Cu', 2], ['In1.Cu', 1]]);
    const track = inner.modelSpace()!.entities.filter((e): e is LwPolyline => e instanceof LwPolyline && e.layer?.pcb?.role === PcbLayerRole.Copper)[1];
    expect(track.layer!.name).toBe('In1.Cu');
  });

  it('makes a sheet of its own for each sheet beyond the template\'s', () => {
    const two = SCH.replace('</sheets>', `${SCH.slice(SCH.indexOf('<sheet>'), SCH.indexOf('</sheets>'))}</sheets>`);
    const made = build(two, '');
    const sheets = made.layouts().filter((layout) => layout.isPaperSpace());
    expect(sheets.length).toBeGreaterThanOrEqual(2);
    expect(paper(made, 1).entities.filter((e) => e instanceof Insert).length).toBe(2);
    expect(paper(made, 1).entities.filter((e): e is PcbLabel => e instanceof PcbLabel).every((l) => l.kind !== PcbLabelKind.Local)).toBe(true);
  });
});
