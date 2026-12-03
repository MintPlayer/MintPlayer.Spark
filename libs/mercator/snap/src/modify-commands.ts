import { mirrorAcross, rotationAbout, scalingAbout, transformDraft, translation, type Draft, type Similarity } from '@mintplayer/mercator-cad';
import { distance, GEOMETRY_TOLERANCE, type CommandInfo, type Vec2 } from '@mintplayer/mercator-core';
import { isOption, isPoint, type CommandIo, type CommandOption, type CommandRun } from './command-session';
import type { SelectedEntity } from './selection';

// The modify tools (docs/mercator_PRD.md §5.37): each takes the selection made before it, or asks for one, and changes
// the entities as one undoable step, as AutoCAD's prompts go.

/** A modify command in the registry: its id, group and aliases, and what it runs. */
export interface ModifyCommand extends CommandInfo {
  readonly run: CommandRun;
}

const option = (key: string, alias: string): CommandOption => ({ key, alias });
const DISPLACEMENT = option('displacement', 'D');
const COPY = option('copy', 'C');
const REFERENCE = option('reference', 'R');
const YES = option('yes', 'Y');
const NO = option('no', 'N');

/** ERASE: the selection goes. */
async function erase(io: CommandIo): Promise<void> {
  const entities = await io.select({ prompt: 'selectObjects' });
  if (entities.length > 0) io.modify('erase', entities, { kind: 'erase' });
}

/** The selection, and its preview through a transform: its outlines moved (M5b). */
async function selected(io: CommandIo): Promise<{ entities: SelectedEntity[]; preview: (m: Similarity | null) => Draft[] } | null> {
  const entities = await io.select({ prompt: 'selectObjects' });
  if (entities.length === 0) return null;
  const outlines = io.outlines(entities);
  return { entities, preview: (m) => (m === null ? [] : outlines.map((draft) => transformDraft(draft, m))) };
}

const moveBy = (from: Vec2, to: Vec2): Similarity => translation(to[0] - from[0], to[1] - from[1]);

/**
 * MOVE and COPY: a base point and a second point, or `Displacement` typed. MOVE's Enter at the second point takes the
 * base point as the displacement, as AutoCAD's does; COPY places a copy at each second point, relative to the base,
 * until Enter (each copy its own step).
 */
function moveOrCopy(copy: boolean): CommandRun {
  return async (io) => {
    const name = copy ? 'copy' : 'move';
    const selection = await selected(io);
    if (selection === null) return;
    const { entities, preview } = selection;
    const base = await io.point({ prompt: 'basePoint', options: [DISPLACEMENT] });
    if (isOption(base, 'displacement')) {
      const by = await io.point({ prompt: 'displacement', preview: (cursor) => preview(translation(cursor[0], cursor[1])) });
      if (isPoint(by)) io.modify(name, entities, { kind: 'transform', matrix: translation(by[0], by[1]), copy });
      return;
    }
    if (!isPoint(base)) return;
    const second = await io.point({ prompt: 'secondPointDisplacement', from: base, enter: true, preview: (cursor) => preview(moveBy(base, cursor)) });
    if (second === null) {
      io.modify(name, entities, { kind: 'transform', matrix: translation(base[0], base[1]), copy });
      return;
    }
    if (!isPoint(second)) return;
    io.modify(name, entities, { kind: 'transform', matrix: moveBy(base, second), copy });
    if (!copy) return;
    for (;;) {
      const next = await io.point({ prompt: 'secondPointExit', from: base, enter: true, preview: (cursor) => preview(moveBy(base, cursor)) });
      if (!isPoint(next)) return;
      io.modify(name, entities, { kind: 'transform', matrix: moveBy(base, next), copy });
    }
  };
}

/**
 * ROTATE: a base point, then the angle: typed, a turn counter-clockwise in the readout's unit; picked, the direction to
 * the point. `Copy` keeps the source; `Reference` turns from a reference angle to a new one.
 */
