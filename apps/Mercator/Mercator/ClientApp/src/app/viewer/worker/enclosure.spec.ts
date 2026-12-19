import { addEntitiesCommand, Arc, Circle, fromRecords, Insert, Line, newEntitiesCommand, readDxf, replaceCommand, toRecords, transformEntity, translation, XYZ, type CadDocument, type CadRecords, type Entity } from '@mintplayer/mercator-cad';
import { BOARD_PRESET, importedDesignToDrawing, millimetreDrawing, readEagleDesign } from '@mintplayer/mercator-pcb';
import type { LinkChange } from '@mintplayer/mercator-snap';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { newDrawingBytes } from '../../repo-files-test-kit';
import { reopened, surveyHostOver, type SurveyHost } from '../points/survey-host.testing';
import { hexOf } from '../styles/styles-host';
import type { ViewRequest } from '../view.protocol';
import { linkFacts } from './document-links';
import { enclosureFacts, enclosureLines, enclosureRuns } from './enclosure';
import { linkModify } from './reference-links';
import { waitingTies } from './reference-ties';
import { copiesOf } from './pcb-board-edits';
import { CHAIN, OpenDesign } from './pcb-design-test-kit';

// A design and its enclosure in step (docs/mercator_command_ui_PRD.md D57, D58, S8), on an invented board of 40 by 20 mm with a connector J1
// that the enclosure has a round cut-out for.

const DESIGN = 'drawings/design';
const BOX = 'drawings/box';

const board = (x: number, y: number): string => `<?xml version="1.0" encoding="utf-8"?>
<eagle version="9.6.2"><drawing>
<grid distance="0.1" unitdist="inch" unit="inch" style="lines" multiple="1" display="no" altdistance="0.01" altunitdist="inch" altunit="inch"/>
<layers>
<layer number="1" name="Top" color="4" fill="1" visible="yes" active="yes"/>
<layer number="16" name="Bottom" color="1" fill="1" visible="yes" active="yes"/>
<layer number="20" name="Dimension" color="15" fill="1" visible="yes" active="yes"/>
</layers>
<board><plain>
<wire x1="0" y1="0" x2="40" y2="0" width="0" layer="20"/>
<wire x1="40" y1="0" x2="40" y2="20" width="0" layer="20"/>
<wire x1="40" y1="20" x2="0" y2="20" width="0" layer="20"/>
<wire x1="0" y1="20" x2="0" y2="0" width="0" layer="20"/>
</plain>
<libraries><library name="jack"><packages><package name="JACK">
<circle x="0" y="0" radius="3" width="0.2" layer="21"/>
<pad name="1" x="-1.27" y="0" drill="0.9" diameter="1.8"/>
<pad name="2" x="1.27" y="0" drill="0.9" diameter="1.8"/>
</package></packages></library></libraries>
<elements><element name="J1" library="jack" package="JACK" value="" x="${x}" y="${y}"/></elements>
<signals></signals>
</board></drawing></eagle>`;

function design(x: number, y: number): CadDocument {
  const { design: read, error } = readEagleDesign('', board(x, y), 'Test');
  expect(error).toBe('');
  return importedDesignToDrawing(readDxf(newDrawingBytes()).document, read);
}

const documentOf = (host: SurveyHost): CadDocument => host.view.builder.entities([]).document;
const rounded = (values: readonly number[]): number[] => values.map((value) => Math.round(value * 1000) / 1000 + 0);

/** The whole drawing of a host whose shapes were all drawn in this session, as another page reads it. */
function recordsOf(host: SurveyHost): CadRecords {
  const { head, blocks } = host.view.builder.currentRecords();
  return { ...head, records: new Map([...head.records, ...blocks]) };
}

