import { bulgeToArc, ccwSweep, ellipseOutline, splineOutline, type Vec2 } from '@mintplayer/mercator-core';
import { transformDraft, translation, type Draft } from '@mintplayer/mercator-cad';
import type { StyleItem, StyleItemKind } from './styles-library';

// The picture of a style item (docs/mercator_library_update_PRD.md D18): its shapes and insertion points as plain data,
// and SVG path data for them. No DOM: the app's `<app-style-picture>` draws what `picturePaths` gives.

/** One shape of a picture: colour 0xRRGGBB, or null for the text colour. */
export interface PictureShape {
  readonly draft: Draft;
  /** A fill's other outlines: holes in the first, or areas beside it. */
  readonly holes?: readonly Draft[];
  readonly color: number | null;
  readonly filled: boolean;
}

export interface StylePicture {
  readonly kind: StyleItemKind;
  readonly shapes: readonly PictureShape[];
  /** The insertion points: a symbol's hotspot, a line style's or a pattern's two. */
  readonly points: readonly Vec2[];
}

/** The part of the drawing a picture shows, in the item's own coordinates (y up). */
export interface PictureBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface PicturePath {
  readonly d: string;
  readonly color: number | null;
  readonly filled: boolean;
}

export interface PicturePaths {
  /** `0 0 w h`: the longer side is 100 units, whatever the item's size or place. */
  readonly viewBox: string;
  readonly paths: PicturePath[];
  /** The insertion points in the viewBox's units, y down. */
  readonly marks: Vec2[];
  /** The length of a mark's arm in the viewBox's units. */
  readonly markSize: number;
}

/** A line style shows about three periods (D18); a pattern one tile. */
const PERIODS = 3;
const MARGIN = 0.08;
const UNITS = 100;
const MARK_SIZE = 5;
const THIRD_TURN = (2 * Math.PI) / 3;

export function pictureOfItem(item: StyleItem): StylePicture {
  return {
    kind: item.kind,
    shapes: item.shapes.map((shape) => ({ draft: shape.draft, color: shape.color ?? null, filled: shape.filled === true, ...(shape.holes === undefined ? {} : { holes: shape.holes }) })),
    points: item.hotspots.map((p): Vec2 => [p[0], p[1]]),
  };
}

/** A picture moved so that its first insertion point is the origin: two of the same item lie over each other then. */
export function atOrigin(picture: StylePicture): StylePicture {
  const [origin] = picture.points;
  if (origin === undefined || (origin[0] === 0 && origin[1] === 0)) return picture;
  const move = translation(-origin[0], -origin[1]);
  return {
    ...picture,
    shapes: picture.shapes.map((shape) => ({ ...shape, draft: transformDraft(shape.draft, move), ...(shape.holes === undefined ? {} : { holes: shape.holes.map((hole) => transformDraft(hole, move)) }) })),
    points: picture.points.map((p): Vec2 => [p[0] - origin[0], p[1] - origin[1]]),
  };
}

// ---- Tracing a draft ----

type Command =
  | readonly ['M' | 'L', Vec2]
  // An arc piece of less than a turn, counter-clockwise or not, to the point.
  | readonly ['A', number, boolean, Vec2]
  | readonly ['Z'];

interface Trace {
  readonly commands: Command[];
  /** Points that cover the shape, for its box. */
  readonly bounds: Vec2[];
}

const finite = (...values: readonly number[]): boolean => values.every(Number.isFinite);

/** The pieces of an arc from `from`, `sweep` radians (negative: clockwise), each under a half turn. */
function arcPieces(center: Vec2, radius: number, from: number, sweep: number, trace: Trace): void {
  const pieces = Math.max(1, Math.ceil(Math.abs(sweep) / THIRD_TURN));
  for (let i = 1; i <= pieces; i++) trace.commands.push(['A', radius, sweep > 0, pointAt(center, radius, from + (sweep * i) / pieces)]);
  // The pieces' ends do not cover the bulge between them.
  const samples = Math.ceil(Math.abs(sweep) / (Math.PI / 8)) + 1;
  for (let i = 0; i <= samples; i++) trace.bounds.push(pointAt(center, radius, from + (sweep * i) / samples));
}

const pointAt = (center: Vec2, radius: number, angle: number): Vec2 => [center[0] + radius * Math.cos(angle), center[1] + radius * Math.sin(angle)];

