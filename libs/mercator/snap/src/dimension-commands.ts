import { slotFields, type Association, type DimStyle } from '@mintplayer/mercator-annotate';
import type { Draft } from '@mintplayer/mercator-cad';
import { distance, GEOMETRY_TOLERANCE, type Vec2 } from '@mintplayer/mercator-core';
import { currentDimStyle, previewDimension } from './annotation-preview';
import { isOption, isPoint, type CommandIo, type CommandOption, type PickedObject } from './command-session';
import {
  angular2Draft,
  angular3Draft,
  arcLengthDraft,
  baselineDraft,
  baselineSpacingOf,
  continueDraft,
  DIM_STYLE_FIELDS,
  linearDraft,
  mergeOverrides,
  type OverridesDialogData,
  linearRotationFor,
  ordinateDraft,
  quickDimensions,
  radialDraft,
  newDimension,
} from './dimension-plans';
import { associationOfPoints, type PickedPoint } from './dimension-follow';
import { paperToDrawing } from './drawing-units';
import { annotationSpaceOf, paperSizeIn, sheetDimStyle } from './annotation-space';
import type { AnnotateChange, AnnotationHost, DimensionChange, DimensionDraft, DimensionOp, DimStyleOp, NewDimension } from './dimension-ops';
import type { ModifyCommand } from './modify-commands';
import type { SelectedEntity } from './selection';

// The dimension commands (annotation PRD D4, D5, D6, D23, D28; milestones M10, M12): each asks as AutoCAD's do and hands the
// worker one op (`dimension-ops.ts`), which it applies as one undoable command. A picked snap point becomes a reference, so the
// dimension follows its shapes (D6). The preview at the cursor is the builder's own block.

const option = (key: string, alias: string): CommandOption => ({ key, alias });
const TEXT = option('text', 'T');
const ANGLE = option('angle', 'A');
const HORIZONTAL = option('horizontal', 'H');
const VERTICAL = option('vertical', 'V');
const ROTATED = option('rotated', 'R');
const UNDO = option('undo', 'U');
const SELECT = option('select', 'S');
const X_DATUM = option('xdatum', 'X');
const Y_DATUM = option('ydatum', 'Y');
const YES = option('yes', 'Y');
const NO = option('no', 'N');

/** What a dimension command works with: the page's host and the style new dimensions take. Without them the command says so. */
interface Setup {
  readonly host: AnnotationHost;
  readonly style: DimStyle;
  readonly styleName: string | null;
}

function setup(io: CommandIo): Setup | null {
  const host = io.annotation?.() ?? null;
  const drawn = currentDimStyle(host);
  if (host === null || drawn === null) {
    io.say('annotationUnavailable');
    return null;
  }
  // On a sheet the style is the one a dimension there is drawn with: paper sizes, number in millimetres (the worker settles the number by the view).
  const space = annotationSpaceOf(io);
  const style = space?.kind === 'sheet' ? sheetDimStyle(drawn, host.unitsPerMetre?.() ?? 1, space.mmPerUnit, space.mmPerUnit, io.drawingScale?.() ?? null) : drawn;
  return { host, style, styleName: host.currentDimStyle() };
}

const run = (io: CommandIo, name: string, op: DimensionOp, entities: readonly SelectedEntity[] = []): void =>
  io.modify(name, entities, { kind: 'annotate', annotate: { kind: 'dimension', op } });

/** A point picked, with the shape it was snapped to, for the reference (D6). */
async function pickPoint(io: CommandIo, request: Parameters<CommandIo['point']>[0]): Promise<{ point: Vec2; picked: PickedPoint } | { option: string } | null> {
  const answer = await io.point(request);
  if (isPoint(answer)) return { point: answer, picked: { point: answer, snap: io.snapped?.() ?? null } };
  if (answer !== null && typeof answer === 'object' && 'option' in answer) return answer;
  return null;
}

