import { transformDraft, type Draft, type Similarity } from '@mintplayer/mercator-cad';
import {
  add,
  angleOf,
  arcStartCenterEnd,
  arcStartEndRadius,
  arcThrough,
  bisector,
  bulgeOf,
  ccwSweep,
  circle2Points,
  circle3Points,
  circleTtr,
  circleTtt,
  distance,
  GEOMETRY_TOLERANCE,
  midpoint,
  normalize,
  normalizeAngle,
  polar,
  polygonFromEdge,
  fromUcs,
  rectangleAlong,
  regularPolygon,
  sub,
  tangentArc,
  toUcs,
  WORLD_UCS,
  type Circle,
  type CommandInfo,
  type DirectedArc,
  type Ucs,
  type Vec2,
} from '@mintplayer/mercator-core';
import {
  CommandCancelled,
  draftEnd,
  isOption,
  isPoint,
  type CommandIo,
  type CommandOption,
  type CommandRun,
  type CornerRequest,
  type DraftEnd,
  type InPlaceEdit,
  type PickedObject,
  type TextJustify,
} from './command-session';
import { plane } from './plane';
import { heldLine } from './stations';
import { paperToWorld } from './text-styles';
import { annotationSpaceOf, paperSizeIn } from './annotation-space';
import { insertScale } from './styles-library';

// The drafting commands (D30, PRD §5.34, §5.35): each awaits its input through the session and draws drafts, one
// undoable step at a time, as AutoCAD's prompts and options go. The constructions are `mercator-core`'s.

/** A drafting command in the registry: its id, group and aliases, and what it runs. */
export interface DraftingCommand extends CommandInfo {
  readonly run: CommandRun;
}

const option = (key: string, alias: string): CommandOption => ({ key, alias });

/**
 * A point that becomes a corner, so it has a height (docs/mercator_leftovers_PRD.md D28). A shape with one height takes it at its
 * first point. A text, a symbol, a spline and an endless line take none.
 */
const corner: CornerRequest = {};
const UNDO = option('undo', 'U');
const CLOSE = option('close', 'C');
const ARC = option('arc', 'A');
const LINE = option('line', 'L');
const CENTER = option('center', 'C');
const END = option('end', 'E');
const EDGE = option('edge', 'E');
const THREE_POINT = option('threePoint', '3P');
const TWO_POINT = option('twoPoint', '2P');
const TTR = option('ttr', 'T');
const DIAMETER = option('diameter', 'D');
const INSCRIBED = option('inscribed', 'I');
const CIRCUMSCRIBED = option('circumscribed', 'C');
const POINT_NUMBER = option('pointNumber', 'N');
const POINT_CODE = option('pointCode', 'C');
const POINT_HEIGHT = option('pointHeight', 'H');

const same = (a: Vec2, b: Vec2): boolean => distance(a, b) <= GEOMETRY_TOLERANCE;
const isPicked = (answer: unknown): answer is PickedObject => typeof answer === 'object' && answer !== null && 'curve' in answer;

const closedPolyline = (points: readonly Vec2[]): Draft => ({ kind: 'polyline', vertices: points.map((p) => [p[0], p[1], 0]), closed: true });
const circleDrafts = (circle: Circle | null): Draft[] => (circle === null || !(circle.radius > GEOMETRY_TOLERANCE) ? [] : [{ kind: 'circle', center: circle.center, radius: circle.radius }]);
const rubber = (from: Vec2) => (to: Vec2): Draft[] => [{ kind: 'line', from, to }];

/** A directed arc's draft, and where it was drawn to: a clockwise arc runs to its draft's start angle. */
function arcDraft(arc: DirectedArc): { draft: Draft; end: DraftEnd } {
  const draft: Draft = { kind: 'arc', center: arc.center, radius: arc.radius, start: arc.start, end: arc.end };
  const end: DraftEnd = arc.ccw
    ? { point: polar(arc.center, arc.end, arc.radius), direction: [-Math.sin(arc.end), Math.cos(arc.end)] }
    : { point: polar(arc.center, arc.start, arc.radius), direction: [Math.sin(arc.start), -Math.cos(arc.start)] };
  return { draft, end };
}

const arcDrafts = (arc: DirectedArc | null): Draft[] => (arc === null ? [] : [arcDraft(arc).draft]);

function drawArc(io: CommandIo, arc: DirectedArc | null): void {
  if (arc === null) {
    io.say('noArc');
    return;
  }
  const { draft, end } = arcDraft(arc);
  io.draw('arc', [draft], end);
}

function drawCircle(io: CommandIo, circle: Circle | null): void {
  const drafts = circleDrafts(circle);
  if (drafts.length === 0) io.say('noCircle');
  else io.draw('circle', drafts);
}

/**
 * LINE (L): segments from point to point, each a line and one undoable step, as AutoCAD draws them. Enter at the first
 * prompt continues from the last end. Undo takes the last segment back; Close draws back to the first point and ends;
 * Enter ends.
 */
const line: CommandRun = async (io) => {
  const last = io.last();
  const first = await io.point({ prompt: 'firstPoint', enter: last !== null, corner });
  const start = isPoint(first) ? first : first === null && last !== null ? last.point : null;
  if (start === null) return;
  if (first === null && last !== null) io.continueFrom?.(last);
  const points: Vec2[] = [start];
  for (;;) {
    const from = points[points.length - 1];
    const options = [...(points.length > 1 ? [UNDO] : []), ...(points.length > 2 ? [CLOSE] : [])];
    const answer = await io.point({ prompt: 'nextPoint', from, options, enter: true, corner, preview: rubber(from) });
    if (answer === null) return;
    if (isOption(answer, 'undo')) {
      io.undo();
      points.pop();
      continue;
    }
    if (isOption(answer, 'close')) {
      io.draw('line', [{ kind: 'line', from, to: points[0] }]);
      return;
    }
    // A point on the last one draws nothing.
    if (!isPoint(answer) || same(answer, from)) continue;
    io.draw('line', [{ kind: 'line', from, to: answer }]);
    points.push(answer);
  }
};

