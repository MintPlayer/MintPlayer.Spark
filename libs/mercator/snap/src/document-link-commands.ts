import type { CadRecords } from '@mintplayer/mercator-cad';
import type { Vec2 } from '@mintplayer/mercator-core';
import { isPoint, type CommandRun } from './command-session';
import type { LinkedBoard, LinkSource } from './document-link-ops';
import type { ModifyCommand } from './modify-commands';

// XREF and TIE (docs/mercator_pcb_PRD.md §5.8 J5, J7, D22): a reference to another document, and a shape tied to a point of one.

/** The form that answers XREF: the document chosen and what it shows, read by the page, as a {@link ReferenceChoice}. */
export const LINK_REFERENCE_DIALOG = 'linkReference';

/** The anchors TIE offers, which the page answers for the user from the drawing's references, as {@link LinkAnchorChoice}s. */
export const LINK_ANCHORS_DIALOG = 'linkAnchors';

/** What XREF shows: a drawing's layers, or a PCB design's preset, with the source's records as the page read them. */
export interface ReferenceChoice {
  readonly source: LinkSource;
  readonly layers: readonly string[];
  readonly preset: string;
  /** The boards shown of a design; none for a drawing. */
  readonly boards: readonly LinkedBoard[];
  readonly records: CadRecords;
}

/** A named point of a reference (a board's connector), where the drawing has it now. */
export interface LinkAnchorChoice {
  /** The reference's block (hex). */
  readonly block: string;
  readonly name: string;
  readonly at: Vec2;
}

/** XREF (J5): another document's content shown read-only at the drawing's origin, kept up to date. One step. */
export const xrefCommand: CommandRun = async (io) => {
  const choice = await io.dialog<ReferenceChoice>({ prompt: 'linkReference', dialog: LINK_REFERENCE_DIALOG });
  if (choice === null) return;
  io.modify('linkAttach', [], { kind: 'link', op: { op: 'attach', source: choice.source, layers: choice.layers, preset: choice.preset, boards: choice.boards, records: choice.records } });
};

/** The anchor nearest a point. */
export function nearestAnchor(anchors: readonly LinkAnchorChoice[], [x, y]: Vec2): LinkAnchorChoice | null {
  let best: { anchor: LinkAnchorChoice; distance: number } | null = null;
  for (const anchor of anchors) {
    const distance = Math.hypot(anchor.at[0] - x, anchor.at[1] - y);
    if (best === null || distance < best.distance) best = { anchor, distance };
  }
  return best?.anchor ?? null;
}

/**
 * TIE (J7): a shape of the drawing tied to a connector of a board reference: a panel's cut-out over its connector. Each goes where the
 * other is moved (command UI PRD D57).
 */
export const tieCommand: CommandRun = async (io) => {
  const [reference] = await io.select({ prompt: 'linkTieReference', single: true, fresh: true });
  if (reference === undefined) return;
  // The page asks the worker for the reference's anchors where the reference stands now: the form is answered for the user.
  const anchors = await io.dialog<readonly LinkAnchorChoice[]>({ prompt: 'linkTieReference', dialog: LINK_ANCHORS_DIALOG, data: reference });
  if (anchors === null) return;
  if (anchors.length === 0) {
    io.say('linkTieNoAnchors');
    return;
  }
  const [shape] = await io.select({ prompt: 'linkTieShape', single: true, fresh: true });
  if (shape === undefined) return;
  const marks = anchors.map((anchor) => ({ kind: 'point' as const, at: anchor.at }));
  const at = await io.point({ prompt: 'linkTieAnchor', indicates: true, preview: () => marks });
  if (!isPoint(at)) return;
  const anchor = nearestAnchor(anchors, at);
  if (anchor === null) return;
  io.modify('linkTie', [], { kind: 'link', op: { op: 'tie', block: anchor.block, anchor: anchor.name, shape: shape.handle } });
};

/** The page's own Links window (J7): every link of the drawing, its state, Update now, Freeze and Detach. */
export const LINKS_WINDOW = 'links';

/** The commands of a drawing's references, in every drawing: a PCB design shows a drawing's content too. */
export const LINK_COMMANDS: readonly ModifyCommand[] = [
  { id: 'linkReference', group: 'draw', aliases: ['XREF', 'XR'], run: xrefCommand },
  { id: 'linkTie', group: 'modify', aliases: ['TIE'], run: tieCommand },
];