const isPicked = (x: { point: Vec2; picked: PickedPoint } | { option: string } | null): x is { point: Vec2; picked: PickedPoint } => x !== null && 'point' in x;

/** Create the dimension, with the association the picked points give. */
function create(io: CommandIo, name: string, s: Setup, drafts: readonly { draft: DimensionDraft; points: readonly PickedPoint[] }[], text: string): void {
  const items: NewDimension[] = drafts.map(({ draft, points }) => {
    const association: Association | null = associationOfPoints(points, s.host.shapes);
    return newDimension(text === '' ? draft : { ...draft, text }, s.styleName, association);
  });
  run(io, name, { op: 'create', items });
}

/** A curve picked at an object prompt, as the pieces a dimension needs: a line's two ends, or a circle or arc's centre and radius. */
function lineEnds(pick: PickedObject): [Vec2, Vec2] | null {
  const d: Draft = pick.draft;
  return d.kind === 'line' ? [[d.from[0], d.from[1]], [d.to[0], d.to[1]]] : null;
}

function roundOf(pick: PickedObject): { center: Vec2; radius: number } | null {
  const d: Draft = pick.draft;
  if (d.kind === 'circle' || d.kind === 'arc') return { center: [d.center[0], d.center[1]], radius: d.radius };
  return null;
}

/**
 * The place of the dimension line, with [Text], [Angle], and for LINEAR [Horizontal], [Vertical] and [Rotated]. Returns the line's
 * point, the rotation chosen (null: follows the cursor) and the typed text. Enter ends the command.
 */
async function lineWhere(
  io: CommandIo,
  s: Setup,
  kind: 'linear' | 'aligned',
  first: Vec2,
  second: Vec2,
): Promise<{ at: Vec2; rotation: number | null; text: string; picked: PickedPoint } | null> {
  let rotation: number | null = null;
  let text = '';
  const options = kind === 'linear' ? [TEXT, ANGLE, HORIZONTAL, VERTICAL, ROTATED] : [TEXT, ANGLE];
  for (;;) {
    const answer = await pickPoint(io, {
      prompt: kind === 'linear' ? 'dimLinePosition' : 'dimAlignedPosition',
      indicates: true,
      from: second,
      options,
      preview: (cursor) => previewDimension(s.host, linearDraft(kind, first, second, cursor, rotation ?? linearRotationFor(first, second, cursor)), s.style),
    });
    if (answer === null) return null;
    if (isPicked(answer)) return { at: answer.point, rotation, text, picked: answer.picked };
    if (isOption(answer, 'text')) text = await io.text({ prompt: 'dimText', default: text });
    else if (isOption(answer, 'horizontal')) rotation = 0;
    else if (isOption(answer, 'vertical')) rotation = Math.PI / 2;
    else if (isOption(answer, 'rotated') || isOption(answer, 'angle')) {
      const turned = await io.angle({ prompt: 'dimRotation', from: first, turn: true, default: rotation ?? 0 });
      if (typeof turned === 'number') rotation = turned;
    }
  }
}

/** The two points of a linear or aligned dimension: picked, or both ends of the object picked after Enter. */
async function twoPoints(io: CommandIo): Promise<{ first: Vec2; second: Vec2; points: PickedPoint[] } | null> {
  const first = await pickPoint(io, { prompt: 'dimFirstPoint', enter: true });
  if (first === null) {
    const pick = await io.object({ prompt: 'dimSelectObject' });
    if (pick === null || !('curve' in pick)) return null;
    const ends = lineEnds(pick);
    if (ends === null) {
      io.say('dimNeedsLine');
      return null;
    }
    // The ends of a picked line are its endpoints: the references name the line.
    const snap = (point: Vec2): PickedPoint => ({ point, snap: { kind: 'endpoint', point, id: pick.id, cell: pick.cell, curve: pick.curve } });
    return { first: ends[0], second: ends[1], points: [snap(ends[0]), snap(ends[1])] };
  }
  if (!isPicked(first)) return null;
  const second = await pickPoint(io, { prompt: 'dimSecondPoint', from: first.point });
  if (!isPicked(second)) return null;
  if (distance(first.point, second.point) < GEOMETRY_TOLERANCE) {
    io.say('dimSamePoints');
    return null;
  }
  return { first: first.point, second: second.point, points: [first.picked, second.picked] };
}