/**
 * PLINE (PL): one polyline of lines and arcs. An arc segment leaves tangent to the segment before (the first one to
 * the last drawn end, if it ends there, else along +x), as a bulge. Close ends it closed, Undo takes the last segment
 * back, Enter ends; Escape keeps what was drawn, as AutoCAD does.
 */
const polyline: CommandRun = async (io) => {
  const first = await io.point({ prompt: 'startPoint', corner });
  if (!isPoint(first)) return;
  const vertices: [number, number, number][] = [[first[0], first[1], 0]];
  const last = io.last();
  const startDirection: Vec2 = last !== null && same(last.point, first) ? last.direction : [1, 0];
  let arcs = false;
  const direction = (): Vec2 =>
    vertices.length < 2 ? startDirection : (draftEnd({ kind: 'polyline', vertices: vertices.slice(-2), closed: false })?.direction ?? startDirection);
  // The bulge of the next segment, from the last vertex to `to`.
  const bulgeTo = (to: Vec2): number => {
    if (!arcs) return 0;
    const [x, y] = vertices[vertices.length - 1];
    const arc = tangentArc([x, y], direction(), to);
    return arc === null ? 0 : bulgeOf(ccwSweep(arc.start, arc.end), arc.ccw);
  };
  const draft = (closed: boolean, to?: Vec2): Draft => {
    const copy = vertices.map((v): [number, number, number] => [v[0], v[1], v[2]]);
    if (to !== undefined) {
      copy[copy.length - 1][2] = bulgeTo(to);
      copy.push([to[0], to[1], 0]);
    }
    return { kind: 'polyline', vertices: copy, closed };
  };
  const done = (closed: boolean): void => {
    if (vertices.length > 1) io.draw('polyline', [draft(closed)]);
  };
  try {
    for (;;) {
      const [x, y] = vertices[vertices.length - 1];
      const from: Vec2 = [x, y];
      const segments = vertices.length - 1;
      const options = [arcs ? LINE : ARC, ...(segments >= 2 ? [CLOSE] : []), ...(segments >= 1 ? [UNDO] : [])];
      const answer = await io.point({
        prompt: arcs ? 'arcEndPoint' : 'nextPoint',
        from,
        options,
        enter: true,
        corner,
        preview: (to) => (same(to, from) ? [] : [draft(false, to)]),
      });
      if (answer === null) break;
      if (isOption(answer, 'arc') || isOption(answer, 'line')) {
        arcs = isOption(answer, 'arc');
        continue;
      }
      if (isOption(answer, 'undo')) {
        vertices.pop();
        vertices[vertices.length - 1][2] = 0;
        continue;
      }
      if (isOption(answer, 'close')) {
        vertices[vertices.length - 1][2] = bulgeTo(first);
        done(true);
        return;
      }
      if (!isPoint(answer) || same(answer, from)) continue;
      vertices[vertices.length - 1][2] = bulgeTo(answer);
      vertices.push([answer[0], answer[1], 0]);
    }
  } catch (error) {
    if (error instanceof CommandCancelled) done(false);
    throw error;
  }
  done(false);
};

const FACE_PROMPTS = ['firstCorner', 'secondCorner', 'thirdCorner', 'fourthCorner'] as const;

/**
 * FACE3D (docs/mercator_3d_views_PRD.md D25): a surface of three corners, or of four, each at its own height. One corner may be right above
 * another, so that a wall can be made too.
 */
const face3d: CommandRun = async (io) => {
  const corners: { readonly at: Vec2; readonly height: number | null }[] = [];
  const draft = (...next: readonly Vec2[]): Draft => ({ kind: 'face', corners: [...corners.map((one) => one.at), ...next] });
  while (corners.length < FACE_PROMPTS.length) {
    const answer = await io.point({
      prompt: FACE_PROMPTS[corners.length],
      from: corners.at(-1)?.at,
      enter: corners.length === 3,
      corner,
      preview: (to) => (corners.length === 0 ? [] : [draft(to)]),
    });
    if (!isPoint(answer)) break;
    const height = io.height?.() ?? null;
    // The same corner again bounds nothing: it is asked for once more.
    if (!corners.some((one) => same(one.at, answer) && one.height === height)) corners.push({ at: answer, height });
  }
  if (corners.length > 2) io.draw('face3d', [draft()]);
};

/** The active user coordinate system (D37); World for a page without one. */
const ucsOf = (io: CommandIo): Ucs => io.ucs?.() ?? WORLD_UCS;

/**
 * RECTANG (REC): two opposite corners, so a typed `@dx,dy` gives the size; a closed polyline. Its sides run along the
 * active system's axes (D37).
 */
const rectangleRun: CommandRun = async (io) => {
  const ucs = ucsOf(io);
  const a = await io.point({ prompt: 'firstCorner', corner });
  if (!isPoint(a)) return;
  const b = await io.point({ prompt: 'otherCorner', from: a, preview: (to) => [closedPolyline(rectangleAlong(a, to, ucs))] });
  if (!isPoint(b)) return;
  const [ax, ay] = toUcs(ucs, a);
  const [bx, by] = toUcs(ucs, b);
  if (Math.abs(bx - ax) <= GEOMETRY_TOLERANCE || Math.abs(by - ay) <= GEOMETRY_TOLERANCE) return;
  io.draw('rectangle', [closedPolyline(rectangleAlong(a, b, ucs))]);
};

/**
 * POLYGON (POL): the number of sides <4>, then the centre or [Edge], then Inscribed or Circumscribed <I>, then the
 * radius as a point, which turns the polygon too (a vertex, or an edge's middle, at it). A typed distance runs towards
 * the cursor.
 */
