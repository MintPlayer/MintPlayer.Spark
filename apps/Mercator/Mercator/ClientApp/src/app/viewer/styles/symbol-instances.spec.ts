import { BlockRecord, blockModelSpaceName, CadDocument, Insert, Layer, Line, Solid, STYLE_APP, writeKeyValues, XYZ } from '@mintplayer/mercator-cad';
import { DrawContext } from '@mintplayer/mercator-render';
import { describe, expect, it } from 'vitest';
import { blockInfoOf, blockSignature, instanceOf, symbolGeometryOf, symbolStyleOf } from './symbol-instances';

// Print-size symbols as GPU instances (styles PRD D4, D31): a block's geometry in millimetres about its hotspot, its
// style from its STYLE_APP pairs, and an INSERT as an instance at the drawing's scale.

function build(item: Record<string, string | number | boolean> = { kind: 'symbol', size: 'print', display: 'printed', rotatable: true }) {
  const document = new CadDocument();
  const layer = new Layer('0');
  document.layers.add(layer);
  const model = new BlockRecord(blockModelSpaceName);
  document.blockRecords.add(model);
  const symbol = new BlockRecord('Survey$Pole');
  symbol.begin.basePoint = new XYZ(1, 1, 0);
  writeKeyValues(symbol, STYLE_APP, item);
  const line = new Line();
  line.startPoint = new XYZ(0, 1, 0);
  line.endPoint = new XYZ(2, 1, 0);
  const solid = new Solid();
  solid.firstCorner = new XYZ(0, 0, 0);
  solid.secondCorner = new XYZ(2, 0, 0);
  solid.thirdCorner = new XYZ(0, 2, 0);
  solid.fourthCorner = new XYZ(0, 2, 0);
  for (const entity of [line, solid]) {
    entity.layer = layer;
    entity.owner = symbol;
    symbol.entities.push(entity);
  }
  document.blockRecords.add(symbol);
  const insert = new Insert();
  insert.layer = layer;
  insert.block = symbol;
  insert.insertPoint = new XYZ(100, 200, 0);
  insert.rotation = 0.5;
  // A print-size symbol is written at n/1000 of a metre a millimetre: 1:500 is 0.5.
  insert.xScale = 0.5;
  insert.yScale = 0.5;
  insert.owner = model;
  model.entities.push(insert);
  return { document, symbol, insert, context: new DrawContext(document) };
}

describe('symbolGeometryOf', () => {
  it('puts the hotspot at the origin and keeps lines and triangles apart', () => {
    const { symbol } = build();
    const geometry = symbolGeometryOf(symbol);
    expect(geometry.lines).toEqual([-1, 0, 1, 0]);
    // A triangle SOLID repeats its third corner: one triangle, not two.
    expect(geometry.triangles).toEqual([-1, -1, 1, -1, -1, 1]);
  });
});

describe('symbolStyleOf', () => {
  it('reads the display, rotatable and north flags, with printed as the default', () => {
    expect(symbolStyleOf(build({ kind: 'symbol', size: 'print', display: 'fixed', rotatable: false, north: true }).symbol)).toEqual({ display: 'fixed', rotatable: false, north: true });
    expect(symbolStyleOf(build({ kind: 'symbol', size: 'print' }).symbol)).toEqual({ display: 'printed', rotatable: false, north: false });
  });
});

describe('blockSignature', () => {
  it('changes when the geometry or the style does, so the page is told again', () => {
    const a = blockInfoOf(build().symbol);
    const b = blockInfoOf(build({ kind: 'symbol', size: 'print', display: 'fixed' }).symbol);
    expect(blockSignature(a)).toBe(blockSignature(blockInfoOf(build().symbol)));
    expect(blockSignature(a)).not.toBe(blockSignature(b));
  });
});

describe('instanceOf', () => {
  it('makes an instance of an INSERT of a print-size symbol, its own factor over n/1000', () => {
    const { insert, context } = build();
    const instance = instanceOf(insert, 500, context)!;
    expect(instance.x).toBe(100);
    expect(instance.y).toBe(200);
    expect(instance.rotation).toBe(0.5);
    expect(instance.scale).toBeCloseTo(1, 9);
    // The user's own factor 2 on top of the print size.
    insert.xScale = 1;
    expect(instanceOf(insert, 500, context)!.scale).toBeCloseTo(2, 9);
    // The same INSERT at 1:1000 is twice the factor: the scale change rewrites the INSERT, not the instance.
    expect(instanceOf(insert, 1000, context)!.scale).toBeCloseTo(1, 9);
  });

  it('is no instance for a block that is not a print-size symbol', () => {
    const { insert, context } = build({ kind: 'symbol', size: 'world' });
    expect(instanceOf(insert, 500, context)).toBeNull();
    expect(instanceOf(new Line(), 500, context)).toBeNull();
  });
});