/** DIMLINEAR (DLI) and DIMALIGNED (DAL): two points or an object, then where the line goes. */
function linearOrAligned(kind: 'linear' | 'aligned') {
  return async (io: CommandIo): Promise<void> => {
    const s = setup(io);
    if (s === null) return;
    const two = await twoPoints(io);
    if (two === null) return;
    const where = await lineWhere(io, s, kind, two.first, two.second);
    if (where === null) return;
    const rotation = where.rotation ?? linearRotationFor(two.first, two.second, where.at);
    create(io, kind === 'linear' ? 'dimLinear' : 'dimAligned', s, [{ draft: linearDraft(kind, two.first, two.second, where.at, rotation), points: two.points }], where.text);
  };
}

/** The dimension a baseline or a chain goes on from: the last one made, or one picked (the [Select] option). */
async function baseDimension(io: CommandIo, s: Setup): Promise<{ draft: DimensionDraft; entity: SelectedEntity } | null> {
  const last = s.host.lastDimension?.() ?? null;
  if (last !== null) return { draft: last.draft, entity: last.entity };
  const [picked] = await io.select({ prompt: 'dimSelectBase', single: true });
  if (picked === undefined) return null;
  const draft = s.host.dimension?.(picked) ?? null;
  if (draft === null || (draft.kind !== 'linear' && draft.kind !== 'aligned')) {
    io.say('dimNotLinear');
    return null;
  }
  return { draft, entity: picked };
}

/**
 * DIMBASELINE (DBA) and DIMCONTINUE (DCO): from the last dimension, a point at a time until Enter. A baseline starts from the first
 * point of the one before and steps the line out by the style's baseline spacing; a chain starts from its second point, on its line.
 */
function chain(baseline: boolean) {
  return async (io: CommandIo): Promise<void> => {
    const s = setup(io);
    if (s === null) return;
    const base = await baseDimension(io, s);
    if (base === null) return;
    let previous = base.draft;
    for (;;) {
      const next = (cursor: Vec2): DimensionDraft => (baseline ? baselineDraft(previous, cursor, baselineSpacingOf(s.style)) : continueDraft(previous, cursor));
      const from: Vec2 = [previous.secondPoint[0], previous.secondPoint[1]];
      const answer = await pickPoint(io, {
        prompt: baseline ? 'dimBaselinePoint' : 'dimContinuePoint',
        from,
        enter: true,
        options: [SELECT, UNDO],
        preview: (cursor) => previewDimension(s.host, next(cursor), s.style),
      });
      if (answer === null) return;
      if (isOption(answer, 'undo')) {
        io.undo();
        continue;
      }
      if (isOption(answer, 'select')) {
        const [picked] = await io.select({ prompt: 'dimSelectBase', single: true });
        const draft = picked === undefined ? null : (s.host.dimension?.(picked) ?? null);
        if (draft !== null && (draft.kind === 'linear' || draft.kind === 'aligned')) previous = draft;
        continue;
      }
      if (!isPicked(answer)) return;
      const draft = next(answer.point);
      // The first point of the new dimension is the old one's (baseline) or the old one's second point (chain): its references are the old ones'.
      create(io, baseline ? 'dimBaseline' : 'dimContinue', s, [{ draft, points: [{ point: [draft.firstPoint[0], draft.firstPoint[1]], snap: null }, answer.picked] }], '');
      previous = draft;
    }
  };
}