const polygon: CommandRun = async (io) => {
  const sides = await io.count({ prompt: 'polygonSides', default: 4, min: 3, max: 1024 });
  if (typeof sides !== 'number') return;
  const center = await io.point({ prompt: 'polygonCenter', options: [EDGE], corner });
  if (isOption(center, 'edge')) {
    const a = await io.point({ prompt: 'edgeFirst', corner });
    if (!isPoint(a)) return;
    const onEdge = (to: Vec2): Draft[] => (same(a, to) ? [] : [closedPolyline(polygonFromEdge(a, to, sides))]);
    const b = await io.point({ prompt: 'edgeSecond', from: a, preview: onEdge });
    if (isPoint(b) && !same(a, b)) io.draw('polygon', onEdge(b));
    return;
  }
  if (!isPoint(center)) return;
  const kind = await io.choice({ prompt: 'polygonKind', options: [INSCRIBED, CIRCUMSCRIBED], default: 'inscribed' });
  if (kind === null) return;
  const shape = (at: Vec2): Draft[] => (same(center, at) ? [] : [closedPolyline(regularPolygon(center, at, sides, kind === 'inscribed'))]);
  const at = await io.point({ prompt: 'radius', from: center, preview: shape });
  if (isPoint(at) && !same(center, at)) io.draw('polygon', shape(at));
};

/** CIRCLE's centre and radius [Diameter]. */
async function circleByCenter(io: CommandIo, center: Vec2): Promise<void> {
  const around = (radius: number) => circleDrafts({ center, radius });
  const radius = await io.distance({ prompt: 'radius', from: center, options: [DIAMETER], preview: (to) => around(distance(center, to)) });
  if (isOption(radius, 'diameter')) {
    const diameter = await io.distance({ prompt: 'diameter', from: center, preview: (to) => around(distance(center, to) / 2) });
    if (typeof diameter === 'number') drawCircle(io, { center, radius: diameter / 2 });
    return;
  }
  if (typeof radius === 'number') drawCircle(io, { center, radius });
}

/** CIRCLE 2P: the ends of a diameter. */
const circle2p: CommandRun = async (io) => {
  const a = await io.point({ prompt: 'diameterFirst', corner });
  if (!isPoint(a)) return;
  const b = await io.point({ prompt: 'diameterSecond', from: a, preview: (to) => circleDrafts(circle2Points(a, to)) });
  if (isPoint(b)) drawCircle(io, circle2Points(a, b));
};

/** CIRCLE 3P: three points on the circle. */
const circle3p: CommandRun = async (io) => {
  const a = await io.point({ prompt: 'firstPoint', corner });
  if (!isPoint(a)) return;
  const b = await io.point({ prompt: 'secondPoint', from: a, preview: rubber(a) });
  if (!isPoint(b)) return;
  const c = await io.point({ prompt: 'thirdPoint', from: b, preview: (to) => circleDrafts(circle3Points(a, b, to)) });
  if (isPoint(c)) drawCircle(io, circle3Points(a, b, c));
};

/** CIRCLE Ttr: two curves picked where the circle should touch them, then the radius. */
const circleTtrRun: CommandRun = async (io) => {
  const first = await io.object({ prompt: 'tangentFirst' });
  if (!isPicked(first)) return;
  const second = await io.object({ prompt: 'tangentSecond' });
  if (!isPicked(second)) return;
  const touching = (radius: number) => circleTtr(first.curve, first.point, second.curve, second.point, radius);
  const radius = await io.distance({ prompt: 'radius', from: second.point, preview: (to) => circleDrafts(touching(distance(second.point, to))) });
  if (typeof radius === 'number') drawCircle(io, touching(radius));
};

/** CIRCLETTT: three curves picked where the circle should touch them (AutoCAD's ribbon's tan, tan, tan). */
const circleTttRun: CommandRun = async (io) => {
  const picked: PickedObject[] = [];
  for (const prompt of ['tangentFirst', 'tangentSecond', 'tangentThird']) {
    const answer = await io.object({ prompt });
    if (!isPicked(answer)) return;
    picked.push(answer);
  }
  const [a, b, c] = picked;
  drawCircle(io, circleTtt(a.curve, a.point, b.curve, b.point, c.curve, c.point));
};

/** CIRCLE (C): the centre, or [3P/2P/Ttr]. */
const circle: CommandRun = async (io) => {
  const answer = await io.point({ prompt: 'circleCenter', options: [THREE_POINT, TWO_POINT, TTR], corner });
  if (isOption(answer, 'threePoint')) return circle3p(io);
  if (isOption(answer, 'twoPoint')) return circle2p(io);
  if (isOption(answer, 'ttr')) return circleTtrRun(io);
  if (isPoint(answer)) return circleByCenter(io, answer);
};

/** ARC's end from a start and a centre: counter-clockwise to the end's direction. */
async function arcFromStartCenter(io: CommandIo, start: Vec2, center: Vec2): Promise<void> {
  const end = await io.point({ prompt: 'arcEnd', from: center, preview: (to) => arcDrafts(arcStartCenterEnd(start, center, to)) });
  if (isPoint(end)) drawArc(io, arcStartCenterEnd(start, center, end));
}

/** ARC start, centre, end (ARCSCE). */
const arcSce = async (io: CommandIo, given?: Vec2): Promise<void> => {
  const start = given ?? (await io.point({ prompt: 'arcStart', corner }));
  if (!isPoint(start)) return;
  const center = await io.point({ prompt: 'arcCenter', from: start, preview: rubber(start) });
  if (isPoint(center)) await arcFromStartCenter(io, start, center);
};

/** ARC start, end, radius (ARCSER): the minor arc counter-clockwise, the major one with a negative radius. */
const arcSer = async (io: CommandIo, given?: Vec2): Promise<void> => {
  const start = given ?? (await io.point({ prompt: 'arcStart', corner }));
  if (!isPoint(start)) return;
  const end = await io.point({ prompt: 'arcEnd', from: start, preview: rubber(start) });
  if (!isPoint(end)) return;
  const radius = await io.distance({ prompt: 'radius', from: end, preview: (to) => arcDrafts(arcStartEndRadius(start, end, distance(end, to))) });
  if (typeof radius === 'number') drawArc(io, arcStartEndRadius(start, end, radius));
};

