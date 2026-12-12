import type { ClipboardExtents, SkippedShapes } from '@mintplayer/mercator-cad';
import type { ClipboardPasteMode } from './view.protocol';

// The pure parts of the shape clipboard's worker side (docs/mercator_shortcuts_PRD.md §4.6), apart from the worker so they
// can be tested.

/** 'crs' when both CRSs are known and differ (D34): a paste into another CRS is refused. Case does not matter. */
export function crsRefusal(source: string, target: string): 'crs' | null {
  return source !== '' && target !== '' && source.toUpperCase() !== target.toUpperCase() ? 'crs' : null;
}

/** Whether either CRS is empty: the paste goes ahead, with a warning (D34). */
export const crsUnknown = (source: string, target: string): boolean => source === '' || target === '';

/**
 * The translation a paste applies (D10): 'offset' moves by the page's offset, 'original' not at all, `{ at }` puts the copy's
 * base point, or the lower-left corner of its extents without one, there. The offset is the page's, so the worker
 * never needs the zoom.
 */
export function pasteDelta(mode: ClipboardPasteMode, offset: readonly [number, number], base: readonly [number, number] | null, extents: ClipboardExtents | null): [number, number] {
  if (mode === 'original') return [0, 0];
  if (mode === 'offset') return [offset[0], offset[1]];
  const from = base ?? extents?.min ?? [0, 0];
  return [mode.at[0] - from[0], mode.at[1] - from[1]];
}

/** Skipped counts by type name, the lists merged in the order first met. */
export function mergeSkipped(...lists: readonly (readonly SkippedShapes[])[]): SkippedShapes[] {
  const counts = new Map<string, number>();
  for (const list of lists) for (const { typeName, n } of list) counts.set(typeName, (counts.get(typeName) ?? 0) + n);
  return [...counts].map(([typeName, n]) => ({ typeName, n }));
}

/** The union of boxes [minX, minY, maxX, maxY], as the clipboard's extents; null with none. */
export function extentsOf(boxes: Iterable<readonly [number, number, number, number] | null>): ClipboardExtents | null {
  let min: [number, number] | null = null;
  let max: [number, number] = [0, 0];
  for (const box of boxes) {
    if (box === null) continue;
    if (min === null) {
      min = [box[0], box[1]];
      max = [box[2], box[3]];
    } else {
      min = [Math.min(min[0], box[0]), Math.min(min[1], box[1])];
      max = [Math.max(max[0], box[2]), Math.max(max[1], box[3])];
    }
  }
  return min === null ? null : { min, max };
}

/** The upper-case hex key of a handle, as the records write it. */
export const hexKey = (handle: number): string => handle.toString(16).toUpperCase();
