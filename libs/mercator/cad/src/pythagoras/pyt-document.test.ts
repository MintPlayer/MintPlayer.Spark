import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { BlockRecord } from '../generated/blocks/blockrecord';
import type { Entity } from '../generated/entities/entity';
import { AttachmentPointType } from '../generated/entities/entityenums';
import type { EntityStream } from '../generated/io/documentbuilder';
import { Arc, Circle, Line } from '../generated/entities/line';
import { Insert } from '../generated/entities/insert';
import { LwPolyline } from '../generated/entities/lwpolyline';
import { Polyline3D, Vertex3D } from '../generated/entities/polyline';
import { readDwg } from '../generated/io/dwg/dwgreader';
import { writeDwg } from '../generated/io/dwg/dwgwriter';
import { readDxf } from '../generated/io/dxf/dxfreader';
import { writeDxf } from '../generated/io/dxf/dxfwriter';
import { oldDrawing, oldGroup, oldLine, oldPoint, oldPolyline } from './pyt-old-synthetic';
import { MText } from '../generated/entities/text';
import { Hatch, type HatchLineEdge, type HatchPolylineEdge } from '../generated/entities/hatch';
import { LineWeightType } from '../generated/lineweight';
import { UnitsType } from '../generated/units';
import { pythagorasLineWeight, type PythagorasLib, type PythagorasSymbol } from './lib-format';
import { PYT_BUILTIN_SYMBOLS, readPythagorasDrawing, streamPyt } from './pyt';
import { PartEncoder } from '../records';
import { readKeyValues, STYLE_APP } from '../mercator-xdata';
import { labelLayersOf } from '../survey-points';
import { arc, circle, complexLineStyle, definitionsStream, drawingBytes, g, header, label, line, lineStyleDefinition, objectStream, path, plane3, point, polyline, settingsStream, symbolDefinition, system, text, textBox } from './pyt-synthetic';

const sample = (): Uint8Array =>
  drawingBytes([
    settingsStream(['Alpha', 'Beta', 'Gamma'], 0.5),
    definitionsStream([symbolDefinition(900, 'Mast', [{ move: true, y: 0, x: 0 }, { y: 1, x: 0 }, { y: 1, x: 1 }]), lineStyleDefinition(61, 'Dashes', 3, [{ to: 1, draw: true }, { to: 2, draw: false }])]),
    objectStream(1, [
      point(1, 1000.5, 2000.25, 7.5, 0, { number: '12', code: 'tp' }),
      point(2, 1001, 2001, null, 900, { layer: 1, angle: 1 }),
      point(3, 1010, 2000, 1, 0),
      point(4, 1010, 2010, 1, 0),
      line(5, [1000, 2000], [1010, 2020], { layer: 2, lineStyle: 61 }),
      polyline(6, [{ from: [1000, 2000], to: [1010, 2000] }, { to: [1010, 2010] }]),
      arc(7, [1005, 2005], 5, 3, 4),
      text(8, [1002, 2002], 'a label'),
      text(9, [0.3, 0.2], 'on the sheet', { sheet: true }),
      path(10, [1, 3, 4]),
    ]),
  ]);

const modelOf = (bytes: Uint8Array) => {
  const { document, notes } = readPythagorasDrawing(bytes);
  return { document, notes, entities: document.modelSpace()!.entities };
};