/** ARC's continuation (ARCCONT): from the last drawn end, tangent to it. */
async function arcContinue(io: CommandIo, from: DraftEnd | null): Promise<void> {
  if (from === null) {
    io.say('nothingToContinue');
    return;
  }
  io.continueFrom?.(from);
  const end = await io.point({ prompt: 'arcEnd', from: from.point, preview: (to) => arcDrafts(tangentArc(from.point, from.direction, to)) });
  if (isPoint(end) && !same(end, from.point)) drawArc(io, tangentArc(from.point, from.direction, end));
}

/**
 * ARC (A): three points, with Centre and End at the second prompt; Centre at the first; Enter at the first continues
 * tangent from the last drawn end.
 */
const arc: CommandRun = async (io) => {
  const last = io.last();
  const first = await io.point({ prompt: 'arcStart', options: [CENTER], enter: last !== null, corner });
  if (first === null) return arcContinue(io, last);
  if (isOption(first, 'center')) {
    const center = await io.point({ prompt: 'arcCenter' });
    if (!isPoint(center)) return;
    const start = await io.point({ prompt: 'arcStart', from: center, corner, preview: rubber(center) });
    if (isPoint(start)) await arcFromStartCenter(io, start, center);
    return;
  }
  if (!isPoint(first)) return;
  const second = await io.point({ prompt: 'arcSecond', from: first, options: [CENTER, END], preview: rubber(first) });
  if (isOption(second, 'center')) return arcSce(io, first);
  if (isOption(second, 'end')) return arcSer(io, first);
  if (!isPoint(second)) return;
  const end = await io.point({ prompt: 'arcEnd', from: second, preview: (to) => arcDrafts(arcThrough(first, second, to)) });
  if (isPoint(end)) drawArc(io, arcThrough(first, second, end));
};

/** XLINE (XL) and RAY: a point, then through points until Enter, each line one undoable step. */
function throughLines(kind: 'xline' | 'ray', prompt: string): CommandRun {
  const draftOf = (at: Vec2, to: Vec2): Draft[] => {
    if (same(at, to)) return [];
    const direction = normalize(sub(to, at));
    return [kind === 'xline' ? { kind, through: at, direction } : { kind, from: at, direction }];
  };
  return async (io) => {
    const at = await io.point({ prompt });
    if (!isPoint(at)) return;
    for (;;) {
      const through = await io.point({ prompt: 'throughPoint', from: at, enter: true, preview: (to) => draftOf(at, to) });
      if (!isPoint(through)) return;
      if (!same(through, at)) io.draw(kind, draftOf(at, through));
    }
  };
}

/**
 * PAR and PERP, Pythagoras' way (D40, D12): the reference is picked (PAR on an arc or a circle draws a tangent, PERP a
 * radius); then the start, an existing point, a point on a line or coordinates, and on a line the three station fields
 * (the perpendicular distance first); then the end, which follows the mouse held to the direction, takes the first curve
 * it meets (the snap's marker shows it), or a typed length along it.
 */
function heldLineRun(mode: 'parallel' | 'perpendicular'): CommandRun {
  return async (io) => {
    const picked = await io.object({ prompt: 'selectObject' });
    if (!isPicked(picked)) return;
    const reference = picked.curve;
    // The start's preview: the line it would be held to; a tangent has two, so none until the end is chosen.
    const through = (to: Vec2): Draft[] => {
      const held = reference.kind === 'circle' && mode === 'parallel' ? null : heldLine(reference, to, to, mode);
      return held === null ? [] : [{ kind: 'xline', through: to, direction: held.direction }];
    };
    const start = await io.point({ prompt: 'startPoint', stations: { reference }, corner, preview: through });
    if (!isPoint(start)) return;
    if (heldLine(reference, start, start, mode) === null) {
      io.say('noHeldLine');
      return;
    }
    const end = await io.point({
      prompt: 'endPoint',
      from: start,
      hold: (cursor) => heldLine(reference, start, cursor, mode),
      meets: true,
      corner,
      preview: rubber(start),
    });
    if (isPoint(end) && !same(end, start)) io.draw(mode, [{ kind: 'line', from: start, to: end }]);
  };
}

const parallel = heldLineRun('parallel');
const perpendicular = heldLineRun('perpendicular');

/**
 * DRAWPARALLEL (D41): a line picked, then LINE or PLINE (Line by default), every point after the first held to that
 * line's direction, as ortho along any axis, until the command ends.
 */
const drawParallel: CommandRun = async (io) => {
  let direction: Vec2 | null = null;
  while (direction === null) {
    const picked = await io.object({ prompt: 'selectLine' });
    if (!isPicked(picked)) return;
    if (picked.curve.kind === 'line') direction = normalize(sub(picked.curve.b, picked.curve.a));
    else io.say('notALine');
  }
  io.lock?.(direction);
  try {
    const what = await io.choice({ prompt: 'drawParallelWhat', options: [LINE, option('polyline', 'PL')], default: 'line' });
    if (what === 'line') await line(io);
    else if (what === 'polyline') await polyline(io);
  } finally {
    io.lock?.(null);
  }
};

const JUSTIFY = option('justify', 'J');
const STYLE = option('style', 'S');
/** TEXT's justifications with AutoCAD's aliases (D39). */
const JUSTIFICATIONS: readonly (CommandOption & { readonly key: TextJustify })[] = [
  { key: 'left', alias: 'L' },
  { key: 'center', alias: 'C' },
  { key: 'right', alias: 'R' },
  { key: 'aligned', alias: 'A' },
  { key: 'middle', alias: 'M' },
  { key: 'fit', alias: 'F' },
  { key: 'topLeft', alias: 'TL' },
  { key: 'topCenter', alias: 'TC' },
  { key: 'topRight', alias: 'TR' },
  { key: 'middleLeft', alias: 'ML' },
  { key: 'middleCenter', alias: 'MC' },
  { key: 'middleRight', alias: 'MR' },
  { key: 'bottomLeft', alias: 'BL' },
  { key: 'bottomCenter', alias: 'BC' },
  { key: 'bottomRight', alias: 'BR' },
];

/** Hands the page a text for the drawing, or says it cannot. */
function place(io: CommandIo, op: Parameters<NonNullable<CommandIo['apply']>>[0]): void {
  if (io.apply === undefined) io.say('noText');
  else io.apply(op);
}

