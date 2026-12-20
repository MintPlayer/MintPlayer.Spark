import type { CadRecords } from '@mintplayer/mercator-cad';
import { NEVER } from 'rxjs';
import type { RouteBoard } from '@mintplayer/mercator-snap';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnnotationHost } from '../annotate/annotation-host';
import type { EnclosureFacts, LinkFacts } from '../annotate/annotation.protocol';
import { linkRow, type LinkSourceRow } from './document-links';
import { designsBeside, designsOf, Enclosures, enclosuresOf, type EnclosuresHost } from './enclosures';

// docs/mercator_command_ui_PRD.md D55-D58: which drawings belong together, what a design shows of its enclosure, and a connector that
// goes where its cut-out was moved.

const row = (key: string, kind: string, modifiedAt: string, links: LinkSourceRow['links'] = []): LinkSourceRow => ({ id: `drawings/${key}`, key, name: key, kind, modifiedAt, links });
const known = (...rows: LinkSourceRow[]) => new Map(rows.map((one) => [one.key, one]));
const link = (over: Partial<LinkFacts>, rows: ReadonlyMap<string, LinkSourceRow>) =>
  linkRow({ kind: 'reference', board: 0, boardName: '', sourceId: 'drawings/design', sourceName: '', modified: '2026-12-18T10:00:00.000Z', frozen: false, block: '1F', handles: [], conflicts: [], ...over }, rows);
const shows = (key: string) => [{ sourceId: `drawings/${key}`, kind: 'reference' as const }];

describe('which drawings belong together', () => {
  const rows = known(
    row('design', 'PcbDesign', '2026-12-18T10:00:00.000Z'),
    row('old-box', 'Drawing', '2026-12-01T10:00:00.000Z', shows('design')),
    row('new-box', 'Drawing', '2026-12-17T10:00:00.000Z', shows('design')),
    row('plate', 'Drawing', '2026-11-01T10:00:00.000Z'),
    row('other', 'PcbDesign', '2026-12-18T10:00:00.000Z', shows('design')),
  );

  it('are the drawing a design has its edge from, and those that show its board, the last changed first', () => {
    const edge = link({ kind: 'boardOutline', sourceId: 'drawings/plate', block: null, handles: ['1'] }, rows);
    expect(enclosuresOf('design', { links: [edge], known: rows }).map(({ key }) => key)).toEqual(['plate', 'new-box', 'old-box']);
    expect(enclosuresOf('design', { links: [], known: rows }).map(({ key }) => key)).toEqual(['new-box', 'old-box']);
    expect(enclosuresOf('other', { links: [], known: rows })).toEqual([]);
  });

  it('are the designs a drawing shows or gives its edge to, and no other drawing it shows', () => {
    const edged = known(...rows.values(), row('edged', 'PcbDesign', '2026-12-18T10:00:00.000Z', [{ sourceId: 'drawings/new-box', kind: 'boardOutline' }]));
    const links = [link({}, edged), link({ sourceId: 'drawings/plate' }, edged), link({ sourceId: 'drawings/gone' }, edged)];
    expect(designsOf('new-box', { links, known: edged }).map(({ key }) => key)).toEqual(['design', 'edged']);
  });

  it('are the other designs in the same enclosures, for the board in 3D with everything round it (multi-board PRD D23)', () => {
    const shared = known(
      row('design', 'PcbDesign', '2026-12-18T10:00:00.000Z'),
      row('psu', 'PcbDesign', '2026-12-18T10:00:00.000Z'),
      row('edged', 'PcbDesign', '2026-12-18T10:00:00.000Z', [{ sourceId: 'drawings/case', kind: 'boardOutline' }]),
      row('elsewhere', 'PcbDesign', '2026-12-18T10:00:00.000Z'),
      row('plate', 'Drawing', '2026-12-18T10:00:00.000Z'),
      row('case', 'Drawing', '2026-12-18T10:00:00.000Z', [...shows('design'), ...shows('psu'), ...shows('plate')]),
    );
    expect(designsBeside('design', [shared.get('case')!], shared).map(({ key }) => key)).toEqual(['psu', 'edged']);
    expect(designsBeside('design', [], shared)).toEqual([]);
  });
});

