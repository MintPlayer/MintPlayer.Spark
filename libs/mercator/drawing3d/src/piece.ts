import type { Entity } from '@mintplayer/mercator-cad';
import { type DrawContext, entityBounds } from '@mintplayer/mercator-render';
import type { ColoredPlaces, SpaceContent } from './content';
import { drawInSpace, type SpaceOptions } from './walk';

// A piece of a drawing, as a worker draws it for the page: a cell, or what was edited since the drawing was opened.

/** How many entities say where a piece is. */
const SAMPLE = 256;
/** Chords stray from their curve by this part of the piece at most: less than a pixel while the piece fills a screen many times over. */
const FINENESS = 65_536;

/**
 * Where a piece's numbers are counted from, and how fine its curves are. Both follow from where most of it is: one stray entity far away
 * would make the 32-bit numbers of all the others coarse, and their circles square.
 */
export function measureOf(entities: readonly Entity[], context: DrawContext): SpaceOptions {
  const step = Math.max(1, Math.floor(entities.length / SAMPLE));
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < entities.length; i += step) {
    const box = entityBounds(entities[i], context);
    if (box === null || !box.every(Number.isFinite)) continue;
    xs.push(box[0], box[2]);
    ys.push(box[1], box[3]);
  }
  if (xs.length === 0) return { origin: [0, 0, 0], tolerance: 1 / FINENESS };
  for (const list of [xs, ys]) list.sort((a, b) => a - b);
  const at = (list: readonly number[], q: number): number => list[Math.round(q * (list.length - 1))];
  const span = Math.max(at(xs, 0.98) - at(xs, 0.02), at(ys, 0.98) - at(ys, 0.02));
  return { origin: [at(xs, 0.5), at(ys, 0.5), 0], tolerance: Math.max(span / FINENESS, 1e-6) };
}

export const drawPiece = (entities: readonly Entity[], context: DrawContext): SpaceContent => drawInSpace(entities, context, measureOf(entities, context));

/** What to hand over with a piece, so that it isn't copied on its way from the worker. */
export function buffersOfSpace(content: SpaceContent): ArrayBuffer[] {
  const buffers = new Set<ArrayBuffer>([content.heights.buffer as ArrayBuffer]);
  const add = (places: ColoredPlaces | undefined): void => {
    for (const value of Object.values(places ?? {})) if (ArrayBuffer.isView(value)) buffers.add(value.buffer as ArrayBuffer);
  };
  for (const { lines, points, faces, flats, washes } of content.layers) for (const places of [lines, points, faces, flats, ...(washes ?? [])]) add(places);
  return [...buffers];
}