/**
 * TEXT (T, DT, D39): a start point with [Justify] and [Style], the height, the rotation (the active system's X axis by
 * default), then the text itself, typed or written in place. Aligned and Fit take a second point for the baseline, Aligned
 * has no height (the text's width sets it) and Fit asks for one. Empty text draws nothing.
 */
const text: CommandRun = async (io) => {
  const ucs = ucsOf(io);
  let justify: TextJustify = 'left';
  let style: string | null = null;
  let at: Vec2 | null = null;
  while (at === null) {
    const answer = await io.point({ prompt: 'textStart', options: [JUSTIFY, STYLE] });
    if (isOption(answer, 'justify')) {
      const chosen = await io.choice({ prompt: 'textJustify', options: JUSTIFICATIONS, default: justify });
      if (chosen === null) return;
      justify = chosen as TextJustify;
    } else if (isOption(answer, 'style')) {
      const name = await io.text({ prompt: 'textStyle' });
      if (name === '') style = null;
      else {
        const known = knownStyle(io, name);
        if (known === undefined) io.say('textStyleUnknown');
        else style = known;
      }
    } else if (isPoint(answer)) at = answer;
    else return;
  }
  // The current style, when the page names it, is the text's (annotation PRD D2); a style that fixes the height asks none.
  style = style ?? io.currentTextStyle?.() ?? null;
  const fixed = fixedHeightOf(io, style);
  const start = at;
  let end: Vec2 | null = null;
  let rotation = ucs.angle;
  let height: number | null = null;
  if (justify === 'aligned' || justify === 'fit') {
    const second = await io.point({ prompt: 'textEnd', from: start, preview: rubber(start) });
    if (!isPoint(second) || same(second, start)) return;
    end = second;
    rotation = angleOf(sub(second, start));
  }
  let paper: { mm: number; scale: number } | undefined;
  if (justify !== 'aligned') {
    if (fixed > 0) height = fixed;
    else {
      const asked = await askHeight(io, start);
      if (asked === null) return;
      height = asked.height;
      paper = asked.paper;
    }
  }
  if (end === null) {
    const turned = await io.angle({ prompt: 'textRotation', from: start, turn: true, default: ucs.angle, preview: rubber(start) });
    if (typeof turned !== 'number') return;
    rotation = turned;
  }
  const inPlace: InPlaceEdit = { kind: 'text', at: start, height: height ?? 0, rotation, justify, style };
  const value = await io.text({ prompt: 'textValue', inPlace });
  if (value !== '') place(io, { kind: 'text', at: start, end, height, rotation, justify, style, value, ...(paper === undefined ? {} : { paper }) });
};

const HEIGHT = option('height', 'H');
const WORLD = option('world', 'W');
/** The paper height Enter takes at the first TEXT of a session, in mm: the usual 2.5 mm of a plan's text. */
const DEFAULT_PAPER_MM = 2.5;

/** A style's name as the drawing has it (any letter case), or undefined when the page knows styles and not this one. */
function knownStyle(io: CommandIo, name: string): string | undefined {
  const styles = io.textStyles?.() ?? [];
  if (styles.length === 0) return name;
  return styles.find((s) => s.name.toUpperCase() === name.toUpperCase())?.name;
}

/** The fixed height of the style (0: none, or unknown). */
const fixedHeightOf = (io: CommandIo, style: string | null): number =>
  style === null ? 0 : (io.textStyles?.() ?? []).find((s) => s.name.toUpperCase() === style.toUpperCase())?.fixedHeight ?? 0;

/**
 * A text's height (annotation PRD D1): with the drawing's scale known it is asked in mm on paper and kept as such, with [World] to give
 * it in drawing units; without a scale (no page) it is asked in drawing units, as a distance. Null when the prompt ended.
 */
async function askHeight(io: CommandIo, from: Vec2): Promise<{ height: number; paper?: { mm: number; scale: number } } | null> {
  const scale = io.drawingScale?.() ?? null;
  const space = annotationSpaceOf(io);
  if (scale !== null) {
    const mm = await io.length({ prompt: 'textHeightPaper', options: [WORLD], default: DEFAULT_PAPER_MM });
    // On a sheet n mm are n / mmPerUnit units whatever the scale, and a text there does not follow the drawing's scale (it is not marked).
    if (typeof mm === 'number' && space?.kind === 'sheet') return mm > GEOMETRY_TOLERANCE ? { height: paperSizeIn(space, mm) } : null;
    if (typeof mm === 'number') return mm > GEOMETRY_TOLERANCE ? { height: paperToWorld(mm, scale, io.unitsPerMetre?.() ?? 1), paper: { mm, scale } } : null;
    if (!isOption(mm, 'world')) return null;
  }
  const size = await io.distance({ prompt: 'textHeight', from, preview: rubber(from) });
  return typeof size === 'number' && size > GEOMETRY_TOLERANCE ? { height: size } : null;
}

/**
 * MTEXT (MT, D39): the box's two corners, along the active system's axes, then the text written in the page's in-place
 * editor, as MTEXT codes (the text library's `mtext-codes.ts`); typed on the command line, `\P` is a paragraph. Empty text draws nothing.
 */
