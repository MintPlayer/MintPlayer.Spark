import { blockModelSpaceName, BlockRecord, CadDocument, Circle, Hatch, Layer, Line, LineType, LineTypeSegment, STYLE_APP, writeKeyValues, XY, XYZ, type Draft, type Entity, type XDataValue } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { comparedPicture, copyOfPlane, hasCopyOf, lookOfItem, sameLook, shownFor, styleCopies, styleTargets, styleUpdates, type LibraryItems, type StyleCopy } from './style-copies';
import { drawingPattern, planePatternOf } from './style-patterns';
import { lineTypePlan, styleItems, symbolPlan, usableItems, type StyleDrawingData, type StyleItem, type StyleShapeData } from './styles-library';

// Which symbols, line styles and patterns of a drawing look different in the user's libraries now, and which library item each of
// them belongs to (docs/mercator_library_update_PRD.md D2-D4, D16).

const BY_LAYER = { color: true, lineType: true, lineWeight: true };
let counter = 0x1000;
const shape = (layer: string, draft: Draft, role: StyleShapeData['role'] = null): StyleShapeData => ({ handle: (++counter).toString(16), layer, draft, role, byLayer: BY_LAYER });
const hotspot = (layer: string, x: number, y: number) => shape(layer, { kind: 'point', at: [x, y] }, 'hotspot');
const line = (layer: string, x0: number, y0: number, x1: number, y1: number) => shape(layer, { kind: 'line', from: [x0, y0], to: [x1, y1] });

interface Pole {
  readonly handle?: string;
  readonly name?: string;
  readonly length?: number;
  readonly at?: readonly [number, number];
  readonly settings?: Record<string, XDataValue>;
}

/** A style drawing with symbols: each a line from its hotspot, and a circle. */
function library(id: string, name: string, poles: readonly Pole[], version = '2'): StyleDrawingData {
  return {
    id,
    name,
    version,
    layers: poles.map(({ handle = '3', name: own = 'North', settings = {} }) => ({ handle, name: own, settings: new Map(Object.entries({ kind: 'symbol', ...settings })) })),
    shapes: poles.flatMap(({ handle = '3', length = 1, at: [x, y] = [0, 0] }) => [hotspot(handle, x, y), line(handle, x, y, x, y + length), shape(handle, { kind: 'circle', center: [x, y], radius: 0.5 })]),
  };
}

const itemsOf = (data: StyleDrawingData, starter = false): LibraryItems => ({ data, items: usableItems(styleItems(data)), starter });
const all = (...drawings: LibraryItems[]) => ({ drawings, complete: true });

/** A document with the blocks and linetypes of these items, made as "copy on use" makes them. */
function drawingWith(...copies: { data: StyleDrawingData; name?: string; item?: StyleItem; stored?: boolean }[]): CadDocument {
  const document = new CadDocument();
  document.blockRecords.add(new BlockRecord(blockModelSpaceName));
  for (const { data, item = styleItems(data)[0], name = `${data.name}$${item.name}`, stored = true } of copies) {
    const plan = symbolPlan(item, data, name);
    const block = new BlockRecord(name);
    block.begin.basePoint = new XYZ(plan.base[0], plan.base[1], 0);
    for (const { draft } of plan.shapes) {
      const entity: Entity | null = draft.kind === 'line' ? new Line() : draft.kind === 'circle' ? new Circle() : null;
      if (entity instanceof Line && draft.kind === 'line') [entity.startPoint, entity.endPoint] = [new XYZ(draft.from[0], draft.from[1], 0), new XYZ(draft.to[0], draft.to[1], 0)];
      if (entity instanceof Circle && draft.kind === 'circle') [entity.center, entity.radius] = [new XYZ(draft.center[0], draft.center[1], 0), draft.radius];
      if (entity === null) throw new Error(`No ${draft.kind} in these tests.`);
      entity.layer = new Layer('0');
      block.entities.push(entity);
    }
    // A copy from before the item's name was stored has only its own name to go by.
    const { group: _, item: __, ...older } = plan.data as Record<string, XDataValue>;
    writeKeyValues(block, STYLE_APP, stored ? plan.data : older);
    document.blockRecords.add(block);
  }
  return document;
}

const copiesOf = (...copies: Parameters<typeof drawingWith>): StyleCopy[] => styleCopies(drawingWith(...copies), []);
const matched = (copies: readonly StyleCopy[], ...drawings: LibraryItems[]) => styleUpdates(copies, all(...drawings)).map(({ copy, reason, matches }) => [copy.name, reason, matches.map(({ drawing, item }) => `${drawing.data.id} ${item.name}`)]);

