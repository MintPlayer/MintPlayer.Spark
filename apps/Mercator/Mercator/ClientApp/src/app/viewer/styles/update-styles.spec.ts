import {
  Arc,
  Color,
  Ellipse,
  Hatch,
  Insert,
  LineWeightType,
  LwPolyline,
  LwPolylineVertex,
  PartEncoder,
  Solid,
  Spline,
  STYLE_APP,
  TextEntity,
  writeKeyValues,
  XY,
  XYZ,
  type BlockRecord,
  type Entity,
  type Line,
  type LineType,
  type RecordObject,
} from '@mintplayer/mercator-cad';
import { applyPlaneFill, itemIdOf, styleCopies, styleItems, styleUpdates, usableItems, type StyleCopy } from '@mintplayer/mercator-snap';
import { describe, expect, it } from 'vitest';
import { MODEL_SPACE, reopened, surveyHost, type SurveyHost } from '../points/survey-host.testing';
import { circle, libraryOf, line, lineStyle, pattern, symbol, type TestItem } from './library.testing';
import { scaleChange } from './scale-change';
import type { LibraryUse } from './style-uses';
import { applyStyleUses, keptPatterns, patternsFor } from './styles-apply';
import { symbolModify } from './symbol-ops';
import { planeCopies, updateStyles, type StyleUpdateOf } from './update-styles';

// Update from library in the worker (docs/mercator_library_update_PRD.md M1): the definition is replaced in place, what was placed
// stays, and one undo takes it back. On a drawing that isn't saved yet, and on one that was saved and opened again.

const pointLabels = { number: 'Number', height: 'Height', code: 'Code' };

const idOf = (use: LibraryUse, name: string): string => itemIdOf(use.drawing, styleItems(use.drawing).find((item) => item.name === name)!);

async function place(host: SurveyHost, use: LibraryUse, name: string, at: readonly [number, number] = [0, 0], scale = 1): Promise<void> {
  const uses = { builtIn: [], library: [use] };
  await symbolModify(host, { name: 'Insert', owner: MODEL_SPACE, entities: [], op: { op: 'insert', item: idOf(use, name), at: [at[0], at[1]], rotation: 0.5, scale }, uses, scale: host.view.styles.scale, pointLabels });
}

/** Copies every item of the library, without anything that uses it. */
async function take(host: SurveyHost, use: LibraryUse): Promise<void> {
  const { command } = applyStyleUses(host, 'Copy', { builtIn: [], library: [use] }, host.view.styles.scale);
  await host.applyEdit(command.operations, [], 0);
}

const documentOf = (host: SurveyHost) => host.view.builder.entities([]).document;
const blockOf = (host: SurveyHost, name: string): BlockRecord => documentOf(host).blockRecords.get(name)!;
const lineTypeOf = (host: SurveyHost, name: string): LineType => documentOf(host).lineTypes.get(name)!;
const recordsOf = (host: SurveyHost): Map<string, RecordObject> => {
  const { head, blocks } = host.view.builder.currentRecords();
  return new Map([...head.records, ...blocks]);
};
const copiesOf = (host: SurveyHost): StyleCopy[] => styleCopies(documentOf(host), keptPatterns(host.view));
const outdated = (host: SurveyHost, use: LibraryUse): string[] =>
  styleUpdates(copiesOf(host), { drawings: [{ data: use.drawing, items: usableItems(styleItems(use.drawing)), starter: false }], complete: true }).map(({ copy }) => copy.name);

/** The inserts in the drawing as they stand, wherever they are. */
async function inserts(host: SurveyHost): Promise<Insert[]> {
  const cells = host.view.cells.length === 0 ? [null] : [null, 0];
  const found: Insert[] = [];
  for (const cell of cells) {
    const handles = cell === null ? host.view.builder.placesOf(MODEL_SPACE, null).map(({ handle }) => handle) : (await host.cellRecords(host.view.cells[cell].name)).map(([handle]) => handle).filter((handle) => !host.view.builder.isEdited(handle));
    for (const { entity } of await host.readShapes(handles.map((handle) => ({ handle, cell })), false)) if (entity instanceof Insert) found.push(entity);
  }
  return found;
}

