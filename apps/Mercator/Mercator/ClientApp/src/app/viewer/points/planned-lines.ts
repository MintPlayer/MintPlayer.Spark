import type { Vec2 } from '@mintplayer/mercator-core';
import { previewOutlines } from '@mintplayer/mercator-snap';
import type { LineOutline } from './survey-codes.protocol';

// The lines a redraw from codes would change, over the drawing (docs/mercator_surveying_PRD.md D17). A survey has thousands of
// them, so each kind is one path that is made once, and a pan or a zoom only moves it.

export interface PlannedLines {
  readonly add: readonly LineOutline[];
  readonly remove: readonly LineOutline[];
  readonly byHand: readonly LineOutline[];
}

/** The paths, in drawing units from `origin`: a browser's paths are too coarse for survey coordinates. */
export interface PlannedPaths extends Readonly<Record<keyof PlannedLines, string>> {
  readonly origin: Vec2;
}

const place = (value: number): string => String(Math.round(value * 1e4) / 1e4);

/** Null when there is nothing to show. */
export function plannedPaths({ add, remove, byHand }: PlannedLines): PlannedPaths | null {
  const first = [add, remove, byHand].find((lines) => lines.length > 0)?.[0].vertices[0];
  if (first === undefined) return null;
  const [x0, y0] = first;
  const path = (lines: readonly LineOutline[]): string =>
    previewOutlines(
      lines.map(({ vertices, closed }) => ({ kind: 'polyline', vertices: vertices.map(([x, y, bulge]) => [x - x0, y - y0, bulge] as const), closed })),
      0,
    )
      .map((outline) => `M${outline.map(([x, y]) => `${place(x)} ${place(y)}`).join('L')}`)
      .join('');
  return { origin: [x0, y0], add: path(add), remove: path(remove), byHand: path(byHand) };
}

/** The transform that puts the paths where `at` says the drawing is on the screen. */
export function plannedTransform([x, y]: Vec2, at: (point: Vec2) => readonly [number, number]): string {
  const [from, right, up] = [at([x, y]), at([x + 1, y]), at([x, y + 1])];
  return `matrix(${right[0] - from[0]} ${right[1] - from[1]} ${up[0] - from[0]} ${up[1] - from[1]} ${from[0]} ${from[1]})`;
}
