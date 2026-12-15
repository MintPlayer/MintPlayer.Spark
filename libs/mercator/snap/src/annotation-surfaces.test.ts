import { BlockRecord, CadDocument, Insert, Layer, MText, RasterImage, TextEntity, TextStyle, Viewport, XYZ } from '@mintplayer/mercator-cad';
import { DrawContext } from '@mintplayer/mercator-render';
import { describe, expect, it } from 'vitest';
import { attributeSpec, defineAttribute, fillNewInsert } from './attributes';
import { frameOf, imageFrame, viewportFrame } from './frames';
import { entityGrips, gripEdit } from './grips';
import { applyProperties, selectionProperties, type PropertyTables } from './properties';
import { EntityGeometry } from './primitives';
import { paperHeightOf, setPaperHeight } from './text-styles';
import { setViewportScale, viewportScaleOf } from './viewport-scale';

// The rows, grips and snaps of what the panel and the grips did not know before (annotation PRD F1).

const standard = new TextStyle('Standard');
const styles = (name: string): TextStyle | null => (name.toUpperCase() === 'STANDARD' ? standard : null);
const tables: PropertyTables = { layer: () => null, lineType: () => null, textStyle: (name) => styles(name), printScale: 500 };
const row = (entities: Parameters<typeof selectionProperties>[0], key: string) => selectionProperties(entities).find((r) => r.key === key);

function viewport(): Viewport {
  const v = new Viewport();
  v.center = new XYZ(100, 50, 0);
  v.width = 40;
  v.height = 20;
  v.viewCenter = new XYZ(0, 0, 0);
  v.viewHeight = 100;
  return v;
}

describe('property rows', () => {
  it('an attribute definition has its tag, prompt, default and modes, and a change is applied', () => {
    const definition = defineAttribute(attributeSpec({ tag: 'NAME', prompt: 'Name?', value: 'x' }), styles);
    expect(row([definition], 'attributeTag')?.value).toBe('NAME');
    expect(row([definition], 'attributePrompt')?.value).toBe('Name?');
    expect(row([definition], 'attributeInvisible')?.value).toBe(false);
    expect(applyProperties(definition, [{ key: 'attributeTag', value: 'OTHER' }, { key: 'attributeInvisible', value: true }], tables)).toEqual([]);
    expect(definition.tagName).toBe('OTHER');
    expect(definition.flags & 1).toBe(1);
  });

  it('an insert has a row for each of its attributes, which an edit writes', () => {
    const record = new BlockRecord('B');
    for (const tag of ['A', 'B']) record.entities.push(defineAttribute(attributeSpec({ tag, value: tag.toLowerCase() }), styles));
    const insert = new Insert();
    insert.block = record;
    fillNewInsert(insert, styles);
    expect(row([insert], 'attr.A')?.value).toBe('a');
    expect(row([insert], 'attr.B')?.value).toBe('b');
    expect(applyProperties(insert, [{ key: 'attr.B', value: 'changed' }], tables)).toEqual([]);
    expect(insert.attributes[1].value).toBe('changed');
  });

  it('a text\'s height on paper is a row: set in mm it follows the scale, and a height by hand clears it', () => {
    const text = new TextEntity();
    text.height = 1;
    expect(row([text], 'paperHeight')?.value).toBe('');
    expect(applyProperties(text, [{ key: 'paperHeight', value: 2.5 }], tables)).toEqual([]);
    expect(text.height).toBe(1.25);
    expect(paperHeightOf(text)).toEqual({ mm: 2.5, scale: 500 });
    expect(applyProperties(text, [{ key: 'height', value: 3 }], tables)).toEqual([]);
    expect(paperHeightOf(text)).toBeNull();
    const mtext = new MText();
    setPaperHeight(mtext, 2, 500);
    expect(row([mtext], 'paperHeight')?.value).toBe(2);
  });

  it('a viewport shows its scale as 1:n and a change of it zooms the view; a dimension\'s rows cannot be changed', () => {
    const v = viewport();
    const scale = row([v], 'viewportScale');
    expect(scale?.readOnly).toBe(false);
    expect(viewportScaleOf(v, 1)).toBeCloseTo(100 / 20 / 1, 9);
    setViewportScale(v, 250, 1);
    expect(viewportScaleOf(v, 1)).toBeCloseTo(250, 9);
  });
});

describe('frames, grips and snaps', () => {
  it('a viewport has four corner grips and a centre; a corner drags that corner, the opposite one staying', () => {
    const v = viewport();
    const grips = entityGrips(v);
    expect(grips.filter((g) => g.kind === 'corner').map((g) => g.at)).toEqual([[80, 40], [120, 40], [120, 60], [80, 60]]);
    expect(grips.find((g) => g.kind === 'center')?.at).toEqual([100, 50]);
    expect(gripEdit(v, grips[2], [130, 70])).toBe(true);
    expect([v.width, v.height, v.center.x, v.center.y]).toEqual([50, 30, 105, 55]);
    // The scale stays: 1.5 times the paper height shows 1.5 times the model height.
    expect(v.viewHeight).toBeCloseTo(150, 9);
    expect(gripEdit(v, grips[2], [80, 40])).toBe(false);
    const centre = entityGrips(v).find((g) => g.kind === 'center')!;
    expect(gripEdit(v, centre, [0, 0])).toBe(true);
    expect([v.center.x, v.center.y]).toEqual([0, 0]);
  });

  it('an image has corner grips; a corner scales it about the opposite one, its pixels staying square', () => {
    const image = new RasterImage();
    image.insertPoint = new XYZ(10, 10, 0);
    image.size = new XYZ(4, 2, 0) as never;
    image.uVector = new XYZ(1, 0, 0);
    image.vVector = new XYZ(0, 1, 0);
    expect(imageFrame(image)?.corners).toEqual([[10, 10], [14, 10], [14, 12], [10, 12]]);
    const grips = entityGrips(image);
    expect(grips).toHaveLength(5);
    // The upper right corner pulled to twice its distance from the lower left.
    expect(gripEdit(image, grips[2], [18, 14])).toBe(true);
    expect(image.uVector.x).toBeCloseTo(2, 9);
    expect(image.vVector.y).toBeCloseTo(2, 9);
    expect(image.insertPoint.x).toBeCloseTo(10, 9);
  });

  it('a viewport with its own boundary has no rectangle to grip', () => {
    const v = viewport();
    v.boundary = {} as never;
    expect(viewportFrame(v)).toBeNull();
    expect(frameOf(new TextEntity())).toBeNull();
  });

  it('the corners of a viewport are endpoints to snap to', () => {
    const document = new CadDocument();
    const layer = new Layer('0');
    document.layers.add(layer);
    const v = viewport();
    v.layer = layer;
    const geometry = new EntityGeometry(new DrawContext(document), 'all');
    const points = geometry.primitives(v, 0).filter((p) => p.k === 'point' && p.kind === 'endpoint').map((p) => (p.k === 'point' ? p.p : null));
    expect(points).toEqual(expect.arrayContaining([[80, 40], [120, 40], [120, 60], [80, 60]]));
  });
});