async function update(host: SurveyHost, use: LibraryUse, ...updates: Partial<StyleUpdateOf>[]): Promise<void> {
  const items = styleItems(use.drawing);
  const asked = updates.map((one): StyleUpdateOf => {
    const copy = one.copy!;
    const item = items.find(({ key, layer }) => (one.layer === undefined ? key === copy.replace(/_\d+$/, '') : layer === one.layer))!;
    return { copy, kind: item.kind, drawing: use.drawing.id, layer: item.layer };
  });
  await updateStyles(host, { name: 'Update', updates: asked, library: [use] });
}

const lastUpdated = (host: SurveyHost): number | undefined => host.posted.flatMap((message) => (message.type === 'stylesUpdated' ? [message.updated] : [])).at(-1);

/** Undoes the last command, and tells whether the drawing is what it was. */
async function expectUndone(host: SurveyHost, before: ReadonlyMap<string, RecordObject>): Promise<void> {
  await host.applyEdit(host.applied.at(-1)!.inverses, [], 0);
  const after = recordsOf(host);
  expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
  for (const [handle, record] of before) expect(after.get(handle)).toEqual(record);
}

/** Every record of the command has a place to be saved in, and what was removed is taken off the server. */
function expectSaves(host: SurveyHost): void {
  const { saves, seed } = host.view;
  const operations = host.applied.at(-1)!.operations;
  saves.note(operations, seed.take());
  const batch = saves.take(() => ({}));
  expect(batch).not.toBeNull();
}

const both = [
  ['not saved yet', (host: SurveyHost) => host],
  ['saved and opened again', reopened],
] as const;

