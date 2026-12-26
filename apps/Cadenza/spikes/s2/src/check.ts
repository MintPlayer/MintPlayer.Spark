// Checks shared by the page and by the Node script: fixtures for overlaps, and hit-testing round trips.
import { badBars, fixtures } from './fixtures';
import { boxesOf, hitTest } from './hittest';
import { diatonic, frac, staffList, type Song } from './model';
import { overlaps, ownFlag } from './overlap';
import { ScoreView } from './view';

export interface FixtureResult {
  name: string;
  systems: number;
  glyphs: number;
  /** Every pair of boxes that intersect. */
  overlaps: number;
  /** The same without a flag against its own note head. */
  collisions: number;
  detail: string[];
  error?: string;
}

export function runFixtures(host: HTMLElement, backend: 'svg' | 'canvas' = 'svg'): FixtureResult[] {
  return fixtures().map(({ name, width, song }) => {
    try {
      const view = new ScoreView(host, song, { width: width ?? 1200, backend, recordGlyphs: true, fill: 1 });
      view.update();
      const glyphs = view.glyphs();
      const found = overlaps(glyphs);
      return {
        name,
        systems: view.systems.length,
        glyphs: glyphs.length,
        overlaps: found.length,
        collisions: found.filter((o) => !ownFlag(o)).length,
        detail: found.slice(0, 6).map((o) =>
          `${o.a.code}@${o.a.owner} x ${o.b.code}@${o.b.owner} by ${o.dx}x${o.dy} at ${Math.round(o.b.x)},${Math.round(o.b.y)}`),
      };
    } catch (error) {
      return { name, systems: 0, glyphs: 0, overlaps: -1, collisions: -1, detail: [], error: String(error) };
    }
  });
}

/** Point at the middle of every drawn note head and see whether the same note and pitch come back. */
export function hitTestRoundTrip(view: ScoreView, song: Song) {
  const notes = new Map(staffList(song).flatMap((s) => s.staff.bars.flatMap((b) => b.voices.flat())).map((n) => [n.id, n]));
  let heads = 0;
  let sameNote = 0;
  let samePitch = 0;
  let samePosition = 0;
  let back = 0;
  const misses: string[] = [];
  view.systems.forEach((system, s) => {
    for (const box of view.geometry(s)?.notes ?? []) {
      if (box.rest) continue;
      heads++;
      const x = box.x + box.w / 2;
      const y = box.y + box.h / 2 + system.y;
      const note = notes.get(box.id)!;
      const hit = hitTest(view, song, x, y, frac(1, 96));
      const pitch = note.pitches[box.head];
      // Unison heads of two voices are the same place, so either answer is right.
      if (hit?.note && (hit.note.id === box.id || diatonic(notes.get(hit.note.id)!.pitches[hit.note.head]) === diatonic(pitch))) sameNote++;
      else misses.push(`${box.id} bar ${box.bar + 1}: got ${hit?.note?.id}`);
      if (hit && diatonic(hit.pitch) === diatonic(pitch)) samePitch++;
      if (hit && Math.abs(hit.position.n / hit.position.d - note.pos.n / note.pos.d) <= 1 / 64) samePosition++;
      if (boxesOf(view, box.id).length === note.pitches.length) back++;
    }
  });
  return { heads, sameNote, sameStaffPitch: samePitch, samePosition, idToBoxes: back, misses: misses.slice(0, 8) };
}

export { badBars };