/** DIMRADIUS (DRA) and DIMDIAMETER (DDI): a circle or an arc picked at the place the dimension goes, then where the text is. */
function radial(kind: 'radius' | 'diameter') {
  return async (io: CommandIo): Promise<void> => {
    const s = setup(io);
    if (s === null) return;
    const pick = await io.object({ prompt: 'dimSelectRound' });
    if (pick === null || !('curve' in pick)) return;
    const round = roundOf(pick);
    if (round === null) {
      io.say('dimNeedsRound');
      return;
    }
    let text = '';
    for (;;) {
      const answer = await pickPoint(io, {
        prompt: kind === 'radius' ? 'dimRadiusPlace' : 'dimDiameterPlace',
        indicates: true,
        from: round.center,
        options: [TEXT, ANGLE],
        preview: (cursor) => previewDimension(s.host, radialDraft(kind, round.center, round.radius, pick.point, cursor), s.style),
      });
      if (answer === null) return;
      if (isOption(answer, 'text')) text = await io.text({ prompt: 'dimText', default: text });
      else if (isPicked(answer)) {
        // The reference names the circle at its centre snap (the centre follows, and so does the radius).
        const centre: PickedPoint = { point: round.center, snap: { kind: 'center', point: round.center, id: pick.id, cell: pick.cell, curve: pick.curve } };
        const onIt: PickedPoint = { point: pick.point, snap: { kind: 'nearest', point: pick.point, id: pick.id, cell: pick.cell, curve: pick.curve } };
        create(io, kind === 'radius' ? 'dimRadius' : 'dimDiameter', s, [{ draft: radialDraft(kind, round.center, round.radius, pick.point, answer.point), points: [centre, onIt] }], text);
        return;
      }
    }
  };
}

/** DIMANGULAR (DAN): two lines, or [Enter] a vertex and two points; then where the arc goes. */
async function angular(io: CommandIo): Promise<void> {
  const s = setup(io);
  if (s === null) return;
  const first = await io.object({ prompt: 'dimAngleFirstLine', enter: true });
  if (first !== null && 'curve' in first) {
    const a = lineEnds(first);
    if (a === null) return io.say('dimNeedsLine');
    const second = await io.object({ prompt: 'dimAngleSecondLine' });
    if (second === null || !('curve' in second)) return;
    const b = lineEnds(second);
    if (b === null) return io.say('dimNeedsLine');
    const arc = await pickPoint(io, { prompt: 'dimAngleArc', indicates: true, from: first.point, preview: (cursor) => previewDimension(s.host, angular2Draft(a, b, cursor), s.style) });
    if (!isPicked(arc)) return;
    create(io, 'dimAngular', s, [{ draft: angular2Draft(a, b, arc.point), points: [] }], '');
    return;
  }
  const vertex = await pickPoint(io, { prompt: 'dimAngleVertex' });
  if (!isPicked(vertex)) return;
  const p1 = await pickPoint(io, { prompt: 'dimAngleFirstPoint', from: vertex.point });
  if (!isPicked(p1)) return;
  const p2 = await pickPoint(io, { prompt: 'dimAngleSecondPoint', from: vertex.point });
  if (!isPicked(p2)) return;
  const arc = await pickPoint(io, {
    prompt: 'dimAngleArc',
    indicates: true,
    from: vertex.point,
    preview: (cursor) => previewDimension(s.host, angular3Draft(vertex.point, p1.point, p2.point, cursor), s.style),
  });
  if (!isPicked(arc)) return;
  // Slots of an angular dimension with a vertex: first point, second point, vertex, arc point (`slotFields`).
  create(io, 'dimAngular', s, [{ draft: angular3Draft(vertex.point, p1.point, p2.point, arc.point), points: [p1.picked, p2.picked, vertex.picked] }], '');
}