describe('outdated means changed (D16)', () => {
  const placed = library('styles/1', 'Survey', [{}]);

  it('does not list a copy that looks the same, whatever the version of its library', () => {
    expect(matched(copiesOf({ data: placed }), itemsOf(library('styles/1', 'Survey', [{}], '9')))).toEqual([]);
  });

  it('lists only the symbol that changed, not everything from that library', () => {
    const both = library('styles/1', 'Survey', [{}, { handle: '4', name: 'Pole' }]);
    const [north, pole] = styleItems(both);
    const now = library('styles/1', 'Survey', [{ length: 2 }, { handle: '4', name: 'Pole' }], '3');
    expect(matched(copiesOf({ data: both, item: north }, { data: both, item: pole }), itemsOf(now))).toEqual([['Survey$North', 'newer', ['styles/1 North']]]);
  });

  it('does not see a change when the symbol only lies elsewhere in its library', () => {
    expect(matched(copiesOf({ data: placed }), itemsOf(library('styles/1', 'Survey', [{ at: [200, 50] }])))).toEqual([]);
  });

  it('sees a hotspot that moved, and a setting that changed', () => {
    const moved: StyleDrawingData = { ...placed, shapes: placed.shapes.map((own) => (own.role === 'hotspot' ? hotspot('3', 0.25, 0) : own)) };
    expect(matched(copiesOf({ data: placed }), itemsOf(moved))).toHaveLength(1);
    expect(matched(copiesOf({ data: placed }), itemsOf(library('styles/1', 'Survey', [{ settings: { rotatable: true } }])))).toHaveLength(1);
  });

  it('takes the rounding of a file for no change', () => {
    expect(matched(copiesOf({ data: placed }), itemsOf(library('styles/1', 'Survey', [{ length: 1 + 1e-8 }])))).toEqual([]);
  });

  it('compares two looks by their direction: a full turn more is the same arc', () => {
    const arc = (start: number): StyleDrawingData => ({ ...placed, shapes: [hotspot('3', 0, 0), shape('3', { kind: 'arc', center: [0, 0], radius: 1, start, end: start + 1 })] });
    const [a, b, c] = [arc(0.5), arc(0.5 + 2 * Math.PI), arc(0.6)].map((data) => lookOfItem(styleItems(data)[0]));
    expect(sameLook(a, b)).toBe(true);
    expect(sameLook(a, c)).toBe(false);
  });
});

