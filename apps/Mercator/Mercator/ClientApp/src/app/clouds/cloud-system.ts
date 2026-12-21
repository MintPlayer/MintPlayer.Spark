import { readWkt, type FoundCloud } from '@mintplayer/mercator-cloud';
import { crsOfOrigin, crsOfPoints } from '@mintplayer/mercator-core';
import type { CloudSystem } from './cloud.protocol';

// Where the coordinates of a cloud belong (docs/mercator_point_clouds_PRD.md D9): what its files say, else what the note beside them says, and else
// the system in whose area the points lie.

/** The one thing that all of them say; null when they differ, or say nothing. */
const agreed = <T>(said: readonly (T | null)[]): T | null => {
  const all = new Set(said.filter((one) => one !== null));
  return all.size === 1 ? [...all][0] : null;
};

/** Trimble Business Center leaves the code out of its texts, so a system is known by where its middle is too. */
function crsOfText(wkt: string): string | null {
  const { epsg, falseOrigin, unit } = readWkt(wkt);
  if (epsg !== null) return `EPSG:${epsg}`;
  return falseOrigin === null ? null : crsOfOrigin(falseOrigin[0] * (unit ?? 1), falseOrigin[1] * (unit ?? 1));
}

export function systemOf({ files, notes }: Pick<FoundCloud, 'files' | 'notes'>): CloudSystem {
  const parts = files.flatMap((file) => file.parts);
  const texts = parts.flatMap(({ crs }) => crs?.wkt ?? []);
  const unit = agreed(texts.map((wkt) => readWkt(wkt).unit)) ?? agreed(notes.map((note) => note.unit)) ?? 1;
  const inFiles = agreed(parts.map(({ crs }) => (crs === null ? null : crs.epsg !== null ? `EPSG:${crs.epsg}` : crs.wkt === null ? null : crsOfText(crs.wkt))));
  if (inFiles !== null) return { crs: inFiles, unit, from: 'file' };
  const inNotes = agreed(notes.map(({ wkt }) => (wkt === null ? null : crsOfText(wkt))));
  if (inNotes !== null) return { crs: inNotes, unit, from: 'note' };
  // A list says no box; it is counted from one of its own points.
  const places = parts.map(({ box, scale, offset }) => {
    const middle = (axis: 0 | 1): number => (offset[axis] + (box === null ? 0 : ((box.min[axis] + box.max[axis]) / 2) * scale[axis])) * unit;
    return [middle(0), middle(1)] as const;
  });
  const crs = crsOfPoints(places);
  return { crs, unit, from: crs === null ? null : 'place' };
}
