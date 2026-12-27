import type { Fragment } from '@mintplayer/music-model';
import { within } from './errors';
import { LIMITS } from './limits';
import { length, list, shape } from './validate/fields';
import { noteEvent, slur, tuplet } from './validate/records';

// Our own form of a selection on the clipboard. It loses nothing, and what comes back from a clipboard may be anything at all.

const FORMAT = 'mintbeats-fragment';
const VERSION = 1;

const fragment = shape<Fragment>({
  length,
  events: list(noteEvent, LIMITS.notes, 1),
  tuplets: list(tuplet, LIMITS.notes),
  slurs: list(slur, LIMITS.notes),
});

export const writeFragment = (value: Fragment): string => JSON.stringify({ format: FORMAT, version: VERSION, ...value });

/** Null when the text is not a fragment of ours, or a broken one. */
export function readFragment(text: string): Fragment | null {
  try {
    within('fragmentBytes', text.length);
    const value = JSON.parse(text) as { format?: unknown; version?: unknown };
    if (value?.format !== FORMAT || value.version !== VERSION) return null;
    return fragment(value, 'fragment');
  } catch {
    return null;
  }
}
