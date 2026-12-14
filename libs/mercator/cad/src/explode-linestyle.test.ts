import { describe, expect, it } from 'vitest';
import {
  Arc,
  BlockRecord,
  CadDocument,
  Circle,
  Color,
  Ellipse,
  Layer,
  Line,
  LineType,
  LineTypeSegment,
  LwPolyline,
  LwPolylineVertex,
  HandleSeed,
  numberParts,
  PartialDocument,
  polyline3D,
  STYLE_APP,
  XY,
  XYZ,
  blockModelSpaceName,
  explodeLineStyles,
  toRecords,
  writeKeyValues,
} from './index';

// styles PRD D24, S2 (b): a complex line style's off-line geometry (the block `<group>$<name>$LT`, one period from the
// origin along +X) leaves in a DWG or DXF as plain entities, one copy per full period along the path, on the path's layer.
// The LTYPE keeps its dashes, so the other program draws the dashes and the copies draw what no dash pattern can.

type Setup = { shape?: string; printScale?: number; dashes?: number[]; periodGeometry?: boolean };

function drawing(path: (model: BlockRecord, layer: Layer, lineType: LineType) => void, setup: Setup = {}): PartialDocument {
  const document = new CadDocument();
  document.header.handleSeed = 0x1000;
  for (const [i, table] of [document.appIds, document.blockRecords, document.layers, document.lineTypes, document.textStyles, document.dimensionStyles, document.ucss, document.views, document.vports].entries()) table.handle = 1 + i;
  const layer = new Layer('FENCES');
  layer.handle = 0x10;
  layer.color = Color.fromIndex(3);
  document.layers.add(layer);
  const model = new BlockRecord(blockModelSpaceName);
  model.handle = 0x11;
  document.blockRecords.add(model);

  const lineType = new LineType('FENCE');
  lineType.handle = 0x12;
  for (const length of setup.dashes ?? [10, -10]) {
    const segment = new LineTypeSegment();
    segment.length = length;
    lineType.segments.push(segment);
  }
  const values: Record<string, string | number> = {};
  if (setup.shape !== undefined) values['shape'] = setup.shape;
  if (setup.printScale !== undefined) values['printScale'] = setup.printScale;
  if (Object.keys(values).length > 0) writeKeyValues(lineType, STYLE_APP, values);
  document.lineTypes.add(lineType);

  if (setup.periodGeometry !== false) {
    const block = new BlockRecord('G$FENCE$LT');
    block.handle = 0x13;
    document.blockRecords.add(block);
    const bar = new Line();
    bar.handle = 0x14;
    bar.owner = block;
    bar.startPoint = new XYZ(0, 0, 0);
    bar.endPoint = new XYZ(0, 2, 0);
    block.entities.push(bar);
    const ring = new Circle();
    ring.handle = 0x15;
    ring.owner = block;
    ring.center = new XYZ(5, 0, 0);
    ring.radius = 1;
    block.entities.push(ring);
  }
  path(model, layer, lineType);
  return PartialDocument.open(toRecords(document));
}

const lineOn = (model: BlockRecord, layer: Layer, lineType: LineType, from: [number, number], to: [number, number], handle = 0x20): Line => {
  const line = new Line();
  line.handle = handle;
  line.owner = model;
  line.layer = layer;
  line.lineType = lineType;
  line.startPoint = new XYZ(from[0], from[1], 0);
  line.endPoint = new XYZ(to[0], to[1], 0);
  model.entities.push(line);
  return line;
};

let seed = 0x5000;
const take = () => seed++;

const modelOf = (partial: PartialDocument) => partial.document.modelSpace()!;

