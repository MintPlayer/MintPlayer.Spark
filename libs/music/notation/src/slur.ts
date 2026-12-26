// Routes a slur: always one arc on one side, high enough to pass over what stands in between. No drawing here.

/** A chord as a slur sees it. */
export interface SlurNote {
  /** The middle of its heads. */
  readonly x: number;
  readonly headTop: number;
  readonly headBottom: number;
  /** With the stem. */
  readonly top: number;
  readonly bottom: number;
  /** 1 up, -1 down, 0 none. */
  readonly stem: number;
}

export interface SlurInput {
  /** Null when the slur comes from the line before, or goes on to the next. */
  readonly from: SlurNote | null;
  readonly to: SlurNote | null;
  /** The chords of the same voice between the two ends, on this line. */
  readonly between: readonly SlurNote[];
  readonly left: number;
  readonly right: number;
  /** The top line of the staff. */
  readonly staffTop: number;
  /** -1 above the notes, 1 below. */
  readonly side: number;
}

export interface Arc {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  /** -1 above the notes, 1 below. */
  readonly side: number;
  /** How far the control points lie from the ends. */
  readonly height: number;
}

const GAP = 5;
const HIGHEST = 45;

function endOf(note: SlurNote, side: number): number {
  // At the head, unless the stem is on the slur's side: then at its tip.
  if (side < 0) return (note.stem > 0 ? note.top : note.headTop) - GAP;
  return (note.stem < 0 ? note.bottom : note.headBottom) + GAP;
}

export function routeSlur(input: SlurInput): Arc {
  const { side } = input;
  const outer = (values: readonly number[]) => (side < 0 ? Math.min(...values) : Math.max(...values));
  const open = outer([input.staffTop + (side < 0 ? -GAP : 40 + GAP), ...input.between.map((n) => (side < 0 ? n.top - GAP : n.bottom + GAP))]);
  const x0 = input.from === null ? input.left : input.from.x + 2;
  const x1 = input.to === null ? input.right : input.to.x - 2;
  const known0 = input.from === null ? null : endOf(input.from, side);
  const known1 = input.to === null ? null : endOf(input.to, side);
  let y0 = known0 ?? (known1 === null ? open : outer([known1, open]));
  let y1 = known1 ?? (known0 === null ? open : outer([known0, open]));

  let height = Math.min(HIGHEST, 10 + (x1 - x0) * 0.04);
  let beyond = 0;
  for (const note of input.between) {
    const t = Math.min(0.85, Math.max(0.15, (note.x - x0) / Math.max(1, x1 - x0)));
    const chord = y0 * (1 - t) ** 2 * (1 + 2 * t) + y1 * t ** 2 * (3 - 2 * t);
    const edge = side < 0 ? note.top - GAP : note.bottom + GAP;
    const weight = 3 * t * (1 - t);
    const needed = (side * (edge - chord)) / weight;
    height = Math.max(height, Math.min(HIGHEST, needed));
    beyond = Math.max(beyond, (needed - HIGHEST) * weight);
  }
  // What bending can't reach, lifting the whole arc does.
  y0 += side * beyond;
  y1 += side * beyond;
  return { x0, y0, x1, y1, side, height };
}

export function drawSlur(context: CanvasRenderingContext2D, arc: Arc): void {
  const { x0, y0, x1, y1, side, height } = arc;
  const quarter = (x1 - x0) / 4;
  const thick = 3;
  context.beginPath();
  context.moveTo(x0, y0);
  context.bezierCurveTo(x0 + quarter, y0 + side * height, x1 - quarter, y1 + side * height, x1, y1);
  context.bezierCurveTo(x1 - quarter, y1 + side * (height - thick), x0 + quarter, y0 + side * (height - thick), x0, y0);
  context.closePath();
  context.fill();
}