describe('readPythagorasDrawing', () => {
  it('writes $INSUNITS = metres, since the Pythagoras model is in metres (units D25)', () => {
    expect(modelOf(sample()).document.header.insUnits).toBe(UnitsType.Meters);
  });

  it('makes the layers, with the default layer 0', () => {
    const { document } = modelOf(sample());
    expect(document.layers.entries().map((l) => l.name)).toEqual(['0', 'Alpha', 'Beta', 'Gamma']);
  });

  it('makes a block per built-in symbol and per stored one, with the three attribute definitions', () => {
    const { document } = modelOf(sample());
    const names = document.blockRecords.entries().map((b) => b.name);
    for (const name of PYT_BUILTIN_SYMBOLS) expect(names).toContain(name);
    expect(names).toContain('Mast');
    const mast = document.blockRecord('Mast')!;
    expect(mast.entities.filter((e) => e instanceof Line)).toHaveLength(2);
    expect(mast.entities.map((e) => e.constructor.name).filter((n) => n === 'AttributeDefinition')).toHaveLength(3);
  });

  it('draws a stored arc round the current position, counter-clockwise from its start to its end', () => {
    const bytes = drawingBytes([
      settingsStream(['Alpha'], 0),
      definitionsStream([symbolDefinition(901, 'Bow', [{ move: true, y: 0, x: 0 }, { arc: { from: [0, 2], to: [-2, 0] } }])]),
      objectStream(1, [point(1, 10, 20, 0, 901)]),
    ]);
    const bow = modelOf(bytes).document.blockRecord('Bow')!;
    const arcs = bow.entities.filter((e): e is Arc => e instanceof Arc);
    expect(arcs).toHaveLength(1);
    expect([arcs[0].center.x, arcs[0].center.y, arcs[0].radius]).toEqual([0, 0, 2]);
    expect(arcs[0].startAngle).toBeCloseTo(Math.PI / 2, 12);
    expect(arcs[0].endAngle).toBeCloseTo(Math.PI, 12);
    expect(arcs[0].color.isByBlock).toBe(true);
  });

  it('draws a symbol with its own colours black, its fills solid in their own colour, its circles round the position', () => {
    const bytes = drawingBytes([
      settingsStream(['Alpha'], 0),
      definitionsStream([symbolDefinition(902, 'North', [{ move: true, y: 1, x: 2 }, { circle: 0.5 }, { x: 3, y: 1 }, { fill: [[0, 0], [1, 0], [1, 1]], red: true }], { ownColors: true })]),
      objectStream(1, [point(1, 10, 20, 0, 902)]),
    ]);
    const north = modelOf(bytes).document.blockRecord('North')!;
    const circle = north.entities.find((e): e is Circle => e instanceof Circle)!;
    expect([circle.center.x, circle.center.y, circle.radius, circle.lineWeight]).toEqual([2, 1, 0.5, 15]);
    expect(circle.color.index).toBe(7);
    const fill = north.entities.find((e): e is Hatch => e instanceof Hatch)!;
    expect(fill.isSolid).toBe(true);
    expect([fill.color.r, fill.color.g, fill.color.b]).toEqual([255, 0, 0]);
    expect(fill.paths[0].edges).toHaveLength(3);
    expect(north.entities.filter((e) => e instanceof Line).map((e) => e.color.index)).toEqual([7]);
  });

  it('draws the built-in symbols as Pythagoras exports them: sizes, weights and their own colours', () => {
    const { document } = modelOf(sample());
    const lines = (name: string) => document.blockRecord(name)!.entities.filter((e): e is Line => e instanceof Line);
    expect(lines('CROSS').map((l) => [l.startPoint.x, l.startPoint.y, l.endPoint.x, l.endPoint.y])).toEqual([
      [-0.125, 0, 0.125, 0],
      [0, -0.125, 0, 0.125],
    ]);
    expect(lines('CROSS').map((l) => [l.lineWeight, l.color.isByBlock])).toEqual([
      [9, true],
      [9, true],
    ]);
    expect(lines('SQUARE')[0].lineWeight).toBe(20);
    expect(lines('HOTSPOT').map((l) => l.color.index)).toEqual([1, 1]);
    const disc = document.blockRecord('FILLED_CIRCLE')!.entities.find((e): e is Hatch => e instanceof Hatch)!;
    expect(disc.isSolid).toBe(true);
    expect(disc.paths[0].edges).toHaveLength(2);
  });

  it('makes a point an INSERT of its symbol with ATTRIBs, turned by the drawing rotation and its own angle', () => {
    const { entities } = modelOf(sample());
    const inserts = entities.filter((e): e is Insert => e instanceof Insert);
    expect(inserts).toHaveLength(4);
    const [first, second] = inserts;
    expect(first.block!.name).toBe('INVISIBLE');
    // The height on the INSERT, and the code as `Comment`: where Pythagoras' own import looks for them (#802, F4).
    expect([first.insertPoint.x, first.insertPoint.y, first.insertPoint.z]).toEqual([1000.5, 2000.25, 7.5]);
    expect(second.insertPoint.z).toBe(0);
    expect(first.attributes.map((a) => [a.tagName, a.value])).toEqual([
      ['Pointnumber', '12'],
      ['Comment', 'tp'],
      ['Z', '7.500'],
    ]);
    expect(first.rotation).toBeCloseTo(0.5, 9);
    expect(second.block!.name).toBe('Mast');
    expect(second.rotation).toBeCloseTo(1.5, 9);
    // Without a number and a height: an empty number, and no height at all rather than height 0 (surveying PRD D1, D2).
    expect(second.attributes.map((a) => [a.tagName, a.value])).toEqual([['Pointnumber', '']]);
    expect(second.layer!.name).toBe('Beta');
    expect(first.attributes[0].owner).toBe(first);
    expect(first.attributes[0].layer).toBe(first.layer);
  });

  it('puts the labels on layers of their own when it is told their names, each marked with what it holds', () => {
    const names = { number: 'Beta', height: 'Heights', code: 'Codes' };
    const { document } = readPythagorasDrawing(sample(), { labelLayers: names });
    const first = document.blockRecord('*Model_Space')!.entities.find((e): e is Insert => e instanceof Insert)!;
    // The drawing has a layer Beta already.
    expect(first.attributes.map((a) => [a.tagName, a.layer?.name])).toEqual([
      ['Pointnumber', 'Beta_'],
      ['Comment', 'Codes'],
      ['Z', 'Heights'],
    ]);
    const layers = labelLayersOf(document);
    expect([layers.number?.name, layers.height?.name, layers.code?.name]).toEqual(['Beta_', 'Heights', 'Codes']);
    expect(document.appIds.get('MERCATOR_LAYER')).not.toBeNull();
  });

  it('reads lines with their layer, line type and pen', () => {
    const { entities, document } = modelOf(sample());
    const lines = entities.filter((e): e is Line => e instanceof Line);
    expect(lines).toHaveLength(1);
    expect(lines[0].layer!.name).toBe('Gamma');
    expect(lines[0].lineType!.name).toBe('Dashes');
    expect(lines[0].color.value).not.toBe(256);
    expect(document.lineTypes.get('Dashes')!.segments.map((s) => s.length)).toEqual([1, -2]);
  });

  it("draws a line of the program's own styles 1 to 5 as its DWG export does, though the drawing doesn't store them (#831, F9)", () => {
    const styles = [1, 2, 3, 4, 5, 6];
    const objects = objectStream(1, styles.map((lineStyle, i) => line(i + 1, [0, i], [10, i], { layer: 0, lineStyle })));
    const { document, entities, notes } = modelOf(drawingBytes([settingsStream(['Alpha'], 0), objects]));
    const types = entities.filter((e): e is Line => e instanceof Line).map((l) => [l.lineType?.name, l.lineType?.segments.map((s) => +s.length.toFixed(9))]);
    // 4 mm, a gap of half a millimetre and a dot, on a sheet at 1:200.
    expect(types.slice(0, 5)).toEqual([
      ['DASHED', [0.8, -0.1]],
      ['DOT', [0, -0.1]],
      ['DASHDOT', [0.8, -0.1, 0, -0.1]],
      ['DASHDOTDOT', [0.8, -0.1, 0, -0.1, 0, -0.1]],
      ['INVISIBLE', [0, -0.5]],
    ]);
    expect(notes).toEqual(['line style 6 is not stored in the drawing (a library style): its lines are solid']);

    // In a document that has a DASHED already, that one stays; a style of the drawing's own numbered 1 wins.
    const again = readPythagorasDrawing(drawingBytes([settingsStream(['Beta'], 0), definitionsStream([lineStyleDefinition(1, 'Own', 3, [{ to: 1, draw: true }, { to: 2, draw: false }])]), objects]), { document });
    expect(document.lineTypes.entries().filter((type) => type.name.startsWith('DASHED'))).toHaveLength(1);
    const own = again.document.modelSpace()!.entities.filter((e): e is Line => e instanceof Line).slice(6);
    expect(own.slice(0, 2).map((l) => l.lineType?.name)).toEqual(['Own', 'DOT']);
  });

  it('keeps what a line style draws beside its line in a block, once a period, and sizes one on paper by the sheet (#802, D7)', () => {
    const solid = { period: Number.MAX_VALUE, steps: [{ x: Number.MAX_VALUE, y: 0 }] };
    const ticks = { period: 0.01, height: 0.002, steps: [{ move: true, x: 0.004, y: 0 }, { x: 0.004, y: -0.002 }, { circle: 0.001 }, { disc: [0.008, 0] as const, radius: 0.0005 }] };
    const bytes = drawingBytes([
      settingsStream(['Alpha'], 0),
      definitionsStream([
        complexLineStyle(61, 'Slope', [solid, ticks], false),
        complexLineStyle(62, 'Plain', [solid]),
        complexLineStyle(63, 'Cross', [{ period: 2, steps: [{ x: 0.5, y: 0 }, { move: true, x: 1, y: 1 }, { x: 1, y: -1 }, { move: true, x: 1.5, y: 0 }, { x: 2, y: 0 }] }]),
      ]),
      objectStream(1, [61, 62, 63].map((lineStyle, i) => line(i + 1, [0, i], [10, i], { layer: 0, lineStyle }))),
    ]);
    const { document, notes } = modelOf(bytes);
    const typeOf = (name: string): { lengths: number[]; shape: unknown } => {
      const type = document.lineTypes.get(name)!;
      return { lengths: type.segments.map((s) => +s.length.toFixed(9)), shape: readKeyValues(type, STYLE_APP).get('shape') };
    };
    // 10 mm on a sheet at 1:200 is 2 m.
    expect(typeOf('Slope')).toEqual({ lengths: [2], shape: 'Slope$LT' });
    expect(typeOf('Plain')).toEqual({ lengths: [], shape: undefined });
    expect(typeOf('Cross')).toEqual({ lengths: [0.5, -1, 0.5], shape: 'Cross$LT' });

    const block = document.blockRecord('Slope$LT')!;
    const [tick, ring, dot] = block.entities as [Line, Circle, Hatch];
    expect([tick.startPoint.x, tick.endPoint.y, ring.radius].map((n) => +n.toFixed(9))).toEqual([0.8, -0.4, 0.2]);
    expect([tick.color.isByBlock, tick.lineWeight, ring.lineWeight]).toEqual([true, LineWeightType.W9, LineWeightType.W15]);
    expect((dot.paths[0].edges[0] as HatchPolylineEdge).vertices.map((p) => [+p.x.toFixed(9), p.z])).toEqual([[1.5, 1], [1.7, 1]]);
    expect([block, block.blockEntity, block.blockEnd].every((o) => o.handle > 0)).toBe(true);
    expect(document.appIds.get(STYLE_APP)!.handle).toBeGreaterThan(0);
    expect(notes.some((n) => n.includes('line style'))).toBe(false);
  });

  it('reads a polyline, an arc, a text and a path, and skips the sheet text', () => {
    const { entities, notes } = modelOf(sample());
    const [pl, along] = entities.filter((e): e is LwPolyline => e instanceof LwPolyline);
    expect(pl.vertices.map((vx) => [vx.location.x, vx.location.y])).toEqual([[1000, 2000], [1010, 2000], [1010, 2010]]);
    expect(along.vertices.map((vx) => [vx.location.x, vx.location.y])).toEqual([[1000.5, 2000.25], [1010, 2000], [1010, 2010]]);
    const a = entities.find((e): e is Arc => e instanceof Arc)!;
    expect(a.radius).toBe(5);
    const texts = entities.filter((e): e is MText => e instanceof MText);
    expect(texts.map((t) => t.value)).toEqual(['a label']);
    expect(notes.some((n) => n.includes('sheet layout'))).toBe(true);
  });

  it('leaves the points of the sheet layout out of the survey, and keeps a survey on a local grid', () => {
    const bytes = drawingBytes([settingsStream(['Alpha'], 0), objectStream(1, [point(1, 12, 34, null, 0), point(2, 0.02, 0.1, null, 0, { sheet: true }), text(3, [15, 30], 'local')])]);
    const { entities } = modelOf(bytes);
    expect(entities.filter((e) => e instanceof Insert).map((e) => [(e as Insert).insertPoint.x, (e as Insert).insertPoint.y])).toEqual([[12, 34]]);
    expect(entities.filter((e): e is MText => e instanceof MText).map((t) => t.value)).toEqual(['local']);
  });

  it('closes a polyline that ends where it starts, without its last vertex, and leaves an open one open', () => {
    const bytes = drawingBytes([
      objectStream(1, [
        polyline(1, [{ from: [0, 0], to: [4, 0] }, { to: [4, 3] }, { to: [0, 0] }]),
        polyline(2, [{ from: [10, 0], to: [14, 0] }, { to: [14, 3] }]),
        polyline(3, [{ from: [20, 0], to: [24, 0] }, { to: [20, 0] }]),
      ]),
    ]);
    const [ring, open, back] = modelOf(bytes).entities.filter((e): e is LwPolyline => e instanceof LwPolyline);
    expect([ring.isClosed, ring.vertices.map((v) => [v.location.x, v.location.y])]).toEqual([true, [[0, 0], [4, 0], [4, 3]]]);
    expect([open.isClosed, open.vertices.length]).toEqual([false, 3]);
    // Out and back is not a ring: it encloses nothing.
    expect([back.isClosed, back.vertices.length]).toEqual([false, 3]);
  });

  it('sizes a text by the current sheet, centres it, and turns it half a turn when it would read upside down on the sheet', () => {
    // Two sheets, the current one 1:100: a size of 10 is 1.8875 mm on paper, 0.18875 in the model; 20 is twice that.
    const turned = 3.75;
    const bytes = drawingBytes([
      settingsStream(['Alpha'], -turned, { scales: [0.005, 0.01], current: 1 }),
      objectStream(1, [text(1, [10, 10], 'upright', { angle: turned }), text(2, [20, 10], 'upside down', { size: 20, angle: turned - Math.PI, rgb: [255, 0, 127] })]),
    ]);
    const [upright, flipped] = modelOf(bytes).entities.filter((e): e is MText => e instanceof MText);
    expect(upright.height).toBeCloseTo(0.18875, 9);
    expect(flipped.height).toBeCloseTo(0.3775, 9);
    expect(upright.attachmentPoint).toBe(AttachmentPointType.MiddleCenter);
    expect(Math.atan2(upright.alignmentPoint.y, upright.alignmentPoint.x)).toBeCloseTo(turned - 2 * Math.PI, 9);
    expect(Math.atan2(flipped.alignmentPoint.y, flipped.alignmentPoint.x)).toBeCloseTo(turned - 2 * Math.PI, 9);
    expect(upright.color.isByLayer).toBe(true);
    expect([flipped.color.r, flipped.color.g, flipped.color.b]).toEqual([255, 0, 127]);
    // Without a sheet the texts are sized at 1:200.
    const alone = modelOf(drawingBytes([objectStream(1, [text(1, [10, 10], 'alone')])])).entities.find((e): e is MText => e instanceof MText)!;
    expect(alone.height).toBeCloseTo(0.3775, 9);
  });

  it('writes an automatic label as the text it shows: centred on its place, sized by the current sheet, along the drawing or its own angle', () => {
    // As Pythagoras' DWG export writes one (styles PRD S12): an MTEXT on the label's layer, size × 0.18875 mm on paper.
    const turned = 0.4;
    const bytes = drawingBytes([
      settingsStream(['Alpha', 'Beta'], turned, { scales: [0.005, 0.01], current: 1 }),
      objectStream(1, [
        point(1, 1000, 2000, 7.5, 0, { number: '12' }),
        line(2, [1000, 2000], [1010, 2000]),
        label(3, 1, [1000.5, 2000.5], '^Z', '7.50', { layer: 1, size: 6, rgb: [255, 0, 255] }),
        label(4, 2, [1005, 2000.2], '^LineLength', '10.00', { angle: 0.25 }),
        label(5, 1, [0.1, 0.1], '^PointNumber', '12', { sheet: true }),
      ]),
    ]);
    const { entities, notes } = modelOf(bytes);
    const [z, length] = entities.filter((e): e is MText => e instanceof MText);
    expect(entities.filter((e) => e instanceof MText)).toHaveLength(2);
    expect([z.value, z.insertPoint.x, z.insertPoint.y, z.layer?.name]).toEqual(['7.50', 1000.5, 2000.5, 'Beta']);
    expect(z.attachmentPoint).toBe(AttachmentPointType.MiddleCenter);
    expect(z.height).toBeCloseTo(6 * 0.018875, 9);
    expect(Math.atan2(z.alignmentPoint.y, z.alignmentPoint.x)).toBeCloseTo(turned, 9);
    expect([z.color.r, z.color.g, z.color.b]).toEqual([255, 0, 255]);
    expect([length.value, length.layer?.name]).toEqual(['10.00', 'Alpha']);
    expect(length.height).toBeCloseTo(0.18875, 9);
    expect(Math.atan2(length.alignmentPoint.y, length.alignmentPoint.x)).toBeCloseTo(0.25, 9);
    // A label without a colour of its own is black on paper: index 7, as the DWG export writes it.
    expect(length.color.index).toBe(7);
    expect(notes.some((n) => n.includes('label'))).toBe(false);
  });

  it('draws a path as the DWG export does: an open line in its pen, an arc a bulge, and no fill (#831, F10)', () => {
    const bytes = drawingBytes([
      settingsStream(['Alpha', 'Beta'], 0),
      objectStream(1, [
        point(1, 0, 0, null, 0),
        point(2, 10, 0, null, 0),
        point(3, 10, 10, null, 0),
        point(4, 0, 10, null, 0),
        arc(5, [5, 10], 5, 3, 4),
        path(6, [1, 2, 3, 5, 4]),
        path(7, [1, 2]),
        path(8, [1, 2, 3, 4, 1]),
        path(9, [1, 999]),
      ]),
    ]);
    const { entities, notes } = modelOf(bytes);
    expect(entities.some((e) => e instanceof Hatch)).toBe(false);
    const [along, pair, round, ...more] = entities.filter((e): e is LwPolyline => e instanceof LwPolyline);
    expect(more).toEqual([]);
    const corners = (p: LwPolyline) => p.vertices.map((vx) => [vx.location.x, vx.location.y, vx.bulge]);
    expect([along.isClosed, corners(along)]).toEqual([false, [[0, 0, 0], [10, 0, 0], [10, 10, expect.closeTo(1, 9)], [0, 10, 0]]]);
    expect([along.color.r, along.color.g, along.color.b, along.lineWeight]).toEqual([0, 0, 255, 20]);
    expect([pair.isClosed, corners(pair)]).toEqual([false, [[0, 0, 0], [10, 0, 0]]]);
    // One that comes back to its start is closed, without that corner twice.
    expect([round.isClosed, corners(round)]).toEqual([true, [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]]]);
    expect(notes).toContain('1 path is not carried over: its points could not be found');
  });

  it('fills a plane that is bounded by a circle (#831, F11)', () => {
    const bytes = drawingBytes([
      settingsStream(['Alpha'], 0),
      objectStream(1, [circle(1, [10, 20], [13, 24]), plane3(2, [1], { outlined: true, color: [188, 188, 188], second: [255, 255, 255] })]),
    ]);
    const { entities, notes } = modelOf(bytes);
    const hatch = entities.find((e): e is Hatch => e instanceof Hatch)!;
    const ring = hatch.paths[0].edges.map((e) => (e as HatchLineEdge).start);
    expect(ring).toHaveLength(64);
    for (const p of ring) expect(Math.hypot(p.x - 10, p.y - 20)).toBeCloseTo(5, 9);
    const outline = entities.find((e): e is LwPolyline => e instanceof LwPolyline)!;
    expect([outline.isClosed, outline.vertices.map((vx) => [vx.location.x, vx.location.y, vx.bulge])]).toEqual([true, [[15, 20, 1], [5, 20, 1]]]);
    expect(notes).toEqual([]);
  });

  it('outlines a plane as the DWG export does: only when its members say so', () => {
    // A square with a half circle on its top side, CCW from (10, 10) to (0, 10): a bulge of 1 on that corner.
    const bytes = drawingBytes([
      settingsStream(['Alpha', 'Beta'], 0),
      objectStream(1, [
        point(1, 0, 0, null, 0),
        point(2, 10, 0, null, 0),
        point(3, 10, 10, null, 0),
        point(4, 0, 10, null, 0),
        arc(5, [5, 10], 5, 3, 4),
        plane3(6, [1, 2, 3, 5, 4], { outlined: true, color: [0, 0, 255], second: [255, 255, 255] }),
        plane3(7, [1, 2, 3, 4], { outlined: true, color: [188, 188, 188], second: [255, 255, 255] }),
        plane3(8, [1, 2, 3, 4], { outlined: false, color: [188, 188, 188], second: [255, 255, 255] }),
      ]),
    ]);
    const { entities } = modelOf(bytes);
    expect(entities.filter((e) => e instanceof Hatch)).toHaveLength(3);
    const outlines = entities.filter((e): e is LwPolyline => e instanceof LwPolyline);
    expect(outlines).toHaveLength(2);
    const [first, second] = outlines;
    // In its colour g7, 0.05 mm, as the export draws it, the arc a bulge; and filled in it, outlined or not (#802, F8).
    expect(first.isClosed).toBe(true);
    expect(first.vertices.map((vx) => [vx.location.x, vx.location.y, vx.bulge])).toEqual([[0, 0, 0], [10, 0, 0], [10, 10, expect.closeTo(1, 9)], [0, 10, 0]]);
    expect([first.color.r, first.color.g, first.color.b, first.lineWeight]).toEqual([0, 0, 255, 5]);
    expect(entities.filter((e) => e instanceof Hatch).slice(1).map((h) => [h.color.r, h.color.g, h.color.b])).toEqual([[188, 188, 188], [188, 188, 188]]);
    expect(second.isClosed).toBe(true);
    expect(second.vertices.map((vx) => [vx.location.x, vx.location.y, vx.bulge])).toEqual([[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]]);
    expect([second.color.r, second.color.g, second.color.b, second.lineWeight]).toEqual([188, 188, 188, 5]);
    // The outline is drawn over its fill.
    expect(entities.indexOf(first)).toBeGreaterThan(entities.indexOf(entities.find((e) => e instanceof Hatch)!));
  });

  it('names in its notes the kinds it does not carry over, and says nothing of a group', () => {
    const bytes = drawingBytes([objectStream(1, [g(10, header(1, 99)), g(10, header(2, 99)), g(18, header(6, 99)), g(19, header(3, 99)), g(14, header(4, 99, 4095)), point(5, 1, 2, 0, 0)])]);
    const { notes } = modelOf(bytes);
    expect(notes).toContain('2 raster images are not carried over');
    expect(notes).toContain('1 mesh is not carried over');
    expect(notes).toContain('1 object of kind 19 is not carried over');
    expect(notes.some((n) => n.includes('14'))).toBe(false);
  });

  it('writes a text\'s line breaks as \\P, as the DWG export does, and escapes what MTEXT reads as a code (#802)', () => {
    const bytes = drawingBytes([objectStream(1, [text(1, [1, 2], 'Links boven\rtweede regel'), text(2, [1, 2], 'C:\\P {x}'), text(3, [1, 2], 'a\x1bb')])]);
    expect(modelOf(bytes).entities.map((e) => (e as MText).value)).toEqual(['Links boven\\Ptweede regel', 'C:\\\\P \\{x\\}', 'ab']);
  });

  it('makes a circle a CIRCLE in its pen, its line style\'s type made for it (#802, F11)', () => {
    const bytes = drawingBytes([
      settingsStream(['Alpha'], 0),
      definitionsStream([lineStyleDefinition(61, 'Dashes', 3, [{ to: 1, draw: true }, { to: 2, draw: false }])]),
      objectStream(1, [circle(1, [30, 45], [30, 60], { layer: 0, lineStyle: 61 })]),
    ]);
    const [made] = modelOf(bytes).entities as Circle[];
    expect(made).toBeInstanceOf(Circle);
    expect([made.center.x, made.center.y, made.radius, made.layer!.name, made.lineType!.name]).toEqual([30, 45, 15, 'Alpha', 'Dashes']);
  });

  it('makes each user coordinate system a named UCS, after its points\' numbers when both have one (#802, F12)', () => {
    const bytes = drawingBytes([
      objectStream(1, [
        point(1, 10, 50, null, 0, { number: '12' }),
        point(2, 40, 90, null, 0, { number: '1*5' }),
        point(3, 0, 0, null, 0),
        system(4, 1, 2, [10, 50], [40, 90]),
        system(5, 1, 2, [10, 50], [40, 90]),
        system(6, 1, 3, [10, 50], [0, 0]),
      ]),
    ]);
    const { document, notes, entities } = modelOf(bytes);
    expect(document.ucss.entries().map((u) => u.name)).toEqual(['12-1_5', '12-1_5 (2)', 'System 3']);
    const [ucs] = document.ucss.entries();
    expect([ucs.origin.x, ucs.origin.y]).toEqual([10, 50]);
    expect([ucs.xAxis.x, ucs.xAxis.y, ucs.yAxis.x, ucs.yAxis.y].map((x) => +x.toFixed(9))).toEqual([0.6, 0.8, -0.8, 0.6]);
    expect(ucs.handle).toBeGreaterThan(0);
    expect(entities).toHaveLength(3);
    expect(notes).toEqual([]);
  });

  it('makes a text box an MTEXT of its width, held at its anchor, with its styles inline (#802, F13)', () => {
    // 1:500: a size of 23 is 23 × 0.18875 mm on paper, 2.170625 in the model.
    const scales = { scales: [0.002] };
    const bytes = drawingBytes([
      settingsStream(['Alpha'], 0, scales),
      objectStream(1, [
        textBox(1, [5, 125], [[[{ text: 'Vet', flags: 2, size: 23 }, { text: ' en ', size: 23 }, { text: 'schuin', flags: 5, size: 23 }, { text: 'klein', size: 10 }]]], { width: 0.12, ascent: 0.0075 }),
        textBox(2, [50, 60], [[[{ text: 'x' }], [{ text: 'y' }]], [[{ text: 'een\rtwee' }]]], { across: 2, down: 0, ascent: 0.0075 }),
        textBox(3, [0.1, 0.1], [[[{ text: 'legend' }]]], { sheet: true }),
        textBox(4, [1, 1], [[[]]]),
      ]),
    ]);
    const { entities, notes } = modelOf(bytes);
    const [first, second] = entities as MText[];
    expect(entities).toHaveLength(2);
    expect(first.value).toBe('{\\fArial|b1|i0;Vet} en {\\fArial|b0|i1;\\Lschuin}{\\H0.94375;klein}');
    expect([first.height, first.rectangleWidth]).toEqual([expect.closeTo(2.170625, 9), expect.closeTo(60, 9)]);
    expect(first.attachmentPoint).toBe(AttachmentPointType.TopLeft);
    // Down by the ascent less the text's height.
    expect([first.insertPoint.x, first.insertPoint.y]).toEqual([5, expect.closeTo(125 - (3.75 - 2.170625), 9)]);
    expect(second.value).toBe('x\ty\\Peen\\Ptwee');
    expect(second.attachmentPoint).toBe(AttachmentPointType.BottomRight);
    expect([second.insertPoint.x, second.insertPoint.y]).toEqual([50, 60]);
    expect(notes).toEqual(['1 objects of the sheet layout (frames, legend, scale box) are not carried over']);
  });

  it('lays a text box along a turned sheet', () => {
    const bytes = drawingBytes([settingsStream(['Alpha'], Math.PI / 2, { scales: [0.002] }), objectStream(1, [textBox(1, [5, 5], [[[{ text: 'x' }]]], { ascent: 0.0075 })])]);
    const [box] = modelOf(bytes).entities as MText[];
    const drop = 3.75 - 0.94375;
    expect([box.insertPoint.x, box.insertPoint.y, box.alignmentPoint.x, box.alignmentPoint.y].map((x) => +x.toFixed(9))).toEqual([5 + drop, 5, 0, 1]);
  });

  it('gives every block a handle for its BLOCK and its ENDBLK (#802, F1)', () => {
    const { document } = modelOf(sample());
    const handles = document.blockRecords.entries().filter((b) => !b.name.startsWith('*')).flatMap((b) => [b.handle, b.blockEntity.handle, b.blockEnd.handle]);
    expect(handles).not.toContain(0);
    expect(new Set(handles).size).toBe(handles.length);
  });

  it('gives every entity an owner, a layer and a unique handle below the handle seed', () => {
    const { document, entities } = modelOf(sample());
    const seen = new Set<number>();
    const all: Entity[] = [...entities];
    for (const block of document.blockRecords.entries()) if (block !== document.modelSpace()) all.push(...block.entities);
    for (const e of all) {
      expect(e.owner).not.toBeNull();
      expect(e.layer).not.toBeNull();
      expect(e.handle).toBeGreaterThanOrEqual(0x100);
      expect(seen.has(e.handle)).toBe(false);
      seen.add(e.handle);
      expect(e.handle).toBeLessThan(document.header.handleSeed);
    }
  });

  it('draws a given library symbol\'s lines at their pens\' weights, in hundredths of a millimetre (styles PRD D56)', () => {
    const well: PythagorasSymbol = {
      kind: 'symbol',
      id: 40,
      group: 'Group',
      name: 'Well',
      offset: 0,
      rotatable: true,
      north: false,
      sizeFlag: true,
      bounds: { minX: -0.5, minY: -0.5, maxX: 0.5, maxY: 0.5 },
      shapes: [
        { kind: 'path', points: [[0, 0], [0.5, 0], [0.5, 0.5]], pen: { width: 10, color: null } },
        { kind: 'circle', center: [0, 0], radius: 0.5, pen: { width: 35, color: null } },
        { kind: 'arc', center: [0, 0], radius: 0.25, start: -Math.PI / 2, end: 0, pen: { width: 15, color: 0xff0000 } },
        { kind: 'fill', outline: [[0, 0, 0], [1, 0, 0.5], [1, 1, 0]], pen: { width: 0, color: 0x0000ff } },
        { kind: 'text', text: 'W{', at: [0.1, 0.2], height: 0.3, angle: Math.PI / 2, across: 1, down: 1, color: null },
      ],
    };
    const library: PythagorasLib = { items: [well], errors: [], counts: { symbol: 1, lineStyle: 0, pattern: 0, undecoded: 0 } };
    const { document } = readPythagorasDrawing(drawingBytes([objectStream(1, [point(1, 1, 2, 3, 40)])]), { library });
    const block = document.blockRecord('Well')!;
    expect(block.entities.filter((e) => e instanceof Line).map((e) => e.lineWeight)).toEqual([LineWeightType.W9, LineWeightType.W9]);
    expect(block.entities.filter((e) => e instanceof Circle && !(e instanceof Arc)).map((e) => e.lineWeight)).toEqual([LineWeightType.W35]);
    const [bow, area, letter] = [block.entities.find((e) => e instanceof Arc) as Arc, block.entities.find((e) => e instanceof Hatch) as Hatch, block.entities.find((e) => e instanceof MText) as MText];
    expect([bow.radius, bow.startAngle, bow.endAngle, bow.lineWeight, bow.color.r]).toEqual([0.25, 1.5 * Math.PI, 0, LineWeightType.W15, 255]);
    const edge = area.paths[0].edges[0] as HatchPolylineEdge;
    expect([area.isSolid, area.color.b, edge.isClosed, edge.vertices.map((v) => [v.x, v.y, v.z])]).toEqual([true, 255, true, [[0, 0, 0], [1, 0, 0.5], [1, 1, 0]]]);
    expect([letter.value, letter.height, letter.insertPoint.x, letter.attachmentPoint]).toEqual(['W\\{', 0.3, 0.1, AttachmentPointType.MiddleCenter]);
    expect(letter.alignmentPoint.y).toBeCloseTo(1, 9);
    expect([block.entities[0].color.isByBlock, letter.color.isByBlock]).toEqual([true, true]);
    expect(pythagorasLineWeight(1)).toBe(LineWeightType.W0);
    expect(pythagorasLineWeight(15)).toBe(LineWeightType.W15);
    expect(pythagorasLineWeight(255)).toBe(LineWeightType.W211);
  });

  it('notes a library symbol that was not given, and does not throw on junk', () => {
    const bytes = drawingBytes([objectStream(1, [point(1, 1, 2, 3, 40)])]);
    const { document, notes } = modelOf(bytes);
    expect(document.blockRecord('Symbol 40')).not.toBeNull();
    expect(notes.some((n) => n.includes('symbol 40'))).toBe(true);
    expect(() => readPythagorasDrawing(new Uint8Array(10))).not.toThrow();
    expect(readPythagorasDrawing(new Uint8Array(10)).notes.length).toBeGreaterThan(0);
  });
});

