import type { BendPoint, Technique } from '@mintplayer/music-model';
import { MAX_BEND, MAX_BEND_POINTS } from '@mintplayer/music-model';

// What all versions of Guitar Pro say in the same way.

/** The marks from ppp to fff. */
export const VELOCITIES: Readonly<Record<string, number>> = { PPP: 16, PP: 33, P: 49, MP: 64, MF: 80, F: 96, FF: 112, FFF: 126 };

/** A sum: to the next note, and out of or into a note. */
export function techniqueOfSlide(flags: number): Technique {
  const has = (flag: number): boolean => (flags & flag) !== 0;
  return {
    ...(has(1) ? { link: 'shift' as const } : has(2) ? { link: 'slide' as const } : {}),
    ...(has(4) ? { slideOut: 'down' as const } : has(8) ? { slideOut: 'up' as const } : {}),
    ...(has(16) ? { slideIn: 'below' as const } : has(32) ? { slideIn: 'above' as const } : {}),
  };
}

/** From percents of the note, and heights where 100 is a whole tone. */
export function bendOf(points: readonly (readonly [offset: number, value: number])[]): readonly BendPoint[] | undefined {
  const line: BendPoint[] = [];
  for (const [offset, value] of points) {
    const at = Math.max(line.at(-1)?.at ?? 0, Math.min(1, Math.max(0, offset / 100)));
    const semitones = Math.min(MAX_BEND, Math.max(0, value / 50));
    const last = line.at(-1);
    if (last?.at === at && last.semitones === semitones) continue;
    line.push({ at, semitones });
  }
  // A point on the way between two others says nothing, nor does a last one at the height that it has already.
  const bends = line.filter((p, i) => {
    const [a, b] = [line[i - 1], line[i + 1]];
    if (b === undefined) return a?.semitones !== p.semitones;
    if (a === undefined || a.at === b.at) return true;
    return Math.abs(a.semitones + ((b.semitones - a.semitones) * (p.at - a.at)) / (b.at - a.at) - p.semitones) > 0.01;
  });
  return bends.some((p) => p.semitones > 0) ? bends.slice(0, MAX_BEND_POINTS) : undefined;
}
