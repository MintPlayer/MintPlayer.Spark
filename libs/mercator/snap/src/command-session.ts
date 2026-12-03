import type { Draft } from '@mintplayer/mercator-cad';
import { parsePointEntry, type Vec2 } from '@mintplayer/mercator-core';
import type { MeasureContext, MeasureCursor } from './measure-tool';

// Drafting commands (D30, PRD §5.34): a command is an async function that awaits its points from the page, through a
// session the page drives like its measuring tool: the pointer hovers and picks, the command line types, Enter and
// Escape end.

/** Escape: the command ends where it is, quietly. What it drew stays, each its own undoable step. */
export class CommandCancelled extends Error {
  constructor() {
    super('The command was cancelled.');
  }
}

/** A keyword option at a prompt: its key (the page names it) and the alias typed for it (`C` for close). */
export interface CommandOption {
  readonly key: string;
  readonly alias: string;
}

/** A command's request for a point. */
export interface PointRequest {
  /** The prompt's key: the page names it. */
  readonly prompt: string;
  /** Where a rubber band, relative input (`@`) and direct distance start: the command's last point. */
  readonly from?: Vec2;
  readonly options?: readonly CommandOption[];
  /** Whether Enter (or an empty line) ends the prompt: the answer is null. */
  readonly enter?: boolean;
  /** What the command would draw with its point at the cursor. */
  readonly preview?: (cursor: Vec2) => readonly Draft[];
}

/** A point (picked at the snap, or typed), an option chosen, or null for Enter. */
export type PointAnswer = Vec2 | { readonly option: string } | null;

/** Whether an answer is the option `key`. */
export const isOption = (answer: PointAnswer, key: string): boolean => answer !== null && !Array.isArray(answer) && (answer as { option: string }).option === key;

/** Whether an answer is a point. */
export const isPoint = (answer: PointAnswer): answer is Vec2 => Array.isArray(answer);

/** What a command can do. */
export interface CommandIo {
  /** Waits for a point; rejects with {@link CommandCancelled} on Escape. */
  point(request: PointRequest): Promise<PointAnswer>;
  /** Adds entities as one undoable command (D12, §5.33). */
  draw(name: string, drafts: readonly Draft[]): void;
  /** Undoes the last command: a command's own Undo option (LINE's U). */
  undo(): void;
}

export type CommandRun = (io: CommandIo) => Promise<void>;

/** The page, to a session: where its entities go, and that it changed (a new prompt, or the end). */
export interface CommandHost {
  draw(name: string, drafts: readonly Draft[]): void;
  undo(): void;
  changed(): void;
}

/**
 * A drafting command while it runs: its prompt, and the cursor at the object snap. `hover` and `pick` have the
 * measuring tool's shape (§5.24), so the page's pointer path and its snaps serve both.
 */
export class CommandSession {
  snapping = true;
  cursor: MeasureCursor | null = null;
  /** The prompt awaiting an answer; null between prompts and once ended. */
  request: PointRequest | null = null;
  done = false;
  /** Settles when the command ends; rejects only on an error of the command's own, not on Escape. */
  readonly ended: Promise<void>;
  private answer: ((value: PointAnswer) => void) | null = null;
  private cancel: ((error: CommandCancelled) => void) | null = null;

  constructor(
    readonly id: string,
    run: CommandRun,
    private readonly host: CommandHost,
  ) {
    const io: CommandIo = {
      point: (request) =>
        new Promise<PointAnswer>((resolve, reject) => {
          if (this.done) {
            reject(new CommandCancelled());
            return;
          }
          this.request = request;
          this.answer = resolve;
          this.cancel = reject;
          host.changed();
        }),
      draw: (name, drafts) => host.draw(name, drafts),
      undo: () => host.undo(),
    };
    // Started in a microtask, so the caller holds the session before its first prompt.
    this.ended = Promise.resolve()
      .then(() => run(io))
      .then(
        () => this.finish(),
        (error: unknown) => {
          this.finish();
          if (!(error instanceof CommandCancelled)) throw error;
        },
      );
  }

  hover(world: Vec2 | null, context: MeasureContext): void {
    this.cursor = world === null || this.request === null ? null : this.locate(world, context);
  }

  /** A click: the point at the snap within the aperture, or where it is. */
  pick(world: Vec2, context: MeasureContext): void {
    if (this.request === null) return;
    this.respond(this.locate(world, context).point);
  }

  /** Enter, or a right click: ends a prompt that allows it. True when it did. */
  enter(): boolean {
    if (this.request?.enter !== true) return false;
    this.respond(null);
    return true;
  }

  /**
   * A line typed: empty is Enter, then an option's alias or key, then a point (`parsePointEntry`), the angles read by
   * `angle`. False when it is none of these: the prompt stays.
   */
  type(text: string, angle: (text: string) => number | null): boolean {
    const request = this.request;
    if (request === null) return false;
    const t = text.trim();
    if (t === '') return this.enter();
    const upper = t.toUpperCase();
    const option = request.options?.find((o) => o.alias.toUpperCase() === upper || o.key.toUpperCase() === upper);
    if (option !== undefined) {
      this.respond({ option: option.key });
      return true;
    }
    const point = parsePointEntry(t, { last: request.from ?? null, cursor: this.cursor?.point ?? null, angle });
    if (point === null) return false;
    this.respond(point);
    return true;
  }

