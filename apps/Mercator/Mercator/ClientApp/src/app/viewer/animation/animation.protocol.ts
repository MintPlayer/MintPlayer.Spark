import type { PackedSnaps } from '@mintplayer/mercator-snap';
import type { Tile } from '@mintplayer/mercator-render';
import type { ClipChange, ClipData, ClipRefusal } from './clip-edits';
import type { CopiedKey, KeyAt } from './key-edits';

// The animation between the page and the worker (docs/mercator_image_icon_export_PRD.md D17, M7): the worker holds the clips (the
// header's) and the shapes' tracks, builds each change as one undoable command, and draws the frame; the page asks and listens.

/** A key as the Timeline shows it. */
export interface TimelineKey {
  readonly time: number;
  readonly easing: number;
  readonly values: readonly number[];
}

/** A track of a row, with the index it has in the shape's (or layer's) animation, which a key edit names it by. */
export interface TimelineTrack {
  readonly index: number;
  readonly property: number;
  readonly vertex: number;
  readonly base: readonly [number, number, number];
  readonly keys: readonly TimelineKey[];
}

/** One animated shape or layer of the open clip. */
export interface TimelineRow {
  /** The shape's handle, or `layer:` and the layer's name. */
  readonly id: string;
  readonly kind: 'shape' | 'layer';
  readonly label: string;
  readonly tracks: readonly TimelineTrack[];
}

export type KeyChange =
  | { readonly kind: 'retime'; readonly keys: readonly RowKey[]; readonly delta: number }
  | { readonly kind: 'easing'; readonly keys: readonly RowKey[]; readonly easing: number }
  | { readonly kind: 'delete'; readonly keys: readonly RowKey[] }
  | { readonly kind: 'paste'; readonly row: string; readonly items: readonly CopiedKey[]; readonly time: number };

/** A key of a row: the row and the key in its animation. */
export interface RowKey extends KeyAt {
  readonly row: string;
}

export type AnimationOp =
  /** Opens a clip in the editor (its frame is shown, its rest poses hidden), or closes it with null. */
  | { readonly kind: 'open'; readonly clip: number | null }
  /** The frame at a time (seconds of the open clip). */
  | { readonly kind: 'frame'; readonly time: number }
  | { readonly kind: 'clip'; readonly change: ClipChange }
  | { readonly kind: 'keys'; readonly change: KeyChange };

export interface AnimationRequest {
  readonly type: 'animation';
  readonly seq: number;
  /** The history's name for the command it makes. */
  readonly name: string;
  readonly op: AnimationOp;
}

/** What the Animate mode sends along with a modify command: the clip and the time the edit becomes a key at. */
export interface AnimateEdit {
  readonly clip: number;
  readonly time: number;
}

/** The clips, and the open clip's rows: after opening, and whenever a command, an undo or a redo changed either. */
export interface AnimationStateResponse {
  readonly type: 'animState';
  readonly clips: readonly ClipData[];
  readonly clip: number | null;
  readonly rows: readonly TimelineRow[];
}

/** The open clip's frame: the animated shapes' tiles and the snaps of the model's edit layer with them. */
export interface AnimationFrameResponse {
  readonly type: 'animFrame';
  readonly owner: string;
  readonly time: number;
  readonly tiles: Tile[];
  /** The edit layer's snaps with the framed shapes', or null when no clip is open (the edit layer's own stand). */
  readonly snaps: PackedSnaps | null;
  readonly ms: number;
}

export interface AnimationAckResponse {
  readonly type: 'animAck';
  readonly seq: number;
  readonly refused: ClipRefusal | 'none' | null;
  /** The id of the clip a `new` made. */
  readonly clip: number | null;
}

/** What an Animate edit could not be made into: said on the command line as `message.animate_<reason>`. */
export type AnimateRefusal = 'mirror' | 'similarity' | 'vertices' | 'nothing' | 'clip';
