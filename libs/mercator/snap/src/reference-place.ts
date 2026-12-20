import type { Vec2 } from '@mintplayer/mercator-core';
import type { TieBox } from './document-ties';

// Where a new reference goes in a drawing (docs/mercator_multi_board_PRD.md D21): at its origin, as XREF always did, unless another
// reference lies there. A second board in an enclosure then stands beside the first, and the user moves it to its place.

const overlaps = (a: TieBox, b: TieBox): boolean => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

/** How far a reference whose content is in `box` is moved, to lie on none of `others`: beside the one farthest to the right, `gap` away from it. */
export function besideOthers(box: TieBox, others: readonly TieBox[], gap: number): Vec2 {
  if (!others.some((other) => overlaps(box, other))) return [0, 0];
  return [Math.max(...others.map(([, , right]) => right)) + gap - box[0], 0];
}
