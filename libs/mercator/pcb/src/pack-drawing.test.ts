import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { drawingScaleOf, LineWeightType, layerOfRole, PcbLayerRole, PcbPad, PcbPin, readDxf, TextEntity, toRecords, type CadDocument } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { PackFootprint, PackPad, PackPadKind, PackPadShape, PackPin, PackPinType, PackShape, PackShapeKind, PackSymbol } from './generated/pack';
import { drawingToFootprint, drawingToSymbol, footprintToDrawing, partLayers, pinEntity, partTemplate, symbolToDrawing } from './pack-drawing';

const template = (): CadDocument => readDxf(new Uint8Array(readFileSync(join(__dirname, '..', '..', 'cad', 'templates', 'new-drawing.dxf')))).document;

const shape = (kind: number, points: number[], over: Partial<PackShape> = {}): PackShape => Object.assign(new PackShape(), { kind, points, ...over });

function symbol(): PackSymbol {
  const made = new PackSymbol();
  made.name = 'R';
  made.description = 'A resistor';
  made.shapes = [
    shape(PackShapeKind.Rect, [-1.27, -2.54, 1.27, 2.54], { role: PcbLayerRole.Schematic }),
    shape(PackShapeKind.Line, [0, 2.54, 0, 3.81]),
    shape(PackShapeKind.Circle, [0, 0], { radius: 0.5 }),
    shape(PackShapeKind.Arc, [0, 0], { radius: 1, startAngle: 0, endAngle: Math.PI }),
    shape(PackShapeKind.Text, [0, 4], { text: '{Designator}', height: 1.27, alignX: 0, alignY: 0 }),
  ];
  made.pins = [Object.assign(new PackPin(), { number: '1', name: 'A', pinType: PackPinType.Passive, x: 0, y: 5.08, rotation: -Math.PI / 2, length: 2.54 })];
  return made;
}

function footprint(): PackFootprint {
  const made = new PackFootprint();
  made.name = 'R_0603_1608Metric';
  made.maskExpansion = 0.05;
  made.inheritMask = false;
  made.shapes = [
    shape(PackShapeKind.Line, [-1, 0.8, 1, 0.8], { role: PcbLayerRole.SilkTop }),
    shape(PackShapeKind.Rect, [-1.5, -0.7, 1.5, 0.7], { role: PcbLayerRole.CourtyardTop }),
    shape(PackShapeKind.Polygon, [-0.8, -0.4, 0.8, -0.4, 0.8, 0.4, -0.8, 0.4], { role: PcbLayerRole.FabTop }),
  ];
  made.pads = [
    Object.assign(new PackPad(), { number: '1', kind: PackPadKind.Smd, x: -0.8, shape: PackPadShape.RoundRect, sizeX: 0.9, sizeY: 0.95 }),
    Object.assign(new PackPad(), { number: '2', kind: PackPadKind.ThroughHole, x: 0.8, drill: 0.5, bottom: true }),
  ];
  return made;
}

describe('an imported pin (#942)', () => {
  const angle = (rotation: number) => pinEntity(Object.assign(new PackPin(), { rotation })).rotation;

  it('points exactly along an axis when its angle was rounded off a quarter turn', () => {
    expect([0, 1.570796, 3.141593, 4.712389, -1.570796].map(angle)).toEqual([0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2, -Math.PI / 2]);
  });

  it('keeps any other angle', () => {
    expect(angle(0.785398)).toBe(0.785398);
    expect(angle(1.5707)).toBe(1.5707);
  });
});