/** An empty enclosure drawing, and what a user does in it. */
function enclosure() {
  const { host, model } = surveyHostOver(millimetreDrawing(readDxf(newDrawingBytes()).document));
  const request = (change: LinkChange) => ({ type: 'modify', seq: 1, owner: model, name: 'Links', entities: [], change }) as unknown as Extract<ViewRequest, { type: 'modify' }>;
  const link = (op: LinkChange['op']): Promise<void> => linkModify(host, request({ kind: 'link', op }), { kind: 'link', op });
  const draw = async (entity: Entity): Promise<string> => {
    const document = documentOf(host);
    addEntitiesCommand('Draw', [entity], document.modelSpace()!, document.layers.get('0')!, host.view.seed);
    const command = newEntitiesCommand('Draw', [entity]);
    host.placeNew(model, document, [entity], command.operations);
    await host.applyEdit(command.operations, [], 0);
    return hexOf(entity.handle);
  };
  const entityOf = (handle: string): Entity => fromRecords(recordsOf(host)).modelSpace()!.entities.find((entity) => hexOf(entity.handle) === handle)!;
  const centre = (handle: string): number[] => {
    const { center } = entityOf(handle) as Circle;
    return rounded([center.x, center.y]);
  };
  const move = async (handle: string, dx: number, dy: number): Promise<void> => {
    const [copy] = await copiesOf(host, [{ handle, cell: null }]);
    transformEntity(copy.entity, translation(dx, dy));
    await host.applyEdit(replaceCommand('Move', [copy]).operations, [], 0);
  };
  const reference = () => documentOf(host).blockRecords.entries().find((block) => block.link !== null)!;
  return { host, link, draw, move, centre, reference };
}

const copyOf = (source: CadDocument, modified: string, later = true) => ({ op: 'update' as const, sourceId: DESIGN, modified, later, boards: [], records: toRecords(source) });

/** The board shown at the drawing's origin, with a hole of 8 mm round its connector at (10, 5), tied to it. */
async function tied() {
  const box = enclosure();
  await box.link({ op: 'attach', source: { id: DESIGN, name: 'Design', modified: '2026-12-18T10:00:00.000Z' }, layers: [], preset: BOARD_PRESET, boards: [], records: toRecords(design(10, 5)) });
  const hole = await box.draw(Object.assign(new Circle(), { center: new XYZ(10, 5, 0), radius: 4 }));
  await box.link({ op: 'tie', block: hexOf(box.reference().handle), shape: hole, anchor: 'J1' });
  return { ...box, hole };
}

describe('a cut-out tied to a connector', () => {
  it('goes where the connector went, once', async () => {
    const { link, centre, hole, reference } = await tied();
    expect(reference().link!.ties).toMatchObject([{ shape: hole, anchor: 'J1', x: 10, y: 5, boxed: true }]);
    await link(copyOf(design(14, 7), '2026-12-18T11:00:00.000Z'));
    expect(centre(hole)).toEqual([14, 7]);
    // The same board saved again moves nothing.
    await link(copyOf(design(14, 7), '2026-12-18T12:00:00.000Z'));
    expect(centre(hole)).toEqual([14, 7]);
  });

  it('that the user moved is followed by the connector, and then the two agree', async () => {
    const { host, link, move, centre, hole, reference } = await tied();
    await move(hole, 6, 0);
    expect(await waitingTies(host, reference().link!)).toMatchObject([{ kind: 'tieWaits', anchor: 'J1', moved: 6 }]);

    // The design reads the enclosure: J1 belongs 6 mm to the right.
    const before = design(10, 5);
    const [facts] = (await enclosureFacts(reopened(surveyHostOver(before).host), DESIGN, BOX, recordsOf(host)))!;
    expect(facts.ties).toHaveLength(1);
    const [{ place, part }] = facts.ties;
    const scale = place.from[0] / 10;
    expect(place.designator).toBe('J1');
    expect(rounded(place.to.map((value) => value / scale))).toEqual([16, 5]);
    expect(rounded(part!.at.map((value) => value / scale))).toEqual([10, 5]);

    // It followed, and the enclosure copies the board again: the hole stays, and nothing waits.
    await link(copyOf(design(16, 5), '2026-12-18T11:00:00.000Z'));
    expect(centre(hole)).toEqual([16, 5]);
    expect(await waitingTies(host, reference().link!)).toEqual([]);
    expect(linkFacts(documentOf(host))[0].conflicts).toEqual([]);
  });
});