  /** Escape: the command ends. */
  escape(): void {
    const cancel = this.cancel;
    this.answer = null;
    this.cancel = null;
    this.request = null;
    cancel?.(new CommandCancelled());
  }

  /** What the command would draw with its point at the cursor. */
  preview(): readonly Draft[] {
    const preview = this.request?.preview;
    const cursor = this.cursor;
    return preview === undefined || cursor === null ? [] : preview(cursor.point);
  }

  private respond(value: PointAnswer): void {
    const answer = this.answer;
    if (answer === null) return;
    this.answer = null;
    this.cancel = null;
    this.request = null;
    answer(value);
  }

  private finish(): void {
    this.done = true;
    this.request = null;
    this.answer = null;
    this.cancel = null;
    this.cursor = null;
    this.host.changed();
  }

  private locate(world: Vec2, context: MeasureContext): MeasureCursor {
    const from = this.request?.from;
    const snap = this.snapping ? context.snaps.snap(world, context.radius, from === undefined ? {} : { from }, context.drawn, context.hidden, context.edits) : null;
    return { point: snap?.point ?? world, snap, closes: false };
  }
}

/** Steps a full turn takes in a preview's arcs. */
const STEPS_PER_TURN = 64;

// The points of an arc from `start`, counter-clockwise by `sweep` (clockwise when negative), the ends included.
function arcPoints(center: Vec2, radius: number, start: number, sweep: number): Vec2[] {
  const steps = Math.max(1, Math.ceil((STEPS_PER_TURN * Math.abs(sweep)) / (2 * Math.PI)));
  const points: Vec2[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = start + (sweep * i) / steps;
    points.push([center[0] + radius * Math.cos(a), center[1] + radius * Math.sin(a)]);
  }
  return points;
}

/**
 * The preview's outlines (§5.34): each draft as polylines in drawing units, arcs in 64 steps a turn. A ray and a
 * construction line reach `reach` from their point, past the view when the page gives its size.
 */
export function previewOutlines(drafts: readonly Draft[], reach: number): Vec2[][] {
  const outlines: Vec2[][] = [];
  for (const draft of drafts) {
    switch (draft.kind) {
      case 'point':
        outlines.push([draft.at]);
        break;
      case 'line':
        outlines.push([draft.from, draft.to]);
        break;
      case 'circle':
        outlines.push(arcPoints(draft.center, draft.radius, 0, 2 * Math.PI));
        break;
      case 'arc': {
        let sweep = draft.end - draft.start;
        while (sweep <= 0) sweep += 2 * Math.PI;
        outlines.push(arcPoints(draft.center, draft.radius, draft.start, sweep));
        break;
      }
      case 'polyline': {
        const vertices = draft.vertices;
        const points: Vec2[] = [];
        const segments = draft.closed ? vertices.length : vertices.length - 1;
        for (let i = 0; i < segments; i++) {
          const [ax, ay, bulge] = vertices[i];
          const [bx, by] = vertices[(i + 1) % vertices.length];
          if (i === 0) points.push([ax, ay]);
          if (bulge === 0) {
            points.push([bx, by]);
            continue;
          }
          // The arc through both ends: its sweep is 4·atan(bulge), its centre off the chord's middle.
          const sweep = 4 * Math.atan(bulge);
          const chord = Math.hypot(bx - ax, by - ay);
          const radius = chord / (2 * Math.sin(Math.abs(sweep) / 2));
          const towards = (chord / 2) / Math.tan(sweep / 2);
          const cx = (ax + bx) / 2 - (towards * (by - ay)) / chord;
          const cy = (ay + by) / 2 + (towards * (bx - ax)) / chord;
          const start = Math.atan2(ay - cy, ax - cx);
          points.push(...arcPoints([cx, cy], radius, start, sweep).slice(1));
        }
        if (points.length === 0 && vertices.length > 0) points.push([vertices[0][0], vertices[0][1]]);
        outlines.push(points);
        break;
      }
      case 'ray': {
        const [ux, uy] = unit(draft.direction);
        outlines.push([draft.from, [draft.from[0] + ux * reach, draft.from[1] + uy * reach]]);
        break;
      }
      case 'xline': {
        const [ux, uy] = unit(draft.direction);
        const [x, y] = draft.through;
        outlines.push([
          [x - ux * reach, y - uy * reach],
          [x + ux * reach, y + uy * reach],
        ]);
        break;
      }
    }
  }
  return outlines;
}

function unit(direction: readonly [number, number]): Vec2 {
  const length = Math.hypot(direction[0], direction[1]);
  return length > 0 ? [direction[0] / length, direction[1] / length] : [1, 0];
}
