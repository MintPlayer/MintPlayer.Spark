import type { LinkState } from './project-page';

// The lines of a project's overview (docs/mercator_multi_board_PRD.md D26, §8.3): the cards are ordinary HTML, and this makes paths of their places.

/** A schematic and its boards, a drawing's link with a board, and what joins two boards: plugged into each other, or a cable. */
export type LineKind = 'schematic' | 'link' | 'plugged' | 'cable';

export interface OverviewLine {
  readonly kind: LineKind;
  /** The cards it goes from and to, by their anchor. */
  readonly from: string;
  readonly to: string;
  /** Null for a line that is no link. */
  readonly state: LinkState | null;
}

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface DrawnLine {
  readonly kind: LineKind;
  readonly state: LinkState | null;
  /** The path's `d`. */
  readonly path: string;
}

type Side = 'left' | 'right';

/** How far a line between two boards goes out beside them, and each next one. The boards' frame leaves room for it. */
const JOINT_OUT = 18;
const JOINT_STEP = 7;
const MOST_STEPS = 3;

const middle = ({ y, height }: Box): number => y + height / 2;
const px = (value: number): number => Math.round(value * 10) / 10;

/**
 * The lines between cards that stand where `places` says. One goes from a card's right side to another one's left side; where the cards stand under each
 * other, as on a phone, there is none, and the cards say it in words. What joins two boards goes round beside them, on every screen.
 * Lines that end at the same side of a card share it, in the order in which their other ends stand.
 */
export function drawnLines(lines: readonly OverviewLine[], places: ReadonlyMap<string, Box>): DrawnLine[] {
  const drawn = lines.flatMap((line) => {
    const [from, to] = [places.get(line.from), places.get(line.to)];
    if (from === undefined || to === undefined) return [];
    const joint = line.kind === 'plugged' || line.kind === 'cable';
    return joint || to.x >= from.x + from.width ? [{ line, joint, from, to }] : [];
  });

  const ends = new Map<string, { readonly at: (typeof drawn)[number]; readonly other: Box }[]>();
  const add = (anchor: string, side: Side, at: (typeof drawn)[number], other: Box): void => {
    const key = `${side}|${anchor}`;
    ends.set(key, [...(ends.get(key) ?? []), { at, other }]);
  };
  for (const one of drawn) {
    add(one.line.from, one.joint ? 'left' : 'right', one, one.to);
    add(one.line.to, 'left', one, one.from);
  }
  for (const own of ends.values()) own.sort((a, b) => middle(a.other) - middle(b.other));
  const heightAt = (anchor: string, side: Side, one: (typeof drawn)[number]): number => {
    const own = ends.get(`${side}|${anchor}`)!;
    const box = places.get(anchor)!;
    return box.y + (box.height * (own.findIndex(({ at }) => at === one) + 1)) / (own.length + 1);
  };

  let joints = 0;
  return drawn.map((one) => {
    const { line, joint, from, to } = one;
    const y0 = heightAt(line.from, joint ? 'left' : 'right', one);
    const y1 = heightAt(line.to, 'left', one);
    if (joint) {
      const out = Math.min(from.x, to.x) - JOINT_OUT - JOINT_STEP * (joints++ % MOST_STEPS);
      return { kind: line.kind, state: line.state, path: `M ${px(from.x)} ${px(y0)} C ${px(out)} ${px(y0)} ${px(out)} ${px(y1)} ${px(to.x)} ${px(y1)}` };
    }
    const [x0, x1] = [from.x + from.width, to.x];
    const bend = (x1 - x0) / 2;
    return { kind: line.kind, state: line.state, path: `M ${px(x0)} ${px(y0)} C ${px(x0 + bend)} ${px(y0)} ${px(x1 - bend)} ${px(y1)} ${px(x1)} ${px(y1)}` };
  });
}