const mtext: CommandRun = async (io) => {
  const ucs = ucsOf(io);
  let style: string | null = null;
  let height: { height: number; paper?: { mm: number; scale: number } } | null = null;
  let first: Vec2 | null = null;
  while (first === null) {
    const answer = await io.point({ prompt: 'mtextFirst', options: [HEIGHT, STYLE] });
    if (isOption(answer, 'height')) {
      const asked = await askHeight(io, [0, 0]);
      if (asked !== null) height = asked;
    } else if (isOption(answer, 'style')) {
      const name = await io.text({ prompt: 'textStyle' });
      const known = name === '' ? null : knownStyle(io, name);
      if (known === undefined) io.say('textStyleUnknown');
      else style = known;
    } else if (isPoint(answer)) first = answer;
    else return;
  }
  style = style ?? io.currentTextStyle?.() ?? null;
  const second = await io.point({ prompt: 'mtextOpposite', from: first, preview: (to) => [closedPolyline(rectangleAlong(first, to, ucs))] });
  if (!isPoint(second)) return;
  const [ax, ay] = toUcs(ucs, first);
  const [bx, by] = toUcs(ucs, second);
  const width = Math.abs(bx - ax);
  const boxHeight = Math.abs(by - ay);
  if (width <= GEOMETRY_TOLERANCE || boxHeight <= GEOMETRY_TOLERANCE) return;
  const at = fromUcs(ucs, [Math.min(ax, bx), Math.max(ay, by)]);
  const value = await io.text({ prompt: 'mtextValue', inPlace: { kind: 'mtext', at, width, boxHeight, rotation: ucs.angle, style } });
  if (value !== '') place(io, { kind: 'mtext', at, width, rotation: ucs.angle, style, value, ...(height === null ? {} : { height: height.height }), ...(height?.paper === undefined ? {} : { paper: height.paper }) });
};

/** BISECTOR (BIS): the angle's vertex, then a point on each leg; a construction line halving it. */
const bisectorRun: CommandRun = async (io) => {
  const vertex = await io.point({ prompt: 'angleVertex' });
  if (!isPoint(vertex)) return;
  const a = await io.point({ prompt: 'angleStart', from: vertex, preview: rubber(vertex) });
  if (!isPoint(a) || same(a, vertex)) return;
  const halving = (b: Vec2): Draft[] => (same(b, vertex) ? [] : [{ kind: 'xline', through: vertex, direction: bisector(vertex, a, b) }]);
  const b = await io.point({ prompt: 'angleEnd', from: vertex, preview: (to) => [{ kind: 'line', from: vertex, to: a }, ...halving(to)] });
  if (isPoint(b) && !same(b, vertex)) io.draw('bisector', halving(b));
};

/**
 * POINT (PO): a survey point at each point given, one undoable step each, until Enter. Each gets the drawing's next number
 * (surveying PRD D5), unless Number gives one, and the next ones count on from that. A code holds for the points that follow, as
 * a surveyor names a row of them; a height is one point's: the one Height gives, the Z typed beside the cursor, or that of the
 * shape it lies on (docs/mercator_leftovers_PRD.md D28). Where points have no numbers (a style drawing, a sheet) it is a
 * plain POINT.
 */
const point: CommandRun = async (io) => {
  const options = io.surveyPoints?.() === true ? [POINT_NUMBER, POINT_CODE, POINT_HEIGHT] : undefined;
  let number: string | null = null;
  let code = '';
  let height: number | null = null;
  for (;;) {
    // POINT's panel splits the shape the point is held on (point-on-shape PRD D15): Ctrl+Enter, Split on touch.
    const answer = await io.point({
      prompt: 'point',
      enter: true,
      splits: true,
      options,
      corner: { height, takes: height === null },
      preview: (at) => [{ kind: 'point', at }],
    });
    if (isOption(answer, 'pointNumber')) {
      const typed = await io.text({ prompt: 'pointNumber' });
      number = typed === '' ? null : typed;
    } else if (isOption(answer, 'pointCode')) {
      code = await io.text({ prompt: 'pointCode' });
    } else if (isOption(answer, 'pointHeight')) {
      const typed = await io.length({ prompt: 'pointHeight', enter: true });
      height = typeof typed === 'number' ? typed : null;
    } else if (isPoint(answer)) {
      io.draw('point', [options === undefined ? { kind: 'point', at: answer } : { kind: 'point', at: answer, survey: { number, code, height: io.height?.() ?? null } }]);
      number = null;
      height = null;
    } else return;
  }
};

/** An ellipse as the drawing stores it: its centre, its major axis as a vector from the centre, and the minor over the major. */
interface EllipseShape {
  readonly center: Vec2;
  readonly major: Vec2;
  readonly ratio: number;
}

/**
 * The ellipse for a first half axis (a vector from the centre) and the distance to the other axis. When that distance
 * is longer, the other axis is the major one, a quarter turn counter-clockwise from the first: DXF's ratio is at most 1.
 */
function ellipseShape(center: Vec2, axis: Vec2, other: number): EllipseShape | null {
  const half = Math.hypot(axis[0], axis[1]);
  if (!(half > GEOMETRY_TOLERANCE) || !(other > GEOMETRY_TOLERANCE)) return null;
  if (other <= half) return { center, major: axis, ratio: other / half };
  return { center, major: [(-axis[1] * other) / half, (axis[0] * other) / half], ratio: half / other };
}

const ellipseDraft = (shape: EllipseShape, start = 0, end = 2 * Math.PI): Draft => ({ kind: 'ellipse', center: shape.center, major: shape.major, ratio: shape.ratio, start, end });
const ellipseDrafts = (shape: EllipseShape | null, start?: number, end?: number): Draft[] => (shape === null ? [] : [ellipseDraft(shape, start, end)]);

/** The ellipse's parameter at the real angle `direction` (from +x) points the way of from its centre: the angle as AutoCAD asks it. */
function ellipseParameter(shape: EllipseShape, direction: number): number {
  const angle = direction - angleOf(shape.major);
  return normalizeAngle(Math.atan2(Math.sin(angle) / shape.ratio, Math.cos(angle)));
}

/**
 * ELLIPSE (EL): the axis endpoints and the distance to the other axis, or [Center] and the end of a half axis, then that
 * distance; with [Arc] first, the start and end angles of the elliptical arc follow, counter-clockwise from the first
 * axis's side (a direction picked, or a turn typed from +x), as the real angle at the centre.
 */
