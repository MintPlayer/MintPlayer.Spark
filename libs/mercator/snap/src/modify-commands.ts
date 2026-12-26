import { mirrorAcross, rotationAbout, scalingAbout, transformDraft, translation, type Draft, type Similarity } from '@mintplayer/mercator-cad';
import {
  arcOf,
  arcSegment,
  distance,
  dot,
  GEOMETRY_TOLERANCE,
  normalize,
  normalizeAngle,
  polar,
  projectOnLine,
  reverseSegment,
  segmentLength,
  sub,
  TAU,
  type CombineHow,
  type CommandInfo,
  type Segment,
  type Vec2,
} from '@mintplayer/mercator-core';
import type { KernelOp } from './kernel-edits';
import { alignSimilarity, polarMatrices, rectangularMatrices, type Place } from './more-modify';
import { isOption, isPoint, type CommandIo, type CommandOption, type CommandRun, type PickedObject } from './command-session';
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
const THROUGH = option('through', 'T');
const RADIUS = option('radius', 'R');
/** Connect's Both (line tools PRD S3): the next object comes to the meeting point too, as a double-click on it does. */
const BOTH = option('both', 'B');
/** Each line keeps its own slope (docs/mercator_leftovers_PRD.md D2): Shift at the click, or this option on a touch screen. */
const OWN_SLOPES = option('ownSlopes', 'O');
const FIRST = option('first', 'F');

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

// The kernel's tools (M5c): each names the entities it works on, and the worker runs S8's kernel on the real entities.

const isPicked = (answer: unknown): answer is PickedObject => typeof answer === 'object' && answer !== null && 'curve' in answer;
const entityOf = (picked: PickedObject): SelectedEntity => ({ handle: picked.id, cell: picked.cell });

/**
 * A length: typed, or the distance between two points picked (a first point, then a second); null when the prompt ends
 * otherwise. Asked again while it is not above 0. `through` is the option's key when the prompt offers one.
 */
async function lengthOf(io: CommandIo, prompt: string, second: string, options: readonly CommandOption[] = [], fallback?: number): Promise<number | { option: string } | null> {
  for (;;) {
    const answer = await io.length({ prompt, options, default: fallback });
    if (typeof answer === 'number') {
      if (answer > GEOMETRY_TOLERANCE) return answer;
      io.say('notPositive');
    } else if (isPoint(answer)) {
      const to = await io.distance({ prompt: second, from: answer });
      if (typeof to === 'number' && to > GEOMETRY_TOLERANCE) return to;
      if (typeof to === 'number') io.say('notPositive');
      else return null;
    } else if (answer !== null && 'option' in answer) return answer;
    else return null;
  }
}

/**
 * OFFSET: a distance (typed, or two points), or `Through`; then an object and the side, until Enter. Each is its own step.
 */
async function offset(io: CommandIo): Promise<void> {
  const by = await lengthOf(io, 'offsetDistance', 'offsetDistanceSecond', [THROUGH]);
  if (by === null) return;
  const through = typeof by !== 'number';
  for (;;) {
    const picked = await io.object({ prompt: 'offsetObject', enter: true });
    if (!isPicked(picked)) return;
    const side = await io.point({ prompt: through ? 'offsetThrough' : 'offsetSide', ...(through ? {} : { indicates: true as const }) });
    if (!isPoint(side)) return;
    io.modify('offset', [entityOf(picked)], { kind: 'kernel', op: { op: 'offset', side, distance: typeof by === 'number' ? by : null } });
  }
}

/**
 * TRIM and EXTEND, in AutoCAD's Quick mode: every drawn curve cuts or bounds, so there are no edges to select first. A
 * pick trims or extends the object where it was picked, until Enter; Shift at the pick does the other.
 */
function trimOrExtend(trim: boolean): CommandRun {
  return async (io) => {
    for (;;) {
      const picked = await io.object({ prompt: trim ? 'trimObject' : 'extendObject', enter: true });
      if (!isPicked(picked)) return;
      const entity = entityOf(picked);
      const trims = trim !== picked.shift;
      const edges = [...io.edgesNear(entity)];
      io.modify(trims ? 'trim' : 'extend', [entity], {
        kind: 'kernel',
        op: trims ? { op: 'trim', pick: picked.point, edges } : { op: 'extend', pick: picked.point, boundaries: edges },
      });
    }
  };
}

/** FILLET: two lines or arcs, rounded with the radius (`Radius` sets it; 0 meets them at a corner). */
async function fillet(io: CommandIo): Promise<void> {
  let radius = 0;
  for (;;) {
    const first = await io.object({ prompt: 'filletFirst', options: [RADIUS], enter: true });
    if (isOption(first, 'radius')) {
      const r = await lengthOf(io, 'filletRadius', 'filletRadiusSecond', [], radius);
      if (typeof r === 'number') radius = r;
      continue;
    }
    if (!isPicked(first)) return;
    const second = await io.object({ prompt: 'filletSecond' });
    if (!isPicked(second)) return;
    if (second.id === first.id) {
      io.say('filletSame');
      return;
    }
    io.modify('fillet', [entityOf(first), entityOf(second)], { kind: 'kernel', op: { op: 'fillet', picks: [first.point, second.point], radius } });
    return;
  }
}

