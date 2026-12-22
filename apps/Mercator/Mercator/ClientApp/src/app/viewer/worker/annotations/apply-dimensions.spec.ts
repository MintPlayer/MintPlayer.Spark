import { matchesStored, OsnapType, type Association, type DimStyle } from '@mintplayer/mercator-annotate';
import { addEntitiesCommand, Dimension, DimensionAligned, Line, MText, XYZ } from '@mintplayer/mercator-cad';
import type { DimensionDraft } from '@mintplayer/mercator-snap';
import { describe, expect, it } from 'vitest';
import { fakeContext, paperStyle } from '../../../../../../../../../libs/mercator/annotate/src/test-support';
import { MODEL_SPACE, surveyHost, type SurveyHost } from '../../points/survey-host.testing';
import type { ViewRequest } from '../../view.protocol';
import { contextOf } from './apply-annotate';
import { applyDimension, followedBy, type DimensionContext } from './apply-dimensions';
import { scanDimensions, typedNumberPanel } from './dimension-scan';

// A dimension made, changed, settled and followed, on an invented drawing, with the real builder. One command each, one undo each.

type Modify = Extract<ViewRequest, { type: 'modify' }>;
const request = (name: string, handles: string[] = []): Modify => ({ type: 'modify', name, owner: MODEL_SPACE, entities: handles.map((handle) => ({ handle, cell: null })), current: [] }) as unknown as Modify;

const draft = (length: number, text = ''): DimensionDraft =>
  ({
    kind: 'aligned',
    definitionPoint: [length, 2, 0],
    textMiddlePoint: [length / 2, 2, 0],
    text,
    textRotation: 0,
    textUserDefined: false,
    attachment: 5,
    rotation: 0,
    extLineRotation: 0,
    firstPoint: [0, 0, 0],
    secondPoint: [length, 0, 0],
    angleVertex: [0, 0, 0],
    dimensionArc: [0, 0, 0],
    leaderLength: 0,
    featureLocation: [0, 0, 0],
    leaderEndpoint: [0, 0, 0],
    ordinateX: false,
    center: [0, 0, 0],
    flipArrow1: false,
    flipArrow2: false,
    measurement: length,
    normal: [0, 0, 1],
  }) as unknown as DimensionDraft;

const style: DimStyle = paperStyle(500);
const context = (host: SurveyHost): DimensionContext => ({ ...contextOf(host, fakeContext(), null), scale: 500, dimStyle: () => style });

const dimensions = (host: SurveyHost) => host.view.builder.entities([]).document.blockRecords.entries().flatMap((block) => block.entities).filter((entity): entity is Dimension => entity instanceof Dimension);

