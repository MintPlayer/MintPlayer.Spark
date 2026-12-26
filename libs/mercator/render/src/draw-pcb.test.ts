import { BlockRecord, blockModelSpaceName, CadDocument, Entity, Insert, Layer, LineWeightType, PcbPad, PcbPadKind, PcbPadShape, PcbPin, PcbVia, XYZ } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { DrawContext, drawEntity, entityBounds, type DrawSink, type DrawStyle, type FillPattern, type Matrix, type Vec2 } from './draw';

const glyphs = { glyph: () => ({ index: 0, advance: 0.5 }) };

/** What an entity sends to its sink. */
class Recorder implements DrawSink {
  segments: { a: Vec2; b: Vec2; chord?: boolean }[] = [];
  arcs: { center: Vec2; radius: number }[] = [];
  points: Vec2[] = [];
  fills: { loops: number[][] }[] = [];
  /** The weight of every line and arc, and of every fill, in the order drawn. */
  lineWeights: number[] = [];
  fillWeights: number[] = [];
  segment(a: Vec2, b: Vec2, _dist: number, style: DrawStyle, chord?: boolean): void {
    this.segments.push({ a, b, chord });
    this.lineWeights.push(style.weight);
  }
  arc(center: Vec2, radius: number, _start: number, _sweep: number, _dist: number, style: DrawStyle): void {
    this.arcs.push({ center, radius });
    this.lineWeights.push(style.weight);
  }
  point(at: Vec2): void {
    this.points.push(at);
  }
  glyphs: Matrix[] = [];
  glyph(matrix: Matrix): void {
    this.glyphs.push(matrix);
  }
  fill(loops: number[][], style: DrawStyle, _pattern: FillPattern | null): void {
    this.fills.push({ loops });
    this.fillWeights.push(style.weight);
  }
}

function setup<T extends Entity>(entity: T): { entity: T; context: DrawContext } {
  const document = new CadDocument();
  const layer = new Layer('0');
  document.layers.add(layer);
  const model = new BlockRecord(blockModelSpaceName);
  document.blockRecords.add(model);
  entity.layer = layer;
  entity.owner = model;
  model.entities.push(entity);
  return { entity, context: new DrawContext(document, { glyphs }) };
}

function bounds(entity: Entity): [number, number, number, number] {
  const { context } = setup(entity);
  return entityBounds(entity, context)!;
}

function record(entity: Entity): Recorder {
  const { context } = setup(entity);
  const sink = new Recorder();
  drawEntity(entity, sink, context);
  return sink;
}

function pad(shape: number, sizeX: number, sizeY: number, at: [number, number] = [0, 0], rotation = 0): PcbPad {
  const p = new PcbPad();
  p.shape = shape;
  p.sizeX = sizeX;
  p.sizeY = sizeY;
  p.location = new XYZ(at[0], at[1], 0);
  p.rotation = rotation;
  return p;
}

function expectBox(actual: readonly number[], expected: readonly number[]): void {
  expect(actual).toHaveLength(4);
  actual.forEach((v, i) => expect(v).toBeCloseTo(expected[i], 6));
}