describe.each(both)('a symbol, in a drawing that is %s', (_, opened) => {
  const old = libraryOf({}, { North: symbol([line(0, 0, 0, 1)]), Pole: symbol([circle(0, 0, 1)]) });
  const now = libraryOf({ version: '3' }, { North: symbol([line(0, 0, 0, 2), circle(0, 0, 0.5)], {}, [0.25, 0]), Pole: symbol([circle(0, 0, 1)]) });

  async function drawing(): Promise<SurveyHost> {
    const host = surveyHost();
    await place(host, old, 'North', [10, 20], 2);
    await place(host, old, 'North', [30, 40], 3);
    return opened(host);
  }

  it('gets the library\'s shapes, in the same block, and is no longer outdated', async () => {
    const host = await drawing();
    expect(outdated(host, now)).toEqual(['Survey$North']);
    const { handle } = blockOf(host, 'Survey$North');
    await update(host, now, { copy: 'Survey$North' });
    const block = blockOf(host, 'Survey$North');
    expect(block.handle).toBe(handle);
    expect(block.entities.map((entity) => entity.constructor.name)).toEqual(['Line', 'Circle']);
    expect([block.begin.basePoint.x, block.begin.basePoint.y]).toEqual([0.25, 0]);
    expect(outdated(host, now)).toEqual([]);
    expect(lastUpdated(host)).toBe(1);
    expectSaves(host);
  });

  it('leaves what was placed where it is, with its rotation and its size, and it draws the new shape', async () => {
    const host = await drawing();
    await update(host, now, { copy: 'Survey$North' });
    const placed = await inserts(host);
    expect(placed.map((own) => [own.insertPoint.x, own.insertPoint.y, own.rotation, own.xScale])).toEqual([
      [10, 20, 0.5, 2],
      [30, 40, 0.5, 3],
    ]);
    expect(placed.map(({ block }) => block?.entities.length)).toEqual([2, 2]);
  });

  it('is put back by one undo, with every record as it was', async () => {
    const host = await drawing();
    const before = recordsOf(host);
    const commands = host.applied.length;
    await update(host, now, { copy: 'Survey$North' });
    expect(host.applied.length).toBe(commands + 1);
    await expectUndone(host, before);
    expect(outdated(host, now)).toEqual(['Survey$North']);
  });

  it('can be updated again after that', async () => {
    const host = await drawing();
    const later = libraryOf({ version: '4' }, { North: symbol([circle(0, 0, 3)]), Pole: symbol([circle(0, 0, 1)]) });
    await update(host, now, { copy: 'Survey$North' });
    await update(host, later, { copy: 'Survey$North' });
    expect(blockOf(host, 'Survey$North').entities.map((entity) => entity.constructor.name)).toEqual(['Circle']);
    expect(outdated(host, later)).toEqual([]);
  });

  it('belongs to the library it was updated from (D7)', async () => {
    const host = await drawing();
    const uploaded = libraryOf({ id: 'styles/9', version: '2' }, { North: symbol([line(0, 0, 0, 2)]) });
    await update(host, uploaded, { copy: 'Survey$North' });
    expect(copiesOf(host)[0].source).toMatchObject({ source: 'styles/9', version: '2' });
  });

  it('takes another symbol\'s shape when the user chose that one (D20)', async () => {
    const host = await drawing();
    const { layer } = styleItems(now.drawing).find(({ name }) => name === 'Pole')!;
    await update(host, now, { copy: 'Survey$North', layer });
    expect(blockOf(host, 'Survey$North').entities.map((entity) => entity.constructor.name)).toEqual(['Circle']);
    expect(copiesOf(host)[0].of).toEqual({ group: 'Survey', item: 'Pole' });
  });

  it('from real size to print size, the size it was placed at stays: only the scale is converted (D6)', async () => {
    const host = await drawing();
    const print = libraryOf({ version: '3' }, { North: symbol([line(0, 0, 0, 5)], { size: 'print' }) });
    // At 1:500 a print-size symbol's units are millimetres on paper, half a metre each.
    await update(host, print, { copy: 'Survey$North' });
    expect((await inserts(host)).map((own) => [own.insertPoint.x, own.xScale, own.yScale])).toEqual([
      [10, 1, 1],
      [30, 1.5, 1.5],
    ]);
    expectSaves(host);
    await update(host, now, { copy: 'Survey$North' });
    expect((await inserts(host)).map(({ xScale }) => xScale)).toEqual([2, 3]);
  });
});

describe('several copies', () => {
  it('updates every copy that was ticked, and only those, in one command (D2)', async () => {
    const host = surveyHost();
    const old = libraryOf({}, { North: symbol([line(0, 0, 0, 1)]) });
    await place(host, old, 'North');
    // The library was uploaded again once already: a second copy, with a name of its own.
    await place(host, libraryOf({ id: 'styles/2' }, { North: symbol([line(0, 0, 0, 1)]) }), 'North');
    await place(host, libraryOf({ id: 'styles/3' }, { North: symbol([line(0, 0, 0, 1)]) }), 'North');
    const now = libraryOf({ id: 'styles/4' }, { North: symbol([circle(0, 0, 1)]) });
    await update(host, now, { copy: 'Survey$North' }, { copy: 'Survey$North_3' });
    const shapes = ['Survey$North', 'Survey$North_2', 'Survey$North_3'].map((name) => blockOf(host, name).entities.map((entity) => entity.constructor.name));
    expect(shapes).toEqual([['Circle'], ['Line'], ['Circle']]);
    expect(lastUpdated(host)).toBe(2);
  });

  it('does nothing, and says so, when the item is no longer in the library', async () => {
    const host = surveyHost();
    await place(host, libraryOf({}, { North: symbol([line(0, 0, 0, 1)]) }), 'North');
    const commands = host.applied.length;
    await updateStyles(host, { name: 'Update', updates: [{ copy: 'Survey$North', kind: 'symbol', drawing: 'styles/1', layer: 'FFFF' }], library: [libraryOf({}, {})] });
    expect(host.applied.length).toBe(commands);
    expect(lastUpdated(host)).toBe(0);
  });
});