describe('streamPyt', () => {
  it('begins with the document, then streams the blocks and the model entities with per-owner places', () => {
    const events: string[] = [];
    const places = new Map<string, number[]>();
    const stream: EntityStream = {
      skipped: () => undefined,
      stub: () => null,
      begin: (document) => {
        events.push('begin');
        expect(document.modelSpace()).not.toBeNull();
        expect(document.modelSpace()!.entities).toHaveLength(0);
      },
      entity: (entity: Entity, owner: BlockRecord, place: number) => {
        events.push(entity.constructor.name);
        const list = places.get(owner.name) ?? [];
        list.push(place);
        places.set(owner.name, list);
      },
    };
    const { document } = streamPyt(sample(), stream);
    expect(events[0]).toBe('begin');
    expect(events.filter((e) => e === 'Insert')).toHaveLength(4);
    expect(events.indexOf('Insert')).toBeGreaterThan(events.indexOf('Line'));
    for (const list of places.values()) expect(list).toEqual(list.map((_, i) => i));
    // 4 points, a line, a polyline, an arc, a text and a path.
    expect(places.get('*Model_Space')!.length).toBe(4 + 1 + 1 + 1 + 1 + 1);
    expect(document.header.handleSeed).toBeGreaterThan(0x100);
  });

  it('hands on a point with its attributes on it: the import stores an entity the moment it gets it (#802)', () => {
    const encoder = new PartEncoder();
    const stored: string[][] = [];
    streamPyt(sample(), {
      skipped: () => undefined,
      stub: () => null,
      begin: () => undefined,
      entity: (entity, _owner, place) => {
        const records = encoder.entity(entity, place);
        if (entity instanceof Insert) stored.push(records.filter(([, r]) => r.$t === 'AttributeEntity').map(([, r]) => String(r['tagName'])));
      },
    });
    expect(stored[0]).toEqual(['Pointnumber', 'Comment', 'Z']);
    expect(stored.slice(1)).toEqual([['Pointnumber'], ['Pointnumber', 'Z'], ['Pointnumber', 'Z']]);
  });

  it('matches readPythagorasDrawing entity for entity', () => {
    const streamed: string[] = [];
    streamPyt(sample(), { skipped: () => undefined, stub: () => null, begin: () => undefined, entity: (e, o) => streamed.push(o.name + ':' + e.constructor.name) });
    const read = readPythagorasDrawing(sample()).document;
    const own: string[] = [];
    for (const block of read.blockRecords.entries()) for (const e of block.entities) own.push(block.name + ':' + e.constructor.name);
    expect([...streamed].sort()).toEqual([...own].sort());
  });
});