/** DIMORDINATE (DOR): a feature point, then the end of the leader; [Xdatum] or [Ydatum] to fix which, else the leader's direction does. */
async function ordinate(io: CommandIo): Promise<void> {
  const s = setup(io);
  if (s === null) return;
  const feature = await pickPoint(io, { prompt: 'dimOrdinateFeature' });
  if (!isPicked(feature)) return;
  let forced: boolean | null = null;
  for (;;) {
    const answer = await pickPoint(io, {
      prompt: 'dimOrdinateEnd',
      indicates: true,
      from: feature.point,
      options: [X_DATUM, Y_DATUM, TEXT],
      preview: (cursor) => previewDimension(s.host, ordinateDraft(feature.point, cursor, forced ?? Math.abs(cursor[1] - feature.point[1]) >= Math.abs(cursor[0] - feature.point[0])), s.style),
    });
    if (answer === null) return;
    if (isOption(answer, 'xdatum')) forced = true;
    else if (isOption(answer, 'ydatum')) forced = false;
    else if (isOption(answer, 'text')) {
      const text = await io.text({ prompt: 'dimText', default: '' });
      const end = await pickPoint(io, { prompt: 'dimOrdinateEnd', indicates: true, from: feature.point });
      if (!isPicked(end)) return;
      create(io, 'dimOrdinate', s, [{ draft: ordinateDraft(feature.point, end.point, forced ?? Math.abs(end.point[1] - feature.point[1]) >= Math.abs(end.point[0] - feature.point[0])), points: [feature.picked] }], text);
      return;
    } else if (isPicked(answer)) {
      const x = forced ?? Math.abs(answer.point[1] - feature.point[1]) >= Math.abs(answer.point[0] - feature.point[0]);
      create(io, 'dimOrdinate', s, [{ draft: ordinateDraft(feature.point, answer.point, x), points: [feature.picked] }], '');
      return;
    }
  }
}

/** DIMARC (DAR): an arc picked, then where the dimension arc goes. */
async function arcLength(io: CommandIo): Promise<void> {
  const s = setup(io);
  if (s === null) return;
  const pick = await io.object({ prompt: 'dimSelectArc' });
  if (pick === null || !('curve' in pick)) return;
  const d: Draft = pick.draft;
  if (d.kind !== 'arc') return io.say('dimNeedsArc');
  const centre: Vec2 = [d.center[0], d.center[1]];
  const at = (angle: number): Vec2 => [centre[0] + d.radius * Math.cos(angle), centre[1] + d.radius * Math.sin(angle)];
  const first = at(d.start);
  const second = at(d.end);
  const where = await pickPoint(io, { prompt: 'dimArcPlace', indicates: true, from: centre, preview: (cursor) => previewDimension(s.host, arcLengthDraft(centre, first, second, cursor), s.style) });
  if (!isPicked(where)) return;
  const snap = (point: Vec2): PickedPoint => ({ point, snap: { kind: 'endpoint', point, id: pick.id, cell: pick.cell, curve: pick.curve } });
  create(io, 'dimArc', s, [{ draft: arcLengthDraft(centre, first, second, where.point), points: [snap(first), snap(second)] }], '');
}

/**
 * QDIM (QD): the shapes picked, or a boundary, get an aligned dimension on every straight side at once (M10), then the distance
 * of the lines from them. The dimensions follow the shape's corners.
 */
async function quickDim(io: CommandIo): Promise<void> {
  const s = setup(io);
  if (s === null) return;
  const entities = await io.select({ prompt: 'selectBoundaries' });
  if (entities.length === 0) return;
  const space = annotationSpaceOf(io);
  const defaultOffset = space?.kind === 'sheet' ? paperSizeIn(space, 10) : paperToDrawing(10, s.style.dimscale, s.host.unitsPerMetre?.() ?? 1);
  const offset = await io.length({ prompt: 'dimQuickOffset', default: defaultOffset });
  if (typeof offset !== 'number' || offset === 0) return;
  const items: NewDimension[] = [];
  for (const entity of entities) {
    const line = s.host.boundary?.(entity) ?? null;
    if (line === null) continue;
    // Each side follows its two corners of the polyline: endpoint references on the shape.
    for (const draft of quickDimensions(line, offset)) {
      const points: PickedPoint[] = [draft.firstPoint, draft.secondPoint].map((p) => ({ point: [p[0], p[1]] as const, snap: { kind: 'endpoint', point: [p[0], p[1]], id: line.key, cell: entity.cell, curve: null } }));
      items.push(newDimension(draft, s.styleName, associationOfPoints(points, s.host.shapes)));
    }
  }
  if (items.length === 0) {
    io.say('dimNothingToDimension');
    return;
  }
  run(io, 'quickDim', { op: 'create', items });
}

