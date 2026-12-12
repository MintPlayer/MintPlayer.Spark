import type { DisplayOverride } from '@mintplayer/mercator-render';

// The Navigate size toggle (styles PRD D30): four states, "as each item says" and the three modes of D4 for the whole
// view. The browser remembers it, as it does the drafting toggles. Print and export ignore it.

/** The states, in the order the toggle cycles through them. */
export const SIZE_MODES: readonly DisplayOverride[] = ['item', 'printed', 'fixed', 'printedMin'];

/** The state after `mode`. */
export const nextSizeMode = (mode: DisplayOverride): DisplayOverride => SIZE_MODES[(SIZE_MODES.indexOf(mode) + 1) % SIZE_MODES.length];

/** The translation key of a state's name (the command line says it, the button's title shows it). */
export const sizeModeKey = (mode: DisplayOverride): string => `app.sizeMode${mode.charAt(0).toUpperCase()}${mode.slice(1)}`;

const STORAGE_KEY = 'mercator.sizeMode';

export function loadSizeMode(): DisplayOverride {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return SIZE_MODES.find((mode) => mode === stored) ?? 'item';
  } catch {
    return 'item';
  }
}

export function saveSizeMode(mode: DisplayOverride): void {
  try {
    localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // Storage is full or off: the state lasts for the session.
  }
}

/** The scales the status bar offers (D29), besides the drawing's own. */
export const COMMON_SCALES: readonly number[] = [100, 200, 250, 500, 1000, 2000, 5000];

/** The choices for a drawing at 1:`current`: the common ones, with its own among them in order. */
export const scaleChoices = (current: number): number[] => [...new Set([...COMMON_SCALES, current])].sort((a, b) => a - b);
