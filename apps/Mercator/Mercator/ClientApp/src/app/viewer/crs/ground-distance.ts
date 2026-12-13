import { signal } from '@angular/core';
import { groundDistance, type Vec2 } from '@mintplayer/mercator-core';
import type { ViewRequest, ViewResponse } from '../view.protocol';

/** A distance on the ground, in metres, and the height it was taken at: the survey points' at its ends, or sea level without any. */
export interface GroundDistance {
  readonly metres: number;
  readonly height: number;
  /** Whether a survey point at one of its ends said the height. */
  readonly known: boolean;
}

/** What this needs of the page. */
export interface GroundPage {
  crs(): string;
  metresPerUnit(): number;
  /** Model space's block record while it is shown, else null: paper has no ground. */
  owner(): string | null;
  send(request: Extract<ViewRequest, { type: 'heightsAt' }>): void;
}

/** The mean of the heights that are known; null without any. */
export function meanHeight(heights: readonly (number | null)[]): number | null {
  const known = heights.filter((height) => height !== null);
  return known.length === 0 ? null : known.reduce((sum, height) => sum + height, 0) / known.length;
}

/**
 * The distance on the ground beside a measured one (surveying PRD D28). The worker knows the survey points' heights, so the answer
 * comes a moment after the distance itself.
 */
export class GroundDistances {
  /** The last measured distance's, for the measuring tool's readout; null while there is none. */
  readonly shown = signal<GroundDistance | null>(null);
  private last: { from: Vec2; to: Vec2 } | null = null;
  private asked = 0;
  private readonly waiting = new Map<number, (heights: readonly (number | null)[]) => void>();

  constructor(private readonly page: GroundPage) {}

  receive({ seq, heights }: Extract<ViewResponse, { type: 'heightsFound' }>): void {
    const answer = this.waiting.get(seq);
    this.waiting.delete(seq);
    answer?.(heights);
  }

  /** Null on paper, in a system Mercator doesn't know, and for no distance at all. */
  async between(from: Vec2, to: Vec2): Promise<GroundDistance | null> {
    const owner = this.page.owner();
    const k = this.page.metresPerUnit();
    const at = (height: number): number | null => groundDistance(this.page.crs(), [from[0] * k, from[1] * k], [to[0] * k, to[1] * k], height);
    if (owner === null || (from[0] === to[0] && from[1] === to[1]) || at(0) === null) return null;
    const heights = await new Promise<readonly (number | null)[]>((resolve) => {
      const seq = ++this.asked;
      this.waiting.set(seq, resolve);
      this.page.send({ type: 'heightsAt', seq, owner, places: [from, to] });
    });
    const mean = meanHeight(heights);
    const height = (mean ?? 0) * k;
    const metres = at(height);
    return metres === null ? null : { metres, height, known: mean !== null };
  }

  /** The finished measurement, or null: the readout shows its ground distance once the heights are known. */
  show(ends: { from: Vec2; to: Vec2 } | null): void {
    if (ends === null) {
      this.last = null;
      if (this.shown() !== null) this.shown.set(null);
      return;
    }
    if (this.last !== null && same(this.last.from, ends.from) && same(this.last.to, ends.to)) return;
    this.last = ends;
    this.shown.set(null);
    void this.between(ends.from, ends.to).then((ground) => {
      if (this.last === ends) this.shown.set(ground);
    });
  }
}

const same = (a: Vec2, b: Vec2): boolean => a[0] === b[0] && a[1] === b[1];