describe('a dimension as one command', () => {
  it('makes a dimension with its own block of lines and text', async () => {
    const host = surveyHost();
    const before = host.applied.length;
    await applyDimension(host, request('Dimension'), { op: 'create', items: [{ draft: draft(12.347), style: null, association: null }] }, context(host));
    expect(host.applied.length).toBe(before + 1);
    const [made] = dimensions(host);
    expect(made.block?.name).toBe('*D1');
    expect(made.block?.entities.some((entity) => entity instanceof MText)).toBe(true);
    expect(made.measurement).toBeCloseTo(12.347, 9);
  });

  it('changes the text, and the block shows it', async () => {
    const host = surveyHost();
    await applyDimension(host, request('Dimension'), { op: 'create', items: [{ draft: draft(10), style: null, association: null }] }, context(host));
    const [found] = await scanDimensions(host);
    await applyDimension(host, request('Text', [found.handle]), { op: 'change', change: { kind: 'text', text: 'ca. 10' } }, context(host));
    const [after] = dimensions(host);
    expect(after.text).toBe('ca. 10');
    expect(after.block?.entities.filter((entity): entity is MText => entity instanceof MText).map((entity) => entity.value).join('|')).toContain('ca. 10');
  });

  it('settles a typed number that differs: it leaves the marks, and unsettle brings it back', async () => {
    const host = surveyHost();
    await applyDimension(host, request('Dimension'), { op: 'create', items: [{ draft: draft(12.347, '14.00'), style: null, association: null }] }, context(host));
    const [found] = await scanDimensions(host);
    expect((await typedNumberPanel(host, 1)).marks).toHaveLength(1);
    await applyDimension(host, request('Settle', [found.handle]), { op: 'typed', mode: 'settle' }, context(host));
    expect((await typedNumberPanel(host, 1)).marks).toHaveLength(0);
    await applyDimension(host, request('Unsettle', [found.handle]), { op: 'typed', mode: 'unsettle' }, context(host));
    expect((await typedNumberPanel(host, 1)).marks).toHaveLength(1);
  });

  it('keeps and takes away what a dimension follows', async () => {
    const host = surveyHost();
    const document = host.view.builder.entities([]).document;
    const line = new Line();
    line.endPoint = new XYZ(10, 0, 0);
    const owner = document.blockRecords.entries().find((record) => record.handle.toString(16).toUpperCase() === MODEL_SPACE)!;
    const drawn = addEntitiesCommand('Line', [line], owner, document.layers.get('0'), host.view.seed);
    host.placeNew(MODEL_SPACE, document, [line], drawn.operations);
    await host.applyEdit(drawn.operations, [MODEL_SPACE], 0);
    const id = line.handle.toString(16).toUpperCase();
    const association: Association = { transSpace: false, refs: [{ osnap: OsnapType.Endpoint, shape: id, subPart: 0, parameter: 0, point: [0, 0, 0], end: 0 }, null] };
    await applyDimension(host, request('Dimension'), { op: 'create', items: [{ draft: draft(10), style: null, association }] }, context(host));
    const [found] = await scanDimensions(host);
    expect(found.association?.refs[0]?.shape).toBe(id);
    await applyDimension(host, request('Dissociate', [found.handle]), { op: 'dissociate' }, context(host));
    expect((await scanDimensions(host))[0].association).toBeNull();
  });

  it('one undo takes back the dimension with its block', async () => {
    const host = surveyHost();
    await applyDimension(host, request('Dimension'), { op: 'create', items: [{ draft: draft(10), style: null, association: null }] }, context(host));
    host.view.builder.apply(host.applied.at(-1)!.inverses);
    expect(dimensions(host)).toHaveLength(0);
    expect(host.view.builder.entities([]).document.blockRecords.get('*D1')).toBeNull();
  });
});