describe('explodeLineStyles', () => {
  it('writes one copy of the period per full period along a line, on the path\'s layer', () => {
    const partial = drawing((m, l, t) => lineOn(m, l, t, [0, 0], [100, 0]), { shape: 'G$FENCE$LT' });
    const { added, skipped } = explodeLineStyles(partial, modelOf(partial).entities, take);
    expect(skipped).toEqual([]);
    // The period is the pattern's length, 20: five fit in 100, two entities (a bar and a ring) each.
    const bars = added.filter((entity) => entity instanceof Line) as Line[];
    const rings = added.filter((entity) => entity instanceof Circle) as Circle[];
    expect(bars.map((bar) => bar.startPoint.x)).toEqual([0, 20, 40, 60, 80]);
    expect(bars.map((bar) => bar.endPoint.y)).toEqual([2, 2, 2, 2, 2]);
    expect(rings.map((ring) => ring.center.x)).toEqual([5, 25, 45, 65, 85]);
    expect(added.every((entity) => entity.layer?.name === 'FENCES')).toBe(true);
  });

  it('gives each copy a handle of its own, the source\'s owner, and no linetype of its own to dash again', () => {
    const partial = drawing((m, l, t) => lineOn(m, l, t, [0, 0], [40, 0]), { shape: 'G$FENCE$LT' });
    const { added } = explodeLineStyles(partial, modelOf(partial).entities, take);
    expect(new Set(added.map((entity) => entity.handle)).size).toBe(added.length);
    expect(added.every((entity) => entity.handle >= 0x5000)).toBe(true);
    expect(added.every((entity) => entity.owner === modelOf(partial))).toBe(true);
    expect(added.every((entity) => (entity.lineType?.name ?? 'Continuous').toUpperCase() === 'CONTINUOUS')).toBe(true);
  });

  it('turns the copies with the path: a line at 90 degrees carries +X to +Y', () => {
    const partial = drawing((m, l, t) => lineOn(m, l, t, [10, 10], [10, 50]), { shape: 'G$FENCE$LT' });
    const { added } = explodeLineStyles(partial, modelOf(partial).entities, take);
    const bars = added.filter((entity) => entity instanceof Line) as Line[];
    expect(bars).toHaveLength(2);
    expect(bars[0].startPoint.x).toBeCloseTo(10, 9);
    expect(bars[0].startPoint.y).toBeCloseTo(10, 9);
    // The bar (0,0)-(0,2) turned 90 degrees is (0,0)-(-2,0).
    expect(bars[0].endPoint.x).toBeCloseTo(8, 9);
    expect(bars[0].endPoint.y).toBeCloseTo(10, 9);
    expect(bars[1].startPoint.y).toBeCloseTo(30, 9);
  });

  it('walks a 3D polyline along its corners in the plan (D32)', () => {
    const partial = drawing(
      (m, l, t) => {
        const polyline = polyline3D([new XYZ(0, 0, 5), new XYZ(40, 0, 6)], false);
        polyline.handle = 0x20;
        polyline.owner = m;
        polyline.layer = l;
        polyline.lineType = t;
        numberParts(polyline, new HandleSeed(0x300));
        m.entities.push(polyline);
      },
      { shape: 'G$FENCE$LT' },
    );
    const { added, skipped } = explodeLineStyles(partial, modelOf(partial).entities, take);
    expect(skipped).toEqual([]);
    expect((added.filter((entity) => entity instanceof Line) as Line[]).map((bar) => bar.startPoint.x)).toEqual([0, 20]);
  });

  it('walks a polyline round its corners, by length', () => {
    const partial = drawing(
      (m, l, t) => {
        const polyline = new LwPolyline();
        polyline.handle = 0x20;
        polyline.owner = m;
        polyline.layer = l;
        polyline.lineType = t;
        polyline.vertices = [new LwPolylineVertex(new XY(0, 0)), new LwPolylineVertex(new XY(30, 0)), new LwPolylineVertex(new XY(30, 40))];
        m.entities.push(polyline);
      },
      { shape: 'G$FENCE$LT' },
    );
    const { added } = explodeLineStyles(partial, modelOf(partial).entities, take);
    const bars = added.filter((entity) => entity instanceof Line) as Line[];
    // 70 long, period 20: starts at distances 0, 20 and 40, the last 10 up the second segment.
    expect(bars).toHaveLength(3);
    expect([bars[0].startPoint.x, bars[0].startPoint.y]).toEqual([0, 0]);
    expect(bars[1].startPoint.x).toBeCloseTo(20, 9);
    expect(bars[2].startPoint.x).toBeCloseTo(30, 9);
    expect(bars[2].startPoint.y).toBeCloseTo(10, 9);
  });

  it('walks an arc and a circle by arc length', () => {
    const partial = drawing(
      (m, l, t) => {
        const arc = new Arc();
        arc.handle = 0x20;
        arc.owner = m;
        arc.layer = l;
        arc.lineType = t;
        arc.center = new XYZ(0, 0, 0);
        arc.radius = 100;
        arc.startAngle = 0;
        arc.endAngle = Math.PI / 2;
        m.entities.push(arc);
        const circle = new Circle();
        circle.handle = 0x21;
        circle.owner = m;
        circle.layer = l;
        circle.lineType = t;
        circle.center = new XYZ(500, 0, 0);
        circle.radius = 10;
        m.entities.push(circle);
      },
      { shape: 'G$FENCE$LT' },
    );
    const { added } = explodeLineStyles(partial, modelOf(partial).entities, take);
    const bars = added.filter((entity) => entity instanceof Line) as Line[];
    // The arc is 157.08 long: seven full periods of 20. The circle is 62.83 long: three.
    expect(bars).toHaveLength(10);
    // The second bar of the arc stands 20 along it, at angle 0.2 rad.
    expect(bars[1].startPoint.x).toBeCloseTo(100 * Math.cos(0.2), 9);
    expect(bars[1].startPoint.y).toBeCloseTo(100 * Math.sin(0.2), 9);
    // The circle starts at its angle 0 point.
    expect(bars[7].startPoint.x).toBeCloseTo(510, 9);
    expect(bars[7].startPoint.y).toBeCloseTo(0, 9);
  });

  it('scales a print-size style\'s geometry from millimetres to the drawing: n/1000', () => {
    const partial = drawing((m, l, t) => lineOn(m, l, t, [0, 0], [100, 0]), { shape: 'G$FENCE$LT', printScale: 500 });
    const { added } = explodeLineStyles(partial, modelOf(partial).entities, take);
    const bars = added.filter((entity) => entity instanceof Line) as Line[];
    expect(bars[0].endPoint.y).toBeCloseTo(1, 9);
    const rings = added.filter((entity) => entity instanceof Circle) as Circle[];
    expect(rings[0].center.x).toBeCloseTo(2.5, 9);
    expect(rings[0].radius).toBeCloseTo(0.5, 9);
  });

  it('applies the entity\'s own linetype scale to the period and the geometry', () => {
    const partial = drawing(
      (m, l, t) => {
        const line = lineOn(m, l, t, [0, 0], [100, 0]);
        line.lineTypeScale = 2;
      },
      { shape: 'G$FENCE$LT' },
    );
    const { added } = explodeLineStyles(partial, modelOf(partial).entities, take);
    const bars = added.filter((entity) => entity instanceof Line) as Line[];
    expect(bars.map((bar) => bar.startPoint.x)).toEqual([0, 40]);
    expect(bars[0].endPoint.y).toBeCloseTo(4, 9);
  });

  it('takes the layer\'s linetype for an entity left ByLayer', () => {
    const partial = drawing(
      (m, l, t) => {
        l.lineType = t;
        const line = lineOn(m, l, t, [0, 0], [40, 0]);
        line.lineType = null;
      },
      { shape: 'G$FENCE$LT' },
    );
    const { added } = explodeLineStyles(partial, modelOf(partial).entities, take);
    expect(added.filter((entity) => entity instanceof Line)).toHaveLength(2);
  });

  it('leaves a plain linetype alone, and a style whose block is missing', () => {
    const plain = drawing((m, l, t) => lineOn(m, l, t, [0, 0], [100, 0]));
    expect(explodeLineStyles(plain, modelOf(plain).entities, take).added).toEqual([]);
    const missing = drawing((m, l, t) => lineOn(m, l, t, [0, 0], [100, 0]), { shape: 'G$FENCE$LT', periodGeometry: false });
    expect(explodeLineStyles(missing, modelOf(missing).entities, take).added).toEqual([]);
  });

  it('names what it cannot walk instead of dropping it silently', () => {
    const partial = drawing(
      (m, l, t) => {
        // An ellipse (and a spline) is a path this walk does not follow: it is reported by its type's name.
        const ellipse = new Ellipse();
        ellipse.handle = 0x20;
        ellipse.owner = m;
        ellipse.layer = l;
        ellipse.lineType = t;
        ellipse.majorAxisEndPoint = new XYZ(10, 0, 0);
        ellipse.radiusRatio = 0.5;
        ellipse.endParameter = Math.PI * 2;
        m.entities.push(ellipse);
      },
      { shape: 'G$FENCE$LT' },
    );
    expect(explodeLineStyles(partial, modelOf(partial).entities, take)).toEqual({ added: [], skipped: ['Ellipse'] });
  });

  it('refuses to flood a file: a path that would take more than the cap stops at it', () => {
    const partial = drawing((m, l, t) => lineOn(m, l, t, [0, 0], [100000, 0]), { shape: 'G$FENCE$LT', dashes: [0.1, -0.1] });
    const { added, skipped } = explodeLineStyles(partial, modelOf(partial).entities, take, 100);
    expect(added.length).toBeLessThanOrEqual(100);
    expect(skipped).toEqual(['Line']);
  });
});