describe('a part drawing', () => {
  it('starts from a template in mm with the layers of its kind by role', () => {
    const doc = partTemplate(template(), 'Footprint');
    expect(doc.header.pcb?.kind).toBe('Footprint');
    expect(doc.header.pcb?.part?.source).toBe('own');
    for (const layer of partLayers('Footprint')) expect(layerOfRole(doc, layer.role, layer.copper)?.name).toBe(layer.name);
    expect(layerOfRole(doc, PcbLayerRole.Copper, -1)?.name).toBe('B.Cu');
    const sym = partTemplate(template(), 'Symbol');
    expect(layerOfRole(sym, PcbLayerRole.Schematic)?.name).toBe('Schematic');
    expect(layerOfRole(sym, PcbLayerRole.Copper)).toBeNull();
  });

  it('puts its text on a style of the font Newstroke, which Mercator has (#883)', () => {
    const doc = symbolToDrawing(partTemplate(template(), 'Symbol'), symbol());
    expect(doc.textStyles.get('Newstroke')?.filename).toBe('Newstroke');
    expect(doc.header.currentTextStyleName).toBe('Newstroke');
    const texts = doc.modelSpace()!.entities.filter((e) => e instanceof TextEntity) as TextEntity[];
    expect(texts.length).toBeGreaterThan(0);
    for (const text of texts) expect(text.style?.name).toBe('Newstroke');
  });

  it('gives the footprint layers the board colours and thin line weights (#891)', () => {
    const doc = partTemplate(template(), 'Footprint');
    const silk = doc.layers.get('F.SilkS')!;
    expect([silk.color.r, silk.color.g, silk.color.b]).toEqual([242, 237, 161]);
    expect(silk.lineWeight).toBe(LineWeightType.W13);
    expect(doc.layers.get('F.CrtYd')!.lineWeight).toBe(LineWeightType.W5);
    expect(doc.layers.get('F.Fab')!.lineWeight).toBe(LineWeightType.W13);
    const copper = doc.layers.get('F.Cu')!.color;
    expect([copper.r, copper.g, copper.b]).toEqual([200, 52, 52]);
  });

  it('is drawn at 1:1, where a line is as wide as its pen, and every handle it made is new', () => {
    // The new-drawing template keeps no scale, which reads as 1:500: a pin's line was then 500 pens wide in the model.
    const bare = template();
    const seed = bare.header.handleSeed;
    const doc = partTemplate(bare, 'Symbol');
    const stored = toRecords(doc);
    const root = doc.rootDictionary!.handle.toString(16).toUpperCase();
    expect(drawingScaleOf(stored.records, root)).toBe(1);
    const handles = [...stored.records.keys()].map((handle) => parseInt(handle, 16));
    expect(new Set(handles).size).toBe(handles.length);
    expect(doc.header.handleSeed).toBeGreaterThan(Math.max(...handles));
    expect(doc.header.handleSeed).toBeGreaterThan(seed);
    expect(layerOfRole(doc, PcbLayerRole.Schematic)?.name).toBe('Schematic');
  });

  it('turns a symbol into entities and back', () => {
    const doc = symbolToDrawing(partTemplate(template(), 'Symbol'), symbol());
    const entities = doc.modelSpace()!.entities;
    expect(entities.filter((e) => e instanceof PcbPin)).toHaveLength(1);
    expect(entities).toHaveLength(6);
    expect(doc.header.pcb?.part?.description).toBe('A resistor');
    expect(() => toRecords(doc)).not.toThrow();
    const { symbol: back, skipped } = drawingToSymbol(doc, 'R');
    expect(skipped).toEqual([]);
    expect(back.pins).toHaveLength(1);
    expect(back.pins[0]).toMatchObject({ number: '1', name: 'A', x: 0, y: 5.08, length: 2.54 });
    expect(back.shapes.map((s) => s.kind).sort()).toEqual([PackShapeKind.Line, PackShapeKind.Arc, PackShapeKind.Circle, PackShapeKind.Polygon, PackShapeKind.Text].sort());
    expect(back.shapes.find((s) => s.kind === PackShapeKind.Text)).toMatchObject({ text: '{Designator}', alignX: 0, alignY: 0 });
  });

  it('turns a footprint into entities on the layer of each role, and back', () => {
    const doc = footprintToDrawing(partTemplate(template(), 'Footprint'), footprint());
    const entities = doc.modelSpace()!.entities;
    const pads = entities.filter((e): e is PcbPad => e instanceof PcbPad);
    expect(pads.map((pad) => pad.layer?.name)).toEqual(['F.Cu', 'B.Cu']);
    expect(entities.map((e) => e.layer?.name)).toEqual(expect.arrayContaining(['F.SilkS', 'F.CrtYd', 'F.Fab']));
    expect(doc.header.pcb?.part).toMatchObject({ maskExpansion: 0.05, inheritMask: false, upstream: 'R_0603_1608Metric' });
    const { footprint: back } = drawingToFootprint(doc, 'R_0603_1608Metric');
    expect(back.pads.map((pad) => pad.number)).toEqual(['1', '2']);
    expect(back.pads[1]).toMatchObject({ kind: PackPadKind.ThroughHole, drill: 0.5, bottom: true });
    expect(back.shapes.map((s) => s.role).sort()).toEqual([PcbLayerRole.SilkTop, PcbLayerRole.CourtyardTop, PcbLayerRole.FabTop].sort());
    expect(back.maskExpansion).toBe(0.05);
  });

  it('keeps a guide, a board edge and a keep-out off the copper, and brings them back (#944)', () => {
    const roles = [PcbLayerRole.User, PcbLayerRole.Outline, PcbLayerRole.KeepOut, PcbLayerRole.None, PcbLayerRole.Copper];
    const drawn = Object.assign(footprint(), { shapes: roles.map((role, at) => shape(PackShapeKind.Circle, [at, 0], { radius: 1.8, role })) });
    const doc = footprintToDrawing(partTemplate(template(), 'Footprint'), drawn);
    const shapes = doc.modelSpace()!.entities.filter((e) => !(e instanceof PcbPad));
    expect(shapes.map((e) => e.layer?.name)).toEqual(['User.1', 'Edge.Cuts', 'KeepOut', 'User.1', 'F.Cu']);
    const handles = [...doc.layers.entries(), ...doc.modelSpace()!.entities].map((e) => e.handle);
    expect(new Set(handles).size).toBe(handles.length);
    expect(() => toRecords(doc)).not.toThrow();
    expect(drawingToFootprint(doc, 'X').footprint.shapes.map((s) => s.role)).toEqual([PcbLayerRole.User, PcbLayerRole.Outline, PcbLayerRole.KeepOut, PcbLayerRole.User, PcbLayerRole.Copper]);
    // A footprint without them gets no layer more than it had.
    expect(footprintToDrawing(partTemplate(template(), 'Footprint'), footprint()).layers.get('User.1')).toBeNull();
  });
});