// ---- Styles ----

/** What the dimension style dialog is given and answers (M10): the fields as data, so the page builds the form from them. */
export interface DimStyleDialogData {
  readonly styles: readonly { readonly name: string; readonly style: DimStyle; readonly uses: number | null }[];
  readonly current: string | null;
  readonly fields: typeof DIM_STYLE_FIELDS;
  /** The drawing's scale n of 1:n: what sizes in mm on paper are drawn at (D1). */
  readonly scale: number | null;
  /** Drawing units in a metre: a size in mm on paper is `mm x scale x unitsPerMetre / 1000` drawing units (`paperToDrawing`). */
  readonly unitsPerMetre: number;
}

export interface DimStyleDialogAnswer {
  readonly ops: readonly DimStyleOp[];
}

/** DIMSTYLE (D): choose, make, change, rename, remove and set current in one form; the ops of the form are one command. */
async function dimStyles(io: CommandIo): Promise<void> {
  const host = io.annotation?.() ?? null;
  if (host === null) {
    io.say('annotationUnavailable');
    return;
  }
  const data: DimStyleDialogData = { styles: host.dimStyles(), current: host.currentDimStyle(), fields: DIM_STYLE_FIELDS, scale: io.drawingScale?.() ?? null, unitsPerMetre: host.unitsPerMetre?.() ?? 1 };
  const answer = await io.dialog<DimStyleDialogAnswer>({ prompt: 'dimStyles', dialog: 'dimStyles', data });
  if (answer === null || answer.ops.length === 0) return;
  run(io, 'dimStyle', { op: 'styles', ops: answer.ops });
}

// ---- Changing one ----

/** One change to the selected dimensions. */
async function change(io: CommandIo, name: string, make: (io: CommandIo) => Promise<DimensionChange | null>, prompt = 'selectDimensions'): Promise<void> {
  const entities = await io.select({ prompt });
  if (entities.length === 0) return;
  const what = await make(io);
  if (what === null) return;
  run(io, name, { op: 'change', change: what }, entities);
}

/** DIMTEXT (DT): the typed text, `<>` for the measured value; Enter takes the measured value back. */
const typedText = (io: CommandIo) =>
  change(io, 'dimText', async () => {
    const text = await io.text({ prompt: 'dimTextTyped', default: '<>' });
    return text === '' || text === '<>' ? { kind: 'measured' } : { kind: 'text', text };
  });

/** DIMTEDIT (DIMTED): the text of one dimension to a new place; [Home] puts it back at its own. */
async function moveText(io: CommandIo): Promise<void> {
  const [picked] = await io.select({ prompt: 'selectDimension', single: true });
  if (picked === undefined) return;
  const answer = await io.point({ prompt: 'dimTextPlace', indicates: true, options: [option('home', 'H'), ANGLE] });
  if (isOption(answer, 'home')) return run(io, 'dimTextEdit', { op: 'change', change: { kind: 'resetText' } }, [picked]);
  if (isPoint(answer)) run(io, 'dimTextEdit', { op: 'change', change: { kind: 'moveText', at: answer } }, [picked]);
}