/** The segment a line or arc draft is, for a host that gives no chain of the entity. */
function segmentOfDraft(draft: Draft): Segment | null {
  if (draft.kind === 'line') return { a: [draft.from[0], draft.from[1]], b: [draft.to[0], draft.to[1]], bulge: 0 };
  if (draft.kind === 'arc') {
    const sweep = normalizeAngle(draft.end - draft.start);
    return arcSegment(draft.center, draft.radius, draft.start, sweep > 1e-12 ? sweep : TAU);
  }
  return null;
}

/** The end segment of an open chain, whose last point moves: how its carrier holds a point, measures a change and gives the end for one. */
function extendCarrier(chain: readonly Segment[]) {
  const end = chain[chain.length - 1];
  const length = chain.reduce((sum, s) => sum + segmentLength(s), 0);
  const arc = arcOf(end);
  if (arc === null) {
    const u = normalize(sub(end.b, end.a));
    const segment = segmentLength(end);
    return {
      length,
      hold: (p: Vec2): Vec2 => projectOnLine(p, end.a, end.b),
      deltaOf: (p: Vec2): number => dot(sub(p, end.b), u),
      at: (delta: number): Vec2 | null => (segment + delta > GEOMETRY_TOLERANCE ? [end.b[0] + u[0] * delta, end.b[1] + u[1] * delta] : null),
      draft: (to: Vec2): Draft => ({ kind: 'line', from: end.a, to }),
    };
  }
  const sign = Math.sign(arc.sweep);
  const endAngle = arc.startAngle + arc.sweep;
  const headingOf = (p: Vec2): number => Math.atan2(p[1] - arc.center[1], p[0] - arc.center[0]);
  return {
    length,
    hold: (p: Vec2): Vec2 => polar(arc.center, headingOf(p), arc.radius),
    deltaOf: (p: Vec2): number => {
      const turned = normalizeAngle(sign * (headingOf(p) - endAngle));
      return (turned > Math.PI ? turned - TAU : turned) * arc.radius;
    },
    at: (delta: number): Vec2 | null => {
      const sweep = Math.abs(arc.sweep) + delta / arc.radius;
      return !(sweep > 1e-9) || sweep >= TAU - 1e-6 ? null : polar(arc.center, endAngle + (sign * delta) / arc.radius, arc.radius);
    },
    draft: (to: Vec2): Draft => {
      const heading = headingOf(to);
      return sign > 0 ? { kind: 'arc', center: arc.center, radius: arc.radius, start: arc.startAngle, end: heading } : { kind: 'arc', center: arc.center, radius: arc.radius, start: heading, end: arc.startAngle };
    },
  };
}

/**
 * Extend, Pythagoras' Verleng lijn (docs/mercator_line_tools_PRD.md D4, D18 to D20): the object, then its end (a click elsewhere
 * on it takes the nearer end). The end then follows the cursor along its carrier (an arc's circle, a polyline's end segment); a
 * click holds it with the panel's boxes, Δ (the signed change) and L (the new total), and a number typed is Δ. A line that
 * shares the end's node stays where it is, as in Pythagoras. It repeats until Enter.
 */
async function lengthenLine(io: CommandIo): Promise<void> {
  for (;;) {
    const picked = await io.object({ prompt: 'lengthenLineObject', enter: true });
    if (!isPicked(picked)) return;
    if (picked.draft.kind !== 'line' && picked.draft.kind !== 'arc') {
      io.say('lengthenLineKind');
      continue;
    }
    const shape = picked.shape ?? null;
    if (shape !== null && shape.closed) {
      io.say('lengthenClosed');
      continue;
    }
    const own = segmentOfDraft(picked.draft);
    const segments = shape !== null ? shape.segments : own === null ? [] : [own];
    if (segments.length === 0) return;
    const second = await io.point({ prompt: 'lengthenLineEnd', raw: true });
    if (!isPoint(second)) return;
    const first = segments[0].a;
    const last = segments[segments.length - 1].b;
    const atStart = distance(second, first) < distance(second, last);
    // The moving end is the chain's last point.
    const chain = atStart ? segments.map(reverseSegment).reverse() : segments;
    const carrier = extendCarrier(chain);
    const end = chain[chain.length - 1].b;
    const fixed = chain[0].a;
    const to = await io.point({
      prompt: 'lengthenLineTo',
      from: fixed,
      constrain: carrier.hold,
      extend: { fixed, end, length: carrier.length, deltaOf: carrier.deltaOf, at: carrier.at },
      preview: (cursor) => {
        const at = carrier.at(carrier.deltaOf(cursor));
        return at === null ? [] : [carrier.draft(at)];
      },
    });
    if (!isPoint(to)) return;
    io.modify('lengthenLine', [entityOf(picked)], {
      kind: 'kernel',
      op: { op: 'lengthen', mode: 'delta', value: carrier.deltaOf(to), angle: false, pick: end, to: null },
    });
  }
}