describe.each(both)('a line style, in a drawing that is %s', (_, opened) => {
  const plain = () => libraryOf({}, { Fence: lineStyle([line(0, 0, 6, 0)]) });
  const fenced = (post: number, settings: TestItem['settings'] = {}) => libraryOf({ version: '3' }, { Fence: lineStyle([line(0, 0, 5, 0), line(3, -post, 3, post)], settings) });
  const drawing = async (use: LibraryUse): Promise<SurveyHost> => {
    const host = surveyHost();
    await take(host, use);
    return opened(host);
  };
  const dashes = (host: SurveyHost) => lineTypeOf(host, 'Survey$Fence').segments.map(({ length }) => length);

  it('gets the block with its extra shapes when it has its first one', async () => {
    const host = await drawing(plain());
    const { handle } = lineTypeOf(host, 'Survey$Fence');
    await update(host, fenced(1), { copy: 'Survey$Fence' });
    expect(lineTypeOf(host, 'Survey$Fence').handle).toBe(handle);
    expect(dashes(host)).toEqual([5, -5]);
    expect(blockOf(host, 'Survey$Fence$LT').entities).toHaveLength(1);
    expect(outdated(host, fenced(1))).toEqual([]);
    expectSaves(host);
  });

  it('keeps that block when only its shape changed', async () => {
    const host = await drawing(fenced(1));
    const { handle } = blockOf(host, 'Survey$Fence$LT');
    await update(host, fenced(2), { copy: 'Survey$Fence' });
    const block = blockOf(host, 'Survey$Fence$LT');
    expect(block.handle).toBe(handle);
    expect((block.entities[0] as Line).endPoint.y).toBeCloseTo(2, 9);
    expect(outdated(host, fenced(2))).toEqual([]);
    expectSaves(host);
  });

  it('loses the block with its last extra shape', async () => {
    const host = await drawing(fenced(1));
    const before = recordsOf(host);
    await update(host, plain(), { copy: 'Survey$Fence' });
    expect(documentOf(host).blockRecords.get('Survey$Fence$LT')).toBeNull();
    expect(dashes(host)).toEqual([6, -4]);
    expect(outdated(host, plain())).toEqual([]);
    expectSaves(host);
    await expectUndone(host, before);
  });

  it('of print size is written at the drawing\'s scale, which a later change of that scale follows', async () => {
    const host = await drawing(plain());
    const print = fenced(1, { size: 'print' });
    await update(host, print, { copy: 'Survey$Fence' });
    expect(dashes(host)).toEqual([2.5, -2.5]);
    expect((blockOf(host, 'Survey$Fence$LT').entities[0] as Line).endPoint.y).toBeCloseTo(0.5, 9);
    await scaleChange(host, { name: 'Scale', scale: 1000 });
    expect(dashes(host)).toEqual([5, -5]);
    expect((blockOf(host, 'Survey$Fence$LT').entities[0] as Line).endPoint.y).toBeCloseTo(1, 9);
    expect(outdated(host, print)).toEqual([]);
  });
});

/** Draws a square plane with this pattern of the library, as the Plane tab does. */
async function plane(host: SurveyHost, use: LibraryUse, scale: number, angle: number, move: readonly [number, number] = [0, 0]): Promise<void> {
  const applied = applyStyleUses(host, 'Plane', { builtIn: [], library: [use] }, host.view.styles.scale);
  await host.applyEdit(applied.command.operations, [], 0);
  const hatch = new Hatch();
  const fill = { kind: 'pattern' as const, pattern: applied.names.get(use.items[0])!, shading: 50 as const, patternScale: scale, patternAngle: angle, color: null, background: null, transparency: null };
  expect(applyPlaneFill(hatch, fill, host.view.styles.scale, { pattern: patternsFor(host.view, []) })).toBe(true);
  for (const own of hatch.pattern.lines) own.basePoint = new XY(own.basePoint.x + move[0], own.basePoint.y + move[1]);
  await draw(host, hatch);
}

