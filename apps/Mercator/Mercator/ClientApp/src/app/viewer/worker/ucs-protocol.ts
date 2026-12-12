import type { NamedUcs } from '@mintplayer/mercator-cad';
import type { Ucs } from '@mintplayer/mercator-core';

// The coordinate systems between the page and the worker (styles PRD D37): the worker holds the UCS table and the header's
// active system, and applies every change as one undoable command; the page asks and listens.

/** One change of the drawing's coordinate systems. */
export type UcsChange =
  /** Makes the system the active one in the header: World (no name, at the origin, unturned) clears it; an unnamed one is stored unnamed. */
  | { readonly kind: 'activate'; readonly ucs: Ucs }
  /** Saves a named system, replacing the one of that name. */
  | { readonly kind: 'save'; readonly ucs: Ucs & { readonly name: string } }
  | { readonly kind: 'rename'; readonly handle: string; readonly name: string }
  /** Deletes a system; when it is the active one, World becomes active in the same command. */
  | { readonly kind: 'delete'; readonly handle: string };

/** Why a change was refused: the name's refusals, or the handle is no system's. */
export type UcsRefusal = 'empty' | 'invalid' | 'duplicate' | 'unknown';

export interface UcsRequest {
  readonly type: 'ucs';
  readonly seq: number;
  readonly change: UcsChange;
}

/** The drawing's systems and the active one: after opening, and whenever a command, an undo or a redo changed either. */
export interface UcsStateResponse {
  readonly type: 'ucsState';
  readonly named: readonly NamedUcs[];
  readonly active: Ucs;
}

/** The answer to a request: the refusal, or null when it was done. */
export interface UcsAckResponse {
  readonly type: 'ucsAck';
  readonly seq: number;
  readonly refused: UcsRefusal | null;
}
