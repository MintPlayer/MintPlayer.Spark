/**
 * Radius, diameter, angular (two lines and three points), ordinate and arc-length dimensions (annotation PRD D5, M12).
 * Linear and aligned come first and are exact (dim-linear.ts); these were laid out from AutoCAD's documented behaviour,
 * not measured against real blocks: 0.6 % of the real dimensions are of these kinds (F10). They set `approximateKind`.
 */
import { arrowOf, addDefPoint, addLine, addText, finish, makeEnv, measureText, placeArrow, type DimEnv } from './dim-env';
import { effectiveStyle, type DimensionData } from './dim-style';
import { angularGeometry, arcSweep, dimensionTextParts, measure } from './measure';
import type { AnnotContext, BuildResult, Pt } from './types';
import { add, angleOf, dir, dist, dot, lift, mul, norm2pi, sub, unit, xy } from './vec';

/** Text direction readable from below or the right; horizontal when the style says so. */
function readable(angle: number, horizontal: boolean): number {
  if (horizontal) return 0;
  let a = norm2pi(angle);
  if (a > Math.PI / 2 + 1e-9 && a <= (3 * Math.PI) / 2 + 1e-9) a += Math.PI;
  return a;
}

function addArc(env: DimEnv, c: Pt, r: number, start: number, end: number): void {
  if (end - start < 1e-9) return;
  env.entities.push({
    kind: 'arc',
    center: lift(c, env.z),
    radius: r,
    start: norm2pi(start),
    end: norm2pi(end),
    part: 'dimension-line',
    color: env.style.dimclrd,
    weight: env.style.dimlwd,
  });
}

function addCross(env: DimEnv, c: Pt, size: number): void {
  addLine(env, [c[0] - size, c[1]], [c[0] + size, c[1]], 'dim');
  addLine(env, [c[0], c[1] - size], [c[0], c[1] + size], 'dim');
}

/** Radius and diameter. */
export function buildRadial(d: DimensionData, ctx: AnnotContext): BuildResult {
  const st = effectiveStyle(d);
  const env = makeEnv(st, ctx, d.definitionPoint[2]);
  env.flags.approximateKind = true;
  const parts = dimensionTextParts(d, st);
  if (parts.approximate) env.flags.approximateTextParts = true;
  const box = measureText(env, parts.text);
  const radius = d.kind === 'radius';
  const P = xy(d.angleVertex);
  const Q = xy(d.definitionPoint);
  const C: Pt = radius ? Q : [(P[0] + Q[0]) / 2, (P[1] + Q[1]) / 2];
  const r = dist(P, C);
  const out = r > 0 ? unit(sub(P, C)) : ([1, 0] as Pt);
  const { asz, gap } = env;
  const arrow = arrowOf(env, st.dimsah ? st.dimblk1 : st.dimblk);
  const fits = box.width + 2 * gap + 2 * asz <= (radius ? r : 2 * r);
  const centreMark = Math.abs(st.dimcen) * env.sc;
  if (centreMark > 0) addCross(env, C, centreMark);
  let textCentre: Pt;
  if (d.textUserDefined) {
    textCentre = xy(d.textMiddlePoint);
    env.flags.textKept = true;
  } else if (fits) textCentre = radius ? add(C, mul(out, r / 2)) : C;
  else {
    const sgn = out[0] >= 0 ? 1 : -1;
    textCentre = add(add(P, mul(out, 2 * asz)), [sgn * (asz + gap + box.width / 2), 0]);
  }
  const textInside = dist(textCentre, C) < r;
  const horizontal = textInside ? st.dimtih : st.dimtoh;
  const ta = readable(angleOf(out), horizontal);
  if (textInside) {
    // The arrow at the circle points inwards; the line runs to the other end and breaks round the text.
    const a1 = placeArrow(env, arrow, P, mul(out, -1));
    const from = add(P, mul(out, -a1.trim));
    if (!radius) placeArrow(env, arrow, Q, out);
    const to = radius ? C : add(Q, mul(out, a1.trim));
    const lineDir = unit(sub(to, from), out);
    const total = dist(from, to);
    const t = dot(sub(textCentre, from), lineDir);
    const b0 = t - box.width / 2 - gap;
    const b1 = t + box.width / 2 + gap;
    const segs: Array<[number, number]> = st.dimtad === 0 ? [[0, Math.max(0, b0)], [Math.min(total, b1), total]] : [[0, total]];
    for (const [s0, s1] of segs) if (s1 - s0 > 1e-9) addLine(env, add(from, mul(lineDir, s0)), add(from, mul(lineDir, s1)), 'dim');
  } else {
    // The arrow points at the circle from outside; a line leads to the text, with a short horizontal landing.
    const a1 = placeArrow(env, arrow, P, out);
    if (!radius) placeArrow(env, arrow, Q, mul(out, -1));
    const base = add(P, mul(out, a1.trim));
    const sgn = textCentre[0] >= base[0] ? 1 : -1;
    const elbow = base;
    const land: Pt = [textCentre[0] - sgn * (box.width / 2 + gap), textCentre[1]];
    if (horizontal && Math.abs(land[1] - elbow[1]) > 1e-9) {
      addLine(env, elbow, land, 'dim');
      addLine(env, [land[0], land[1]], [land[0] + sgn * gap, land[1]], 'dim');
    } else addLine(env, elbow, land, 'dim');
    if (!radius) addLine(env, P, Q, 'dim');
  }
  const centre = st.dimtad === 1 ? add(textCentre, [0, gap + box.height / 2]) : textCentre;
  addText(env, parts.text, { centre, rotation: ta + d.textRotation });
  addDefPoint(env, d.definitionPoint);
  addDefPoint(env, d.angleVertex);
  return finish(env, textCentre, measure(d));
}