function ellipseRun(first: 'axis' | 'center' | 'arc'): CommandRun {
  return async (io) => {
    let arc = first === 'arc';
    let answer = await io.point({ prompt: 'ellipseAxisStart', options: first === 'axis' ? [ARC, CENTER] : [CENTER], corner });
    if (first === 'axis' && isOption(answer, 'arc')) {
      arc = true;
      answer = await io.point({ prompt: 'ellipseAxisStart', options: [CENTER], corner });
    }
    let center: Vec2;
    let axis: Vec2;
    if (first === 'center' || isOption(answer, 'center')) {
      const at = await io.point({ prompt: 'ellipseCenter', corner });
      if (!isPoint(at)) return;
      const end = await io.point({ prompt: 'ellipseAxisEnd', from: at, preview: rubber(at) });
      if (!isPoint(end)) return;
      center = at;
      axis = sub(end, at);
    } else {
      if (!isPoint(answer)) return;
      const end = await io.point({ prompt: 'ellipseAxisOther', from: answer, preview: rubber(answer) });
      if (!isPoint(end)) return;
      center = midpoint(answer, end);
      axis = sub(end, center);
    }
    if (Math.hypot(axis[0], axis[1]) <= GEOMETRY_TOLERANCE) return;
    const other = await io.distance({ prompt: 'ellipseOtherAxis', from: center, preview: (to) => ellipseDrafts(ellipseShape(center, axis, distance(center, to))) });
    if (typeof other !== 'number') return;
    const shape = ellipseShape(center, axis, other);
    if (shape === null) return;
    if (!arc) {
      io.draw('ellipse', [ellipseDraft(shape)]);
      return;
    }
    const spoke = (to: Vec2): Draft => ({ kind: 'line', from: center, to });
    const from = await io.angle({ prompt: 'ellipseStartAngle', from: center, turn: true, preview: (to) => [ellipseDraft(shape), spoke(to)] });
    if (typeof from !== 'number') return;
    const start = ellipseParameter(shape, from);
    // The arc runs counter-clockwise to the end; one that ends where it starts would be the whole ellipse.
    const sweptTo = (end: number): number => (end <= start ? end + 2 * Math.PI : end);
    const to = await io.angle({ prompt: 'ellipseEndAngle', from: center, turn: true, preview: (cursor) => [ellipseDraft(shape, start, sweptTo(ellipseParameter(shape, angleOf(sub(cursor, center))))), spoke(cursor)] });
    if (typeof to !== 'number') return;
    io.draw('ellipse', [ellipseDraft(shape, start, sweptTo(ellipseParameter(shape, to)))]);
  };
}

/**
 * SPLINE (SPL): fit points until Enter, a cubic spline through them, one undoable step. Close (from the third point on)
 * ends it closed, with its ends meeting smoothly; Undo takes the last point back; Escape draws nothing. AutoCAD's
 * tangent prompts after Enter are left out: its default end conditions are what the spline gets.
 */
const spline: CommandRun = async (io) => {
  const first = await io.point({ prompt: 'splineFirst' });
  if (!isPoint(first)) return;
  const fit: Vec2[] = [first];
  const draft = (closed: boolean, to?: Vec2): Draft => ({ kind: 'spline', fit: to === undefined ? fit.map((p): Vec2 => [p[0], p[1]]) : [...fit, to], closed });
  for (;;) {
    const from = fit[fit.length - 1];
    const options = [...(fit.length >= 3 ? [CLOSE] : []), ...(fit.length >= 2 ? [UNDO] : [])];
    const answer = await io.point({ prompt: 'splineNext', from, options, enter: true, preview: (to) => (same(to, from) ? [] : [draft(false, to)]) });
    if (answer === null) break;
    if (isOption(answer, 'undo')) {
      fit.pop();
      continue;
    }
    if (isOption(answer, 'close')) {
      // The closing chord back to the first point needs a length.
      if (same(from, fit[0])) io.say('noSpline');
      else io.draw('spline', [draft(true)]);
      return;
    }
    if (isPoint(answer) && !same(answer, from)) fit.push(answer);
  }
  if (fit.length >= 2) io.draw('spline', [draft(false)]);
};

/**
 * HOTSPOT and SNAPPOINT (styles PRD D23): a POINT with the role on the current layer at each point given, one undoable
 * step each, until Enter. The worker writes the POINT and its STYLE_APP role.
 */
function markRun(role: 'hotspot' | 'snap', prompt: string): CommandRun {
  return async (io) => {
    for (;;) {
      const answer = await io.point({ prompt, enter: true, preview: (at) => [{ kind: 'point', at }] });
      if (!isPoint(answer)) return;
      io.modify(role === 'hotspot' ? 'hotspot' : 'snapPoint', [], { kind: 'symbol', op: { op: 'mark', role, at: answer } });
    }
  };
}

/** The matrix from a symbol's block to the drawing: its base point to `insertAt`, turned and scaled (an INSERT's). */
function placement(base: Vec2, insertAt: Vec2, rotation: number, scale: number): Similarity {
  const [c, s] = [scale * Math.cos(rotation), scale * Math.sin(rotation)];
  return [c, s, -s, c, insertAt[0] - (c * base[0] - s * base[1]), insertAt[1] - (s * base[0] + c * base[1])];
}

/** The farthest the outline reaches from the base point: what a picked scale is measured against. */
function reachOf(outline: readonly Draft[], base: Vec2): number {
  let reach = 0;
  const far = (p: readonly [number, number]) => (reach = Math.max(reach, distance(base, [p[0], p[1]])));
  for (const draft of outline) {
    if (draft.kind === 'line') [draft.from, draft.to].forEach(far);
    else if (draft.kind === 'point') far(draft.at);
    else if (draft.kind === 'circle' || draft.kind === 'arc') reach = Math.max(reach, distance(base, draft.center) + draft.radius);
    else if (draft.kind === 'polyline') draft.vertices.forEach((v) => far([v[0], v[1]]));
  }
  return reach;
}

/**
 * INSERTSYMBOL (styles PRD D27): the symbol the picker chose, placed by an insertion point; then a rotation when it is
 * rotatable; then a scale when it is real-world size. It repeats until Enter or Escape. Ctrl at the insertion point
 * cycles which point of the symbol the cursor holds, through the hotspot and the snap points (AutoCAD's dynamic
 * blocks); the choice stays for the next placement. The picked point stays where it is while the rotation and the scale
 * are chosen, so a snap point lands on what was snapped to.
 */
