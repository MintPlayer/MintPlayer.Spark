import type { FoundShape } from '@mintplayer/mercator-fit';
import type { StripPoints } from '@mintplayer/mercator-snap';

/** What the page asks of a worker that finds lines: the points, once, and then at most to stop with what it has. */
export type FindLinesRequest = { readonly kind: 'start'; readonly points: StripPoints } | { readonly kind: 'stop' };

export type FindLinesResponse =
  | { readonly kind: 'progress'; readonly part: number }
  | { readonly kind: 'result'; readonly found: readonly FoundShape[] }
  | { readonly kind: 'failed'; readonly error: string };