describe('PcbPad', () => {
  it('bounds a rectangle about its location', () => {
    expectBox(bounds(pad(PcbPadShape.Rect, 2, 1, [10, 5])), [9, 4.5, 11, 5.5]);
  });

  it('turns by its rotation, in radians', () => {
    expectBox(bounds(pad(PcbPadShape.Rect, 2, 1, [10, 5], Math.PI / 2)), [9.5, 4, 10.5, 6]);
  });

  it('bounds a round pad as its circle', () => {
    const p = pad(PcbPadShape.Round, 2, 2, [1, 1]);
    expectBox(bounds(p), [0, 0, 2, 2]);
    expect(record(p).arcs).toEqual([{ center: [1, 1], radius: 1 }]);
  });

  it('bounds an oblong pad as a stadium along its longer side', () => {
    expectBox(bounds(pad(PcbPadShape.Oblong, 3, 1)), [-1.5, -0.5, 1.5, 0.5]);
    expectBox(bounds(pad(PcbPadShape.Oblong, 1, 3)), [-0.5, -1.5, 0.5, 1.5]);
  });

  it('keeps a rounded rectangle inside its box and draws its corners as arcs', () => {
    const p = pad(PcbPadShape.RoundRect, 4, 2);
    p.cornerRatio = 0.25;
    expectBox(bounds(p), [-2, -1, 2, 1]);
    const drawn = record(p);
    expect(drawn.arcs).toHaveLength(4);
    expect(drawn.arcs[0].radius).toBeCloseTo(0.5, 9);
  });

  it('cuts the corners of an octagon', () => {
    const drawn = record(pad(PcbPadShape.Octagon, 3, 3));
    expect(drawn.segments).toHaveLength(8);
    expectBox(bounds(pad(PcbPadShape.Octagon, 3, 3)), [-1.5, -1.5, 1.5, 1.5]);
  });

  it('draws a custom outline about its location, turned', () => {
    const p = pad(PcbPadShape.Custom, 1, 1, [10, 0], Math.PI / 2);
    p.outline = [0, 0, 2, 0, 2, 1];
    // The triangle (0,0) (2,0) (2,1), turned a quarter about (10,0): x' = -y, y' = x.
    expectBox(bounds(p), [9, 0, 10, 2]);
  });

  it('fills a plated hole with its drill as a hole in the fill, and a slot as a stadium', () => {
    const p = pad(PcbPadShape.Round, 2, 2);
    p.kind = PcbPadKind.ThroughHole;
    p.drill = 1;
    const drawn = record(p);
    expect(drawn.fills).toHaveLength(1);
    expect(drawn.fills[0].loops).toHaveLength(2);
    expect(drawn.arcs.map((a) => a.radius)).toEqual([1, 0.5]);

    p.slotLength = 3;
    p.shape = PcbPadShape.Oblong;
    p.sizeX = 4;
    p.sizeY = 2;
    const slot = record(p);
    expect(slot.arcs.length).toBe(4);
    expect(slot.fills[0].loops).toHaveLength(2);
  });

  it('draws only the drill of a hole, and only the outline of an aperture', () => {
    const hole = pad(PcbPadShape.Round, 2, 2);
    hole.kind = PcbPadKind.Hole;
    hole.drill = 1;
    const drawn = record(hole);
    expect(drawn.fills).toHaveLength(0);
    expect(drawn.arcs.map((a) => a.radius)).toEqual([0.5]);

    const aperture = pad(PcbPadShape.Rect, 2, 1);
    aperture.kind = PcbPadKind.Aperture;
    const outline = record(aperture);
    expect(outline.fills).toHaveLength(0);
    expect(outline.segments).toHaveLength(4);
  });

  it('snaps at its centre as a node, through the turn', () => {
    const drawn = record(pad(PcbPadShape.Rect, 2, 1, [10, 5], 1));
    expect(drawn.points).toHaveLength(1);
    expect(drawn.points[0][0]).toBeCloseTo(10, 9);
    expect(drawn.points[0][1]).toBeCloseTo(5, 9);
  });

  it('outlines its copper and its drill as hairlines, so a thick pen does not show the pad larger, and fills in its own style', () => {
    for (const shape of [PcbPadShape.Rect, PcbPadShape.Round]) {
      const plated = pad(shape, 2, 2);
      plated.kind = PcbPadKind.ThroughHole;
      plated.drill = 1;
      plated.lineWeight = LineWeightType.W50;
      const drawn = record(plated);
      expect(drawn.lineWeights.length).toBeGreaterThan(1);
      expect(drawn.lineWeights.every((weight) => weight === 0)).toBe(true);
      expect(drawn.fillWeights).toEqual([0.5]);
    }
  });
});

describe('PcbVia', () => {
  it('is a ring of its diameter with its drill as a hole, and a node at its centre', () => {
    const via = new PcbVia();
    via.location = new XYZ(3, 4, 0);
    via.diameter = 0.8;
    via.drill = 0.4;
    expectBox(bounds(via), [2.6, 3.6, 3.4, 4.4]);
    const drawn = record(via);
    expect(drawn.fills[0].loops).toHaveLength(2);
    expect(drawn.arcs.map((a) => a.radius)).toEqual([0.4, 0.2]);
    expect(drawn.points).toEqual([[3, 4]]);
  });

  it('outlines its ring and its drill as hairlines', () => {
    const via = new PcbVia();
    via.diameter = 0.8;
    via.drill = 0.4;
    via.lineWeight = LineWeightType.W50;
    expect(record(via).lineWeights).toEqual([0, 0]);
  });
});

describe('PcbPin', () => {
  it('draws a line along its rotation whose two ends are endpoint snaps', () => {
    const pin = new PcbPin();
    pin.location = new XYZ(1, 1, 0);
    pin.rotation = Math.PI / 2;
    pin.length = 2.5;
    const drawn = record(pin);
    expect(drawn.segments).toHaveLength(1);
    // A segment that is not a chord has both ends as endpoints.
    expect(drawn.segments[0].chord).toBeFalsy();
    expect(drawn.segments[0].a).toEqual([1, 1]);
    expect(drawn.segments[0].b[0]).toBeCloseTo(1, 9);
    expect(drawn.segments[0].b[1]).toBeCloseTo(3.5, 9);
    expectBox(bounds(pin), [1, 1, 1, 3.5]);
  });

  it('draws its number and name, upright on a turned and on a mirrored part (#942)', () => {
    const drawn = (rotation: number, xScale: number): Recorder => {
      const pin = Object.assign(new PcbPin(), { number: '1', name: 'VCC', location: new XYZ(1, 0, 0), length: 2.54 });
      const block = new BlockRecord('SYM');
      const layer = new Layer('0');
      pin.layer = layer;
      pin.owner = block;
      block.entities.push(pin);
      return record(Object.assign(new Insert(), { block, rotation, xScale }));
    };
    for (const [rotation, xScale] of [[0, 1], [Math.PI, 1], [0, -1]] as const) {
      const { glyphs: letters } = drawn(rotation, xScale);
      // "1" and "VCC": each letter's own x axis runs to the right and its y axis up.
      expect(letters).toHaveLength(4);
      for (const [a, b, , d] of letters) {
        expect(a).toBeGreaterThan(0);
        expect(b).toBeCloseTo(0, 9);
        expect(d).toBeGreaterThan(0);
      }
    }
  });
});
