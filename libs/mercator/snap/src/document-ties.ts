import { Insert, XYZ, type BlockRecord, type CadDocument, type DocumentLink, type Entity } from '@mintplayer/mercator-cad';
import type { Vec2 } from '@mintplayer/mercator-core';
import { unitsPerMetreOfDocument } from './drawing-units';
import { insertSimilarity } from './kernel-edits';

// A cut-out in an enclosure tied to a connector of the board, and how each follows the other (docs/mercator_command_ui_PRD.md D57, S8).
// The two are in different drawings, and each drawing only changes itself: the enclosure's takes the connector's move when it copies the
// board again (`settleTie`), the design takes the cut-out's when it reads the enclosure (`tiedMoves`). The tie is kept in the enclosure.
// It says where the connector was and where the shape lay when the two last agreed, so each side can tell who moved since, and by how much.

/** A shape's box: left, bottom, right, top. */
export type TieBox = readonly [number, number, number, number];

/** Where a tie's two sides were when they last agreed. The box is null for a tie made before it was kept. */
export interface TieState {
  /** The connector, in the reference's block. */
  readonly anchor: Vec2;
  /** The shape, in the drawing. */
  readonly box: TieBox | null;
}

export interface TieSettled {
  /** What moves the shape over its connector; null when it stays. */
  readonly move: Vec2 | null;
  readonly tie: TieState;
}

/** What is a rounding, not a move: in the drawing's units. */
export const TIE_MOVED = 1e-6;

const still = ([x, y]: Vec2): boolean => Math.hypot(x, y) <= TIE_MOVED;
const shifted = ([x0, y0, x1, y1]: TieBox, [dx, dy]: Vec2): TieBox => [x0 + dx, y0 + dy, x1 + dx, y1 + dy];

/** How far a shape was moved since its tie; null when it is of another size now, which is a change of the shape and no move. */
export function shiftOf(before: TieBox, now: TieBox): Vec2 | null {
  const shift: Vec2 = [now[0] - before[0], now[1] - before[1]];
  return Math.abs(now[2] - before[2] - shift[0]) <= TIE_MOVED && Math.abs(now[3] - before[3] - shift[1]) <= TIE_MOVED ? shift : null;
}

/**
 * The enclosure's side: the board was copied again, and its connector is at `anchor` now. The shape goes where the connector went. When
 * the shape had gone there already, because the connector followed it, the two agree and nothing moves. When both moved and not alike,
 * the later one counts: `sourceLater` says the board was changed after this drawing. Null when there is nothing to store.
 *
 * `linear` is what the reference's insert does to a direction, its first four numbers.
 */
export function settleTie(tie: TieState, anchor: Vec2, box: TieBox, linear: readonly [number, number, number, number], sourceLater: boolean): TieSettled | null {
  const [bx, by] = [anchor[0] - tie.anchor[0], anchor[1] - tie.anchor[1]];
  const moved: Vec2 = [linear[0] * bx + linear[2] * by, linear[1] * bx + linear[3] * by];
  if (still(moved)) return tie.box === null ? { move: null, tie: { anchor, box } } : null;
  const own: Vec2 = tie.box === null ? [0, 0] : (shiftOf(tie.box, box) ?? [0, 0]);
  const left: Vec2 = [moved[0] - own[0], moved[1] - own[1]];
  if (still(left)) return { move: null, tie: { anchor, box } };
  // The shape was moved last: it stays, and what is left of its move is the connector's to follow.
  if (!still(own) && !sourceLater) return { move: null, tie: { anchor, box: shifted(tie.box!, moved) } };
  return { move: left, tie: { anchor, box: shifted(box, left) } };
}

/** A connector with a tied shape, in the board's units: where it stood when the two last agreed, and where the shape puts it now, which is often the same place. */
export interface TiedPlace {
  readonly designator: string;
  readonly from: Vec2;
  readonly to: Vec2;
}

/** A board of a design: the references that show it (docs/mercator_multi_board_PRD.md D21). `first`: the design's first, which a copy that names none shows. */
export interface ShownBoard {
  readonly id: number;
  readonly first: boolean;
}

