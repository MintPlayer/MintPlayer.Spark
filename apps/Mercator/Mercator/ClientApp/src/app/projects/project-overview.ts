import { boardName, implementationName } from '../viewer/pcb/board-names';
import type { StatedBoard, StatedConnection, StatedDesign } from '../viewer/annotate/annotation.protocol';
import type { OverviewLine } from './overview-lines';
import type { LinkState, ProjectLink, ProjectMember, ProjectOverview } from './project-page';

// What belongs to what in a project (docs/mercator_multi_board_PRD.md D26, §8.3): a design's schematic, its boards, and the enclosures these stand in, with
// a line for each link. Every line is said in words as well, on the card it ends at.

/** A link in words on the card of one of its two documents. */
export interface LinkChip {
  readonly link: ProjectLink;
  /** The other document, with the board the link is about. */
  readonly text: string;
  /** The other document's key, to open it; null when it is gone. */
  readonly open: string | null;
  /** Whether a line says it too. */
  readonly drawn: boolean;
}

/** What joins a board to others. */
export interface Joint {
  readonly cable: boolean;
  readonly others: string;
  readonly pins: number;
  readonly signals: number;
}

export interface BoardCard {
  readonly anchor: string;
  /** The editor's view of it: `?view=`. */
  readonly view: string;
  readonly name: string;
  /** Null for a design that no editor has stated yet. */
  readonly facts: StatedBoard | null;
  readonly joints: readonly Joint[];
}

export interface ImplementationFrame {
  readonly anchor: string;
  /** Null when the design is built in one way only. */
  readonly name: string | null;
  readonly boards: readonly BoardCard[];
}

export interface DocumentCard {
  readonly anchor: string;
  readonly member: ProjectMember;
  readonly chips: readonly LinkChip[];
}

/** A design with the enclosures its boards stand in. One that several designs stand in is with the first of them. */
export interface DesignRow {
  readonly schematic: DocumentCard;
  readonly implementations: readonly ImplementationFrame[];
  readonly enclosures: readonly DocumentCard[];
}

export interface ProjectMap {
  readonly rows: readonly DesignRow[];
  readonly lines: readonly OverviewLine[];
  /** The documents that are in no row, each with its links in words. */
  readonly others: readonly DocumentCard[];
}

/** A design's ways of building it, with the boards of each. */
export interface DesignBuild {
  readonly design: ProjectMember;
  /** Null for a design that no editor has stated yet. */
  readonly implementation: number | null;
  readonly name: string;
  readonly boards: readonly number[];
}

type Text = (key: string) => string;

const NOTHING: StatedDesign = { boards: [], connections: [] };
const byName = (a: ProjectMember, b: ProjectMember): number => (a.name ?? '').localeCompare(b.name ?? '');
const cardAnchor = (key: string): string => `document:${key}`;
const boardAnchor = (key: string, board: number | null): string => `board:${key}:${board ?? ''}`;
const frameAnchor = (key: string, implementation: number | null): string => `frame:${key}:${implementation ?? ''}`;

const designsOf = ({ members }: ProjectOverview): ProjectMember[] => members.filter((member) => member.kind === 'pcbDesign' && member.available).sort(byName);

interface StatedImplementation {
  readonly id: number;
  readonly name: string;
  readonly boards: readonly StatedBoard[];
}

/** The boards as they were stated, per implementation: in the order in which these came. */
function implementationsOf(boards: readonly StatedBoard[]): StatedImplementation[] {
  const found = new Map<number, StatedBoard[]>();
  for (const board of boards) found.set(board.implementation, [...(found.get(board.implementation) ?? []), board]);
  return [...found].map(([id, own]) => ({ id, name: own[0].implementationName, boards: own }));
}

/** Where a new board or a new enclosure can go: every design, and each of its implementations when there are several. */
export function buildsOf(overview: ProjectOverview, text: Text): DesignBuild[] {
  return designsOf(overview).flatMap((design): DesignBuild[] => {
    const name = design.name ?? '';
    const implementations = implementationsOf(design.design?.boards ?? []);
    if (implementations.length === 0) return [{ design, implementation: null, name, boards: [] }];
    return implementations.map((one, at) => ({
      design,
      implementation: one.id,
      name: implementations.length < 2 ? name : `${name}: ${implementationName(text, one.name, at)}`,
      boards: one.boards.map(({ id }) => id),
    }));
  });
}

/** Two links between the same documents are one line, in the state that asks most of the user. */
const URGENCY: readonly LinkState[] = ['upToDate', 'frozen', 'updatesWaiting', 'unavailable'];

