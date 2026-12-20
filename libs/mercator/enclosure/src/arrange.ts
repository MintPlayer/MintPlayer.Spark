import type { Box2 } from './rings';

// Where the enclosures of a project stand when they are shown together (docs/mercator_multi_board_PRD.md D36): in a row, those that a cable joins next to each
// other, and one that the user moved where they left it.

export interface RowItem {
  readonly key: string;
  readonly box: Box2;
  /** Where the user put its lower left corner; null for one that still stands in the row. */
  readonly at: readonly [number, number] | null;
}

/** How far each is moved from where its own drawing has it. `joined` are pairs of keys that a cable joins. */
export function inRow(items: readonly RowItem[], joined: readonly (readonly [string, string])[], between = 30): ReadonlyMap<string, readonly [number, number]> {
  const moves = new Map<string, readonly [number, number]>();
  const waiting = items.filter(({ at }) => at === null);
  for (const { key, box, at } of items) if (at !== null) moves.set(key, [at[0] - box[0], at[1] - box[1]]);
  // The row stands clear of what was moved by hand.
  let x = Math.max(0, ...items.flatMap(({ box, at }) => (at === null ? [] : [at[0] + box[2] - box[0] + between])));
  let last: string | null = null;
  while (waiting.length > 0) {
    const friend = waiting.findIndex(({ key }) => joined.some(([a, b]) => (a === last && b === key) || (b === last && a === key)));
    const [{ key, box }] = waiting.splice(Math.max(0, friend), 1);
    moves.set(key, [x - box[0], -(box[1] + box[3]) / 2]);
    x += box[2] - box[0] + between;
    last = key;
  }
  return moves;
}