/** DIMFLIP: the arrows of the selected dimensions turn: [Both] or the first or second. */
const flipArrows = (io: CommandIo) =>
  change(io, 'dimFlip', async () => {
    const which = await io.choice({ prompt: 'dimFlipWhich', options: [option('both', 'B'), option('first', 'F'), option('second', 'S')], default: 'both' });
    return which === null ? null : { kind: 'flipArrows', which: which === 'first' ? 1 : which === 'second' ? 2 : 'both' };
  });

/** DIMSTYLE APPLY: the selected dimensions take a style of the drawing, by name. Their own overrides stay. */
const useStyle = (io: CommandIo) =>
  change(io, 'dimApplyStyle', async () => {
    const name = await io.text({ prompt: 'dimStyleName', default: io.annotation?.()?.currentDimStyle() ?? '' });
    return name === '' ? null : { kind: 'style', name };
  });

/** DIMOVERRIDE (DOV): the selected dimensions get their own value of one style variable, or [Clear] their overrides. */
async function overrides(io: CommandIo): Promise<void> {
  const entities = await io.select({ prompt: 'selectDimensions' });
  if (entities.length === 0) return;
  const clear = await io.choice({ prompt: 'dimOverrideClear', options: [YES, NO], default: 'no' });
  if (clear === null) return;
  if (clear === 'yes') return run(io, 'dimOverride', { op: 'change', change: { kind: 'overrides', overrides: null } }, entities);
  const host = io.annotation?.() ?? null;
  const known = entities.flatMap((entity) => host?.dimensionStyleOf?.(entity) ?? []);
  const merged = mergeOverrides(known.map(({ overrides }) => overrides));
  const data: OverridesDialogData = {
    fields: DIM_STYLE_FIELDS,
    scale: io.drawingScale?.() ?? null,
    unitsPerMetre: host?.unitsPerMetre?.() ?? 1,
    style: known[0]?.style ?? null,
    styleName: known[0]?.name ?? null,
    overrides: merged.overrides,
    varying: merged.varying,
    count: entities.length,
  };
  const values = await io.dialog<Partial<DimStyle>>({ prompt: 'dimOverrides', dialog: 'dimOverrides', data });
  if (values !== null && Object.keys(values).length > 0) run(io, 'dimOverride', { op: 'change', change: { kind: 'overrides', overrides: values } }, entities);
}

/** DIMDISASSOCIATE (DDA): the selected dimensions stop following their shapes. */
async function dissociate(io: CommandIo): Promise<void> {
  const entities = await io.select({ prompt: 'selectDimensions' });
  if (entities.length > 0) run(io, 'dimDissociate', { op: 'dissociate' }, entities);
}

/**
 * DIMREASSOCIATE (DRE): one dimension, then every point its kind follows, one by one, each snapped to a shape (Enter keeps the slot). The dimension line
 * and the text stay as they are; only what the dimension follows changes.
 */
async function reassociate(io: CommandIo): Promise<void> {
  const s = setup(io);
  if (s === null) return;
  const [picked] = await io.select({ prompt: 'selectDimension', single: true });
  if (picked === undefined) return;
  const draft = s.host.dimension?.(picked) ?? null;
  if (draft === null) return io.say('dimNotDimension');
  // Every point the dimension's kind follows, in the order of its slots: two for a linear one, the centre and the point on the
  // circle for a radial one, three for an angle, and so on. Each is asked by the field it is (`dimReassociate_<field>`).
  const fields = slotFields(draft.kind);
  const points: PickedPoint[] = [];
  for (const field of fields) {
    const slot: Vec2 = [draft[field][0], draft[field][1]];
    const answer = await pickPoint(io, { prompt: `dimReassociate_${field}`, from: slot, enter: true });
    if (answer === null) points.push({ point: slot, snap: null });
    else if (isPicked(answer)) points.push(answer.picked);
    else return;
  }
  const association = associationOfPoints(points, s.host.shapes);
  if (association === null) return io.say('dimNoShapes');
  run(io, 'dimReassociate', { op: 'associate', association }, [picked]);
}