describe('which item a copy belongs to (D3)', () => {
  const old = library('styles/1', 'Survey', [{}]);
  const changed = { length: 2 };

  it('in its own library: by name, also when the handles shifted', () => {
    const now = library('styles/1', 'Survey', [{ handle: '3', name: 'Other' }, { ...changed, handle: '5' }]);
    expect(matched(copiesOf({ data: old }), itemsOf(now))).toEqual([['Survey$North', 'newer', ['styles/1 North']]]);
  });

  it('in its own library: by its layer when it was renamed there', () => {
    const now = library('styles/1', 'Survey', [{ ...changed, name: 'North arrow' }]);
    expect(matched(copiesOf({ data: old }), itemsOf(now))).toEqual([['Survey$North', 'newer', ['styles/1 North arrow']]]);
  });

  it('is in no library when it was deleted from its own', () => {
    const now = library('styles/1', 'Survey', [{ handle: '8', name: 'Pole' }]);
    const other = library('styles/2', 'Survey', [changed]);
    expect(matched(copiesOf({ data: old }), itemsOf(now), itemsOf(other))).toEqual([['Survey$North', 'none', []]]);
  });

  it('after its library was deleted and uploaded again: the item of the same name there', () => {
    const now = library('styles/2', 'Survey', [{ ...changed, handle: '77' }]);
    expect(matched(copiesOf({ data: old }), itemsOf(now))).toEqual([['Survey$North', 'found', ['styles/2 North']]]);
  });

  it('is not listed when the uploaded library has it unchanged', () => {
    expect(matched(copiesOf({ data: old }), itemsOf(library('styles/2', 'Survey', [{ handle: '77' }])))).toEqual([]);
  });

  it('a copy from before its item\'s name was stored goes by its own name, with and without its _2', () => {
    const now = itemsOf(library('styles/2', 'Survey', [changed]));
    expect(matched(copiesOf({ data: old, stored: false }), now)).toEqual([['Survey$North', 'found', ['styles/2 North']]]);
    expect(matched(copiesOf({ data: old, stored: false, name: 'Survey$North_2' }), now)).toEqual([['Survey$North_2', 'found', ['styles/2 North']]]);
  });

  it('a name that really ends in _2 comes before the one without it', () => {
    const now = itemsOf(library('styles/2', 'Survey', [changed, { ...changed, handle: '9', name: 'North_2' }]));
    expect(matched(copiesOf({ data: old, stored: false, name: 'Survey$North_2' }), now)).toEqual([['Survey$North_2', 'found', ['styles/2 North_2']]]);
  });

  it('a library of the same name goes before another one with such an item', () => {
    const [same, other] = [library('styles/2', 'Survey', [changed]), library('styles/3', 'Roads', [changed])];
    expect(matched(copiesOf({ data: old }), itemsOf(other), itemsOf(same))).toEqual([['Survey$North', 'found', ['styles/2 North']]]);
    expect(matched(copiesOf({ data: old }), itemsOf(other))).toEqual([['Survey$North', 'found', ['styles/3 North']]]);
  });

  it('gives all of several libraries to choose from', () => {
    const now = [library('styles/2', 'Survey', [changed]), library('styles/3', 'Survey', [{ length: 3 }])].map((data) => itemsOf(data));
    expect(matched(copiesOf({ data: old }), ...now)).toEqual([['Survey$North', 'found', ['styles/2 North', 'styles/3 North']]]);
  });

  it('looks in the starter only when none of the user\'s own libraries has it', () => {
    const starter = itemsOf(library('starter', 'Survey', [changed]), true);
    const own = itemsOf(library('styles/2', 'Roads', [changed]));
    expect(matched(copiesOf({ data: old }), starter, own)).toEqual([['Survey$North', 'found', ['styles/2 North']]]);
    expect(matched(copiesOf({ data: old }), starter)).toEqual([['Survey$North', 'found', ['starter North']]]);
  });

  it('takes nothing for gone while a library could not be read (D4)', () => {
    const now = [itemsOf(library('styles/2', 'Survey', [changed]))];
    const [update] = styleUpdates(copiesOf({ data: old }), { drawings: now, complete: false });
    expect([update.reason, update.matches]).toEqual(['unknown', []]);
  });

  it('leaves a block without a source alone: an equal name is a coincidence', () => {
    const document = drawingWith();
    document.blockRecords.add(new BlockRecord('Survey$North'));
    expect(styleCopies(document, [])).toEqual([]);
  });

  it('lists every copy of an item, not only the first', () => {
    const copies = copiesOf({ data: old }, { data: old, name: 'Survey$North_2' });
    expect(matched(copies, itemsOf(library('styles/1', 'Survey', [changed]))).map(([name]) => name)).toEqual(['Survey$North', 'Survey$North_2']);
  });
});

describe('a line style is one item with its extra shapes (D2)', () => {
  const fence = (post: number): StyleDrawingData => ({
    id: 'styles/1',
    name: 'Survey',
    version: '2',
    layers: [{ handle: '3', name: 'Fence', settings: new Map<string, XDataValue>([['kind', 'lineStyle'], ['size', 'print']]) }],
    shapes: [hotspot('3', 0, 0), hotspot('3', 10, 0), line('3', 0, 0, 6, 0), line('3', 3, -post, 3, post)],
  });

  function drawn(data: StyleDrawingData, scale: number): CadDocument {
    const document = new CadDocument();
    const plan = lineTypePlan(styleItems(data)[0], data, scale, 'Survey$Fence');
    const lineType = new LineType('Survey$Fence');
    for (const length of plan.elements) {
      const segment = new LineTypeSegment();
      segment.length = length;
      lineType.segments.push(segment);
    }
    writeKeyValues(lineType, STYLE_APP, plan.data);
    document.lineTypes.add(lineType);
    const block = new BlockRecord('Survey$Fence$LT');
    for (const { draft } of plan.shape!.shapes) {
      const own = new Line();
      // The block is in drawing units, as the linetype's dashes are.
      const k = scale / 1000;
      if (draft.kind === 'line') [own.startPoint, own.endPoint] = [new XYZ(draft.from[0] * k, draft.from[1] * k, 0), new XYZ(draft.to[0] * k, draft.to[1] * k, 0)];
      own.layer = new Layer('0');
      block.entities.push(own);
    }
    writeKeyValues(block, STYLE_APP, plan.shape!.data);
    document.blockRecords.add(block);
    return document;
  }

  it('is listed once, and its block is neither a symbol nor a copy of its own', () => {
    const document = drawn(fence(1), 500);
    expect(styleCopies(document, []).map(({ name, kind }) => [name, kind])).toEqual([['Survey$Fence', 'lineStyle']]);
    expect(styleTargets(document, []).find(({ name }) => name === 'Survey$Fence$LT')).toMatchObject({ kind: null, source: null });
  });

  it('looks the same as its item at any scale it was drawn at, and different when only an extra shape changed', () => {
    for (const scale of [250, 500, 1000]) {
      const copies = styleCopies(drawn(fence(1), scale), []);
      expect(matched(copies, itemsOf(fence(1)))).toEqual([]);
      expect(matched(copies, itemsOf(fence(1.5)))).toEqual([['Survey$Fence', 'newer', ['styles/1 Fence']]]);
    }
  });
});