/** The arc and its extension lines shared by angular and arc-length dimensions. */
function arcDimension(
  env: DimEnv,
  d: DimensionData,
  c: Pt,
  R: number,
  start: number,
  sweep: number,
  startAnchor: Pt,
  endAnchor: Pt,
  text: string,
): Pt {
  const st = env.style;
  const { asz, gap } = env;
  const arrow = arrowOf(env, st.dimsah ? st.dimblk1 : st.dimblk);
  const arrow2 = arrowOf(env, st.dimsah ? st.dimblk2 : st.dimblk);
  const box = measureText(env, text);
  const end = start + sweep;
  // Extension lines run from the defining point out to the arc.
  for (const [anchor, ang, off] of [
    [startAnchor, start, st.dimse1],
    [endAnchor, end, st.dimse2],
  ] as const) {
    if (off) continue;
    const ray = dir(ang);
    const ds = dot(sub(anchor, c), ray);
    if (ds + env.exo >= R) continue;
    addLine(env, add(c, mul(ray, ds + env.exo)), add(c, mul(ray, R + env.exe)), 'ext');
  }
  const arcLen = R * sweep;
  const arrowsIn = arcLen >= 2 * asz + box.width + 2 * gap || arcLen >= 2 * asz;
  const dA = R > 0 ? asz / R : 0;
  const tangentStart = dir(start + Math.PI / 2);
  const tangentEnd = dir(end - Math.PI / 2);
  const pS = add(c, mul(dir(start), R));
  const pE = add(c, mul(dir(end), R));
  const a1 = placeArrow(env, arrow, pS, arrowsIn ? tangentStart : mul(tangentStart, -1));
  const a2 = placeArrow(env, arrow2, pE, arrowsIn ? tangentEnd : mul(tangentEnd, -1));
  let from = start;
  let to = end;
  if (arrowsIn) {
    from += a1.trim > 0 ? dA : 0;
    to -= a2.trim > 0 ? dA : 0;
  }
  const mid = start + sweep / 2;
  let textPoint = add(c, mul(dir(mid), R));
  if (d.textUserDefined) {
    textPoint = xy(d.textMiddlePoint);
    env.flags.textKept = true;
  }
  const horizontal = st.dimtih;
  const ta = readable(mid + Math.PI / 2, horizontal);
  const offset = gap + box.height / 2;
  const radial = unit(sub(textPoint, c), dir(mid));
  const centre = st.dimtad === 1 ? add(textPoint, mul(radial, offset)) : st.dimtad === 4 ? add(textPoint, mul(radial, -offset)) : textPoint;
  if (st.dimtad === 0 && text !== '' && arrowsIn) {
    const midAng = angleOf(sub(textPoint, c));
    const half = (box.width / 2 + gap) / Math.max(R, 1e-9);
    const rel = norm2pi(midAng - start);
    if (rel > from - start && rel < to - start) {
      addArc(env, c, R, from, start + rel - half);
      addArc(env, c, R, start + rel + half, to);
    } else addArc(env, c, R, from, to);
  } else if (arrowsIn) addArc(env, c, R, from, to);
  else {
    addArc(env, c, R, start, end);
  }
  addText(env, text, { centre, rotation: ta + d.textRotation });
  return textPoint;
}