// Heights (docs/mercator_leftovers_PRD.md F2, D6, D7): a line takes its two points' heights, a polyline its corners'.
describe('heights from a .pyt', () => {
  const heightsOf = (e: Polyline3D): number[] => e.vertices.map((v) => v.location.z);

  it('gives a line the heights of its points, though the line comes before them', () => {
    const bytes = drawingBytes([
      objectStream(1, [
        line(1, [0, 0], [10, 0], { points: [11, 12] }),
        // A point without a height, and a line that names points that are not there.
        line(2, [0, 5], [10, 5], { points: [12, 13] }),
        line(3, [0, 9], [10, 9], { points: [90, 91] }),
        point(11, 0, 0, 2.5, 0),
        point(12, 10, 0, null, 0),
        point(13, 10, 5, 4, 0),
      ]),
    ]);
    const lines = modelOf(bytes).entities.filter((e): e is Line => e instanceof Line);
    expect(lines.map((l) => [l.startPoint.z, l.endPoint.z])).toEqual([[2.5, 0], [0, 4], [0, 0]]);
    expect(lines.map((l) => [l.startPoint.x, l.startPoint.y, l.endPoint.x, l.endPoint.y])).toEqual([[0, 0, 10, 0], [0, 5, 10, 5], [0, 9, 10, 9]]);
  });

  it('keeps a level polyline flat at its height, and makes a sloped one a 3D polyline', () => {
    const bytes = drawingBytes([
      objectStream(1, [
        polyline(1, [{ from: [0, 0], fromZ: 5, to: [4, 0], toZ: 5 }, { to: [4, 3], toZ: 5 }]),
        polyline(2, [{ from: [0, 0], fromZ: 1, to: [4, 0], toZ: 2 }, { to: [4, 3], toZ: 4 }]),
        // A corner without a height is 0.
        polyline(3, [{ from: [0, 0], fromZ: null, to: [4, 0], toZ: null }, { to: [4, 3], toZ: null }]),
      ]),
    ]);
    const { entities } = modelOf(bytes);
    const flat = entities.filter((e): e is LwPolyline => e instanceof LwPolyline);
    expect(flat.map((p) => p.elevation)).toEqual([5, 0]);
    const [sloped] = entities.filter((e): e is Polyline3D => e instanceof Polyline3D);
    expect(heightsOf(sloped)).toEqual([1, 2, 4]);
    expect(sloped.isClosed()).toBe(false);
    expect(sloped.vertices.every((v) => v instanceof Vertex3D && v.handle !== 0 && v.owner === sloped)).toBe(true);
    expect(sloped.seqend!.handle).not.toBe(0);
  });

  it('closes a sloped ring without its last vertex', () => {
    const bytes = drawingBytes([objectStream(1, [polyline(1, [{ from: [0, 0], fromZ: 1, to: [4, 0], toZ: 2 }, { to: [4, 3], toZ: 3 }, { to: [0, 0], toZ: 1 }])])]);
    const [ring] = modelOf(bytes).entities.filter((e): e is Polyline3D => e instanceof Polyline3D);
    expect([ring.isClosed(), heightsOf(ring)]).toEqual([true, [1, 2, 3]]);
  });

  it('gives the corners a curve adds a height along the length, so a curve alone never slopes', () => {
    const level = drawingBytes([objectStream(1, [polyline(1, [{ from: [0, 0], fromZ: 3, to: [10, 0], toZ: 3, controls: [[0, 5], [10, 5]] }])])]);
    const [flat] = modelOf(level).entities.filter((e): e is LwPolyline => e instanceof LwPolyline);
    expect(flat.elevation).toBe(3);
    expect(flat.vertices.length).toBeGreaterThan(2);
    const rising = drawingBytes([objectStream(1, [polyline(1, [{ from: [0, 0], fromZ: 0, to: [10, 0], toZ: 10, controls: [[0, 5], [10, 5]] }])])]);
    const [solid] = modelOf(rising).entities.filter((e): e is Polyline3D => e instanceof Polyline3D);
    const z = heightsOf(solid);
    expect(z[0]).toBe(0);
    expect(z[z.length - 1]).toBe(10);
    for (let i = 1; i < z.length; i++) expect(z[i]).toBeGreaterThan(z[i - 1]);
  });

  it('writes a sloped polyline and a line with heights to a DXF and a DWG, and reads them back', () => {
    const bytes = drawingBytes([
      objectStream(1, [
        point(1, 0, 0, 2, 0),
        point(2, 10, 0, 6, 0),
        line(3, [0, 0], [10, 0], { points: [1, 2] }),
        polyline(4, [{ from: [0, 0], fromZ: 1, to: [4, 0], toZ: 2 }, { to: [4, 3], toZ: 4 }, { to: [0, 0], toZ: 1 }]),
      ]),
    ]);
    // The template has the tables a writer needs, as the app's import starts from it.
    const template = readDxf(new Uint8Array(readFileSync(join(__dirname, '..', '..', 'templates', 'new-drawing.dxf')))).document;
    const { document } = readPythagorasDrawing(bytes, { document: template });
    for (const back of [readDxf(writeDxf(document, false).data).document, readDwg(writeDwg(document).data).document]) {
      const entities = back.modelSpace()!.entities;
      const [l] = entities.filter((e): e is Line => e instanceof Line);
      expect([l.startPoint.z, l.endPoint.z]).toEqual([2, 6]);
      const [p] = entities.filter((e): e is Polyline3D => e instanceof Polyline3D);
      expect([p.isClosed(), heightsOf(p)]).toEqual([true, [1, 2, 4]]);
    }
  });

  it('names the groups that are not carried over', () => {
    const bytes = drawingBytes([objectStream(1, [g(14, header(1, 99, 4095)), g(14, header(2, 98, 4095)), point(3, 1, 2, 0, 0)])]);
    expect(modelOf(bytes).notes).toEqual(['2 groups are not carried over']);
  });

  it('does the same from the older format', () => {
    const bytes = oldDrawing(120, {
      objects: [
        oldLine({ seq: 1, from: [0, 0], to: [10, 0], points: [11, 12] }),
        oldLine({ seq: 2, from: [0, 5], to: [10, 5], points: [12, 90] }),
        oldPoint({ seq: 11, at: [0, 0], z: 2.5 }),
        oldPoint({ seq: 12, at: [10, 0] }),
        oldPolyline({ seq: 3, points: [[0, 0], [10, 0]], level: 7 }),
        oldPolyline({ seq: 4, points: [[0, 0], [10, 0], [10, 10], [0, 0]], heights: [1, 2, 3, 1] }),
        oldGroup({ seq: 5 }),
      ],
    });
    const { entities, notes } = modelOf(bytes);
    const lines = entities.filter((e): e is Line => e instanceof Line);
    expect(lines.map((l) => [l.startPoint.z, l.endPoint.z])).toEqual([[2.5, 0], [0, 0]]);
    expect(entities.filter((e): e is LwPolyline => e instanceof LwPolyline).map((p) => p.elevation)).toEqual([7]);
    const [ring] = entities.filter((e): e is Polyline3D => e instanceof Polyline3D);
    expect([ring.isClosed(), heightsOf(ring)]).toEqual([true, [1, 2, 3]]);
    expect(notes).toEqual(['1 group is not carried over']);
  });
});
