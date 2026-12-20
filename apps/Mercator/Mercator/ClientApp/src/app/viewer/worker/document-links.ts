import type { CadDocument, DocumentLink } from '@mintplayer/mercator-cad';
import { BOARD_REFERENCE_PRESET, isPcbDesign } from '@mintplayer/mercator-snap';
import type { LinkConflict, LinkFacts, StatedLink } from '../annotate/annotation.protocol';

// The links a drawing holds (docs/mercator_pcb_PRD.md §5.8, D22), read from the document as it is: the board's edge copied from a
// drawing (a board's `links`, J6) and the references it shows (blocks with a `link`, J5). The Links window lists them, and each
// save states them to the server (J2), which reads no content (D32).

/** The time a link has whose copy was never taken. */
export const NEVER_COPIED = 0;

const hex = (handle: number): string => handle.toString(16).toUpperCase();

/** How far an anchor may move before a tie to it is a conflict: a rounding, not a move. */
const MOVED = 1e-6;

/** The edge links of a design's boards: each drawing, and the linked shapes it no longer has. */
function outlineFacts(document: CadDocument): LinkFacts[] {
  const design = isPcbDesign(document) ? document.header.pcb : null;
  return (design?.boards ?? []).flatMap((board) => board.links.map((link) => ({ board, link }))).map(({ board, link }) => ({
    kind: 'boardOutline',
    board: board.id,
    boardName: board.name,
    sourceId: link.sourceId,
    sourceName: link.sourceName,
    modified: link.modified,
    frozen: link.frozen,
    block: null,
    handles: link.shapes.map((shape) => shape.source),
    conflicts: link.shapes.filter((shape) => shape.gone).map((shape) => ({ kind: 'shapeGone', role: shape.role, copy: shape.copy })),
  }));
}

/** The ties of a reference whose anchor moved since the tie (J7), or is gone from the copy. An update moves their shapes along (command UI PRD D57). */
export function tieConflicts(link: DocumentLink): LinkConflict[] {
  const anchors = new Map(link.anchors.map((anchor) => [anchor.name, anchor]));
  return link.ties.flatMap((tie): LinkConflict[] => {
    const anchor = anchors.get(tie.anchor);
    const moved = anchor === undefined ? null : Math.hypot(anchor.x - tie.x, anchor.y - tie.y);
    return moved !== null && moved <= MOVED ? [] : [{ kind: 'tieOff', anchor: tie.anchor, shape: tie.shape, moved }];
  });
}

/** The references the drawing shows (J5): one per block that copies another document. */
function referenceFacts(document: CadDocument): LinkFacts[] {
  return document.blockRecords
    .entries()
    .filter((block) => block.link !== null)
    .map((block) => {
      const link = block.link!;
      return {
        kind: 'reference',
        board: link.preset === BOARD_REFERENCE_PRESET ? link.board : null,
        boardName: link.boardName,
        sourceId: link.sourceId,
        sourceName: link.sourceName,
        modified: link.sourceModified,
        frozen: link.frozen,
        block: hex(block.handle),
        handles: [],
        conflicts: [...(link.gone ? [{ kind: 'boardGone' } as const] : []), ...tieConflicts(link)],
      };
    });
}

/**
 * The design whose boards a drawing was made for and does not show yet (multi-board PRD D29): a project's enclosure is made with its link stated, as a copy
 * that was never taken. Its first save says what it really holds. Null for any other drawing.
 */
export function boardsWaiting(links: readonly StatedLink[]): { readonly design: string; readonly boards: readonly number[] } | null {
  const [first, ...others] = links.filter((link) => link.kind === 'reference' && Date.parse(link.sourceModified) === NEVER_COPIED);
  if (first === undefined) return null;
  const boards = [first, ...others.filter(({ sourceId }) => sourceId === first.sourceId)].flatMap(({ board }) => board ?? []);
  return { design: first.sourceId.slice(first.sourceId.lastIndexOf('/') + 1), boards };
}

/** Every link of the drawing, the boards' edges first. */
export function linkFacts(document: CadDocument): LinkFacts[] {
  return [...outlineFacts(document), ...referenceFacts(document)];
}

/**
 * The links as a save states them (J2): what each copies from, when that was, frozen or not, how many conflicts it has, and the board it is about.
 * Two references of one board, or of one drawing, are one link to the server: the earliest time, frozen only when both are, their conflicts together.
 */
export function statedLinks(document: CadDocument): StatedLink[] {
  const stated = new Map<string, StatedLink>();
  for (const link of linkFacts(document)) {
    const key = `${link.kind}|${link.sourceId}|${link.board ?? ''}`;
    const known = stated.get(key);
    stated.set(
      key,
      known === undefined
        ? { sourceId: link.sourceId, kind: link.kind, sourceModified: link.modified, frozen: link.frozen, conflicts: link.conflicts.length, ...(link.board === null ? {} : { board: link.board }) }
        : {
            ...known,
            sourceModified: Date.parse(link.modified) < Date.parse(known.sourceModified) ? link.modified : known.sourceModified,
            frozen: known.frozen && link.frozen,
            conflicts: known.conflicts + link.conflicts.length,
          },
    );
  }
  return [...stated.values()];
}