describe('patterns (D19)', () => {
  const brick = (width: number, size: string, id = 'styles/1'): StyleDrawingData => ({
    id,
    name: 'Survey',
    version: '2',
    layers: [{ handle: '3', name: 'Brick', settings: new Map<string, XDataValue>([['kind', 'pattern'], ['size', size]]) }],
    shapes: [hotspot('3', 0, 0), hotspot('3', width, 2), line('3', 0, 0, width, 0), line('3', 1, 0, 1, 1)],
  });
  const kept = (data: StyleDrawingData) => drawingPattern(styleItems(data)[0], data, 'Survey$Brick');

  it('compares what the drawing keeps with the library', () => {
    const copies = styleCopies(new CadDocument(), [kept(brick(4, 'print'))]);
    expect(matched(copies, itemsOf(brick(4, 'print')))).toEqual([]);
    expect(matched(copies, itemsOf(brick(6, 'print')))).toEqual([['Survey$Brick', 'newer', ['styles/1 Brick']]]);
    expect(matched(copies, itemsOf(brick(6, 'print', 'styles/2')))).toEqual([['Survey$Brick', 'found', ['styles/2 Brick']]]);
  });

  /** A plane as it was drawn before the drawing kept its patterns: the name and the lines, and the scale they were drawn at. */
  function olderPlane(data: StyleDrawingData, scale: number): Hatch {
    const hatch = new Hatch();
    hatch.pattern.name = 'Survey$Brick';
    hatch.pattern.lines.push(...planePatternOf(kept(data), scale, 2, 0.4).lines);
    for (const own of hatch.pattern.lines) own.basePoint = new XY(own.basePoint.x + 7, own.basePoint.y - 3);
    hatch.patternScale = 2;
    hatch.patternAngle = 0.4;
    writeKeyValues(hatch, STYLE_APP, { printScale: scale });
    return hatch;
  }

  it.each(['world', 'print'])('finds the pattern of an older plane by its name, and compares its lines (%s size)', (size) => {
    const copy = copyOfPlane(olderPlane(brick(4, size), 500));
    expect(copy.source).toBeNull();
    expect(matched([copy], itemsOf(brick(4, size)))).toEqual([]);
    expect(matched([copy], itemsOf(brick(6, size)))).toEqual([['Survey$Brick', 'found', ['styles/1 Brick']]]);
  });

  it('says nothing of an older plane whose pattern no library has', () => {
    expect(matched([copyOfPlane(olderPlane(brick(4, 'world'), 500))], itemsOf(library('styles/1', 'Survey', [{}])))).toEqual([]);
  });

  it('shows an older plane in the size of the item beside it', () => {
    const copy = copyOfPlane(olderPlane(brick(4, 'print'), 500));
    expect(shownFor(copy, itemsOf(brick(6, 'print')).items[0]).size).toBe('print');
    expect(shownFor(copy, itemsOf(brick(6, 'world')).items[0]).size).toBe('world');
  });
});

describe('what the lists offer beside the drawing\'s own (D10)', () => {
  const old = library('styles/1', 'Survey', [{}]);
  const copies = copiesOf({ data: old });

  it('has the item it was copied from, also in an older version, and one that looks the same elsewhere', () => {
    const [newer, same, other] = [library('styles/1', 'Survey', [{ length: 2 }]), library('styles/2', 'Survey', [{}]), library('styles/2', 'Survey', [{ length: 2 }])].map((data) => itemsOf(data));
    expect(hasCopyOf(copies, newer, newer.items[0])).toBe(true);
    expect(hasCopyOf(copies, same, same.items[0])).toBe(true);
    // The corrected one of a library that was uploaded again can be chosen.
    expect(hasCopyOf(copies, other, other.items[0])).toBe(false);
  });
});

describe('the pictures beside each other (D18)', () => {
  it('puts the insertion point of both at the origin, wherever the item lies in its library', () => {
    const [copy] = copiesOf({ data: library('styles/1', 'Survey', [{}]) });
    const picture = comparedPicture(styleItems(library('styles/1', 'Survey', [{ at: [200, 50] }]))[0]);
    expect(picture.points).toEqual([[0, 0]]);
    expect(copy.shown[0].picture.points).toEqual([[0, 0]]);
    expect(picture.shapes.map(({ draft }) => draft.kind)).toEqual(copy.shown[0].picture.shapes.map(({ draft }) => draft.kind));
  });
});