/**
 * Verleng and Verkort geselecteerde lijnen (D44): the selection, then the boundary; each line or arc is carried to the
 * boundary's line or circle, extended (`extend`), or cut back to it (`trim`). An extended end takes the boundary's height there,
 * or with Shift the one of its own slope (docs/mercator_leftovers_PRD.md D2); a cut never changes a slope.
 */
function reachSelected(mode: 'extend' | 'trim'): CommandRun {
  return async (io) => {
    const entities = await io.select({ prompt: 'selectObjects' });
    if (entities.length === 0) return;
    if (mode === 'trim') {
      const boundary = await io.object({ prompt: 'reachBoundary' });
      if (isPicked(boundary)) io.modify('trimSelected', entities, { kind: 'kernel', op: { op: 'reach', mode, boundary: boundary.curve } });
      return;
    }
    let boundary = await io.object({ prompt: 'reachBoundaryHeight', options: [OWN_SLOPES] });
    const own = isOption(boundary, 'ownSlopes');
    if (own) boundary = await io.object({ prompt: 'reachBoundary' });
    if (!isPicked(boundary)) return;
    const { id, curve, point, shift } = boundary;
    if (own || shift) {
      io.modify('extendSelected', entities, { kind: 'kernel', op: { op: 'reach', mode, boundary: curve } });
      return;
    }
    // The boundary goes along for its heights, which only the worker has.
    const among = entities.some((entity) => entity.handle === id) ? entities : [...entities, entityOf(boundary)];
    io.modify('extendSelected', among, { kind: 'kernel', op: { op: 'reach', mode, boundary: curve, pick: point, onto: id } });
  };
}

/**
 * Connect, Pythagoras' Verbind/Verkort/Projecteer (docs/mercator_line_tools_PRD.md D2, D26): an object (or a POINT, which is
 * projected), then the object it meets. A comes to where the two meet, nearest the click on B: extended, or cut back with the
 * part that was clicked staying. A double-click on B brings B to the meeting too. A closed A is refused: Remove slice is its
 * tool. The corner gets B's height there, and with Shift each line keeps its own slope (docs/mercator_leftovers_PRD.md D2). It
 * repeats until Enter.
 *
 * A mouse's double-click comes as a click, a second click, and then the same place once more, marked double (styles PRD D7). The
 * first one has connected A by then, and the second took B for the next first object. So a marked pick on the B of the last
 * connection means that one: it is done again, with both (D40).
 */
async function connectTrim(io: CommandIo): Promise<void> {
  let last: { readonly entities: readonly [SelectedEntity, SelectedEntity]; readonly op: Extract<KernelOp, { op: 'connect' }> } | null = null;
  for (;;) {
    const first = await io.object({ prompt: 'connectFirst', enter: true, points: true });
    if (!isPicked(first)) return;
    // The second click found a B that can't be a first object, so the marked one comes here. B can't come along then.
    if (first.double === true && first.id === last?.entities[1].handle) continue;
    if (first.onPoint !== true && first.shape?.closed === true) {
      io.say('connectClosed');
      continue;
    }
    // S3: a double tap cannot mean "both" on touch (its first tap previews), so Both is an option too, and so is Shift's meaning.
    let bothChosen = false;
    let ownChosen = false;
    let second: Awaited<ReturnType<CommandIo['object']>>;
    for (;;) {
      second = await io.object({ prompt: 'connectSecond', options: [...(bothChosen ? [] : [BOTH]), ...(ownChosen ? [] : [OWN_SLOPES])] });
      if (isOption(second, 'both')) bothChosen = true;
      else if (isOption(second, 'ownSlopes')) ownChosen = true;
      else break;
    }
    if (!isPicked(second)) return;
    if (second.double === true && last !== null && second.id === last.entities[1].handle) {
      if (!last.op.both) io.modify('connectTrim', last.entities, { kind: 'kernel', op: { ...last.op, both: true, again: true } });
      last = null;
      continue;
    }
    if (second.id === first.id) {
      io.say('connectSame');
      continue;
    }
    // B is always given: a polyline's true crossings are read from it. Only `both` changes it.
    last = {
      entities: [entityOf(first), entityOf(second)],
      op: {
        op: 'connect',
        picks: [first.point, second.point],
        boundary: second.curve,
        both: bothChosen || second.double === true,
        ...(ownChosen || second.shift ? { ownSlopes: true } : {}),
      },
    };
    io.modify('connectTrim', last.entities, { kind: 'kernel', op: last.op });
  }
}

/**
 * A place on the picked object (D5, D8): a point request. A click on another shape (the plain `nearest` snap, on a shape that is
 * not the object) names that shape's carrier, and the place is where the object crosses it. Anything else, a spot on the object
 * held with its distances, a well-known point, a point off it or a typed coordinate, is a point the kernel takes the nearest
 * point of the object to. Null when the prompt ends otherwise.
 */