/** Whether a reference of a design shows that board. */
export const showsBoard = (link: Pick<DocumentLink, 'board'>, { id, first }: ShownBoard): boolean => link.board === id || (link.board === 0 && first);

/**
 * The references of a document in another that model space shows, where the shapes are, with their inserts: several when the same thing stands there more than
 * once (docs/mercator_multi_board_PRD.md D33). Of a design, those of `board`.
 */
export function shownReferences(drawing: CadDocument, sourceId: string, board?: ShownBoard): { readonly block: BlockRecord; readonly inserts: readonly [Insert, ...Insert[]] }[] {
  const inserts = (drawing.modelSpace()?.entities ?? []).filter((entity): entity is Insert => entity instanceof Insert);
  return drawing.blockRecords
    .entries()
    .filter(({ link }) => link?.sourceId === sourceId && (board === undefined || showsBoard(link, board)))
    .flatMap((block) => {
      const [first, ...others] = inserts.filter((candidate) => candidate.block === block);
      return first === undefined ? [] : [{ block, inserts: [first, ...others] }];
    });
}

/** What an insert does to its block's coordinates. */
export const referencePlacement = (block: BlockRecord, insert: Insert) => insertSimilarity(insert, block.begin?.basePoint ?? new XYZ(0, 0, 0));

/**
 * The design's side: the board's connectors with a tied shape in the enclosure's drawing, and where each belongs now. A shape of another
 * size, one that is gone and a frozen reference ask for nothing. `boundsOf` is the box of an entity as it is drawn.
 */
export function tiedPlaces(enclosure: CadDocument, designId: string, board: ShownBoard, boardUnitsPerMetre: number, boundsOf: (entity: Entity) => TieBox | null): TiedPlace[] {
  const scale = boardUnitsPerMetre / unitsPerMetreOfDocument(enclosure);
  const shapes = new Map((enclosure.modelSpace()?.entities ?? []).map((entity) => [entity.handle.toString(16).toUpperCase(), entity]));
  return shownReferences(enclosure, designId, board).flatMap(({ block, inserts: [insert] }) => {
    const link = block.link!;
    if (link.frozen) return [];
    const [a, b, c, d] = referencePlacement(block, insert);
    const determinant = a * d - b * c;
    return link.ties.flatMap((tie): TiedPlace[] => {
      const shape = shapes.get(tie.shape);
      const box = shape === undefined || !tie.boxed ? null : boundsOf(shape);
      const shift = box === null ? null : shiftOf([tie.left, tie.bottom, tie.right, tie.top], box);
      if (shift === null || determinant === 0) return [];
      const [x, y] = [(d * shift[0] - c * shift[1]) / determinant, (a * shift[1] - b * shift[0]) / determinant];
      return [{ designator: tie.anchor, from: [tie.x * scale, tie.y * scale], to: [(tie.x + x) * scale, (tie.y + y) * scale] }];
    });
  });
}

const samePlace = (a: Vec2, b: Vec2): boolean => Math.hypot(a[0] - b[0], a[1] - b[1]) <= TIE_MOVED;

/**
 * Which connectors the design moves now, as it reads the enclosure again and again. A connector goes where its shape puts it while it
 * stands where the two last agreed, or where this put it for an earlier move of the same shape that the enclosure has not answered yet.
 * One the user moved since is not taken back: the enclosure follows that one.
 */
export class TieFollower {
  /** Where this put a connector, until the enclosure's tie says so too. */
  private readonly followed = new Map<string, Vec2>();

  take(places: readonly TiedPlace[], placeOf: (designator: string) => Vec2 | null): TiedPlace[] {
    return places.flatMap((place): TiedPlace[] => {
      const { designator, from, to } = place;
      const at = placeOf(designator);
      const put = this.followed.get(designator);
      const waits = at !== null && put !== undefined && samePlace(at, put);
      if (!waits || samePlace(from, put)) this.followed.delete(designator);
      if (at === null || samePlace(at, to) || !(waits || samePlace(at, from))) return [];
      this.followed.set(designator, to);
      return [{ designator, from: at, to }];
    });
  }
}
