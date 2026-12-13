import type { PointQuality } from '@mintplayer/mercator-cad';
import { formatLength } from '@mintplayer/mercator-core';

/**
 * How well a point was measured, as the points window and the import show it (docs/mercator_surveying_PRD.md D30): its precision
 * in plan and in height, in metres, and `notFixed` before it when the receiver had no fixed solution. Empty when nobody knows.
 */
export function qualityText(quality: PointQuality | null | undefined, notFixed: string): string {
  if (quality === null || quality === undefined) return '';
  const { fixed, horizontal, vertical } = quality;
  const precision = horizontal === null && vertical === null ? '' : [horizontal, vertical].map((value) => (value === null ? '–' : formatLength(value, 'm'))).join(' / ');
  return fixed === false ? `${notFixed} ${precision}`.trim() : precision;
}