/** The panel of typed numbers (D23): its rows come from the worker, which reads every dimension; the command opens the form. */
async function typedNumbersPanel(io: CommandIo): Promise<void> {
  const host = io.annotation?.() ?? null;
  if (host === null) return io.say('annotationUnavailable');
  // The page opens a dockable window and keeps it: it does not answer. What the user does in it is `typedNumbersChange`, run by the
  // page as a command of its own (so each action is one undo step), not an answer to this one.
  await io.dialog<null>({ prompt: 'typedNumbers', dialog: 'typedNumbers', data: {} });
}

/** What the panel sends: `{ mode, ids }`. */
export interface TypedNumbersAction {
  readonly mode: 'settle' | 'unsettle' | 'measured';
  readonly ids: readonly string[];
}

/** The modification of one panel action: `{op: 'typed', mode}` on those dimensions, to run as a command of its own. Null for no dimension. */
export function typedNumbersChange(action: TypedNumbersAction): { readonly name: string; readonly entities: readonly SelectedEntity[]; readonly change: AnnotateChange } | null {
  if (action.ids.length === 0) return null;
  return {
    name: 'typedNumbers',
    entities: action.ids.map((handle) => ({ handle, cell: null })),
    change: { kind: 'annotate', annotate: { kind: 'dimension', op: { op: 'typed', mode: action.mode } } },
  };
}

/** The commands of dimensions, with AutoCAD's aliases where it has them. */
export const DIMENSION_COMMANDS: readonly ModifyCommand[] = [
  { id: 'dimAligned', group: 'annotate', aliases: ['DAL', 'DIMALIGNED'], run: linearOrAligned('aligned') },
  { id: 'dimLinear', group: 'annotate', aliases: ['DLI', 'DIMLINEAR'], run: linearOrAligned('linear') },
  { id: 'dimBaseline', group: 'annotate', aliases: ['DBA', 'DIMBASELINE'], run: chain(true) },
  { id: 'dimContinue', group: 'annotate', aliases: ['DCO', 'DIMCONTINUE'], run: chain(false) },
  { id: 'dimRadius', group: 'annotate', aliases: ['DRA', 'DIMRADIUS'], run: radial('radius') },
  { id: 'dimDiameter', group: 'annotate', aliases: ['DDI', 'DIMDIAMETER'], run: radial('diameter') },
  { id: 'dimAngular', group: 'annotate', aliases: ['DAN', 'DIMANGULAR'], run: angular },
  { id: 'dimOrdinate', group: 'annotate', aliases: ['DOR', 'DIMORDINATE'], run: ordinate },
  { id: 'dimArc', group: 'annotate', aliases: ['DAR', 'DIMARC'], run: arcLength },
  { id: 'quickDim', group: 'annotate', aliases: ['QDIM'], run: quickDim },
  { id: 'dimStyle', group: 'annotate', aliases: ['D', 'DIMSTYLE', 'DST'], run: dimStyles },
  { id: 'dimText', group: 'annotate', aliases: ['DIMTEXT'], run: typedText },
  { id: 'dimTextEdit', group: 'annotate', aliases: ['DIMTEDIT', 'DIMTED'], run: moveText },
  { id: 'dimFlip', group: 'annotate', aliases: ['DIMFLIP'], run: flipArrows },
  { id: 'dimApplyStyle', group: 'annotate', aliases: ['DIMAPPLY'], run: useStyle },
  { id: 'dimOverride', group: 'annotate', aliases: ['DOV', 'DIMOVERRIDE'], run: overrides },
  { id: 'dimDissociate', group: 'annotate', aliases: ['DDA', 'DIMDISASSOCIATE'], run: dissociate },
  { id: 'dimReassociate', group: 'annotate', aliases: ['DRE', 'DIMREASSOCIATE'], run: reassociate },
  { id: 'typedNumbers', group: 'annotate', aliases: ['TYPEDNUMBERS'], run: typedNumbersPanel },
];