describe('Enclosures', () => {
  let facts: EnclosureFacts[] | null;
  let asked: string[];
  let about: (number | null | undefined)[];
  let modified: { name: string; change: unknown }[];
  let said: string[];
  let editing: boolean;
  const board: RouteBoard = { copperCount: 2, layer: 1, tracks: [], vias: [], pads: [], nets: [], rules: { width: 0.25, clearance: 0.2, viaDiameter: 0.8, viaDrill: 0.4 } };
  const host = (): EnclosuresHost => ({
    annotation: {
      ask: async (query: { kind: string }, id?: number | null) => {
        asked.push(query.kind);
        about.push(id);
        return query.kind === 'enclosure' ? { kind: 'enclosure', facts } : { kind: 'pcbRouteBoard', board };
      },
    } as unknown as AnnotationHost,
    live: { watchChannel: () => NEVER },
    modify: (name, _entities, change) => modified.push({ name, change }),
    editing: () => editing,
    say: (key, ...values) => said.push([key, ...values].join(':')),
    recordsOf: async () => ({ schema: 4 }) as unknown as CadRecords,
    drawingKey: () => 'design',
    isDesign: () => true,
  });
  const rows = known(row('design', 'PcbDesign', '2026-12-18T10:00:00.000Z'), row('box', 'Drawing', '2026-12-18T10:00:00.000Z', shows('design')));
  const tied = (to: readonly [number, number], at: readonly [number, number] = [10, 10], id = 3): EnclosureFacts => ({
    board: id,
    tiles: [{} as never],
    runs: [0, 0, 60, 0],
    ties: [{ place: { designator: 'J1', from: [10, 10], to }, part: { handle: 'A1', at } }],
  });

  beforeEach(() => {
    facts = [tied([10, 10])];
    asked = [];
    about = [];
    modified = [];
    said = [];
    editing = true;
    localStorage.removeItem('mercator.enclosureShown');
  });
  it('reads an enclosure once, and shows its lines until the switch says not to', async () => {
    const subject = new Enclosures(host());
    subject.found({ links: [], known: rows });
    subject.found({ links: [], known: rows });
    await vi.waitFor(() => expect(subject.runsOf(3)).toEqual([0, 0, 60, 0]));
    expect(asked).toEqual(['enclosure']);
    expect(subject.drawings().map(({ key }) => key)).toEqual(['box']);
    expect(subject.tileSets()).toMatchObject([{ key: 'pcbEnclosure:box:3', board: 3, tiles: [{}] }]);
    subject.setShown(false);
    expect(subject.tileSets()).toEqual([{ key: 'pcbEnclosure:box:3', board: 3, tiles: [] }]);
    // The 3D window has a switch of its own.
    expect(subject.runsOf(3)).toHaveLength(4);
    expect(subject.runsOf(4)).toEqual([]);
    // The next design opens as this one was left.
    expect(new Enclosures(host()).shown()).toBe(false);
    subject.stop();
    expect(modified).toEqual([]);
  });

  it('lets an enclosure go that does not show the board any more', async () => {
    const subject = new Enclosures(host());
    subject.found({ links: [], known: rows });
    await vi.waitFor(() => expect(subject.tileSets()).toHaveLength(1));
    subject.found({ links: [], known: known(row('design', 'PcbDesign', ''), row('box', 'Drawing', '')) });
    expect(subject.drawings()).toEqual([]);
    expect(subject.tileSets()).toEqual([]);
    subject.stop();
  });

  it('moves a connector where its cut-out went, as one step, and says so', async () => {
    facts = [tied([14, 10])];
    const subject = new Enclosures(host());
    subject.found({ links: [], known: rows });
    await vi.waitFor(() => expect(modified).toHaveLength(1));
    subject.stop();
    expect(modified[0]).toMatchObject({ name: 'pcbFollowEnclosure', change: { kind: 'pcb', board: 3, op: { op: 'moveParts', parts: ['A1'], matrix: [1, 0, 0, 1, 4, 0], tracks: [], lost: [] } } });
    expect(about).toEqual([undefined, 3]);
    expect(said).toEqual(['pcbFollowedEnclosure:J1']);
  });

  it('moves the connectors of every board that stands in it, each on its own board', async () => {
    facts = [tied([14, 10], [10, 10], 3), tied([10, 12], [10, 10], 5)];
    const subject = new Enclosures(host());
    subject.found({ links: [], known: rows });
    await vi.waitFor(() => expect(modified).toHaveLength(2));
    expect(subject.tileSets().map(({ key }) => key)).toEqual(['pcbEnclosure:box:3', 'pcbEnclosure:box:5']);
    subject.stop();
    expect(modified).toMatchObject([
      { change: { board: 3, op: { matrix: [1, 0, 0, 1, 4, 0] } } },
      { change: { board: 5, op: { matrix: [1, 0, 0, 1, 0, 2] } } },
    ]);
  });

  it('moves nothing without the lease, and catches up once it has it', async () => {
    facts = [tied([14, 10])];
    editing = false;
    const subject = new Enclosures(host());
    subject.found({ links: [], known: rows });
    await vi.waitFor(() => expect(subject.runsOf(3)).toHaveLength(4));
    expect(modified).toEqual([]);
    editing = true;
    subject.leased();
    await vi.waitFor(() => expect(modified).toHaveLength(1));
    subject.stop();
  });
});