describe('a reference of an earlier visit', () => {
  // Found by hand: the block's record was changed without a place, after which nothing of the drawing was saved.
  it.each([
    ['tied to', (block: string, shape: string): LinkChange['op'] => ({ op: 'tie', block, shape, anchor: 'J1' })],
    ['frozen', (block: string): LinkChange['op'] => ({ op: 'freeze', block, frozen: true })],
    ['detached', (block: string): LinkChange['op'] => ({ op: 'detach', block })],
    ['copied again without a change', (): LinkChange['op'] => copyOf(design(10, 5), '2026-12-18T11:00:00.000Z')],
  ])('is saved in the head when it is %s', async (_, op) => {
    const before = await tied();
    const block = hexOf(before.reference().handle);
    const host = reopened(before.host);
    expect(host.view.saves.cellOf(block)).toBeUndefined();
    const change: LinkChange = { kind: 'link', op: op(block, before.hole) };
    await linkModify(host, { type: 'modify', seq: 1, owner: host.view.layoutOwners[0], name: 'Links', entities: [], change } as unknown as Extract<ViewRequest, { type: 'modify' }>, change);
    expect(host.view.saves.cellOf(block)).toBeNull();
  });
});

// docs/mercator_multi_board_PRD.md F2, D21: one enclosure round several boards of a design.
describe('an enclosure of two boards', () => {
  afterEach(() => vi.unstubAllGlobals());
  const rectangle = (x0: number, y0: number, x1: number, y1: number): [number, number, number][] => [[x0, y0, 0], [x1, y0, 0], [x1, y1, 0], [x0, y1, 0]];
  const named = (open: OpenDesign) => open.design.boards.map(({ id, name }) => ({ id, name: name === '' ? 'Board 1' : name }));

  async function boxed() {
    const open = new OpenDesign(CHAIN);
    await open.placeAll();
    await open.send(['R3', 'R4'], { name: 'Display', copperLayers: 2 });
    await open.change({ op: 'outline', vertices: rectangle(0, 0, 50, 30) });
    await open.change({ op: 'outline', vertices: rectangle(0, 0, 60, 30) }, 'Display');
    const box = enclosure();
    await box.link({ op: 'attach', source: { id: DESIGN, name: 'Design', modified: '2026-12-18T10:00:00.000Z' }, layers: [], preset: BOARD_PRESET, boards: named(open), records: await open.records() });
    const references = () => documentOf(box.host).blockRecords.entries().filter((block) => block.link !== null);
    return { ...box, open, references };
  }

  it('shows them beside each other, each by its name', async () => {
    const { host, open, references } = await boxed();
    expect(references().map(({ name, link: shown }) => [name, shown!.board])).toEqual([
      ['Design - Board 1', open.design.boards[0].id],
      ['Design - Display', open.design.boards[1].id],
    ]);
    const inserts = fromRecords(recordsOf(host)).modelSpace()!.entities.filter((entity) => entity instanceof Insert);
    expect(inserts.map(({ insertPoint: { x, y } }) => rounded([x, y]))[0]).toEqual([0, 0]);
    expect(inserts).toHaveLength(2);
    // The first is 50 wide, and there is room between them.
    expect(inserts[1].insertPoint.x).toBeGreaterThan(50);
  });

  it('gives each board the lines as it lies, and the connectors that are its own', async () => {
    const { host, open, link, draw, move, references } = await boxed();
    await draw(Object.assign(new Line(), { startPoint: new XYZ(-5, -5, 0), endPoint: new XYZ(200, -5, 0) }));
    const [first, second] = fromRecords(recordsOf(host)).modelSpace()!.entities.filter((entity) => entity instanceof Insert);
    const display = references()[1];
    const j2 = display.link!.anchors.find(({ name }) => name === 'J2')!;
    const hole = await draw(Object.assign(new Circle(), { center: new XYZ(second.insertPoint.x + j2.x, second.insertPoint.y + j2.y, 0), radius: 4 }));
    await link({ op: 'tie', block: hexOf(display.handle), shape: hole, anchor: 'J2' });
    await move(hole, 3, 0);

    const facts = (await enclosureFacts(open.host, DESIGN, BOX, recordsOf(host)))!;
    expect(facts.map(({ board: id }) => id)).toEqual(open.design.boards.map(({ id }) => id));
    const [one, two] = facts.map(({ runs }) => runs);
    expect(one[0] - two[0]).toBeCloseTo(second.insertPoint.x - first.insertPoint.x);
    expect(facts.map(({ ties }) => ties.map(({ place: { designator, from, to } }) => [designator, ...rounded([to[0] - from[0], to[1] - from[1]])]))).toEqual([[], [['J2', 3, 0]]]);
  });

  it('says it when the design has one of them no longer, and keeps what it showed', async () => {
    const { host, open, link, references } = await boxed();
    await open.send(['R3', 'R4'], '', 'Display');
    await open.boards({ do: 'delete', board: open.board('Display').id });
    await link({ op: 'update', sourceId: DESIGN, modified: '2026-12-18T11:00:00.000Z', later: true, boards: named(open), records: await open.records() });
    expect(references().map(({ name }) => name)).toEqual(['Design - Board 1', 'Design - Display']);
    expect(linkFacts(documentOf(host)).map(({ boardName, conflicts }) => [boardName, conflicts.map(({ kind }) => kind)])).toEqual([['Board 1', []], ['Display', ['boardGone']]]);
  });
});