async function rotate(io: CommandIo): Promise<void> {
  const selection = await selected(io);
  if (selection === null) return;
  const { entities, preview } = selection;
  const base = await io.point({ prompt: 'basePoint' });
  if (!isPoint(base)) return;
  let copy = false;
  for (;;) {
    const turn = await io.angle({
      prompt: 'rotationAngle',
      from: base,
      turn: true,
      options: copy ? [REFERENCE] : [COPY, REFERENCE],
      preview: (cursor) => preview(distance(base, cursor) > GEOMETRY_TOLERANCE ? rotationAbout(base, Math.atan2(cursor[1] - base[1], cursor[0] - base[0])) : null),
    });
    if (isOption(turn, 'copy')) {
      copy = true;
      continue;
    }
    if (isOption(turn, 'reference')) {
      const reference = await io.angle({ prompt: 'referenceAngle', from: base, turn: true, default: 0 });
      if (typeof reference !== 'number') return;
      const to = await io.angle({
        prompt: 'newAngle',
        from: base,
        turn: true,
        default: 0,
        preview: (cursor) => preview(rotationAbout(base, Math.atan2(cursor[1] - base[1], cursor[0] - base[0]) - reference)),
      });
      if (typeof to === 'number') io.modify('rotate', entities, { kind: 'transform', matrix: rotationAbout(base, to - reference), copy });
      return;
    }
    if (typeof turn === 'number') io.modify('rotate', entities, { kind: 'transform', matrix: rotationAbout(base, turn), copy });
    return;
  }
}

/**
 * SCALE: a base point, then the factor: typed, or a pick's distance from the base point. `Copy` keeps the source;
 * `Reference` scales a reference length to a new one. A factor not above 0 asks again.
 */
async function scale(io: CommandIo): Promise<void> {
  const selection = await selected(io);
  if (selection === null) return;
  const { entities, preview } = selection;
  const base = await io.point({ prompt: 'basePoint' });
  if (!isPoint(base)) return;
  const scaled = (factor: number) => (factor > GEOMETRY_TOLERANCE ? scalingAbout(base, factor) : null);
  let copy = false;
  for (;;) {
    const factor = await io.distance({
      prompt: 'scaleFactor',
      from: base,
      options: copy ? [REFERENCE] : [COPY, REFERENCE],
      preview: (cursor) => preview(scaled(distance(base, cursor))),
    });
    if (isOption(factor, 'copy')) {
      copy = true;
      continue;
    }
    if (isOption(factor, 'reference')) {
      const reference = await positive(io, 'referenceLength', base, 1);
      if (reference === null) return;
      const length = await positive(io, 'newLength', base, undefined, (cursor) => preview(scaled(distance(base, cursor) / reference)));
      if (length !== null) io.modify('scale', entities, { kind: 'transform', matrix: scalingAbout(base, length / reference), copy });
      return;
    }
    if (typeof factor !== 'number') return;
    if (!(factor > GEOMETRY_TOLERANCE)) {
      io.say('notPositive');
      continue;
    }
    io.modify('scale', entities, { kind: 'transform', matrix: scalingAbout(base, factor), copy });
    return;
  }
}

// A length above 0 from `from`, asked again until it is one; null when the prompt ends otherwise.
async function positive(io: CommandIo, prompt: string, from: Vec2, fallback?: number, preview?: (cursor: Vec2) => Draft[]): Promise<number | null> {
  for (;;) {
    const length = await io.distance({ prompt, from, default: fallback, preview });
    if (typeof length !== 'number') return null;
    if (length > GEOMETRY_TOLERANCE) return length;
    io.say('notPositive');
  }
}

/** MIRROR: across the line through two points; "Erase source objects?" No keeps them, so the mirror is a copy. */
async function mirror(io: CommandIo): Promise<void> {
  const selection = await selected(io);
  if (selection === null) return;
  const { entities, preview } = selection;
  const first = await io.point({ prompt: 'mirrorFirst' });
  if (!isPoint(first)) return;
  const second = await io.point({
    prompt: 'mirrorSecond',
    from: first,
    preview: (cursor) => preview(distance(first, cursor) > GEOMETRY_TOLERANCE ? mirrorAcross(first, cursor) : null),
  });
  if (!isPoint(second)) return;
  if (!(distance(first, second) > GEOMETRY_TOLERANCE)) {
    io.say('samePoints');
    return;
  }
  const erase = await io.choice({ prompt: 'eraseSource', options: [YES, NO], default: 'no' });
  if (erase === null) return;
  io.modify('mirror', entities, { kind: 'transform', matrix: mirrorAcross(first, second), copy: erase !== 'yes' });
}

/** The modify commands, in the Modify menu's order, with AutoCAD's aliases. */
export const MODIFY_COMMANDS: readonly ModifyCommand[] = [
  { id: 'erase', group: 'modify', aliases: ['E'], run: erase },
  { id: 'move', group: 'modify', aliases: ['M'], run: moveOrCopy(false) },
  { id: 'copy', group: 'modify', aliases: ['CO', 'CP'], run: moveOrCopy(true) },
  { id: 'rotate', group: 'modify', aliases: ['RO'], run: rotate },
  { id: 'scale', group: 'modify', aliases: ['SC'], run: scale },
  { id: 'mirror', group: 'modify', aliases: ['MI'], run: mirror },
];
