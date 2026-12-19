import { CadDocument, PcbBoard, PcbDesign, PcbImplementation } from '@mintplayer/mercator-cad';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnnotationHost } from '../annotate/annotation-host';
import type { LinkFacts } from '../annotate/annotation.protocol';
import { changesEntities, DocumentLinks, hasConflict, isLater, linkIdOf, linkKeyOf, linkRow, linkTitle, type LinkSourceRow, type LinksHost } from './document-links';
import { linkState } from './links-panel.component';

// docs/mercator_pcb_PRD.md §5.8 J5-J7: the page's side of a drawing's links. A link pulls, updates only for a source's entity changes
// (the settle rule), and an output asks first when a link is not up to date.

const facts = (over: Partial<LinkFacts> = {}): LinkFacts => ({
  kind: 'reference',
  board: null,
  boardName: '',
  sourceId: 'drawings/board',
  sourceName: 'Board',
  modified: '2026-12-17T10:00:00.000Z',
  frozen: false,
  block: '1F',
  handles: [],
  conflicts: [],
  ...over,
});

const source = (modifiedAt: string | null): LinkSourceRow => ({ id: 'drawings/board', key: 'board', name: 'Board', kind: 'PcbDesign', modifiedAt, links: [] });

/** A design with two boards in one implementation, and a third in another. */
function boardsDesign(): CadDocument {
  const document = new CadDocument();
  const board = (id: number, name: string, layout: string): PcbBoard => Object.assign(new PcbBoard(), { id, name, layout, copperLayers: 2 });
  document.header.pcb = Object.assign(new PcbDesign(), {
    kind: 'Design',
    boards: [board(3, '', ''), board(5, 'Display', 'Display'), board(8, '', 'Proto')],
    implementations: [Object.assign(new PcbImplementation(), { id: 2, name: '', boards: [3, 5] }), Object.assign(new PcbImplementation(), { id: 7, name: 'Prototype', boards: [8] })],
  });
  return document;
}

describe('the links’ state', () => {
  it('names a link by its document, with the board when there are several', () => {
    const title = (over: Partial<LinkFacts>) => linkTitle(linkRow(facts(over), new Map()));
    expect(title({})).toBe('Board');
    expect(title({ boardName: 'Display' })).toBe('Board (Display)');
    // The edge of one of this design's own boards, from a drawing.
    expect(title({ kind: 'boardOutline', sourceName: 'Case', boardName: 'Display' })).toBe('Case → Display');
  });

  it('names a source by its key and its key by the id', () => {
    expect(linkKeyOf('drawings/9f1c')).toBe('9f1c');
    expect(linkIdOf('9f1c')).toBe('drawings/9f1c');
  });

  it('waits for updates only when the source’s entities changed after the copy', () => {
    expect(isLater('2026-12-17T10:00:01.000Z', '2026-12-17T10:00:00.000Z')).toBe(true);
    expect(isLater('2026-12-17T10:00:00.000Z', '2026-12-17T10:00:00.000Z')).toBe(false);
    expect(isLater(null, '2026-12-17T10:00:00.000Z')).toBe(false);
    // A copy without a time takes any source as later.
    expect(isLater('2026-12-17T10:00:00.000Z', '')).toBe(true);
  });

  it('marks a source gone when the user’s list no longer has it, and the worst state first', () => {
    const sources = new Map([['board', source('2026-12-17T11:00:00.000Z')]]);
    const waiting = linkRow(facts(), sources);
    expect(waiting).toMatchObject({ waiting: true, gone: false });
    expect(linkState(waiting)).toBe('waiting');
    expect(linkState(linkRow(facts({ frozen: true }), sources))).toBe('frozen');
    expect(linkState(linkRow(facts(), new Map()))).toBe('gone');
    const settled = linkRow(facts({ conflicts: [{ kind: 'tieOff', anchor: 'J1', shape: 'B2', moved: 2 }] }), new Map([['board', source('2026-12-17T10:00:00.000Z')]]));
    expect(linkState(settled)).toBe('conflicts');
    expect(hasConflict(settled)).toBe(true);
    expect(hasConflict(linkRow(facts(), new Map([['board', source('2026-12-17T09:00:00.000Z')]])))).toBe(false);
  });

  it('reads a source again only for a save that changes drawn entities (the settle rule)', () => {
    expect(changesEntities([{ op: 'head' }, { op: 'upsert', cell: null }])).toBe(false);
    expect(changesEntities([{ op: 'upsert', cell: 'c12' }])).toBe(true);
    expect(changesEntities([{ op: 'delete', cell: 'b1F' }])).toBe(true);
    expect(changesEntities([])).toBe(false);
  });
});

