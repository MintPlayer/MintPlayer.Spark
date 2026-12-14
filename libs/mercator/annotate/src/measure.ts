/**
 * What a dimension measures, and the text that says it (annotation PRD D5). Tolerances, limits and a second unit are kept
 * and, being cheap, built plainly with the flag `approximateTextParts`; no real dimension has them (F10).
 */
import { effectiveStyle, type DimensionData, type DimStyle } from './dim-style';
import { applyPost, formatAngle, formatLength } from './number-format';
import { angleOf, cross, dir, dist, intersectLines, norm2pi, sub, unit, xy } from './vec';
import type { Pt } from './types';

/** The geometry of an angular dimension's arc: the sweep runs counter-clockwise from `start` to `end`. */
export interface AngularGeometry {
  vertex: Pt;
  start: number;
  end: number;
  sweep: number;
  /** The radius of the dimension arc. */
  radius: number;
  /** The defining points the extension lines start from: on the start ray and on the end ray. */
  startPoint: Pt;
  endPoint: Pt;
}

const TWO_PI = 2 * Math.PI;

/** True when angle `t` lies on the counter-clockwise arc from `a` to `b`. */
const within = (t: number, a: number, b: number): boolean => norm2pi(t - a) <= norm2pi(b - a) + 1e-12;

export function angularGeometry(d: DimensionData): AngularGeometry | null {
  if (d.kind === 'angular3') {
    const v = xy(d.angleVertex);
    const p1 = xy(d.firstPoint);
    const p2 = xy(d.secondPoint);
    const arc = xy(d.definitionPoint);
    const al = angleOf(sub(p1, v));
    const be = angleOf(sub(p2, v));
    const theta = angleOf(sub(arc, v));
    const forward = within(theta, al, be);
    const start = forward ? al : be;
    const end = forward ? be : al;
    return {
      vertex: v,
      start,
      end: start + norm2pi(end - start),
      sweep: norm2pi(end - start),
      radius: dist(arc, v),
      startPoint: forward ? p1 : p2,
      endPoint: forward ? p2 : p1,
    };
  }
  // Two lines: 13 -> 14 and 10 -> 15, and the arc point 16.
  const a0 = xy(d.firstPoint);
  const a1 = xy(d.secondPoint);
  const b0 = xy(d.definitionPoint);
  const b1 = xy(d.angleVertex);
  const da = unit(sub(a1, a0));
  const db = unit(sub(b1, b0));
  const v = intersectLines(a0, da, b0, db);
  if (!v) return null;
  const arc = xy(d.dimensionArc);
  const theta = angleOf(sub(arc, v));
  const rays = [
    { angle: angleOf(da), line: 0 },
    { angle: angleOf(da) + Math.PI, line: 0 },
    { angle: angleOf(db), line: 1 },
    { angle: angleOf(db) + Math.PI, line: 1 },
  ].map((r) => ({ ...r, angle: norm2pi(r.angle) }));
  // The sector round the arc point: the nearest ray going backwards and the nearest going forwards.
  const back = [...rays].sort((x, y) => norm2pi(theta - x.angle) - norm2pi(theta - y.angle))[0];
  const forth = [...rays].sort((x, y) => norm2pi(x.angle - theta) - norm2pi(y.angle - theta))[0];
  const endpointOn = (ray: { angle: number; line: number }): Pt => {
    const candidates = ray.line === 0 ? [a0, a1] : [b0, b1];
    const on = candidates.filter((c) => (c[0] - v[0]) * Math.cos(ray.angle) + (c[1] - v[1]) * Math.sin(ray.angle) >= -1e-9);
    const pool = on.length > 0 ? on : candidates;
    return pool.sort((x, y) => dist(y, v) - dist(x, v))[0];
  };
  const sweep = norm2pi(forth.angle - back.angle);
  return {
    vertex: v,
    start: back.angle,
    end: back.angle + sweep,
    sweep,
    radius: dist(arc, v),
    startPoint: endpointOn(back),
    endPoint: endpointOn(forth),
  };
}

/** The sweep of an arc-length dimension, counter-clockwise from its first point to its second. */
export function arcSweep(d: DimensionData): { start: number; end: number; sweep: number; radius: number } {
  const c = xy(d.center);
  const start = angleOf(sub(xy(d.firstPoint), c));
  const sweep = norm2pi(angleOf(sub(xy(d.secondPoint), c)) - start);
  return { start, end: start + sweep, sweep, radius: dist(xy(d.firstPoint), c) };
}