async function placeOnObject(io: CommandIo, prompt: string, object: PickedObject, from?: Vec2): Promise<{ place: Place; point: Vec2 } | null> {
  const answer = await io.point({ prompt, indicates: true, ...(from === undefined ? {} : { from }) });
  if (!isPoint(answer)) return null;
  const snap = io.snapped?.() ?? null;
  if (snap !== null && snap.kind === 'nearest' && snap.curve !== null && snap.id !== null && snap.id !== object.id) {
    return { place: { kind: 'curve', curve: snap.curve, pick: answer }, point: answer };
  }
  return { place: { kind: 'point', point: answer }, point: answer };
}

/**
 * Remove slice, Pythagoras' Knip object (D5): the object, then two places; the stretch between them goes. On a closed shape the
 * stretch that holds the click on the object goes. It repeats until Enter.
 */
async function removeSlice(io: CommandIo): Promise<void> {
  for (;;) {
    const picked = await io.object({ prompt: 'removeSliceObject', enter: true });
    if (!isPicked(picked)) return;
    const first = await placeOnObject(io, 'removeSliceFirst', picked);
    if (first === null) return;
    const second = await placeOnObject(io, 'removeSliceSecond', picked, first.point);
    if (second === null) return;
    io.modify('removeSlice', [entityOf(picked)], { kind: 'kernel', op: { op: 'removeSlice', pick: picked.point, places: [first.place, second.place] } });
  }
}

/**
 * Split, Pythagoras' Verdeel object (D8): the object, then one place; a closed one (a circle, a closed polyline) asks a second.
 * The kernel's `junctions` say where the new ends meet. It repeats until Enter.
 */
async function splitObject(io: CommandIo): Promise<void> {
  for (;;) {
    const picked = await io.object({ prompt: 'splitObject', enter: true });
    if (!isPicked(picked)) return;
    const closed = picked.shape?.closed ?? picked.draft.kind === 'circle';
    const first = await placeOnObject(io, 'splitPlace', picked);
    if (first === null) return;
    const places = [first.place];
    if (closed) {
      const second = await placeOnObject(io, 'splitSecond', picked, first.point);
      if (second === null) return;
      places.push(second.place);
    }
    // Linked mode, flipped by Alt at the last place as a drawing's point is (§5.42), gives the new ends a shared node.
    const link = (io.linkMode?.() === true) !== (io.altHeld?.() === true);
    io.modify('split', [entityOf(picked)], { kind: 'kernel', op: { op: 'split', pick: picked.point, places, link } });
  }
}

/**
 * BREAK: the object, whose pick is the first point (`First` picks it again), then the second point. The stretch between
 * them goes; the same point (typed `@0,0`) breaks the object in two there.
 */
async function breakObject(io: CommandIo): Promise<void> {
  const picked = await io.object({ prompt: 'breakObject' });
  if (!isPicked(picked)) return;
  let first = picked.point;
  for (;;) {
    const second = await io.point({ prompt: 'breakSecond', indicates: true, from: first, options: [FIRST] });
    if (isOption(second, 'first')) {
      const again = await io.point({ prompt: 'breakFirst', indicates: true });
      if (!isPoint(again)) return;
      first = again;
      continue;
    }
    if (isPoint(second)) io.modify('break', [entityOf(picked)], { kind: 'kernel', op: { op: 'break', first, second } });
    return;
  }
}

/** JOIN: the selected lines, arcs and polylines chained end to end into the first. */
async function join(io: CommandIo): Promise<void> {
  const entities = await io.select({ prompt: 'selectObjects' });
  if (entities.length < 2) {
    if (entities.length === 1) io.say('joinNothing');
    return;
  }
  io.modify('join', entities, { kind: 'kernel', op: { op: 'join' } });
}

/** UNION and INTERSECT (command UI PRD D38): the selected closed shapes as one, or what they have in common. */
function combine(how: CombineHow): CommandRun {
  return async (io) => {
    const entities = await io.select({ prompt: 'combineShapes' });
    if (entities.length === 0) return;
    if (entities.length === 1) io.say('combineTwo');
    else io.modify(how, entities, { kind: 'kernel', op: { op: 'combine', how, tools: 0 } });
  };
}

/** SUBTRACT: the shapes to keep, then the ones to take away from them. */
async function subtract(io: CommandIo): Promise<void> {
  const kept = await io.select({ prompt: 'subtractFrom' });
  if (kept.length === 0) return;
  const tools = (await io.select({ prompt: 'subtractShapes', fresh: true })).filter((tool) => !kept.some((entity) => entity.handle === tool.handle));
  if (tools.length > 0) io.modify('subtract', [...kept, ...tools], { kind: 'kernel', op: { op: 'combine', how: 'subtract', tools: tools.length } });
}

/** EXPLODE: each selected polyline into its lines and arcs, each insert into its block's entities. */
async function explode(io: CommandIo): Promise<void> {
  const entities = await io.select({ prompt: 'selectObjects' });
  if (entities.length > 0) io.modify('explode', entities, { kind: 'kernel', op: { op: 'explode' } });
}

// The rest of the modify set (M5e, §5.40).

