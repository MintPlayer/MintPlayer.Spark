import { describe, expect, it } from 'vitest';
import type { StatedBoard, StatedDesign } from '../viewer/annotate/annotation.protocol';
import { linkedNames, projectNames, type DrawingPlace } from './drawing-places';
import { drawnLines, type Box, type OverviewLine } from './overview-lines';
import { buildsOf, projectMap } from './project-overview';
import { documentsOf, type ProjectLink, type ProjectMember, type ProjectOverview } from './project-page';

// docs/mercator_multi_board_PRD.md D26, §8.3: what belongs to what in a project, and the lines between the cards.

const TEXTS: Record<string, string> = { 'app.pcbLayoutTab': 'PCB layout', 'app.pcbBoardNumber': 'Board {n}', 'app.pcbImplementationNumber': 'Implementation {n}', 'app.projectGone': 'Gone' };
const text = (key: string): string => TEXTS[key] ?? key;

const drawing = (key: string, over: Partial<ProjectMember> = {}): ProjectMember => ({ type: 'drawing', kind: 'drawing', id: `drawings/${key}`, key, name: key, modified: null, available: true, ...over });
const board = (id: number, over: Partial<StatedBoard> = {}): StatedBoard => ({ id, name: '', implementation: 2, implementationName: '', width: 0, height: 0, parts: 0, unplaced: 0, frozen: false, waiting: 0, ...over });
const design = (key: string, stated: StatedDesign | null): ProjectMember => drawing(key, { kind: 'pcbDesign', design: stated });
const link = (holder: string, source: string, over: Partial<ProjectLink> = {}): ProjectLink => ({
  holderId: `drawings/${holder}`,
  holderKey: holder,
  holderName: holder,
  sourceId: `drawings/${source}`,
  sourceKey: source,
  sourceName: source,
  sourceInProject: true,
  kind: 'reference',
  board: null,
  sourceModified: '2026-12-20T10:00:00Z',
  currentModified: null,
  frozen: false,
  updatesWaiting: false,
  conflicts: 0,
  state: 'upToDate',
  ...over,
});
const project = (members: readonly ProjectMember[], links: readonly ProjectLink[] = []): ProjectOverview => ({ id: 'projects/p', key: 'p', name: 'Job', description: null, members, links, places: [], origin: null });

describe('projectMap', () => {
  const amplifier = design('amp', {
    boards: [board(1, { name: 'Control' }), board(8), board(11, { implementation: 9, implementationName: 'Flat' })],
    connections: [{ id: 10, name: 'J1', cable: false, pins: 10, signals: 8, boards: [1, 8] }],
  });

  it('puts a design, its boards and its enclosures in a row, with a line for each link, and leaves the rest in the lists', () => {
    const { rows, lines, others } = projectMap(
      project([drawing('case'), amplifier, drawing('lid'), drawing('plan')], [link('lid', 'amp', { board: 1 }), link('case', 'amp', { board: 8, state: 'updatesWaiting' }), link('amp', 'case', { kind: 'boardOutline', board: 8 })]),
      text,
    );

    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(row.implementations.map(({ name, boards }) => [name, boards.map((one) => [one.name, one.view])])).toEqual([
      ['Implementation 1', [['Control', 'board-1'], ['Board 2', 'board-8']]],
      ['Flat', [['PCB layout', 'board-11']]],
    ]);
    expect(row.implementations[0].boards.map(({ joints }) => joints)).toEqual([[{ cable: false, others: 'Board 2', pins: 10, signals: 8 }], [{ cable: false, others: 'Control', pins: 10, signals: 8 }]]);
    // In the order of the boards they hold, so that the lines don't cross.
    expect(row.enclosures.map(({ member }) => member.name)).toEqual(['lid', 'case']);
    expect(others.map(({ member }) => member.name)).toEqual(['plan']);
    expect(lines).toEqual([
      { kind: 'schematic', from: 'document:amp', to: 'frame:amp:2', state: null },
      { kind: 'schematic', from: 'document:amp', to: 'frame:amp:9', state: null },
      { kind: 'plugged', from: 'board:amp:1', to: 'board:amp:8', state: null },
      { kind: 'link', from: 'board:amp:1', to: 'document:lid', state: 'upToDate' },
      // The case shows the board and the board has its edge from the case: one line, in the state that asks for something.
      { kind: 'link', from: 'board:amp:8', to: 'document:case', state: 'updatesWaiting' },
    ]);
    // Every line is said in words too, on the enclosure.
    expect(row.enclosures[1].chips.map((chip) => [chip.text, chip.link.kind, chip.open, chip.drawn])).toEqual([
      ['amp: Board 2', 'reference', 'amp', true],
      ['amp: Board 2', 'boardOutline', 'amp', true],
    ]);
  });

  it('shows a design that nobody stated as one board, and the line of a board that is gone at the boards that are there', () => {
    const { rows, lines } = projectMap(project([design('new', null), amplifier, drawing('case')], [link('case', 'new'), link('case', 'amp', { board: 99 })]), text);
    expect(rows.map(({ schematic }) => schematic.member.name)).toEqual(['amp', 'new']);
    expect(rows[1].implementations).toEqual([{ anchor: 'frame:new:', name: null, boards: [{ anchor: 'board:new:', view: 'board', name: 'PCB layout', facts: null, joints: [] }] }]);
    // Two designs stand in it: it is shown once, with the first, and has a line from each.
    expect(rows.map(({ enclosures }) => enclosures.length)).toEqual([1, 0]);
    expect(lines.filter(({ kind }) => kind === 'link').map(({ from, to }) => [from, to])).toEqual([
      ['board:new:', 'document:case'],
      ['frame:amp:2', 'document:case'],
    ]);
  });

  it('says a link with a document that stands elsewhere, or is gone, in words alone', () => {
    const { lines, others, rows } = projectMap(
      project([amplifier, drawing('plan')], [link('plan', 'survey'), link('plan', 'x', { sourceName: null, state: 'unavailable' }), link('amp', 'front', { kind: 'boardOutline', board: 1, sourceInProject: false })]),
      text,
    );
    expect(lines.some(({ kind }) => kind === 'link')).toBe(false);
    expect(others[0].chips.map(({ text: said, open, drawn }) => [said, open, drawn])).toEqual([['survey', 'survey', false], ['Gone', null, false]]);
    expect(rows[0].schematic.chips.map(({ text: said }) => said)).toEqual(['Control: front']);
  });

  it('takes a surveyor\'s project as it was: no rows, every drawing in the lists', () => {
    const { rows, lines, others } = projectMap(project([drawing('a'), drawing('b')], [link('a', 'b')]), text);
    expect([rows, lines, others.length]).toEqual([[], [], 2]);
  });

  it('offers each way a design is built for a new board or enclosure', () => {
    expect(buildsOf(project([amplifier, design('new', null), drawing('plan')]), text).map(({ implementation, name, boards }) => [implementation, name, boards])).toEqual([
      [2, 'amp: Implementation 1', [1, 8]],
      [9, 'amp: Flat', [11]],
      [null, 'new', []],
    ]);
  });

  it('follows the project, its documents and what these copy from', () => {
    expect(documentsOf(project([drawing('a'), drawing('b')], [link('a', 'b'), link('a', 'far')]))).toEqual(['drawings/a', 'drawings/b', 'drawings/far', 'projects/p']);
  });
});