describe('the enclosure on its board', () => {
  it('is drawn with the lines it has round the board, and without the board it shows', async () => {
    const { host, draw } = await tied();
    await draw(Object.assign(new Line(), { startPoint: new XYZ(-5, -5, 0), endPoint: new XYZ(45, -5, 0) }));
    const [facts] = (await enclosureFacts(reopened(surveyHostOver(design(10, 5)).host), DESIGN, BOX, recordsOf(host)))!;
    expect(facts.tiles.length).toBeGreaterThan(0);
    // The hole as chords, and the wall: none of the 40 by 20 edge, nor of J1's own box.
    const drawing = fromRecords(recordsOf(host));
    expect(enclosureLines(drawing, DESIGN, [1, 0, 0, 1, 0, 0])).toHaveLength(2);
    expect(facts.runs.length % 4).toBe(0);
    expect(facts.runs.length).toBeGreaterThan(4 * 24);
  });

  it('is mirrored with its placement, an arc the other way round', async () => {
    const { host, draw } = enclosure();
    for (const [x0, y0, x1, y1] of [[0, 0, 10, 0], [10, 0, 10, 10]]) await draw(Object.assign(new Line(), { startPoint: new XYZ(x0, y0, 0), endPoint: new XYZ(x1, y1, 0) }));
    await draw(Object.assign(new Arc(), { center: new XYZ(0, 0, 0), radius: 1, startAngle: 0, endAngle: Math.PI / 2 }));
    const lines = enclosureLines(fromRecords(recordsOf(host)), DESIGN, [-1, 0, 0, 1, 100, 0]);
    expect(rounded(enclosureRuns(lines.slice(0, 2)))).toEqual([100, 0, 90, 0, 90, 0, 90, 10]);
    const quarter = enclosureRuns(lines.slice(2));
    expect(rounded(quarter.slice(0, 2))).toEqual([99, 0]);
    expect(rounded(quarter.slice(-2))).toEqual([100, 1]);
    // A quarter from east to north, seen in a mirror across the y axis: from west to north, clockwise.
    const mirrored = enclosureRuns([{ center: [0, 0], radius: 1, start: Math.PI, sweep: -Math.PI / 2 }]);
    expect(rounded(mirrored.slice(0, 2))).toEqual([-1, 0]);
    expect(rounded(mirrored.slice(-2))).toEqual([0, 1]);
  });

  it('has no board of its own in a drawing that is no design', async () => {
    const { host } = await tied();
    const plain = surveyHostOver(readDxf(newDrawingBytes()).document).host;
    expect(await enclosureFacts(plain, DESIGN, BOX, recordsOf(host))).toBeNull();
    expect(fromRecords(recordsOf(host)).modelSpace()!.entities.some((entity) => entity instanceof Insert)).toBe(true);
  });
});