const DISTANCE = option('distance', 'D');
const ANGLE = option('angle', 'A');
const POLYLINE = option('polyline', 'P');
const TRIM = option('trim', 'T');
const NO_TRIM = option('notrim', 'N');
const SPACING = option('spacing', 'S');
const DELTA = option('delta', 'DE');
const PERCENT = option('percent', 'P');
const TOTAL = option('total', 'T');
const DYNAMIC = option('dynamic', 'DY');
const RECTANGULAR = option('rectangular', 'R');
const PATH = option('path', 'PA');
const POLAR = option('polar', 'PO');

/** The properties OVERKILL compares: `Ignore` Yes disregards all of them. */
const GENERAL_PROPERTIES = ['color', 'layer', 'linetype', 'linetypescale', 'lineweight', 'thickness', 'transparency'];

/**
 * A length: typed, or the distance between two points picked. Unlike {@link lengthOf} it may be 0 (`zero`) or negative
 * (`signed`: a spacing down or to the left); null when the prompt ends otherwise, or on an option (returned as it is).
 */
async function lengthValue(
  io: CommandIo,
  prompt: string,
  second: string,
  rule: { zero?: boolean; signed?: boolean; options?: readonly CommandOption[]; fallback?: number } = {},
): Promise<number | { option: string } | null> {
  for (;;) {
    const answer = await io.length({ prompt, options: rule.options, default: rule.fallback });
    let value: number;
    if (typeof answer === 'number') value = answer;
    else if (isPoint(answer)) {
      const to = await io.distance({ prompt: second, from: answer });
      if (typeof to !== 'number') return null;
      value = to;
    } else return answer;
    const fine = rule.signed === true ? (rule.zero === true || Math.abs(value) > GEOMETRY_TOLERANCE) : rule.zero === true ? value >= 0 : value > GEOMETRY_TOLERANCE;
    if (fine) return value;
    io.say('notPositive');
  }
}

/** ARRAYRECT: rows and columns with their spacings; the copies of every cell but the first. */
async function arrayRect(io: CommandIo): Promise<void> {
  const entities = await io.select({ prompt: 'selectObjects' });
  if (entities.length === 0) return;
  const rows = await io.count({ prompt: 'arrayRows', default: 3, min: 1, max: 10_000 });
  if (typeof rows !== 'number') return;
  const columns = await io.count({ prompt: 'arrayColumns', default: 4, min: 1, max: 10_000 });
  if (typeof columns !== 'number') return;
  const rowSpacing = rows > 1 ? await lengthValue(io, 'arrayRowSpacing', 'arrayRowSpacingSecond', { signed: true }) : 0;
  if (typeof rowSpacing !== 'number') return;
  const columnSpacing = columns > 1 ? await lengthValue(io, 'arrayColumnSpacing', 'arrayColumnSpacingSecond', { signed: true }) : 0;
  if (typeof columnSpacing !== 'number') return;
  if (rows * columns === 1) {
    io.say('arrayNothing');
    return;
  }
  io.modify('array', entities, { kind: 'kernel', op: { op: 'copies', matrices: rectangularMatrices(rows, columns, rowSpacing, columnSpacing) } });
}

/** ARRAYPOLAR: a centre, the number of items, the angle to fill (a whole turn by default) and whether the items turn. */
async function arrayPolar(io: CommandIo): Promise<void> {
  const entities = await io.select({ prompt: 'selectObjects' });
  if (entities.length === 0) return;
  const center = await io.point({ prompt: 'arrayCenter' });
  if (!isPoint(center)) return;
  const count = await io.count({ prompt: 'arrayItems', default: 6, min: 2, max: 10_000 });
  if (typeof count !== 'number') return;
  const fill = await io.angle({ prompt: 'arrayFillAngle', from: center, turn: true, default: TAU });
  if (typeof fill !== 'number') return;
  const rotate = await io.choice({ prompt: 'arrayRotateItems', options: [YES, NO], default: 'yes' });
  if (rotate === null) return;
  let base: Vec2 = center;
  if (rotate === 'no') {
    const picked = await io.point({ prompt: 'arrayBase' });
    if (!isPoint(picked)) return;
    base = picked;
  }
  io.modify('array', entities, { kind: 'kernel', op: { op: 'copies', matrices: polarMatrices(center, count, fill, rotate === 'yes', base) } });
}

/** ARRAYPATH: the path, a base point on the items, then their number or spacing; aligned to the path's direction by default. */
async function arrayPath(io: CommandIo): Promise<void> {
  const entities = await io.select({ prompt: 'selectObjects' });
  if (entities.length === 0) return;
  const path = await io.object({ prompt: 'arrayPathObject' });
  if (!isPicked(path)) return;
  const base = await io.point({ prompt: 'arrayBase' });
  if (!isPoint(base)) return;
  let count: number | null = null;
  let spacing: number | null = null;
  const answer = await io.count({ prompt: 'arrayPathCount', options: [SPACING], min: 2, max: 100_000 });
  if (typeof answer === 'number') count = answer;
  else if (isOption(answer, 'spacing')) {
    const by = await lengthValue(io, 'arrayPathSpacing', 'arrayPathSpacingSecond');
    if (typeof by !== 'number') return;
    spacing = by;
  } else return;
  const align = await io.choice({ prompt: 'arrayAlign', options: [YES, NO], default: 'yes' });
  if (align === null) return;
  const items = entities.filter((e) => e.handle !== path.id);
  io.modify('array', [entityOf(path), ...items], { kind: 'kernel', op: { op: 'arrayPath', count, spacing, align: align === 'yes', base } });
}

