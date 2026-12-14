import { distance, type Vec2 } from '@mintplayer/mercator-core';
import { isOption, isPoint, type CommandIo, type CommandOption, type CommandRun, type PointRequest, type ValueRequest } from './command-session';
import { sameHeight } from './corner-heights';
import type { GripMove } from './grips';
import { MODIFY_COMMANDS } from './modify-commands';
import type { SelectedEntity } from './selection';

// The hot grip's modes (docs/mercator_PRD.md §5.38, M6): a click makes a grip hot, Enter or Space cycles STRETCH, MOVE,
// ROTATE, SCALE and MIRROR with the hot grip as the base point, Escape leaves. MOVE, ROTATE, SCALE and MIRROR are
// M5b's commands, run on the selection with the base point given; STRETCH is the grip edit.

/** A grip made hot: its entity, and where the grip is. */
export interface HotGrip {
  readonly entity: SelectedEntity;
  readonly at: Vec2;
  /** The height of the corner it is of (docs/mercator_leftovers_PRD.md D30), null for none; absent for a grip that is no corner. */
  readonly height?: number | null;
}

/** The modes, in the order Enter cycles them; each says its name on the command line (`** STRETCH **`). */
export const GRIP_MODES = ['stretch', 'move', 'rotate', 'scale', 'mirror'] as const;
export type GripMode = (typeof GRIP_MODES)[number];

const option = (key: string, alias: string): CommandOption => ({ key, alias });
const BASE = option('base', 'B');
const EXIT = option('exit', 'X');
const COPY = option('copy', 'C');

// Enter: the next mode. A new base point: the mode again from there. eXit: the end.
class NextMode extends Error {}
class GripExit extends Error {}
class NewBase extends Error {
  constructor(readonly base: Vec2) {
    super('A new base point.');
  }
}

/**
 * M5b's command, run for the hot grip's mode: its selection and its base point are given, so it asks only what is left
 * (the second point, the angle, the factor). Every point, angle and distance prompt also takes Enter (the next mode),
 * `Base point` and `eXit`; MOVE also takes `Copy`, which runs COPY from the same base.
 */
function modeIo(io: CommandIo, entities: readonly SelectedEntity[], base: Vec2, extra: readonly CommandOption[]): CommandIo {
  let given = false;
  const decorate = <R extends PointRequest>(request: R): R => ({ ...request, enter: true, options: [...(request.options ?? []), ...extra, BASE, EXIT] });
  const settle = async <T>(asked: Promise<T>, prompt: string): Promise<T> => {
    const answer = await asked;
    // COPY's repeating prompt ends on Enter, as it does outside a grip; any other Enter is the next mode.
    if (answer === null) {
      if (prompt === 'secondPointExit') return answer;
      throw new NextMode();
    }
    if (isOption(answer, 'exit')) throw new GripExit();
    if (isOption(answer, 'base')) {
      const point = await io.point({ prompt: 'gripBase' });
      if (isPoint(point)) throw new NewBase(point);
      throw new GripExit();
    }
    return answer;
  };
  return {
    ...io,
    select: () => Promise.resolve([...entities]),
    point: (request) => {
      // The hot grip is the base point of MOVE, ROTATE and SCALE, and the first point of MIRROR's line.
      if (!given && (request.prompt === 'basePoint' || request.prompt === 'mirrorFirst')) {
        given = true;
        return Promise.resolve(base);
      }
      return settle(io.point(decorate(request)), request.prompt);
    },
    angle: (request: ValueRequest) => settle(io.angle(decorate(request)), request.prompt),
    distance: (request: ValueRequest) => settle(io.distance(decorate(request)), request.prompt),
  };
}

/**
 * STRETCH: the hot grips move by the displacement from the base point to the point picked; `Copy` stretches copies
 * instead, one for each point, until Enter. Several hot grips (Shift-click) move together.
 *
 * A corner alone has a height too (docs/mercator_leftovers_PRD.md D30): it keeps its own, takes that of the shape it is put on, or
 * the Z that is typed, also where it stays in its place. One without a height takes none from a shape.
 */