describe('following the shapes, in the same command', () => {
  it('moves the dimension with its line and builds its block again; one undo takes back both', async () => {
    const host = surveyHost();
    const document = host.view.builder.entities([]).document;
    const line = new Line();
    line.startPoint = new XYZ(0, 0, 0);
    line.endPoint = new XYZ(10, 0, 0);
    const owner = document.blockRecords.entries().find((record) => record.handle.toString(16).toUpperCase() === MODEL_SPACE)!;
    const drawn = addEntitiesCommand('Line', [line], owner, document.layers.get('0'), host.view.seed);
    host.placeNew(MODEL_SPACE, document, [line], drawn.operations);
    await host.applyEdit(drawn.operations, [MODEL_SPACE], 0);
    const id = line.handle.toString(16).toUpperCase();
    const ref = (end: 0 | 1) => ({ osnap: OsnapType.Endpoint, shape: id, subPart: 0, parameter: end, point: [0, 0, 0] as [number, number, number], end });
    const association: Association = { transSpace: false, refs: [ref(0), ref(1)] };
    await applyDimension(host, request('Dimension'), { op: 'create', items: [{ draft: draft(10), style: null, association }] }, context(host));

    // The line is made longer in the command being made: the drawing does not hold it yet.
    const longer = new Line();
    longer.startPoint = new XYZ(0, 0, 0);
    longer.endPoint = new XYZ(25, 0, 0);
    const { command } = await followedBy(host, request('Move'), new Set([id]), context(host), new Map([[id, longer]]));
    await host.applyEdit(command.operations, [MODEL_SPACE], 0);
    const [after] = dimensions(host);
    expect(after.measurement).toBeCloseTo(25, 9);
    expect((after as DimensionAligned).secondPoint.x).toBeCloseTo(25, 9);
    const texts = after.block?.entities.filter((entity): entity is MText => entity instanceof MText).map((entity) => entity.value).join('|');
    expect(texts).toContain('25');

    host.view.builder.apply(command.inverses);
    expect(dimensions(host)[0].measurement).toBeCloseTo(10, 9);
  });

  it('gives the dimension and its block back record for record when the line moves back, once its block was built again (field scans PRD S18)', async () => {
    const host = surveyHost();
    const document = host.view.builder.entities([]).document;
    const lineTo = (x: number): Line => {
      const made = new Line();
      made.startPoint = new XYZ(0, 0, 0);
      made.endPoint = new XYZ(x, 0, 0);
      return made;
    };
    const line = lineTo(10);
    const owner = document.blockRecords.entries().find((record) => record.handle.toString(16).toUpperCase() === MODEL_SPACE)!;
    const drawn = addEntitiesCommand('Line', [line], owner, document.layers.get('0'), host.view.seed);
    host.placeNew(MODEL_SPACE, document, [line], drawn.operations);
    await host.applyEdit(drawn.operations, [MODEL_SPACE], 0);
    const id = line.handle.toString(16).toUpperCase();
    const ref = (end: 0 | 1) => ({ osnap: OsnapType.Endpoint, shape: id, subPart: 0, parameter: end, point: [0, 0, 0] as [number, number, number], end });
    await applyDimension(host, request('Dimension'), { op: 'create', items: [{ draft: draft(10), style: null, association: { transSpace: false, refs: [ref(0), ref(1)] } }] }, context(host));
    const recordsOf = (): string => {
      const [dimension] = dimensions(host);
      const block = dimension.block!.handle.toString(16).toUpperCase();
      return JSON.stringify([host.view.builder.record(dimension.handle.toString(16).toUpperCase()), host.view.builder.blockEntities(block).map(({ records }) => records)]);
    };
    const moveTo = async (length: number): Promise<void> => {
      const { command } = await followedBy(host, request('Move'), new Set([id]), context(host), new Map([[id, lineTo(length)]]));
      await host.applyEdit(command.operations, [MODEL_SPACE], 0);
    };
    // The block made with the dimension is not the one a rebuild makes of it: its shapes write their fields in another order, and a text
    // that doesn't fit between the lines is placed by the style read back from the block (D28), not by the style itself. The first
    // rebuild settles it; from then on the block follows the line.
    await moveTo(25);
    await moveTo(10);
    const before = recordsOf();

    for (const length of [25, 10]) await moveTo(length);
    // The block's shapes kept their handles: built again as it was, it is the block it was.
    expect(recordsOf()).toBe(before);
  });

  it('does nothing for a shape no dimension follows', async () => {
    const host = surveyHost();
    await applyDimension(host, request('Dimension'), { op: 'create', items: [{ draft: draft(10), style: null, association: null }] }, context(host));
    const { command } = await followedBy(host, request('Move'), new Set(['ZZ']), context(host));
    expect(command.operations).toHaveLength(0);
  });
});

describe('the old look is read back (D28)', () => {
  it('reads the block of a dimension the builder made as the same look, and a change passes it to the rebuild', async () => {
    const host = surveyHost();
    let said = 0;
    const own = { ...context(host), onLooksDifferent: () => said++ };
    await applyDimension(host, request('Dimension'), { op: 'create', items: [{ draft: draft(12.347), style: null, association: null }] }, own);
    const [found] = await scanDimensions(host);
    expect(found.data.storedBlock?.length).toBeGreaterThan(3);
    // The test drawing has no dimension style records, so the style is the one the block was built with.
    expect(matchesStored({ ...found.data, style }, fakeContext())?.same).toBe(true);
    await applyDimension(host, request('Text', [found.handle]), { op: 'change', change: { kind: 'text', text: 'ca. 12' } }, own);
    // This drawing has no dimension style records, so the entity's style is the default one and the block was made with another:
    // the look is read back from the block, and Mercator says once that the dimension is built by its own rules in part.
    expect(said).toBeLessThanOrEqual(1);
    expect((await scanDimensions(host))[0].data.text).toBe('ca. 12');
  });
});