const insertSymbolRun: CommandRun = async (io) => {
  const choice = io.symbol();
  if (choice === null) {
    io.say('noSymbolChosen');
    return;
  }
  // What each insertion choice holds, from the hotspot, in the block's units.
  const holds: Vec2[] = [[0, 0], ...choice.snapPoints.map((p): Vec2 => sub(p, choice.base))];
  const reach = reachOf(choice.outline, choice.base);
  let which = 0;
  // Where the INSERT stands for a picked point holding the chosen point of the symbol, turned and scaled.
  const insertAt = (picked: Vec2, rotation: number, scale: number): Vec2 => {
    const [x, y] = holds[which];
    const [c, s] = [scale * Math.cos(rotation), scale * Math.sin(rotation)];
    return [picked[0] - (c * x - s * y), picked[1] - (s * x + c * y)];
  };
  const shown = (picked: Vec2, rotation: number, factor: number): Draft[] => {
    const scale = insertScale(choice, factor);
    const matrix = placement(choice.base, insertAt(picked, rotation, scale), rotation, scale);
    return choice.outline.map((draft) => transformDraft(draft, matrix));
  };
  for (;;) {
    const picked = await io.point({ prompt: 'symbolInsertion', enter: true, cycle: holds.length > 1, preview: (cursor) => shown(cursor, 0, 1) });
    if (isOption(picked, 'cycle')) {
      which = (which + 1) % holds.length;
      continue;
    }
    if (!isPoint(picked)) return;
    let rotation = 0;
    if (choice.rotatable) {
      const turn = await io.angle({ prompt: 'symbolRotation', from: picked, turn: true, default: 0, preview: (cursor) => shown(picked, angleOf(sub(cursor, picked)), 1) });
      if (typeof turn !== 'number') return;
      rotation = turn;
    }
    let factor = 1;
    if (choice.size === 'world') {
      const asked = await io.length({
        prompt: 'symbolScale',
        default: 1,
        preview: (cursor) => (reach > GEOMETRY_TOLERANCE ? shown(picked, rotation, Math.max(distance(picked, cursor) / reach, GEOMETRY_TOLERANCE)) : []),
      });
      if (asked === null || (typeof asked === 'object' && !isPoint(asked))) return;
      // A number typed is the factor; a point picked gives the distance from the placement, against the symbol's reach.
      factor = isPoint(asked) ? (reach > GEOMETRY_TOLERANCE ? distance(picked, asked) / reach : 1) : asked;
      if (!(factor > GEOMETRY_TOLERANCE)) {
        io.say('symbolScaleInvalid');
        continue;
      }
    }
    const scale = insertScale(choice, factor);
    io.modify('insertSymbol', [], { kind: 'symbol', op: { op: 'insert', item: choice.item, at: insertAt(picked, rotation, scale), rotation, scale } });
  }
};

/**
 * The drafting commands, in the Draw menu's order, with AutoCAD's aliases where it has them. A variant (CIRCLETTT,
 * ARCSCE) is an entry of its own, so the menu and the palette list it; options switch between them inside a command.
 */
export const DRAFTING_COMMANDS: readonly DraftingCommand[] = [
  { id: 'line', group: 'draw', aliases: ['L'], run: line },
  { id: 'polyline', group: 'draw', aliases: ['PL', 'PLINE'], run: polyline },
  { id: 'rectangle', group: 'draw', aliases: ['REC', 'RECTANG'], run: rectangleRun },
  { id: 'polygon', group: 'draw', aliases: ['POL'], run: polygon },
  { id: 'circle', group: 'draw', aliases: ['C'], run: circle },
  { id: 'circle2p', group: 'draw', aliases: [], run: circle2p },
  { id: 'circle3p', group: 'draw', aliases: [], run: circle3p },
  { id: 'circleTtr', group: 'draw', aliases: [], run: circleTtrRun },
  { id: 'circleTtt', group: 'draw', aliases: [], run: circleTttRun },
  { id: 'arc', group: 'draw', aliases: ['A'], run: arc },
  { id: 'arcSce', group: 'draw', aliases: [], run: (io) => arcSce(io) },
  { id: 'arcSer', group: 'draw', aliases: [], run: (io) => arcSer(io) },
  { id: 'arcContinue', group: 'draw', aliases: ['ARCCONT'], run: (io) => arcContinue(io, io.last()) },
  { id: 'ellipse', group: 'draw', aliases: ['EL'], run: ellipseRun('axis') },
  { id: 'ellipseCenter', group: 'draw', aliases: [], run: ellipseRun('center') },
  { id: 'ellipseArc', group: 'draw', aliases: [], run: ellipseRun('arc') },
  { id: 'spline', group: 'draw', aliases: ['SPL'], run: spline },
  { id: 'xline', group: 'draw', aliases: ['XL'], run: throughLines('xline', 'xlinePoint') },
  { id: 'ray', group: 'draw', aliases: [], run: throughLines('ray', 'rayStart') },
  { id: 'parallel', group: 'draw', aliases: ['PAR'], run: parallel },
  { id: 'perpendicular', group: 'draw', aliases: ['PERP'], run: perpendicular },
  { id: 'bisector', group: 'draw', aliases: ['BIS'], run: bisectorRun },
  { id: 'point', group: 'draw', aliases: ['PO'], run: point },
  { id: 'hotspot', group: 'draw', aliases: [], run: markRun('hotspot', 'hotspotPoint') },
  { id: 'snapPoint', group: 'draw', aliases: [], run: markRun('snap', 'snapPointPoint') },
  { id: 'insertSymbol', group: 'draw', aliases: ['SYM'], run: insertSymbolRun },
  // Styles PRD D39, D41: the text commands and Draw parallel.
  { id: 'drawParallel', group: 'draw', aliases: ['DPAR'], run: drawParallel },
  { id: 'text', group: 'annotate', aliases: ['T', 'DT'], run: text },
  { id: 'mtext', group: 'annotate', aliases: ['MT'], run: mtext },
  { id: 'plane', group: 'draw', aliases: ['POLYGOON'], run: plane },
  { id: 'face3d', group: 'draw', aliases: [], run: face3d, pcb: 'refuse' },
];
