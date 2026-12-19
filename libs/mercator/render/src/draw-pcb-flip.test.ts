import {
  AttributeEntity,
  BlockRecord,
  blockModelSpaceName,
  CadDocument,
  Color,
  Insert,
  Layer,
  Line,
  PcbBoard,
  PcbDesign,
  PcbLayer,
  PcbLayerRole,
  PcbPad,
  PcbPadKind,
  PcbPart,
  PcbShape,
  XYZ,
  type Entity,
} from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { DrawContext, drawEntity, type DrawSink, type DrawStyle, type Matrix, type Vec2 } from './draw';

// A footprint on the bottom draws its block's layers on the other side's, by PCB role (docs/mercator_pcb_PRD.md §5.7 F7).

const glyphs = { glyph: () => ({ index: 0, advance: 0.5 }) };

/** The layer index and colour of each line drawn. */
class Lines implements DrawSink {
  styles: DrawStyle[] = [];
  segment(_a: Vec2, _b: Vec2, _dist: number, style: DrawStyle): void {
    this.styles.push(style);
  }
  arc(): void {}
  point(): void {}
  glyph(_matrix: Matrix, _glyph: unknown, style: DrawStyle): void {
    this.styles.push(style);
  }
  fill(): void {}
}

function layer(document: CadDocument, name: string, role: PcbLayerRole, copper: number, color: number): Layer {
  const made = new Layer(name);
  made.color = Color.fromIndex(color);
  made.pcb = Object.assign(new PcbLayer(), { role, copper });
  document.layers.add(made);
  return made;
}

/** A 2-layer document, a footprint block with one line on each given layer, and an INSERT of it on the top copper. */
function board(onLayers: readonly string[], bottom: boolean, copperLayers = 2): { document: CadDocument; insert: Insert } {
  const document = new CadDocument();
  const zero = new Layer('0');
  document.layers.add(zero);
  layer(document, 'F.Cu', PcbLayerRole.Copper, 0, 1);
  if (copperLayers === 4) {
    layer(document, 'In1.Cu', PcbLayerRole.Copper, 1, 2);
    layer(document, 'In2.Cu', PcbLayerRole.Copper, 2, 3);
  }
  layer(document, 'B.Cu', PcbLayerRole.Copper, copperLayers - 1, 5);
  layer(document, 'F.SilkS', PcbLayerRole.SilkTop, -1, 6);
  layer(document, 'B.SilkS', PcbLayerRole.SilkBottom, -1, 4);
  layer(document, 'F.Fab', PcbLayerRole.FabTop, -1, 8);
  const model = new BlockRecord(blockModelSpaceName);
  document.blockRecords.add(model);
  const footprint = new BlockRecord('FP');
  document.blockRecords.add(footprint);
  for (const name of onLayers) {
    const line = Object.assign(new Line(), { startPoint: new XYZ(0, 0, 0), endPoint: new XYZ(1, 0, 0) }) as Entity;
    line.layer = document.layers.get(name)!;
    line.owner = footprint;
    footprint.entities.push(line);
  }
  const insert = new Insert();
  insert.block = footprint;
  insert.layer = document.layers.get('F.Cu')!;
  insert.owner = model;
  insert.pcb = Object.assign(new PcbShape(), { part: Object.assign(new PcbPart(), { bottom }) });
  model.entities.push(insert);
  return { document, insert };
}

function drawn(document: CadDocument, insert: Insert): { names: string[]; colors: (readonly number[])[] } {
  const context = new DrawContext(document, { glyphs });
  const sink = new Lines();
  drawEntity(insert, sink, context);
  return { names: sink.styles.map((s) => context.layers[s.layer].name), colors: sink.styles.map((s) => s.rgb) };
}

/** The layers a lead's pad is drawn on: its footprint has it on the top copper. */
function leadOn({ plated, platesHoles, bottom, isDesign = true }: { plated: boolean; platesHoles: boolean; bottom: boolean; isDesign?: boolean }): string[] {
  const { document, insert } = board([], bottom, 4);
  const pad = Object.assign(new PcbPad(), { kind: PcbPadKind.ThroughHole, sizeX: 2, sizeY: 2, drill: 1, plated });
  pad.layer = document.layers.get('F.Cu')!;
  pad.owner = insert.block;
  insert.block!.entities.push(pad);
  if (isDesign) {
    const made = Object.assign(new PcbBoard(), { id: 1 });
    made.rules.platesHoles = platesHoles;
    document.header.pcb = Object.assign(new PcbDesign(), { kind: 'Design', boards: [made] });
  }
  const context = new DrawContext(document, { glyphs });
  const layers = new Set<string>();
  const draws = (style: DrawStyle): void => void layers.add(context.layers[style.layer].name);
  drawEntity(insert, { segment: (_a, _b, _dist, style) => draws(style), arc: (_c, _r, _s, _w, _d, style) => draws(style), point: (_at, style) => draws(style), glyph: () => undefined, fill: (_loops, style) => draws(style) }, context);
  return [...layers];
}