export function projectMap(overview: ProjectOverview, text: Text): ProjectMap {
  const members = new Map(overview.members.map((member) => [member.key, member]));
  const designs = designsOf(overview);
  const isDesign = (key: string | null): key is string => key !== null && designs.some((design) => design.key === key);
  const isDrawing = (key: string | null): key is string => key !== null && members.get(key)?.kind === 'drawing' && members.get(key)!.available;

  /** A board's name, or null for one that the design no longer has. */
  const nameOf = (design: string, board: number | null): string | null => {
    const boards = members.get(design)?.design?.boards ?? [];
    const own = board === null ? boards[0] : boards.find(({ id }) => id === board);
    return own === undefined ? null : boardName(text, own, boards.filter(({ implementation }) => implementation === own.implementation));
  };
  /** Where the line of a link with a board begins: at the board, else at the frame of the first ones. */
  const anchorOf = (design: string, board: number | null): string => {
    const boards = members.get(design)?.design?.boards ?? [];
    if (boards.length === 0) return boardAnchor(design, null);
    const own = board === null ? boards[0] : boards.find(({ id }) => id === board);
    return own === undefined ? frameAnchor(design, boards[0].implementation) : boardAnchor(design, own.id);
  };

  const links = new Map<string, OverviewLine>();
  const draw = (from: string, to: string, state: LinkState): void => {
    const key = `${from}|${to}`;
    const known = links.get(key)?.state ?? state;
    links.set(key, { kind: 'link', from, to, state: URGENCY.indexOf(known) > URGENCY.indexOf(state) ? known : state });
  };

  const chips = new Map<string, LinkChip[]>();
  const say = (on: string, chip: LinkChip): void => void chips.set(on, [...(chips.get(on) ?? []), chip]);
  /** The designs each enclosure is of, by its key. */
  const holds = new Map<string, Set<string>>();

  for (const link of overview.links) {
    const { holderKey, sourceKey, board } = link;
    const shown = link.kind === 'reference' && isDrawing(holderKey) && isDesign(sourceKey);
    const edged = link.kind === 'boardOutline' && isDesign(holderKey) && isDrawing(sourceKey);
    if (shown || edged) {
      const [design, enclosure] = shown ? [sourceKey!, holderKey] : [holderKey, sourceKey!];
      const name = members.get(design)!.name ?? '';
      const several = (members.get(design)!.design?.boards.length ?? 0) > 1;
      const own = several ? nameOf(design, board) : null;
      draw(anchorOf(design, board), cardAnchor(enclosure), link.state);
      say(enclosure, { link, text: own === null ? name : `${name}: ${own}`, open: design, drawn: true });
      holds.set(enclosure, new Set([...(holds.get(enclosure) ?? []), design]));
      continue;
    }
    const other = link.sourceName ?? text('app.projectGone');
    const own = link.kind === 'reference' || !isDesign(holderKey) || (members.get(holderKey)!.design?.boards.length ?? 0) < 2 ? null : nameOf(holderKey, board);
    say(holderKey, { link, text: own === null ? other : `${own}: ${other}`, open: link.sourceName === null ? null : sourceKey, drawn: false });
  }

  const card = (member: ProjectMember): DocumentCard => ({ anchor: cardAnchor(member.key), member, chips: chips.get(member.key) ?? [] });
  const lines: OverviewLine[] = [];
  const placed = new Set<string>();
  const rows = designs.map((design): DesignRow => {
    const { key } = design;
    placed.add(key);
    const implementations = framesOf(design, text);
    lines.push(...implementations.map(({ anchor }): OverviewLine => ({ kind: 'schematic', from: cardAnchor(key), to: anchor, state: null })), ...jointLines(key, design.design ?? NOTHING));
    const enclosures = [...holds].filter(([enclosure, of]) => of.has(key) && !placed.has(enclosure)).map(([enclosure]) => members.get(enclosure)!);
    for (const enclosure of enclosures) placed.add(enclosure.key);
    return { schematic: card(design), implementations, enclosures: inBoardOrder(enclosures, implementations, [...links.values()]).map(card) };
  });
  return { rows, lines: [...lines, ...links.values()], others: overview.members.filter(({ key }) => !placed.has(key)).map(card) };
}

function framesOf({ key, design }: ProjectMember, text: Text): ImplementationFrame[] {
  const implementations = implementationsOf(design?.boards ?? []);
  // Not stated yet: what every new design is.
  if (implementations.length === 0) {
    return [{ anchor: frameAnchor(key, null), name: null, boards: [{ anchor: boardAnchor(key, null), view: 'board', name: text('app.pcbLayoutTab'), facts: null, joints: [] }] }];
  }
  return implementations.map((one, at) => ({
    anchor: frameAnchor(key, one.id),
    name: implementations.length < 2 ? null : implementationName(text, one.name, at),
    boards: one.boards.map((board) => ({
      anchor: boardAnchor(key, board.id),
      view: `board-${board.id}`,
      name: boardName(text, board, one.boards),
      facts: board,
      joints: (design?.connections ?? [])
        .filter(({ boards }) => boards.includes(board.id))
        .map(({ cable, pins, signals, boards }) => ({
          cable,
          pins,
          signals,
          others: one.boards.filter(({ id }) => id !== board.id && boards.includes(id)).map((other) => boardName(text, other, one.boards)).join(', '),
        }))
        .filter(({ others }) => others !== ''),
    })),
  }));
}

/** What joins boards, a line from each to the next: a connection that goes through three boards is two lines. */
function jointLines(key: string, { connections, boards }: StatedDesign): OverviewLine[] {
  return connections.flatMap(({ cable, boards: joined }: StatedConnection) => {
    const own = boards.filter(({ id }) => joined.includes(id)).map(({ id }) => boardAnchor(key, id));
    return own.slice(1).map((to, at): OverviewLine => ({ kind: cable ? 'cable' : 'plugged', from: own[at], to, state: null }));
  });
}

/** The enclosures beside the boards that stand in them, so that the lines cross as little as they can. */
function inBoardOrder(enclosures: readonly ProjectMember[], frames: readonly ImplementationFrame[], lines: readonly OverviewLine[]): ProjectMember[] {
  const order = new Map(frames.flatMap(({ anchor, boards }) => [anchor, ...boards.map((board) => board.anchor)]).map((anchor, at) => [anchor, at]));
  const place = ({ key }: ProjectMember): number => {
    const ends = lines.filter(({ to }) => to === cardAnchor(key)).flatMap(({ from }) => order.get(from) ?? []);
    return ends.reduce((sum, at) => sum + at, 0) / Math.max(1, ends.length);
  };
  return [...enclosures].sort((a, b) => place(a) - place(b) || byName(a, b));
}
