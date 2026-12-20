import { DocumentTie, Insert, referenceKey, replaceCommand, transformEntity, translation, XYZ, type BlockRecord, type CadDocument, type Command, type DocumentLink, type Entity } from '@mintplayer/mercator-cad';
import { DrawContext, entityBounds } from '@mintplayer/mercator-render';
import { insertSimilarity, settleTie, shiftOf, TIE_MOVED, type SelectedEntity, type TieBox } from '@mintplayer/mercator-snap';
import type { LinkConflict } from '../annotate/annotation.protocol';
import { textOptions } from '../fonts/drawing-fonts';
import { placedCopies } from '../styles/placed-copies';
import { emptyCommand, type StylesHost } from '../styles/styles-host';
import { locate } from './annotations/apply-annotate';
import { copiesOf } from './pcb-board-edits';

// The shapes a drawing has tied to the connectors of a board it shows (docs/mercator_command_ui_PRD.md D57): what a new copy of the board does
// to them, and which connectors have not followed their shape yet. The rules are the snap library's (`document-ties.ts`).

const documentOf = (host: StylesHost): CadDocument => host.view.builder.entities([]).document;
const hex = (handle: number): string => handle.toString(16).toUpperCase();

/** The box of an entity as it is drawn, its texts in the fonts they are drawn in. */
export const drawnBox = (document: CadDocument): ((entity: Entity) => TieBox | null) => {
  const context = new DrawContext(document, textOptions());
  return (entity) => entityBounds(entity, context);
};

/** A tied shape as it is now; null when it is gone, or draws nothing. */
async function tiedShape(host: StylesHost, handle: string): Promise<{ place: SelectedEntity; box: TieBox } | null> {
  const [place] = await locate(host, handle);
  const [found] = place === undefined ? [] : await host.readShapes([place], false);
  const box = found === undefined ? null : drawnBox(documentOf(host))(found.entity);
  return box === null ? null : { place, box };
}

/** The tie of a shape to an anchor of a reference (TIE), with the box the shape has now. */
export async function newTie(host: StylesHost, shape: string, anchor: { readonly name: string; readonly x: number; readonly y: number }): Promise<DocumentTie> {
  const found = await tiedShape(host, shape);
  return boxed(Object.assign(new DocumentTie(), { shape, anchor: anchor.name, x: anchor.x, y: anchor.y }), found?.box ?? null);
}

const boxed = (tie: DocumentTie, box: TieBox | null): DocumentTie =>
  box === null ? tie : Object.assign(tie, { boxed: true, left: box[0], bottom: box[1], right: box[2], top: box[3] });

/** The inserts of these blocks, by their handles (hex). */
export async function shownInserts(host: StylesHost, blocks: readonly string[]): Promise<Insert[]> {
  if (blocks.length === 0) return [];
  const wanted = new Set(blocks);
  const copies = await placedCopies(host, blocks.map((handle) => `"${handle}"`), (record) => record.$t === 'Insert' && wanted.has(referenceKey(record['block']) ?? ''));
  return copies.flatMap(({ entity }) => (entity instanceof Insert ? [entity] : []));
}

/** The insert that shows a reference: the one in model space, where the tied shapes are, else any. */
async function shownInsert(host: StylesHost, block: BlockRecord): Promise<Insert | null> {
  const inserts = await shownInserts(host, [hex(block.handle)]);
  const model = documentOf(host).modelSpace()?.handle;
  return inserts.find((insert) => insert.owner?.handle === model) ?? inserts[0] ?? null;
}

/**
 * The ties of `link`, whose anchors are the new copy's, brought up to date: each shape moved over its connector, as one command, and the ties
 * changed in place for the caller to store. A tie whose shape is gone goes with it; one whose connector is gone stays, as a conflict.
 * `sourceLater`: the board was changed after this drawing (S8).
 */
export async function settleTies(host: StylesHost, name: string, block: BlockRecord, link: DocumentLink, sourceLater: boolean): Promise<{ command: Command; moved: string[] }> {
  if (link.ties.length === 0) return { command: emptyCommand(name), moved: [] };
  const insert = await shownInsert(host, block);
  if (insert === null) return { command: emptyCommand(name), moved: [] };
  const [a, b, c, d] = insertSimilarity(insert, new XYZ(0, 0, 0));
  const anchors = new Map(link.anchors.map((anchor) => [anchor.name, anchor]));
  const ties: DocumentTie[] = [];
  const moves: { place: SelectedEntity; by: readonly [number, number]; anchor: string }[] = [];
  for (const tie of link.ties) {
    const anchor = anchors.get(tie.anchor);
    if (anchor === undefined) {
      ties.push(tie);
      continue;
    }
    const shape = await tiedShape(host, tie.shape);
    if (shape === null) continue;
    const before = { anchor: [tie.x, tie.y] as const, box: tie.boxed ? ([tie.left, tie.bottom, tie.right, tie.top] as const) : null };
    const settled = settleTie(before, [anchor.x, anchor.y], shape.box, [a, b, c, d], sourceLater);
    if (settled !== null) {
      boxed(Object.assign(tie, { x: settled.tie.anchor[0], y: settled.tie.anchor[1] }), settled.tie.box);
      if (settled.move !== null) moves.push({ place: shape.place, by: settled.move, anchor: tie.anchor });
    }
    ties.push(tie);
  }
  link.ties = ties;
  if (moves.length === 0) return { command: emptyCommand(name), moved: [] };
  const copies = await copiesOf(host, moves.map(({ place }) => place));
  const byHandle = new Map(copies.map((copy) => [copy.records[0][0], copy]));
  for (const { place, by } of moves) {
    const copy = byHandle.get(place.handle);
    if (copy !== undefined) transformEntity(copy.entity, translation(by[0], by[1]));
  }
  return { command: replaceCommand(name, copies), moved: [...new Set(moves.map(({ anchor }) => anchor))] };
}

/** The ties of a reference whose shape was moved, and whose connector has not followed: the board's design takes it when it is open next. */
export async function waitingTies(host: StylesHost, link: DocumentLink): Promise<LinkConflict[]> {
  const waiting: LinkConflict[] = [];
  for (const tie of link.ties) {
    const box = tie.boxed ? ((await tiedShape(host, tie.shape))?.box ?? null) : null;
    const shift = box === null ? null : shiftOf([tie.left, tie.bottom, tie.right, tie.top], box);
    const moved = shift === null ? 0 : Math.hypot(shift[0], shift[1]);
    if (moved > TIE_MOVED) waiting.push({ kind: 'tieWaits', anchor: tie.anchor, shape: tie.shape, moved });
  }
  return waiting;
}