/** The measured value in drawing units, or radians for an angle. */
export function measure(d: DimensionData): number {
  switch (d.kind) {
    case 'linear': {
      const u = dir(d.rotation);
      const v = sub(xy(d.secondPoint), xy(d.firstPoint));
      return Math.abs(v[0] * u[0] + v[1] * u[1]);
    }
    case 'aligned':
      return dist(xy(d.firstPoint), xy(d.secondPoint));
    case 'angular2':
    case 'angular3':
      return angularGeometry(d)?.sweep ?? 0;
    case 'radius':
      return dist(xy(d.definitionPoint), xy(d.angleVertex));
    case 'diameter':
      return dist(xy(d.definitionPoint), xy(d.angleVertex));
    case 'ordinate': {
      const o = xy(d.definitionPoint);
      const f = xy(d.featureLocation);
      return Math.abs(d.ordinateX ? f[0] - o[0] : f[1] - o[1]);
    }
    case 'arc': {
      const s = arcSweep(d);
      return s.radius * s.sweep;
    }
  }
}

export interface DimensionTextParts {
  /** The text as the block holds it: the measured number with its prefix and suffix, or the typed text. */
  text: string;
  /** The measured value alone, formatted, with `<>` standing for it: the text of a dimension that is not typed. */
  measuredText: string;
  /** Typed, in any way: a text of the dimension's own. */
  typed: boolean;
  /** Tolerance, limits or a second unit were added (built plainly). */
  approximate: boolean;
}

const SYMBOL_ARC = '⌒';

/** The text of a dimension for this style; `style` defaults to its effective one. */
export function dimensionTextParts(d: DimensionData, style: DimStyle = effectiveStyle(d)): DimensionTextParts {
  const value = measure(d);
  const angular = d.kind === 'angular2' || d.kind === 'angular3';
  let approximate = false;
  let core: string;
  if (angular) {
    core = formatAngle(value, style);
  } else {
    core = formatLength(value, style);
    if (style.dimlim || style.dimtol) {
      // Limits as two stacked lines, a tolerance as a plus-minus or a stacked pair (plain, not AutoCAD's exact layout).
      approximate = true;
      const places = style.dimtdec;
      const f = (x: number): string => formatLength(x, { ...style, dimlfac: 1, dimrnd: 0 }, places, style.dimtzin);
      const base = value * Math.abs(style.dimlfac || 1);
      if (style.dimlim) core = `{\\S${f(base + style.dimtp)}^ ${f(base - style.dimtm)};}`;
      else if (style.dimtp === style.dimtm) core = `${core}±${f(style.dimtp)}`;
      else core = `${core}{\\S+${f(style.dimtp)}^ -${f(style.dimtm)};}`;
    }
    if (style.dimalt) {
      approximate = true;
      const altStyle: DimStyle = { ...style, dimlunit: style.dimaltu, dimlfac: 1, dimrnd: style.dimaltrnd };
      const alt = formatLength(value * Math.abs(style.dimlfac || 1) * style.dimaltf, altStyle, style.dimaltd, style.dimaltz);
      core = `${core} [${alt}${style.dimapost}]`;
    }
  }
  if (d.kind === 'radius') core = `R${core}`;
  else if (d.kind === 'diameter') core = `Ø${core}`;
  else if (d.kind === 'arc' && style.dimarcsym === 0) core = `${SYMBOL_ARC}${core}`;
  const measuredText = applyPost(core, style.dimpost);
  const t = d.text;
  if (t === '') return { text: measuredText, measuredText, typed: false, approximate };
  if (t === ' ') return { text: '', measuredText, typed: true, approximate };
  if (t.includes('<>')) return { text: t.replace('<>', measuredText), measuredText, typed: true, approximate };
  return { text: t, measuredText, typed: true, approximate };
}

/** The text of a dimension (annotation PRD D5): units, decimals, rounding, zeros, separator, scale factor, prefix, suffix, `<>`, typed text. */
export function dimensionText(d: DimensionData, style: DimStyle = effectiveStyle(d)): string {
  return dimensionTextParts(d, style).text;
}

