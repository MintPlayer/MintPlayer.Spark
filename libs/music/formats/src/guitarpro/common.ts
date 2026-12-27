import type { BendPoint, Technique } from '@mintplayer/music-model';
import { MAX_BEND, MAX_BEND_POINTS } from '@mintplayer/music-model';

/** A sum: to the next note, and out of or into a note. */
export function techniqueOfSlide(flags: number): Technique {
  const has = (flag: number): boolean => (flags & flag) !== 0;
  return {
    ...(has(1) ? { link: 'shift' as const } : has(2) ? { link: 'slide' as const } : {}),
    ...(has(4) ? { slideOut: 'down' as const } : has(8) ? { slideOut: 'up' as const } : {}),
    ...(has(16) ? { slideIn: 'below' as const } : has(32) ? { slideIn: 'above' as const } : {}),
  };
}

/** The line of a bend without the points that say nothing. */
export function bendOf(points: readonly BendPoint[]): readonly BendPoint[] | undefined {
  const line = points.map(({ at, semitones }): BendPoint => ({ at, semitones: Math.min(MAX_BEND, semitones) }));
  // A point on the way between two others says nothing, nor does a last one at the height that it has already.
  const bends = line.filter((p, i) => {
    const [a, b] = [line[i - 1], line[i + 1]];
    if (b === undefined) return a?.semitones !== p.semitones;
    if (a === undefined || a.at === b.at) return true;
    return Math.abs(a.semitones + ((b.semitones - a.semitones) * (p.at - a.at)) / (b.at - a.at) - p.semitones) > 0.01;
  });
  return bends.some((p) => p.semitones > 0) ? bends.slice(0, MAX_BEND_POINTS) : undefined;
}