function polylineTrace(points: readonly Vec2[], closed: boolean): Trace {
  const commands: Command[] = points.map((p, i) => [i === 0 ? 'M' : 'L', p] as const);
  if (closed) commands.push(['Z']);
  return { commands, bounds: [...points] };
}

/** A draft moved by `by`, as commands, or null when it is not a drawable shape or has a number that is not finite. */
function traceOf(draft: Draft, by: Vec2): Trace | null {
  const moved = (x: number, y: number): Vec2 => [x + by[0], y + by[1]];
  switch (draft.kind) {
    case 'point': {
      if (!finite(...draft.at)) return null;
      const p = moved(draft.at[0], draft.at[1]);
      // A dot: the stroke's round caps draw it.
      return { commands: [['M', p], ['L', p]], bounds: [p] };
    }
    case 'line': {
      if (!finite(...draft.from, ...draft.to)) return null;
      return polylineTrace([moved(draft.from[0], draft.from[1]), moved(draft.to[0], draft.to[1])], false);
    }
    case 'circle': {
      if (!finite(...draft.center, draft.radius) || draft.radius <= 0) return null;
      const center = moved(draft.center[0], draft.center[1]);
      const trace: Trace = { commands: [['M', pointAt(center, draft.radius, 0)]], bounds: [] };
      arcPieces(center, draft.radius, 0, 2 * Math.PI, trace);
      trace.commands.push(['Z']);
      return trace;
    }
    case 'arc': {
      if (!finite(...draft.center, draft.radius, draft.start, draft.end) || draft.radius <= 0) return null;
      const center = moved(draft.center[0], draft.center[1]);
      const trace: Trace = { commands: [['M', pointAt(center, draft.radius, draft.start)]], bounds: [] };
      arcPieces(center, draft.radius, draft.start, ccwSweep(draft.start, draft.end), trace);
      return trace;
    }
    case 'polyline': {
      if (draft.vertices.length === 0 || !draft.vertices.every((v) => finite(...v))) return null;
      const points = draft.vertices.map((v) => moved(v[0], v[1]));
      const trace: Trace = { commands: [['M', points[0]]], bounds: [points[0]] };
      const segments = draft.closed ? points.length : points.length - 1;
      for (let i = 0; i < segments; i++) {
        const a = points[i];
        const b = points[(i + 1) % points.length];
        const bulge = draft.vertices[i][2];
        const arc = bulgeToArc(a, b, bulge);
        if (arc === null) {
          trace.commands.push(['L', b]);
          trace.bounds.push(b);
        } else {
          arcPieces(arc.center, arc.radius, Math.atan2(a[1] - arc.center[1], a[0] - arc.center[0]), 4 * Math.atan(bulge), trace);
        }
      }
      if (draft.closed) trace.commands.push(['Z']);
      return trace;
    }
    case 'ellipse': {
      if (!finite(...draft.center, ...draft.major, draft.ratio, draft.start, draft.end)) return null;
      const outline = ellipseOutline(moved(draft.center[0], draft.center[1]), draft.major, draft.ratio, draft.start, draft.end, 48);
      return polylineTrace(outline, Math.abs(draft.end - draft.start) % (2 * Math.PI) < 1e-9);
    }
    case 'spline': {
      if (draft.fit.length === 0 || !draft.fit.every((p) => finite(...p))) return null;
      const through = draft.fit.map((p) => moved(p[0], p[1]));
      return through.length === 1 ? traceOf({ kind: 'point', at: draft.fit[0] }, by) : polylineTrace(splineOutline(through, draft.closed, 8), draft.closed);
    }
    default:
      // A ray and an xline have no end to show.
      return null;
  }
}

/** The shapes' traces, with a line style's shapes repeated along its period (D18), and the picture's points. */
function tracesOf(picture: StylePicture): { shape: PictureShape; trace: Trace }[] {
  const [a, b] = picture.points;
  const period: Vec2 = picture.kind === 'lineStyle' && a !== undefined && b !== undefined ? [b[0] - a[0], b[1] - a[1]] : [0, 0];
  const repeats = picture.kind === 'lineStyle' && finite(...period) && (period[0] !== 0 || period[1] !== 0) ? PERIODS : 1;
  const traces: { shape: PictureShape; trace: Trace }[] = [];
  for (let k = 0; k < repeats; k++) {
    for (const shape of picture.shapes) {
      const by: Vec2 = [period[0] * k, period[1] * k];
      const trace = traceOf(shape.draft, by);
      if (trace === null) continue;
      // The picture fills them by the even-odd rule, as a HATCH does.
      for (const hole of shape.holes ?? []) {
        const inner = traceOf(hole, by);
        if (inner === null) continue;
        trace.commands.push(...inner.commands);
        trace.bounds.push(...inner.bounds);
      }
      traces.push({ shape, trace });
    }
  }
  return traces;
}