describe('DocumentLinks', () => {
  let links: readonly LinkFacts[];
  let modified: unknown[];
  let answered: unknown[];
  let opened: string[];
  const host = (editing = true): LinksHost => ({
    annotation: { ask: async () => ({ kind: 'links', links }) } as unknown as AnnotationHost,
    modify: (_name, _entities, change) => modified.push(change),
    editing: () => editing,
    say: () => undefined,
    drawingKey: () => 'enclosure',
    unitsPerMetre: () => 1000,
    answerDialog: (answer) => answered.push(answer),
    openEnclosure: (key) => opened.push(key),
    text: (key) => (key === 'app.pcbBoardNumber' ? 'Board {n}' : key === 'app.pcbImplementationNumber' ? 'Implementation {n}' : key),
    boardName: (id) => `Board ${id}`,
  });
  const list = (rows: { key: string; name: string; kind: string; modifiedAt: string; entitiesModifiedAt?: string }[]) => (url: string) =>
    Promise.resolve(new Response(JSON.stringify({ drawings: rows.filter((row) => url.endsWith(`kind=${row.kind}`)) }), { status: 200 }));

  /** The sources' live channels the links open, by URL. */
  let sockets: string[];

  beforeEach(() => {
    links = [];
    modified = [];
    answered = [];
    opened = [];
    sockets = [];
    vi.stubGlobal(
      'WebSocket',
      class {
        constructor(url: string) {
          sockets.push(url);
        }
        addEventListener(): void {}
        close(): void {}
      },
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('compares a link with the source’s entity time, not its last save', async () => {
    links = [facts({ modified: '2026-12-17T10:00:00.000Z' })];
    // Saved at 11:00, but only a link's own bookkeeping: its entities last changed at 10:00.
    vi.stubGlobal('fetch', vi.fn(list([{ key: 'board', name: 'Board', kind: 'PcbDesign', modifiedAt: '2026-12-17T11:00:00.000Z', entitiesModifiedAt: '2026-12-17T10:00:00.000Z' }])));
    const subject = new DocumentLinks(host());
    await subject.refresh();
    subject.stop();
    expect(subject.rows().map(linkState)).toEqual(['upToDate']);
    // The source's saves are listened to, once.
    expect(sockets).toEqual([expect.stringMatching(/\/api\/mercator\/drawings\/board\/live$/)]);
  });

  it('goes on with an output at once when every link is up to date, and asks first otherwise', async () => {
    vi.stubGlobal('fetch', vi.fn(list([{ key: 'board', name: 'Board', kind: 'PcbDesign', modifiedAt: '2026-12-17T12:00:00.000Z' }])));
    const subject = new DocumentLinks(host());
    expect(await subject.askBefore('app.linkOutputPlot')).toBe(true);

    links = [facts()];
    const asked = subject.askBefore('app.linkOutputPlot');
    await vi.waitFor(() => expect(subject.asking()).not.toBeNull());
    expect(subject.asking()).toMatchObject({ action: 'app.linkOutputPlot', rows: [{ sourceName: 'Board', waiting: true }] });
    subject.answerAsk(false);
    expect(await asked).toBe(false);
    expect(subject.asking()).toBeNull();
    subject.stop();
  });

  it('updates the references of a source in one change, with its records, and an outline link with its shapes as they are now', async () => {
    links = [facts(), facts({ block: '2A' }), facts({ kind: 'boardOutline', board: 5, block: null, handles: ['100'] })];
    vi.stubGlobal('fetch', vi.fn(list([{ key: 'board', name: 'Board', kind: 'Drawing', modifiedAt: '2026-12-17T12:00:00.000Z' }])));
    const subject = new DocumentLinks(host());
    // The source as the page read it: a drawing that no longer has the linked shape 100.
    const records = { schema: 4, document: { $t: 'CadDocument' }, records: new Map() };
    vi.spyOn(subject as unknown as { readSource: (key: string) => Promise<unknown> }, 'readSource').mockResolvedValue({ records, document: new CadDocument() });
    await subject.update('drawings/board', true);
    subject.stop();
    expect(modified).toEqual([
      { kind: 'pcb', board: 5, op: { op: 'outlineUpdate', sourceId: 'drawings/board', modified: '2026-12-17T12:00:00.000Z', shapes: [{ handle: '100', shape: null }] } },
      { kind: 'link', op: { op: 'update', sourceId: 'drawings/board', modified: '2026-12-17T12:00:00.000Z', later: true, boards: [], records } },
    ]);
  });

  it('says whether the source or this drawing was changed last, which decides where a tied cut-out goes', async () => {
    links = [facts()];
    const rows = (own: string) => [
      { key: 'board', name: 'Board', kind: 'PcbDesign', modifiedAt: '2026-12-17T12:00:00.000Z' },
      { key: 'enclosure', name: 'Enclosure', kind: 'Drawing', modifiedAt: own },
    ];
    const subject = new DocumentLinks(host());
    vi.spyOn(subject as unknown as { readSource: (key: string) => Promise<unknown> }, 'readSource').mockResolvedValue({ records: {}, document: new CadDocument() });
    vi.stubGlobal('fetch', vi.fn(list(rows('2026-12-17T11:00:00.000Z'))));
    await subject.update('drawings/board', true);
    vi.stubGlobal('fetch', vi.fn(list(rows('2026-12-17T13:00:00.000Z'))));
    await subject.update('drawings/board', true);
    subject.stop();
    expect(modified).toMatchObject([{ op: { op: 'update', later: true } }, { op: { op: 'update', later: false } }]);
  });

  it('shows a design’s board once, and only where the user may edit', async () => {
    vi.stubGlobal('fetch', vi.fn(list([{ key: 'board', name: 'Board', kind: 'PcbDesign', modifiedAt: '2026-12-17T12:00:00.000Z' }])));
    const records = { schema: 4 };
    const opens = (editing: boolean): DocumentLinks => {
      const subject = new DocumentLinks(host(editing));
      vi.spyOn(subject as unknown as { readSource: (key: string) => Promise<unknown> }, 'readSource').mockResolvedValue({ records, document: new CadDocument() });
      return subject;
    };
    const reader = opens(false);
    expect(await reader.showBoards('board', [])).toBe(false);
    reader.stop();

    const subject = opens(true);
    expect(await subject.showBoards('board', [])).toBe(true);
    expect(modified).toMatchObject([{ kind: 'link', op: { op: 'attach', source: { id: 'drawings/board', name: 'Board' }, records } }]);
    // It is there now, also after the user looked at it and went back.
    links = [facts()];
    expect(await subject.showBoards('board', [])).toBe(false);
    expect(modified).toHaveLength(1);
    subject.stop();
  });

  it('shows the boards that belong together, and lets the user choose others for a reference', async () => {
    vi.stubGlobal('fetch', vi.fn(list([{ key: 'board', name: 'Board', kind: 'PcbDesign', modifiedAt: '2026-12-17T12:00:00.000Z' }])));
    const subject = new DocumentLinks(host());
    vi.spyOn(subject as unknown as { readSource: (key: string) => Promise<unknown> }, 'readSource').mockResolvedValue({ records: {}, document: boardsDesign() });
    const shown = () => (modified.at(-1) as { op: { boards: unknown } }).op.boards;
    // Asked for none: the first implementation's.
    await subject.showBoards('board', []);
    expect(shown()).toEqual([
      { id: 3, name: 'Implementation 1: Board 1' },
      { id: 5, name: 'Implementation 1: Display' },
    ]);
    await subject.showBoards('board', [8]);
    expect(shown()).toEqual([{ id: 8, name: 'Prototype: app.pcbLayoutTab' }]);

    // XREF: all of them to choose from, with the first implementation's checked.
    subject.pickReferenceSource();
    await vi.waitFor(() => expect(subject.picker()?.rows).not.toBeNull());
    await subject.chosen(subject.picker()!.rows![0]);
    expect(subject.picker()!.parts).toMatchObject({ of: 'boards', checked: ['3', '5'] });
    expect(subject.picker()!.parts!.list.map(({ key }) => key)).toEqual(['3', '5', '8']);
    subject.partsChosen(['5']);
    subject.stop();
    expect(answered).toMatchObject([{ preset: 'board', boards: [{ id: 5, name: 'Implementation 1: Display' }] }]);
  });

  it('names the edge of one of the open design’s boards as the page does', async () => {
    links = [facts({ kind: 'boardOutline', board: 5, boardName: '', block: null })];
    vi.stubGlobal('fetch', vi.fn(list([{ key: 'board', name: 'Case', kind: 'Drawing', modifiedAt: '2026-12-17T10:00:00.000Z' }])));
    const subject = new DocumentLinks(host());
    await subject.refresh();
    subject.stop();
    expect(subject.rows().map(linkTitle)).toEqual(['Board → Board 5']);
  });

  it('opens the drawing picked for an enclosure, and answers no command', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        list([
          { key: 'box', name: 'Box', kind: 'Drawing', modifiedAt: '2026-12-17T12:00:00.000Z' },
          { key: 'board', name: 'Board', kind: 'PcbDesign', modifiedAt: '2026-12-17T12:00:00.000Z' },
        ]),
      ),
    );
    const subject = new DocumentLinks(host());
    subject.pickEnclosure();
    await vi.waitFor(() => expect(subject.picker()?.rows).not.toBeNull());
    // An enclosure is a drawing, never a design.
    expect(subject.picker()!.rows!.map((row) => row.name)).toEqual(['Box']);
    await subject.chosen(subject.picker()!.rows![0]);
    expect(opened).toEqual(['box']);
    subject.pickEnclosure();
    subject.dismissed();
    subject.stop();
    expect(answered).toEqual([]);
  });

  it('takes no update when the copy is as late as the source', async () => {
    links = [facts({ modified: '2026-12-17T12:00:00.000Z' })];
    vi.stubGlobal('fetch', vi.fn(list([{ key: 'board', name: 'Board', kind: 'PcbDesign', modifiedAt: '2026-12-17T12:00:00.000Z' }])));
    const subject = new DocumentLinks(host());
    await subject.update('drawings/board', true);
    subject.stop();
    expect(modified).toEqual([]);
  });

  it('changes nothing without the lease', async () => {
    links = [facts()];
    const subject = new DocumentLinks(host(false));
    subject.setFrozen(linkRow(facts(), new Map()), true);
    subject.detach(linkRow(facts(), new Map()));
    await subject.update('drawings/board', false);
    subject.stop();
    expect(modified).toEqual([]);
  });

  it('freezes and detaches a reference through the link changes, and the board’s edge through the design’s', () => {
    const subject = new DocumentLinks(host());
    vi.stubGlobal('fetch', vi.fn(list([])));
    subject.setFrozen(linkRow(facts(), new Map()), true);
    subject.detach(linkRow(facts({ kind: 'boardOutline', board: 5, block: null }), new Map()));
    subject.stop();
    expect(modified).toEqual([
      { kind: 'link', op: { op: 'freeze', block: '1F', frozen: true } },
      { kind: 'pcb', board: 5, op: { op: 'outlineDetach', sourceId: 'drawings/board' } },
    ]);
  });

  it('keeps the rows, and closes the picker with null, when the user’s documents cannot be listed', async () => {
    links = [facts()];
    vi.stubGlobal('fetch', vi.fn(list([{ key: 'board', name: 'Board', kind: 'PcbDesign', modifiedAt: '2026-12-17T12:00:00.000Z' }])));
    const said: string[] = [];
    const subject = new DocumentLinks({ ...host(), say: (key) => said.push(key) });
    await subject.refresh();
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('offline'))));
    // A refresh, an update and an edit's re-read that fail leave the rows as they were, and none rejects.
    await subject.refresh();
    await subject.update('drawings/board', false);
    await subject.afterEdit();
    expect(subject.rows().map(linkState)).toEqual(['waiting']);
    subject.pickReferenceSource();
    await vi.waitFor(() => expect(answered).toEqual([null]));
    expect(subject.picker()).toBeNull();
    expect(said).toEqual(['linkSourcesUnreadable']);
    subject.stop();
    expect(modified).toEqual([]);
  });

  it('answers the command’s form with null when the picker is dismissed', () => {
    const subject = new DocumentLinks(host());
    vi.stubGlobal('fetch', vi.fn(list([])));
    subject.pickReferenceSource();
    subject.dismissed();
    subject.stop();
    expect(answered).toEqual([null]);
  });
});
