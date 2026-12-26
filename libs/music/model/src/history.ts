import type { Op } from './ops';
import { invert, rebase } from './ops';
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

  /**
   * Somebody else made these edits to `song`. A step that they end takes along the older ones that are about the same thing: those were made before it,
   * so without it they don't fit any more.
   */
  others(ops: readonly Op[], song: Song): void {
    // The last step is made on the song as it is. Older ones and undone ones are about earlier songs, but where the clips are is all that is read of it.
    this.done = keepable(this.done.toReversed(), ops, song).toReversed();
    this.undone = keepable(this.undone.toReversed(), ops, song).toReversed();
  }
}

const touched = (step: Step): readonly string[] =>
  step.ops.flatMap((op) => {
    if (op.type === 'record') return [`${op.track}/${op.id}`];
    if (op.type === 'track') return [`${op.track}/`];
    return op.type === 'song' ? Object.keys(op.after) : [];
  });

function keepable(steps: readonly Step[], over: readonly Op[], song: Song): Step[] {
  const lost = new Set<string>();
  const kept: Step[] = [];
  for (const step of steps) {
    const names = touched(step);
    const ops = names.some((name) => lost.has(name)) ? null : rebase(step.ops, over, song);
    if (ops === null) for (const name of names) lost.add(name);
    else kept.push({ ...step, ops });
  }
  return kept;
}