/** ARRAY: Rectangular, Path or Polar, as AutoCAD asks it. */
async function array(io: CommandIo): Promise<void> {
  const kind = await io.choice({ prompt: 'arrayType', options: [RECTANGULAR, PATH, POLAR], default: 'rectangular' });
  if (kind === 'rectangular') await arrayRect(io);
  else if (kind === 'path') await arrayPath(io);
  else if (kind === 'polar') await arrayPolar(io);
}

/**
 * CHAMFER: two lines, cut at their distances from the corner (`Distance`) or a distance and an angle (`Angle`), with
 * `Trim` or not; `Polyline` chamfers every vertex of the selected polylines. Arcs are refused, as AutoCAD's.
 */
async function chamfer(io: CommandIo): Promise<void> {
  let d1 = 0;
  let d2 = 0;
  let trim = true;
  for (;;) {
    const first = await io.object({ prompt: 'chamferFirst', options: [DISTANCE, ANGLE, POLYLINE, TRIM], enter: true });
    if (isOption(first, 'distance')) {
      const a = await lengthValue(io, 'chamferDistance1', 'chamferDistance1Second', { zero: true, fallback: d1 });
      if (typeof a !== 'number') continue;
      const b = await lengthValue(io, 'chamferDistance2', 'chamferDistance2Second', { zero: true, fallback: a });
      if (typeof b === 'number') [d1, d2] = [a, b];
      continue;
    }
    if (isOption(first, 'angle')) {
      const a = await lengthValue(io, 'chamferLength', 'chamferLengthSecond', { zero: true, fallback: d1 });
      if (typeof a !== 'number') continue;
      const turn = await io.angle({ prompt: 'chamferAngle', from: [0, 0], turn: true, default: Math.PI / 4 });
      if (typeof turn !== 'number') continue;
      if (!(turn > 0 && turn < Math.PI / 2)) {
        io.say('chamferAngleRange');
        continue;
      }
      // The second line is cut by the first distance times the angle's tangent, from the first line.
      [d1, d2] = [a, a * Math.tan(turn)];
      continue;
    }
    if (isOption(first, 'trim')) {
      const mode = await io.choice({ prompt: 'chamferTrim', options: [TRIM, NO_TRIM], default: trim ? 'trim' : 'notrim' });
      if (mode !== null) trim = mode === 'trim';
      continue;
    }
    if (isOption(first, 'polyline')) {
      const entities = await io.select({ prompt: 'selectObjects' });
      if (entities.length > 0) io.modify('chamfer', entities, { kind: 'kernel', op: { op: 'chamferPolyline', d1, d2 } });
      return;
    }
    if (!isPicked(first)) return;
    const second = await io.object({ prompt: 'chamferSecond' });
    if (!isPicked(second)) return;
    if (second.id === first.id) {
      io.say('chamferSame');
      return;
    }
    io.modify('chamfer', [entityOf(first), entityOf(second)], { kind: 'kernel', op: { op: 'chamfer', picks: [first.point, second.point], d1, d2, trim } });
    return;
  }
}

/**
 * STRETCH: the objects, a crossing window (two corners), then a base point and a second point (Enter takes the base point
 * as the displacement). What the window holds of each object moves, §5.40. AutoCAD takes the window from the selection's
 * own crossing; the selection here gives no window, so it is asked.
 */
async function stretch(io: CommandIo): Promise<void> {
  const entities = await io.select({ prompt: 'selectObjects' });
  if (entities.length === 0) return;
  const c1 = await io.point({ prompt: 'stretchCorner', indicates: true });
  if (!isPoint(c1)) return;
  const c2 = await io.point({ prompt: 'stretchOpposite', indicates: true, from: c1 });
  if (!isPoint(c2)) return;
  if (!(Math.abs(c1[0] - c2[0]) > GEOMETRY_TOLERANCE && Math.abs(c1[1] - c2[1]) > GEOMETRY_TOLERANCE)) {
    io.say('samePoints');
    return;
  }
  const base = await io.point({ prompt: 'basePoint' });
  if (!isPoint(base)) return;
  const second = await io.point({ prompt: 'secondPointDisplacement', from: base, enter: true });
  const by: Vec2 | null = second === null ? base : isPoint(second) ? [second[0] - base[0], second[1] - base[1]] : null;
  if (by === null) return;
  const window: Vec2[] = [c1, [c2[0], c1[1]], c2, [c1[0], c2[1]]];
  io.modify('stretch', entities, { kind: 'kernel', op: { op: 'stretch', window, by } });
}