async function stretch(io: CommandIo, hot: readonly HotGrip[], base: Vec2): Promise<void> {
  const entities = [...new Map(hot.map((h) => [h.entity.handle, h.entity])).values()];
  const own = hot.length === 1 ? hot[0].height : undefined;
  let copy = false;
  for (;;) {
    const at = await io.point({
      prompt: 'gripStretch',
      from: base,
      enter: true,
      options: copy ? [BASE, EXIT] : [BASE, COPY, EXIT],
      ...(own === undefined ? {} : { corner: { height: own, takes: own !== null, alone: true } }),
      preview: (cursor) => [{ kind: 'line', from: base, to: cursor }],
    });
    if (at === null) {
      // Copies placed end on Enter; otherwise it is the next mode.
      if (copy) return;
      throw new NextMode();
    }
    if (isOption(at, 'exit')) throw new GripExit();
    if (isOption(at, 'copy')) {
      copy = true;
      continue;
    }
    if (isOption(at, 'base')) {
      const point = await io.point({ prompt: 'gripBase' });
      if (!isPoint(point)) throw new GripExit();
      throw new NewBase(point);
    }
    if (!isPoint(at)) return;
    const dx = at[0] - base[0];
    const dy = at[1] - base[1];
    const height = own === undefined ? undefined : io.height?.();
    const raised = own !== undefined && height !== undefined && !sameHeight(own, height) ? { height } : {};
    if (distance(at, base) > 0 || 'height' in raised) {
      // Alt at the point detaches the linked vertices instead of moving their nodes (§5.42).
      const alt = io.altHeld?.() === true;
      const grips: GripMove[] = hot.map((h) => ({ handle: h.entity.handle, at: h.at, to: [h.at[0] + dx, h.at[1] + dy], ...(alt ? { detach: true as const } : {}), ...raised }));
      io.modify('stretch', entities, { kind: 'grip', grips, copy });
    }
    if (!copy) return;
  }
}

/**
 * The command a hot grip starts: STRETCH first, Enter (or Space) for the next mode. `selection` is every entity
 * selected, which MOVE, ROTATE, SCALE and MIRROR change; `hot` the grips made hot, which STRETCH moves. The first hot
 * grip is the base point.
 */
export function gripCommand(hot: readonly HotGrip[], selection: readonly SelectedEntity[]): CommandRun {
  return async (io) => {
    if (hot.length === 0) return;
    let mode = 0;
    let base: Vec2 = hot[0].at;
    for (;;) {
      const name = GRIP_MODES[mode];
      io.say(`grip${name.charAt(0).toUpperCase()}${name.slice(1)}`);
      try {
        if (name === 'stretch') await stretch(io, hot, base);
        else {
          const command = MODIFY_COMMANDS.find((c) => c.id === name);
          if (command === undefined) return;
          await runMode(io, command.run, selection, base, name === 'move');
        }
        return;
      } catch (error) {
        if (error instanceof NextMode) mode = (mode + 1) % GRIP_MODES.length;
        else if (error instanceof NewBase) base = error.base;
        else if (error instanceof GripExit) return;
        else throw error;
      }
    }
  };
}

// MOVE's Copy option runs COPY from the same base instead: `Copy` is a request for it, caught here.
class CopyInstead extends Error {}

async function runMode(io: CommandIo, run: CommandRun, selection: readonly SelectedEntity[], base: Vec2, movable: boolean): Promise<void> {
  if (!movable) return run(modeIo(io, selection, base, []));
  try {
    const wrapped = modeIo(io, selection, base, [COPY]);
    const point = wrapped.point.bind(wrapped);
    await run({
      ...wrapped,
      point: async (request) => {
        const answer = await point(request);
        if (isOption(answer, 'copy')) throw new CopyInstead();
        return answer;
      },
    });
  } catch (error) {
    if (!(error instanceof CopyInstead)) throw error;
    const copy = MODIFY_COMMANDS.find((c) => c.id === 'copy');
    if (copy !== undefined) await copy.run(modeIo(io, selection, base, []));
  }
}