// docs/mercator_pcb_quality_PRD.md Q-D14: what is drawn is where the copper is.
describe("a lead's pad", () => {
  it('is drawn on the side it is soldered on when its hole is not plated, opposite its part', () => {
    for (const [plated, platesHoles] of [[false, true], [true, false], [false, false]]) {
      expect(leadOn({ plated, platesHoles, bottom: false })).toEqual(['B.Cu']);
      expect(leadOn({ plated, platesHoles, bottom: true })).toEqual(['F.Cu']);
    }
  });

  it("is drawn on its part's side when its hole is plated, and as its footprint has it where there is no board", () => {
    expect(leadOn({ plated: true, platesHoles: true, bottom: false })).toEqual(['F.Cu']);
    expect(leadOn({ plated: true, platesHoles: true, bottom: true })).toEqual(['B.Cu']);
    expect(leadOn({ plated: false, platesHoles: false, bottom: false, isDesign: false })).toEqual(['F.Cu']);
  });
});

describe('a footprint on the bottom', () => {
  it('draws its top silk on the bottom silk layer, in its colour', () => {
    const flipped = board(['F.SilkS'], true);
    const top = board(['F.SilkS'], false);
    const a = drawn(flipped.document, flipped.insert);
    const b = drawn(top.document, top.insert);
    expect(a.names).toEqual(['B.SilkS']);
    expect(b.names).toEqual(['F.SilkS']);
    expect(a.colors[0]).not.toEqual(b.colors[0]);
    const cyan = Color.fromIndex(4);
    expect([...a.colors[0]]).toEqual([cyan.rgbAt(0), cyan.rgbAt(1), cyan.rgbAt(2)]);
  });

  it('swaps bottom silk back to the top, and copper 0 with copper 1 on two layers', () => {
    const { document, insert } = board(['B.SilkS', 'F.Cu', 'B.Cu'], true);
    expect(drawn(document, insert).names).toEqual(['F.SilkS', 'B.Cu', 'F.Cu']);
  });

  it('mirrors copper k to n-1-k on four layers', () => {
    const { document, insert } = board(['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'], true, 4);
    expect(drawn(document, insert).names).toEqual(['B.Cu', 'In2.Cu', 'In1.Cu', 'F.Cu']);
  });

  it('leaves a layer with no counterpart in the document as it is', () => {
    // The document has a top fab layer and no bottom one.
    const { document, insert } = board(['F.Fab', 'F.SilkS'], true);
    expect(drawn(document, insert).names).toEqual(['F.Fab', 'B.SilkS']);
  });

  it('leaves an unflipped footprint, and an INSERT without a part, unchanged', () => {
    const top = board(['F.SilkS', 'B.Cu'], false);
    expect(drawn(top.document, top.insert).names).toEqual(['F.SilkS', 'B.Cu']);
    const bare = board(['F.SilkS'], true);
    bare.insert.pcb = null;
    expect(drawn(bare.document, bare.insert).names).toEqual(['F.SilkS']);
  });

  it('draws its designator on the bottom silk too', () => {
    for (const bottom of [true, false]) {
      const { document, insert } = board([], bottom);
      const designator = Object.assign(new AttributeEntity(), { tagName: 'DESIGNATOR', value: 'R1', height: 1, insertPoint: new XYZ(0, 0, 0) });
      designator.layer = document.layers.get('F.SilkS')!;
      designator.owner = insert;
      insert.attributes.push(designator);
      expect(new Set(drawn(document, insert).names)).toEqual(new Set([bottom ? 'B.SilkS' : 'F.SilkS']));
    }
  });

  it('hides a flipped footprint line when the layer it lands on is off', () => {
    const { document, insert } = board(['F.SilkS'], true);
    document.layers.get('B.SilkS')!.isOn = false;
    const context = new DrawContext(document, { glyphs });
    const sink = new Lines();
    drawEntity(insert, sink, context, 'shown');
    expect(sink.styles).toHaveLength(0);
  });
});
