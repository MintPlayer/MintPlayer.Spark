import type { Op } from './ops';
import { applyOutline, invert, outline, transform } from './ops';
import type { Song } from './song';

/** What one undo takes back. */
export interface Step {
  /** The key of its name in the app's texts. */
  readonly label: string;
  readonly ops: readonly Op[];
}

const LIMIT = 500;

/**
 * This user's own steps. Somebody else's edits are not in it, but they move the steps along (bars that come in), and end those about something that they
 * changed too (PRD D6).
 */
export class History {
  private done: Step[] = [];
  private undone: Step[] = [];

  get undoLabel(): string | null {
    return this.done.at(-1)?.label ?? null;
  }

  get redoLabel(): string | null {
    return this.undone.at(-1)?.label ?? null;
  }

  /** The user did something. */
  add(step: Step): void {
    if (step.ops.length === 0) return;
    this.done.push(step);
    if (this.done.length > LIMIT) this.done.shift();
    this.undone = [];
  }

  /** The edits that take the last step back. They are not made yet: `undid` says that they were. */
  get undo(): readonly Op[] | null {
    const step = this.done.at(-1);
    return step === undefined ? null : invert(step.ops);
  }

  get redo(): readonly Op[] | null {
    return this.undone.at(-1)?.ops ?? null;
  }

  undid(): void {
    const step = this.done.pop();
    if (step !== undefined) this.undone.push(step);
  }

  redid(): void {
    const step = this.undone.pop();
    if (step !== undefined) this.done.push(step);
  }

  /** The song was replaced by one of which it is not known what became of the bars: no step can be moved along. */
  clear(): void {
    this.done = [];
    this.undone = [];
  }

  /** Somebody else made these edits to `song`, the song as it is with all of this user's steps. */
  others(ops: readonly Op[], song: Song): void {
    this.done = movedAlong(this.done, ops, song, invert);
    this.undone = movedAlong(this.undone, ops, song, (own) => own);
  }
}

/**
 * The steps, the next one last, after somebody else's edits. `made` gives the edits that a step will make: only those tell whether it still can. One
 * that takes bars away can't when somebody wrote in them.
 */
function movedAlong(steps: readonly Step[], others: readonly Op[], song: Song, made: (ops: readonly Op[]) => readonly Op[]): Step[] {
  const kept: Step[] = [];
  let over = others;
  let state = outline(song);
  for (const step of steps.toReversed()) {
    const ops = made(step.ops);
    const moved = transform(ops, over, state);
    // A step that ends stays as it is in the song, so the steps behind it have that to pass too: those about the same thing end with it.
    if (moved === null) over = [...invert(ops), ...over];
    else {
      kept.push({ ...step, ops: made(moved.ops) });
      over = moved.over;
    }
    state = applyOutline(state, ops);
  }
  return kept.toReversed();
}