export function buildAngular(d: DimensionData, ctx: AnnotContext): BuildResult {
  const st = effectiveStyle(d);
  const env = makeEnv(st, ctx, d.definitionPoint[2]);
  env.flags.approximateKind = true;
  const parts = dimensionTextParts(d, st);
  if (parts.approximate) env.flags.approximateTextParts = true;
  const geo = angularGeometry(d);
  if (!geo) return finish(env, xy(d.textMiddlePoint), 0);
  const tp = arcDimension(env, d, geo.vertex, geo.radius, geo.start, geo.sweep, geo.startPoint, geo.endPoint, parts.text);
  addDefPoint(env, d.firstPoint);
  addDefPoint(env, d.secondPoint);
  addDefPoint(env, d.angleVertex);
  addDefPoint(env, d.definitionPoint);
  return finish(env, tp, geo.sweep);
}

export function buildArcLength(d: DimensionData, ctx: AnnotContext): BuildResult {
  const st = effectiveStyle(d);
  const env = makeEnv(st, ctx, d.definitionPoint[2]);
  env.flags.approximateKind = true;
  const parts = dimensionTextParts(d, st);
  if (parts.approximate) env.flags.approximateTextParts = true;
  const c = xy(d.center);
  const s = arcSweep(d);
  const R = dist(xy(d.definitionPoint), c);
  const tp = arcDimension(env, d, c, R, s.start, s.sweep, xy(d.firstPoint), xy(d.secondPoint), parts.text);
  addDefPoint(env, d.firstPoint);
  addDefPoint(env, d.secondPoint);
  addDefPoint(env, d.definitionPoint);
  return finish(env, tp, s.radius * s.sweep);
}

export function buildOrdinate(d: DimensionData, ctx: AnnotContext): BuildResult {
  const st = effectiveStyle(d);
  const env = makeEnv(st, ctx, d.definitionPoint[2]);
  env.flags.approximateKind = true;
  const parts = dimensionTextParts(d, st);
  if (parts.approximate) env.flags.approximateTextParts = true;
  const box = measureText(env, parts.text);
  const F = xy(d.featureLocation);
  const L = xy(d.leaderEndpoint);
  const x = d.ordinateX;
  // The leader runs along y for an X ordinate (the value is the x of the feature), along x for a Y ordinate.
  const along = x ? 1 : 0;
  const cross = 1 - along;
  const sgn = L[along] >= F[along] ? 1 : -1;
  const startAt: Pt = x ? [F[0], F[1] + sgn * env.exo] : [F[0] + sgn * env.exo, F[1]];
  if (Math.abs(L[cross] - F[cross]) < 1e-9) addLine(env, startAt, L, 'dim');
  else {
    const mid = (startAt[along] + L[along]) / 2;
    const a: Pt = x ? [F[0], mid] : [mid, F[1]];
    const b: Pt = x ? [L[0], mid] : [mid, L[1]];
    addLine(env, startAt, a, 'dim');
    addLine(env, a, b, 'dim');
    addLine(env, b, L, 'dim');
  }
  const horizontal = st.dimtih;
  const rotation = x && !horizontal ? Math.PI / 2 : 0;
  let centre: Pt;
  if (d.textUserDefined) {
    centre = xy(d.textMiddlePoint);
    env.flags.textKept = true;
  } else if (x) centre = [L[0], L[1] + sgn * (env.gap + (rotation === 0 ? box.height : box.width) / 2)];
  else centre = [L[0] + sgn * (env.gap + box.width / 2), L[1]];
  addText(env, parts.text, { centre, rotation: rotation + d.textRotation });
  addDefPoint(env, d.definitionPoint);
  addDefPoint(env, d.featureLocation);
  addDefPoint(env, d.leaderEndpoint);
  return finish(env, centre, measure(d));
}
