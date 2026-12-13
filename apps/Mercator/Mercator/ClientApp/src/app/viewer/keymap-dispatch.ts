import { strokeOf, strokeOfDoubleClick, type KeyEventLike, type Keymap, type MatchContext } from '@mintplayer/keymap';
import { gestureTargetOf } from '@mintplayer/mercator-core';

// The viewer's keyboard and double-click dispatch as pure functions (docs/mercator_shortcuts_PRD.md §4.2, D4, D9, D14,
// D15, D28): what the page knows goes in, the command id comes out. The page only runs it.

/** What the page knows when a key goes down. */
export interface DispatchState {
  /** The target takes typing itself: a field, or editable text. */
  readonly typing: boolean;
  /** That field is the command line, with nothing typed in it: it has the focus after each typed command. */
  readonly emptyLine?: boolean;
  /** A command waits for input: a tool is armed, or a zoom window. */
  readonly prompting: boolean;
  /** A dialog is open. */
  readonly modal: boolean;
}

/** The command a key event runs now, or null: the page then leaves the event alone (and calls no `preventDefault`). */
export function commandOfKey(keymap: Keymap, event: KeyEventLike, state: DispatchState): string | null {
  const stroke = strokeOf(event, keymap.platform);
  if (stroke === null) return null;
  const context: MatchContext = { typing: state.typing, prompting: state.prompting, modal: state.modal };
  const command = keymap.match(stroke, context);
  if (command !== null || state.emptyLine !== true) return command;
  // An empty line has nothing to take back, so undo and redo are the drawing's there.
  const drawings = keymap.match(stroke, { ...context, typing: false });
  return drawings === 'undo' || drawings === 'redo' ? drawings : null;
}

/**
 * The pointer's tool after Pan's key (D4): Pan toggles with the tool it came from (`back`, Select or Lasso), and does
 * nothing while a command runs (null), because a left drag already pans then (§5.53).
 */
export function panToggled(current: 'select' | 'lasso' | 'pan', commandRunning: boolean, back: 'select' | 'lasso' = 'select'): 'select' | 'lasso' | 'pan' | null {
  if (commandRunning) return null;
  return current === 'pan' ? back : 'pan';
}

/**
 * The command a double click runs (D28), or null. `onShape` says whether a shape lies under the pointer. A gesture bound
 * to nothing does nothing, except a plain double click on nothing, which falls back to zoom extents (§4.4).
 */
export function commandOfGesture(
  keymap: Keymap,
  event: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean },
  onShape: boolean,
  commandRunning: boolean,
): string | null {
  if (commandRunning) return null;
  const stroke = strokeOfDoubleClick(event, keymap.platform);
  const target = onShape ? 'shape' : 'nothing';
  const command = keymap.match(stroke, { typing: false, prompting: false, modal: false, target });
  if (command !== null && gestureTargetOf(command) === target) return command;
  const plain = !stroke.mod && !stroke.shift && !stroke.alt;
  return plain && !onShape ? 'zoomExtents' : null;
}

const NATIVE_CLIPBOARD_KEYS: Readonly<Record<string, string>> = { clipboardCopy: 'c', clipboardCut: 'x', clipboardPaste: 'v' };

/**
 * Whether the key is the browser's own copy, cut or paste for the clipboard command it runs. The browser then raises a
 * `copy`, `cut` or `paste` event, which ShapeClipboardService turns into the same call and which also writes and checks
 * the system clipboard's marker (§4.6, D29). So the dispatcher leaves such a key alone: it neither runs the command nor
 * calls `preventDefault`, or the clipboard would act twice, and without `preventDefault` the event would never fire. A
 * rebound key raises no event, and the dispatcher runs it itself.
 */
export function isNativeClipboardKey(keymap: Keymap, event: KeyEventLike, command: string): boolean {
  const stroke = strokeOf(event, keymap.platform);
  const native = NATIVE_CLIPBOARD_KEYS[command];
  return stroke !== null && native !== undefined && stroke.key === native && stroke.mod && !stroke.shift && !stroke.alt;
}

/**
 * The command a typed word names: a command's id, or an alias of the keymap (the registry's, the preset's and the user's
 * own), case ignored. A removed alias no longer works; an id always does (D18). Null for none.
 */
export function commandOfTyped(keymap: Keymap, ids: readonly string[], typed: string): string | null {
  const word = typed.trim().toUpperCase();
  if (word === '') return null;
  const byId = ids.find((id) => id.toUpperCase() === word);
  if (byId !== undefined) return byId;
  const known = new Set(ids);
  return keymap.bindings.find((b) => b.kind === 'alias' && b.value.toUpperCase() === word && known.has(b.command))?.command ?? null;
}