async function draw(host: SurveyHost, entity: Entity): Promise<void> {
  const handle = host.view.seed.take();
  entity.handle = handle;
  entity.layer = documentOf(host).layers.get('0')!;
  const records = new PartEncoder().entity(entity, handle);
  const operations = records.map(([own, record]) => ({ op: 'put' as const, handle: own, record: { ...record, owner: { $h: MODEL_SPACE } } }));
  host.placeNew(MODEL_SPACE, documentOf(host), [entity], operations);
  await host.applyEdit(operations, [], 0);
}

async function planesOf(host: SurveyHost): Promise<Hatch[]> {
  const edited = host.view.builder.placesOf(MODEL_SPACE, null).map(({ handle }) => ({ handle, cell: null as number | null }));
  const stored = host.view.cells.length === 0 ? [] : (await host.cellRecords(host.view.cells[0].name)).map(([handle]) => ({ handle, cell: 0 })).filter(({ handle }) => !host.view.builder.isEdited(handle));
  return (await host.readShapes([...stored, ...edited], false)).flatMap(({ entity }) => (entity instanceof Hatch ? [entity] : [])).sort((a, b) => a.handle - b.handle);
}

const linesOf = (hatch: Hatch) => hatch.pattern.lines.flatMap((own) => [own.angle, own.basePoint.x, own.basePoint.y, own.offset.x, own.offset.y, ...own.dashLengths]);

describe.each(both)('a pattern, in a drawing that is %s (D19)', (_, opened) => {
  const [old, now] = [libraryOf({}, { Brick: pattern(4) }), libraryOf({ version: '3' }, { Brick: pattern(6) })];

  it('changes in every plane that has it, each with its own scale, angle and place', async () => {
    const drawn = surveyHost();
    await plane(drawn, old, 1, 0);
    await plane(drawn, old, 2, 0.4, [3, 1]);
    const host = opened(drawn);
    const wanted = surveyHost();
    await plane(wanted, now, 1, 0);
    await plane(wanted, now, 2, 0.4, [3, 1]);

    expect(outdated(host, now)).toEqual(['Survey$Brick']);
    const before = recordsOf(host);
    await update(host, now, { copy: 'Survey$Brick' });
    const [planes, others] = [await planesOf(host), await planesOf(wanted)];
    expect(planes.map(({ patternScale, patternAngle }) => [patternScale, patternAngle])).toEqual([[1, 0], [2, 0.4]]);
    planes.forEach((own, i) => linesOf(own).forEach((value, n) => expect(value).toBeCloseTo(linesOf(others[i])[n], 9)));
    expect(outdated(host, now)).toEqual([]);
    expect(keptPatterns(host.view)).toHaveLength(1);
    expectSaves(host);
    if (opened !== reopened) await expectUndone(host, before);
  });

  it('is found by its name in a plane drawn before the drawing kept its patterns, and kept from then on', async () => {
    const drawn = surveyHost();
    await plane(drawn, old, 2, 0.4);
    const [hatch] = await planesOf(drawn);
    const elder = surveyHost();
    writeKeyValues(hatch, STYLE_APP, { printScale: 500 });
    await draw(elder, hatch);
    const host = opened(elder);
    expect(copiesOf(host)).toEqual([]);
    await planeCopies(host, { seq: 7 });
    const answer = host.posted.at(-1);
    expect(answer).toMatchObject({ type: 'planeCopies', seq: 7, copies: [{ name: 'Survey$Brick', kind: 'pattern', source: null }] });
    await update(host, now, { copy: 'Survey$Brick' });
    expect(outdated(host, now)).toEqual([]);
    expect(keptPatterns(host.view).map(({ name }) => name)).toEqual(['Survey$Brick']);
    await planeCopies(host, { seq: 8 });
    expect(host.posted.at(-1)).toEqual({ type: 'planeCopies', seq: 8, copies: [] });
  });
});

