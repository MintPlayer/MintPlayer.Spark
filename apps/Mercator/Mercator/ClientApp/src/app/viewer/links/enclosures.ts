import { computed, signal } from '@angular/core';
import { translation, type CadRecords } from '@mintplayer/mercator-cad';
import type { Tile } from '@mintplayer/mercator-render';
import { PartMove, TieFollower, type Modification, type TiedPlace } from '@mintplayer/mercator-snap';
import type { AnnotationHost } from '../annotate/annotation-host';
import type { EnclosureFacts } from '../annotate/annotation.protocol';
import type { NewsSource } from '../drawing-news';
import { linkIdOf, linkKeyOf, type LinkRow, type LinkSourceRow } from './document-links';
import { FollowedDrawings } from './followed-drawings';

// A design and its enclosure (docs/mercator_command_ui_PRD.md D55-D58): two drawings of the user's that belong together. In a design these are the
// drawings its board stands in: their lines are drawn behind the copper and round the board in 3D, and a connector goes where a cut-out
// tied to it was moved. In any other drawing it is the other way round: the designs whose board stands in it.

/** What the enclosures need of the viewer. */
export interface EnclosuresHost {
  readonly annotation: AnnotationHost;
  readonly live: NewsSource;
  modify(name: string, entities: readonly [], change: Modification): void;
  /** Whether this tab holds the edit lease; without it, nothing moves. */
  editing(): boolean;
  say(key: string, ...values: (string | number)[]): void;
  /** Another drawing of the user's, as it is stored now. */
  recordsOf(key: string): Promise<CadRecords>;
  drawingKey(): string;
  isDesign(): boolean;
}

type Rows = { readonly links: readonly LinkRow[]; readonly known: ReadonlyMap<string, LinkSourceRow> };

/** The drawings that are a design's enclosure: the one its edge comes from, then those that show its board, the last changed first. */
export function enclosuresOf(designKey: string, { links, known }: Rows): LinkSourceRow[] {
  const edges = links.filter((row) => row.kind === 'boardOutline' && !row.gone).flatMap((row) => known.get(linkKeyOf(row.sourceId)) ?? []);
  const showing = [...known.values()]
    .filter((row) => row.kind === 'Drawing' && row.links.some((link) => link.kind === 'reference' && linkKeyOf(link.sourceId) === designKey))
    .sort((a, b) => (b.modifiedAt ?? '').localeCompare(a.modifiedAt ?? ''));
  return [...new Set([...edges, ...showing])];
}

/** The designs a drawing is the enclosure of: those whose board it shows, then those that take their edge from it. */
export function designsOf(drawingKey: string, { links, known }: Rows): LinkSourceRow[] {
  const shown = links.filter((row) => row.kind === 'reference' && !row.gone).flatMap((row) => known.get(linkKeyOf(row.sourceId)) ?? []);
  const edged = [...known.values()].filter((row) => row.links.some((link) => link.kind === 'boardOutline' && linkKeyOf(link.sourceId) === drawingKey));
  return [...new Set([...shown, ...edged])].filter((row) => row.kind === 'PcbDesign');
}

/** The other designs with a board in one of these enclosures: what stands beside a design's own boards in 3D (multi-board PRD D23). */
export function designsBeside(designKey: string, enclosures: readonly LinkSourceRow[], known: ReadonlyMap<string, LinkSourceRow>): LinkSourceRow[] {
  const ids = new Set(enclosures.map(({ id }) => id));
  const shown = new Set(enclosures.flatMap(({ links }) => links.filter((link) => link.kind === 'reference').map(({ sourceId }) => linkKeyOf(sourceId))));
  return [...known.values()].filter(
    (row) => row.kind === 'PcbDesign' && row.key !== designKey && (shown.has(row.key) || row.links.some((link) => link.kind === 'boardOutline' && ids.has(link.sourceId))),
  );
}

/** The places of one move each, together: connectors that go as far go at once, so the tracks between them stay as they are. */
function byShift(places: readonly TiedPlace[]): TiedPlace[][] {
  const groups = new Map<string, TiedPlace[]>();
  for (const place of places) {
    const key = [place.to[0] - place.from[0], place.to[1] - place.from[1]].map((value) => value.toFixed(6)).join();
    groups.set(key, [...(groups.get(key) ?? []), place]);
  }
  return [...groups.values()];
}

/** A design's views, as the tabs of its enclosure name them: `view` is what the address says (`?view=board`). It may say one board too (`openDesignView`). */
export const DESIGN_VIEWS = [
  { view: 'sheet', text: 'app.pcbSheetTab', title: 'app.pcbSheetTabTitle', icon: null },
  { view: 'board', text: 'app.pcbLayoutTab', title: 'app.pcbLayoutTabTitle', icon: 'tool-pcbBoardExport' },
  { view: '3d', text: 'app.pcb3dTab', title: 'app.viewer3dTabTitle', icon: 'tool-pcbBoard3d' },
] as const;

/** The renderer's tile set of an enclosure's lines. */
const tileSetOf = (key: string, board: number): string => `pcbEnclosure:${key}:${board}`;

/** Whether the enclosure's lines are drawn on the board, kept by the browser. */
const SHOWN_KEY = 'mercator.enclosureShown';

/** An enclosure's lines on one board, as a tile set of the renderer. */
export interface EnclosureLines {
  readonly key: string;
  readonly board: number;
  readonly tiles: readonly Tile[];
}