/**
 * LENGTHEN: `DElta` (a length, or `Angle` for an arc), `Percent`, `Total` or `DYnamic`, then objects until Enter; each
 * changes the end nearest the pick.
 */
async function lengthen(io: CommandIo): Promise<void> {
  let mode: 'delta' | 'percent' | 'total' | 'dynamic' | null = null;
  let value = 0;
  let angle = false;
  for (;;) {
    const picked = await io.object({ prompt: 'lengthenObject', options: [DELTA, PERCENT, TOTAL, DYNAMIC], enter: true });
    if (isOption(picked, 'delta')) {
      const by = await lengthValue(io, 'lengthenDelta', 'lengthenDeltaSecond', { signed: true, options: [ANGLE] });
      if (typeof by === 'number') [mode, value, angle] = ['delta', by, false];
      else if (by !== null) {
        const turn = await io.angle({ prompt: 'lengthenDeltaAngle', from: [0, 0], turn: true });
        if (typeof turn === 'number') [mode, value, angle] = ['delta', turn, true];
      }
      continue;
    }
    if (isOption(picked, 'percent') || isOption(picked, 'total')) {
      const percent = isOption(picked, 'percent');
      const by = await lengthValue(io, percent ? 'lengthenPercent' : 'lengthenTotal', percent ? 'lengthenPercentSecond' : 'lengthenTotalSecond');
      if (typeof by === 'number') [mode, value, angle] = [percent ? 'percent' : 'total', by, false];
      continue;
    }
    if (isOption(picked, 'dynamic')) {
      [mode, value, angle] = ['dynamic', 0, false];
      continue;
    }
    if (!isPicked(picked)) return;
    if (mode === null) {
      io.say('lengthenMode');
      continue;
    }
    let to: Vec2 | null = null;
    if (mode === 'dynamic') {
      const point = await io.point({ prompt: 'lengthenDynamicPoint', indicates: true, from: picked.point });
      if (!isPoint(point)) return;
      to = point;
    }
    io.modify('lengthen', [entityOf(picked)], { kind: 'kernel', op: { op: 'lengthen', mode, value, angle, pick: picked.point, to } });
  }
}

/**
 * EXTRUDE (docs/mercator_3d_views_PRD.md D25): how high the selected shapes stand. A closed one is a body with a lid, an open one a wall, and 0
 * makes them flat again. Below 0 they go down.
 */
async function extrude(io: CommandIo): Promise<void> {
  const entities = await io.select({ prompt: 'selectObjects' });
  if (entities.length === 0) return;
  const typed = await io.length({ prompt: 'extrudeHeight' });
  const height = isPoint(typed) ? await io.distance({ prompt: 'offsetDistanceSecond', from: typed }) : typed;
  if (typeof height === 'number') io.modify('extrude', entities, { kind: 'kernel', op: { op: 'extrude', height } });
}

/** REVERSE: the direction of each selected line, arc, polyline and spline. */
async function reverse(io: CommandIo): Promise<void> {
  const entities = await io.select({ prompt: 'selectObjects' });
  if (entities.length > 0) io.modify('reverse', entities, { kind: 'kernel', op: { op: 'reverse' } });
}

/**
 * ALIGN: up to three pairs of a source and a destination point (Enter after the first pair ends), the objects moved, and
 * with two pairs, scaled when asked. A third pair is for 3D and does not change the plan.
 */
async function align(io: CommandIo): Promise<void> {
  const selection = await selected(io);
  if (selection === null) return;
  const pairs: [Vec2, Vec2][] = [];
  while (pairs.length < 3) {
    const source = await io.point({ prompt: 'alignSource', enter: pairs.length > 0 });
    if (!isPoint(source)) break;
    const destination = await io.point({ prompt: 'alignDestination', from: source });
    if (!isPoint(destination)) return;
    pairs.push([source, destination]);
  }
  if (pairs.length === 0) return;
  let scaled = false;
  if (pairs.length >= 2) {
    const answer = await io.choice({ prompt: 'alignScale', options: [YES, NO], default: 'no' });
    if (answer === null) return;
    scaled = answer === 'yes';
  }
  const matrix = alignSimilarity(pairs, scaled);
  if (matrix === null) {
    io.say('samePoints');
    return;
  }
  io.modify('align', selection.entities, { kind: 'transform', matrix, copy: false });
}

/** DIVIDE: an object into equal parts, a point at each division. */
async function divide(io: CommandIo): Promise<void> {
  const picked = await io.object({ prompt: 'divideObject' });
  if (!isPicked(picked)) return;
  const parts = await io.count({ prompt: 'divideCount', min: 2, max: 32_767 });
  if (typeof parts === 'number') io.modify('divide', [entityOf(picked)], { kind: 'kernel', op: { op: 'divide', parts } });
}

/** MEASURE: points at a given length along an object, from the end nearest the pick. */
async function measure(io: CommandIo): Promise<void> {
  const picked = await io.object({ prompt: 'measureObject' });
  if (!isPicked(picked)) return;
  const length = await lengthValue(io, 'measureLength', 'measureLengthSecond');
  if (typeof length === 'number') io.modify('measure', [entityOf(picked)], { kind: 'kernel', op: { op: 'measure', length, pick: picked.point } });
}

