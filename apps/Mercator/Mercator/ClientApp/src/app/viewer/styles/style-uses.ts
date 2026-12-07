import type { RecordObject } from '@mintplayer/mercator-cad';
import type { StyleDrawingData } from '@mintplayer/mercator-snap';

// What the page hands the worker when a command uses library items (styles PRD D21, D25, D27): the style drawing as
// plain data, the original records of the shapes of the items used (a symbol's block keeps its SOLIDs and its colours),
// and the items' keys. The worker copies on use (`applyItems`) in the same command as the change that needs them.

/** One style drawing's items in use: its data, the records of their shapes by shape handle, and their `group$name` keys. */
export interface LibraryUse {
  readonly drawing: StyleDrawingData;
  readonly records: Readonly<Record<string, [string, RecordObject][]>>;
  readonly items: readonly string[];
}

/** What a command needs the drawing to have: built-in linetypes by name, and library items. */
export interface StyleUses {
  readonly builtIn: readonly string[];
  readonly library: readonly LibraryUse[];
}

/** No uses at all. */
export const NO_USES: StyleUses = { builtIn: [], library: [] };

/** Whether there is anything to add. */
export const hasUses = (uses: StyleUses | undefined): uses is StyleUses => uses !== undefined && (uses.builtIn.length > 0 || uses.library.length > 0);