export class Enclosures {
  /** A design's enclosures. */
  readonly drawings = signal<readonly LinkSourceRow[]>([]);
  /** The designs this drawing is the enclosure of. */
  readonly designs = signal<readonly LinkSourceRow[]>([]);
  readonly shown = signal(storedShown());
  /** Each enclosure as the boards that stand in it see it. */
  private readonly facts = signal<ReadonlyMap<string, readonly EnclosureFacts[]>>(new Map());
  /** The lines on each board, as the renderer's tile sets: empty ones while the switch is off. */
  readonly tileSets = computed<readonly EnclosureLines[]>(() =>
    [...this.facts()].flatMap(([key, boards]) => boards.map(({ board, tiles }) => ({ key: tileSetOf(key, board), board, tiles: this.shown() ? tiles : [] }))),
  );

  /** How each enclosure was read last, by the boards that take their edge from it: again when those change, for that says where its lines are. */
  private readonly read = new Map<string, string>();
  private readonly followers = new Map<string, TieFollower>();
  /** The enclosures read without the edit lease: what their cut-outs moved is not followed yet. */
  private readonly unfollowed = new Set<string>();
  private readonly followed: FollowedDrawings;
  private reading: Promise<void> = Promise.resolve();
  private stopped = false;

  constructor(private readonly host: EnclosuresHost) {
    // Every save of an enclosure counts, also one of its ties alone.
    this.followed = new FollowedDrawings(host.live, (key) => void this.readAgain(key));
  }

  /** The links or the user's list changed: who belongs to whom, and an enclosure not read yet is read. */
  found(rows: Rows): void {
    if (this.stopped) return;
    const key = this.host.drawingKey();
    const drawings = this.host.isDesign() ? enclosuresOf(key, rows) : [];
    this.designs.set(this.host.isDesign() ? [] : designsOf(key, rows));
    this.drawings.set(drawings);
    const keys = new Set(drawings.map((row) => row.key));
    this.followed.follow(keys);
    for (const gone of [...this.read.keys()].filter((known) => !keys.has(known))) {
      this.read.delete(gone);
      this.facts.update((facts) => new Map([...facts].filter(([known]) => known !== gone)));
    }
    for (const known of keys) {
      const edges = rows.links.flatMap((row) => (row.kind === 'boardOutline' && linkKeyOf(row.sourceId) === known ? [row.board] : [])).join();
      if (this.read.get(known) === edges) continue;
      this.read.set(known, edges);
      void this.readAgain(known);
    }
  }

  /** The tab took the edit lease: what the cut-outs moved meanwhile is followed now. */
  leased(): void {
    for (const key of this.unfollowed) void this.readAgain(key);
  }

  /** The lines round a board as runs of x0, y0, x1, y1, for it in 3D, which has a switch of its own. */
  runsOf(board: number): readonly number[] {
    return [...this.facts().values()].flat().flatMap((facts) => (facts.board === board ? facts.runs : []));
  }

  setShown(shown: boolean): void {
    this.shown.set(shown);
    try {
      localStorage.setItem(SHOWN_KEY, shown ? '1' : '0');
    } catch {
      // A browser that keeps nothing: the next visit shows the lines.
    }
  }

  /** One enclosure at a time: the board as the last one left it is what the next one's connectors move on. */
  private readAgain(key: string): Promise<void> {
    this.reading = this.reading.then(() => this.readOne(key)).catch(() => undefined);
    return this.reading;
  }

  private async readOne(key: string): Promise<void> {
    if (this.stopped || !this.read.has(key)) return;
    const records = await this.host.recordsOf(key);
    const { facts } = await this.host.annotation.ask({ kind: 'enclosure', design: linkIdOf(this.host.drawingKey()), enclosure: linkIdOf(key), records });
    if (this.stopped || facts === null || !this.read.has(key)) return;
    this.facts.update((now) => new Map([...now, [key, facts]]));
    for (const board of facts) await this.follow(key, board);
  }

  /** The connectors whose cut-outs were moved go along, with their tracks (D43, D57): one step of the design's own undo. */
  private async follow(key: string, { board: id, ties }: EnclosureFacts): Promise<void> {
    if (!this.host.editing()) {
      this.unfollowed.add(key);
      return;
    }
    this.unfollowed.delete(key);
    const followed = `${key}:${id}`;
    let follower = this.followers.get(followed);
    if (follower === undefined) this.followers.set(followed, (follower = new TieFollower()));
    const parts = new Map(ties.map(({ place, part }) => [place.designator, part]));
    const moves = follower.take(
      ties.map(({ place }) => place),
      (designator) => parts.get(designator)?.at ?? null,
    );
    for (const group of byShift(moves)) {
      const { board } = await this.host.annotation.ask({ kind: 'pcbRouteBoard' }, id);
      if (board === null) return;
      const handles = group.flatMap(({ designator }) => parts.get(designator)?.handle ?? []);
      const [{ from, to }] = group;
      const matrix = translation(to[0] - from[0], to[1] - from[1]);
      const { tracks, lost } = new PartMove(board, new Set(handles)).at(matrix);
      this.host.modify('pcbFollowEnclosure', [], { kind: 'pcb', board: id, op: { op: 'moveParts', parts: handles, matrix, tracks: tracks.map(({ handle, points }) => ({ handle, points })), lost } });
      this.host.say('pcbFollowedEnclosure', group.map(({ designator }) => designator).join(', '));
      if (lost.length > 0) this.host.say('pcbMoveUnrouted', lost.length);
    }
  }

  /** The page closed. */
  stop(): void {
    this.stopped = true;
    this.followed.stop();
  }
}

function storedShown(): boolean {
  try {
    return localStorage.getItem(SHOWN_KEY) !== '0';
  } catch {
    return true;
  }
}