/** OVERKILL: duplicates deleted and overlapping collinear lines and concentric arcs merged; `Yes` ignores the general properties. */
async function overkill(io: CommandIo): Promise<void> {
  const entities = await io.select({ prompt: 'selectObjects' });
  if (entities.length === 0) return;
  const ignore = await io.choice({ prompt: 'overkillIgnore', options: [YES, NO], default: 'no' });
  if (ignore === null) return;
  io.modify('overkill', entities, { kind: 'kernel', op: { op: 'overkill', tolerance: GEOMETRY_TOLERANCE, ignore: ignore === 'yes' ? GENERAL_PROPERTIES : [] } });
}

/** The modify commands, in the Modify menu's order, with AutoCAD's aliases. */
export const MODIFY_COMMANDS: readonly ModifyCommand[] = [
  { id: 'erase', group: 'modify', aliases: ['E'], run: erase },
  { id: 'move', group: 'modify', aliases: ['M'], run: moveOrCopy(false) },
  { id: 'copy', group: 'modify', aliases: ['CO', 'CP'], run: moveOrCopy(true) },
  { id: 'rotate', group: 'modify', aliases: ['RO'], run: rotate },
  // `pcb` (docs/mercator_pcb_PRD.md S1, F7): what the command does in a PCB design, symbol or footprint. A scale breaks pad
  // sizes and track widths; a mirror turns a part to the other side; a trim's pieces keep their net.
  { id: 'scale', group: 'modify', aliases: ['SC'], run: scale, pcb: 'refuse' },
  { id: 'mirror', group: 'modify', aliases: ['MI'], run: mirror, pcb: 'guarded' },
  { id: 'offset', group: 'modify', aliases: ['O'], run: offset },
  { id: 'trim', group: 'modify', aliases: ['TR'], run: trimOrExtend(true), pcb: 'guarded' },
  { id: 'extend', group: 'modify', aliases: ['EX'], run: trimOrExtend(false), pcb: 'guarded' },
  { id: 'fillet', group: 'modify', aliases: ['F'], run: fillet, pcb: 'guarded' },
  { id: 'break', group: 'modify', aliases: ['BR'], run: breakObject, pcb: 'guarded' },
  { id: 'join', group: 'modify', aliases: ['J'], run: join, pcb: 'guarded' },
  { id: 'union', group: 'modify', aliases: ['UNI'], run: combine('union'), pcb: 'guarded' },
  { id: 'subtract', group: 'modify', aliases: ['SU'], run: subtract, pcb: 'guarded' },
  { id: 'intersect', group: 'modify', aliases: ['IN'], run: combine('intersect'), pcb: 'guarded' },
  { id: 'explode', group: 'modify', aliases: ['X'], run: explode, pcb: 'guarded' },
  { id: 'array', group: 'modify', aliases: ['AR'], run: array },
  { id: 'arrayrect', group: 'modify', aliases: [], run: arrayRect },
  { id: 'arraypolar', group: 'modify', aliases: [], run: arrayPolar },
  { id: 'arraypath', group: 'modify', aliases: [], run: arrayPath },
  { id: 'chamfer', group: 'modify', aliases: ['CHA'], run: chamfer, pcb: 'guarded' },
  { id: 'stretch', group: 'modify', aliases: ['S'], run: stretch },
  { id: 'lengthen', group: 'modify', aliases: ['LEN'], run: lengthen },
  { id: 'reverse', group: 'modify', aliases: [], run: reverse },
  { id: 'extrude', group: 'modify', aliases: ['EXT'], run: extrude, pcb: 'refuse' },
  { id: 'align', group: 'modify', aliases: ['AL'], run: align },
  // Divide and measure make points along a shape, and overkill could take a pad for a duplicate (PCB PRD S1).
  { id: 'divide', group: 'modify', aliases: ['DIV'], run: divide, pcb: 'refuse' },
  { id: 'measure', group: 'modify', aliases: ['ME'], run: measure, pcb: 'refuse' },
  { id: 'overkill', group: 'modify', aliases: [], run: overkill, pcb: 'refuse' },
  // Pythagoras' own (styles PRD D44), beside AutoCAD's EXTEND, TRIM and FILLET.
  { id: 'lengthenLine', group: 'modify', aliases: [], run: lengthenLine },
  { id: 'extendSelected', group: 'modify', aliases: [], run: reachSelected('extend') },
  { id: 'trimSelected', group: 'modify', aliases: [], run: reachSelected('trim') },
  { id: 'connectTrim', group: 'modify', aliases: [], run: connectTrim },
  // Pythagoras' Knip object and Verdeel object (#804), no aliases: `SPL` is SPLINE's, and their ids start them.
  { id: 'removeSlice', group: 'modify', aliases: [], run: removeSlice },
  { id: 'split', group: 'modify', aliases: [], run: splitObject },
];