// S7: a copy is compared with its library by what can be read back from its block or its linetype, so whatever "copy on use" makes
// must read back as the item it was made from. One shape of every kind a symbol can hold.
describe('a copy looks like the item it was made from (D16, S7)', () => {
  const arc = (): Arc => Object.assign(new Arc(), { center: new XYZ(1, 2, 0), radius: 3, startAngle: 0.5, endAngle: 4 });
  const polyline = (): LwPolyline => {
    const own = new LwPolyline();
    for (const [x, y, bulge] of [[0, 0, 0.5], [2, 0, 0], [2, 2, -1]] as const) {
      const vertex = new LwPolylineVertex(new XY(x, y));
      vertex.bulge = bulge;
      own.vertices.push(vertex);
    }
    own.isClosed = true;
    return own;
  };
  const ellipse = (): Ellipse => Object.assign(new Ellipse(), { center: new XYZ(1, 1, 0), majorAxisEndPoint: new XYZ(2, 1, 0), radiusRatio: 0.4, startParameter: 0.3, endParameter: 5 });
  const spline = (): Spline => {
    const own = new Spline();
    own.degree = 3;
    own.controlPoints.push(new XYZ(0, 0, 0), new XYZ(1, 2, 0), new XYZ(3, 2, 0), new XYZ(4, 0, 0));
    own.knots.push(0, 0, 0, 0, 1, 1, 1, 1);
    return own;
  };
  const text = (): TextEntity => Object.assign(new TextEntity(), { value: 'N°1', height: 0.7, insertPoint: new XYZ(0.5, 0.5, 0), rotation: 0.2 });
  const solid = (): Solid => Object.assign(new Solid(), { firstCorner: new XYZ(0, 0, 0), secondCorner: new XYZ(1, 0, 0), thirdCorner: new XYZ(0, 1, 0), fourthCorner: new XYZ(1, 1, 0) });
  const coloured = (entity: Entity, color: Color, weight: LineWeightType): Entity => Object.assign(entity, { color, lineWeight: weight });

  const shapes: Record<string, () => Entity> = {
    line: () => line(0, 0, 1, 2),
    circle: () => circle(1, 1, 2),
    arc,
    polyline,
    ellipse,
    spline,
    text,
    solid,
    'own colour and lineweight': () => coloured(line(0, 0, 1, 0), Color.fromRgb(10, 20, 30), LineWeightType.W50),
    'colour by index': () => coloured(circle(0, 0, 1), Color.fromIndex(3), LineWeightType.ByLayer),
  };

  it.each(Object.entries(shapes))('%s', async (_, make) => {
    // Away from the library's origin: a style drawing has its items beside each other.
    const use = libraryOf({}, { North: { ...symbol([make()], { rotatable: true, display: 'printedMin' }, [0.3, 0.4]), snaps: [[1, 1]] } });
    expect(styleItems(use.drawing)[0].shapes).toHaveLength(1);
    const host = surveyHost();
    await place(host, use, 'North');
    expect(outdated(host, use)).toEqual([]);
    expect(outdated(reopened(host), use)).toEqual([]);
  });

  it.each(['world', 'print'])('a line style with a shape beside its line, of %s size', async (size) => {
    const use = libraryOf({}, { Fence: lineStyle([line(0, 0, 5, 0), line(3, -1, 3, 1), arc()], { size }) });
    const host = surveyHost();
    await take(host, use);
    expect(outdated(host, use)).toEqual([]);
    expect(outdated(reopened(host), use)).toEqual([]);
  });

  it.each(['world', 'print'])('a pattern of %s size', async (size) => {
    const use = libraryOf({}, { Brick: pattern(4, { size }) });
    const host = surveyHost();
    await take(host, use);
    expect(copiesOf(host)).toHaveLength(1);
    expect(outdated(host, use)).toEqual([]);
    expect(outdated(reopened(host), use)).toEqual([]);
  });
});