describe('drawnLines', () => {
  const box = (x: number, y: number, width = 100, height = 60): Box => ({ x, y, width, height });
  const ends = (path: string): number[][] => {
    const numbers = path.match(/-?[\d.]+/g)!.map(Number);
    return [numbers.slice(0, 2), numbers.slice(-2)];
  };
  const line = (kind: OverviewLine['kind'], from: string, to: string): OverviewLine => ({ kind, from, to, state: null });

  it('goes from the right side of a card to the left side of another, and shares a side in the order of the other ends', () => {
    const places = new Map([['b', box(0, 0)], ['low', box(300, 200)], ['high', box(300, 0)]]);
    const drawn = drawnLines([line('link', 'b', 'low'), line('link', 'b', 'high'), line('link', 'b', 'nowhere')], places);
    expect(drawn.map(({ path }) => ends(path))).toEqual([
      [[100, 40], [300, 230]],
      [[100, 20], [300, 30]],
    ]);
  });

  it('draws none between cards under each other, but goes round beside two boards that are joined', () => {
    const places = new Map([['sheet', box(0, 0)], ['one', box(50, 100)], ['two', box(50, 200)]]);
    const drawn = drawnLines([line('schematic', 'sheet', 'one'), line('cable', 'one', 'two'), line('plugged', 'one', 'two')], places);
    expect(drawn.map(({ kind }) => kind)).toEqual(['cable', 'plugged']);
    const [cable, plugged] = drawn.map(({ path }) => path.match(/-?[\d.]+/g)!.map(Number));
    expect([cable[0], cable.at(-2)]).toEqual([50, 50]);
    // Each goes out further than the one before it.
    expect(cable[2]).toBeLessThan(50);
    expect(plugged[2]).toBeLessThan(cable[2]);
  });
});

describe('where a drawing belongs', () => {
  it('names its projects and the drawings it has a link with, whichever holds it', () => {
    const place: DrawingPlace = { key: 'amp', projects: [{ key: '1', name: 'A' }, { key: '2', name: 'B' }], links: [link('case', 'amp'), link('amp', 'front', { kind: 'boardOutline' }), link('amp', 'case'), link('amp', 'x', { sourceName: null })] };
    expect([projectNames(place), linkedNames(place)]).toEqual(['A, B', 'case, front']);
    expect([projectNames(undefined), linkedNames(undefined)]).toEqual(['', '']);
  });
});