// ---- The box ----

function boundsOf(points: readonly Vec2[]): { minX: number; minY: number; maxX: number; maxY: number } | null {
  let box: { minX: number; minY: number; maxX: number; maxY: number } | null = null;
  for (const [x, y] of points) {
    if (!finite(x, y)) continue;
    box = box === null ? { minX: x, minY: y, maxX: x, maxY: y } : { minX: Math.min(box.minX, x), minY: Math.min(box.minY, y), maxX: Math.max(box.maxX, x), maxY: Math.max(box.maxY, y) };
  }
  return box;
}

/** The box that shows a picture with a margin: square for a symbol, null when there is nothing to show. */
export function pictureBox(picture: StylePicture): PictureBox | null {
  const covered: Vec2[] = [...picture.points];
  for (const { trace } of tracesOf(picture)) covered.push(...trace.bounds);
  const box = boundsOf(covered);
  if (box === null) return null;
  let width = box.maxX - box.minX;
  let height = box.maxY - box.minY;
  const longer = Math.max(width, height);
  // An item that is one point has no size: show it in a unit box.
  const margin = (longer > 0 ? longer : 1) * MARGIN;
  if (longer === 0) {
    width = 1;
    height = 1;
  }
  if (picture.kind === 'symbol') {
    const side = Math.max(width, height);
    return { x: (box.minX + box.maxX) / 2 - side / 2 - margin, y: (box.minY + box.maxY) / 2 - side / 2 - margin, width: side + 2 * margin, height: side + 2 * margin };
  }
  const centerX = (box.minX + box.maxX) / 2;
  const centerY = (box.minY + box.maxY) / 2;
  return { x: centerX - width / 2 - margin, y: centerY - height / 2 - margin, width: width + 2 * margin, height: height + 2 * margin };
}

/** The box that holds both, so an old and a new picture show at one scale; null only when both are. */
export function joinBoxes(a: PictureBox | null, b: PictureBox | null): PictureBox | null {
  if (a === null) return b;
  if (b === null) return a;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
}

// ---- The paths ----

const fmt = (n: number): string => String(Math.round(n * 100) / 100);

/**
 * The picture as SVG path data in a box of at most 100 units, y down. `box` replaces the picture's own (`pictureBox`),
 * so two pictures can show at one scale. Null when nothing is left to draw.
 */
export function picturePaths(picture: StylePicture, box?: PictureBox | null): PicturePaths | null {
  const traces = tracesOf(picture);
  const own = box ?? pictureBox(picture);
  if (own === null || !finite(own.x, own.y, own.width, own.height) || (traces.length === 0 && picture.points.length === 0)) return null;
  const longer = Math.max(own.width, own.height);
  if (!(longer > 0)) return null;
  const k = UNITS / longer;
  // The origin is subtracted before anything is scaled, so Lambert coordinates stay exact and the numbers short.
  const top = own.y + own.height;
  const map = (p: Vec2): string => `${fmt((p[0] - own.x) * k)} ${fmt((top - p[1]) * k)}`;
  const paths: PicturePath[] = traces.map(({ shape, trace }) => ({
    d: trace.commands
      .map((c) => {
        switch (c[0]) {
          case 'M':
          case 'L':
            return `${c[0]}${map(c[1])}`;
          case 'A': {
            const r = fmt(c[1] * k);
            // The y flip turns a counter-clockwise arc into SVG's sweep flag 0.
            return `A${r} ${r} 0 0 ${c[2] ? 0 : 1} ${map(c[3])}`;
          }
          case 'Z':
            return 'Z';
        }
      })
      .join(''),
    color: shape.color,
    filled: shape.filled,
  }));
  const marks = picture.points.filter((p) => finite(...p)).map((p): Vec2 => [Math.round((p[0] - own.x) * k * 100) / 100, Math.round((top - p[1]) * k * 100) / 100]);
  return { viewBox: `0 0 ${fmt(own.width * k)} ${fmt(own.height * k)}`, paths, marks, markSize: MARK_SIZE };
}
