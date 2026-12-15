/**
 * Linear and aligned dimensions (annotation PRD D5): the block as AutoCAD lays it out. The rules are those the S4 spike
 * learned against 16,443 real blocks: the trim of the line by the arrow, the tail of arrows outside, the text break with
 * the measured width, the fit of text and arrows (DIMATFIT, DIMTIX, DIMSOXD, DIMTOFL), fixed extension lines.
 */
import { arrowOf, addDefPoint, addLine, addText, finish, makeEnv, measureText, placeArrow, type DimEnv } from './dim-env';
import { effectiveStyle, type DimensionData } from './dim-style';
import { dimensionTextParts, measure } from './measure';
import type { AnnotContext, BuildResult, Pt } from './types';
import { add, angleOf, dir, dot, dist, len, mul, norm2pi, perp, sub, unit, xy } from './vec';
import { isTick } from './arrows';

export interface BuildOptions {
  /** Use the text point the dimension has even when it is not user-defined (the comparison with stored blocks does). */
  useStoredTextPoint?: boolean;
}

export function buildLinear(d: DimensionData, ctx: AnnotContext, options: BuildOptions = {}): BuildResult {
  const st = effectiveStyle(d);
  const env = makeEnv(st, ctx, d.definitionPoint[2]);
  const p1 = xy(d.firstPoint);
  const p2 = xy(d.secondPoint);
  const dp = xy(d.definitionPoint);
  const angle = d.kind === 'linear' ? d.rotation : angleOf(sub(p2, p1));
  const u = dir(angle);
  const n = perp(u);
  const e = dir(d.extLineRotation !== 0 ? d.extLineRotation : angle + Math.PI / 2);
  const foot = (p: Pt): Pt => {
    const en = dot(e, n);
    return Math.abs(en) < 1e-9 ? add(p, mul(n, dot(sub(dp, p), n))) : add(p, mul(e, dot(sub(dp, p), n) / en));
  };
  const q1 = foot(p1);
  const q2 = foot(p2);
  const measurement = measure(d);
  const parts = dimensionTextParts(d, st);
  if (parts.approximate) env.flags.approximateTextParts = true;
  const box = measureText(env, parts.text);
  const { asz, gap } = env;
  const avail = dist(q1, q2);
  const u12 = avail > 0 ? unit(sub(q2, q1)) : u;
  const arrow1 = arrowOf(env, st.dimsah ? st.dimblk1 : st.dimblk);
  const arrow2 = arrowOf(env, st.dimsah ? st.dimblk2 : st.dimblk);
  const ticks = isTick(arrow1.kind) && isTick(arrow2.kind);

  // Fit (DIMATFIT, DIMTIX): what stays between the extension lines.
  const textNeeds = box.width + 2 * gap;
  const arrowsNeed = 2 * asz;
  const bothFit = avail >= textNeeds + arrowsNeed;
  const textFit = avail >= textNeeds;
  const arrowFit = avail >= arrowsNeed;
  let arrowsIn = true;
  let textIn = true;
  if (ticks) arrowsIn = avail >= asz;
  if (!bothFit) {
    switch (st.dimatfit) {
      case 0:
        arrowsIn = false;
        textIn = false;
        break;
      case 1:
        arrowsIn = false;
        textIn = textFit;
        break;
      case 2:
        arrowsIn = arrowFit;
        textIn = false;
        break;
      default:
        if (textFit && !arrowFit) arrowsIn = false;
        else if (arrowFit && !textFit) textIn = false;
        else if (!textFit && !arrowFit) {
          arrowsIn = false;
          textIn = false;
        } else arrowsIn = false;
    }
    if (ticks && textFit) arrowsIn = true;
  }
  if (st.dimtix) textIn = true;
  const flip1 = d.flipArrow1;
  const flip2 = d.flipArrow2;

  // Extension lines.
  // A dimension line through a point has no side of its own: that line takes the side of the other point's (S4: 1,691 stored blocks).
  const side1 = dot(sub(q1, p1), e);
  const side2 = dot(sub(q2, p2), e);
  const sideOf = (own: number, other: number): number => (Math.abs(own) > 1e-6 ? Math.sign(own) : Math.abs(other) > 1e-6 ? Math.sign(other) : -1);
  for (const [p, q, off, side] of [
    [p1, q1, st.dimse1, sideOf(side1, side2)],
    [p2, q2, st.dimse2, sideOf(side2, side1)],
  ] as const) {
    if (off) continue;
    const dv = sub(q, p);
    const length = len(dv);
    const edir = length > 1e-6 ? unit(dv) : mul(e, side);
    let start = add(p, mul(edir, env.exo));
    if (st.dimfxlon && env.fxl > 0) start = add(q, mul(edir, -Math.min(env.fxl, length - env.exo)));
    addLine(env, start, add(q, mul(edir, env.exe)), 'ext');
  }

  // Arrows and the dimension line.
  const t1 = placeArrow(env, arrow1, q1, flip1 !== arrowsIn ? u12 : mul(u12, -1));
  const t2 = placeArrow(env, arrow2, q2, flip2 !== arrowsIn ? mul(u12, -1) : u12);
  const noArrows = !arrowsIn && st.dimsoxd;
  if (noArrows) env.entities = env.entities.filter((x) => x.part !== 'arrow');
  const along = (t: number): Pt => add(q1, mul(u12, t));
  let segs: Array<[number, number]> = [];
  if (arrowsIn) {
    const a0 = st.dimsd1 ? 0 : t1.trim;
    const a1 = avail - (st.dimsd2 ? 0 : t2.trim);
    if (!(st.dimsd1 && st.dimsd2)) segs.push([a0 - t1.extend, a1 + t2.extend]);
  } else if (!noArrows) {
    if (st.dimtofl) segs.push([0, avail]);
    const tail1 = isTick(arrow1.kind) ? 0 : asz;
    const tail2 = isTick(arrow2.kind) ? 0 : asz;
    if (!st.dimsd1) segs.push([-t1.trim - tail1, -t1.trim]);
    if (!st.dimsd2) segs.push([avail + t2.trim, avail + t2.trim + tail2]);
  } else if (st.dimtofl) {
    segs.push([0, avail]);
  }

  // Text: direction, place along the line and across it.
  let ta = norm2pi(angle);
  if (ta > Math.PI / 2 + 1e-9 && ta <= (3 * Math.PI) / 2 + 1e-9) ta += Math.PI;
  const horizontal = textIn ? st.dimtih : st.dimtoh;
  if (horizontal) ta = 0;
  const up = dir(ta + Math.PI / 2);
  // The side away from the measured points.
  const awaySign = dot(sub(q1, p1), n) >= 0 ? 1 : -1;
  const away = mul(n, awaySign);
  let centreAlong = avail / 2;
  if (!textIn) {
    centreAlong = avail + (arrowsIn ? asz : 2 * asz) + gap + box.width / 2;
  } else if (st.dimjust === 1) centreAlong = Math.min(avail / 2, 2 * asz + gap + box.width / 2);
  else if (st.dimjust === 2) centreAlong = Math.max(avail / 2, avail - (2 * asz + gap + box.width / 2));
  const own = along(centreAlong);
  const stored = xy(d.textMiddlePoint);
  const useStored = d.textUserDefined || options.useStoredTextPoint === true;
  const onLine = (p: Pt): boolean => Math.abs(dot(sub(p, q1), n)) < 0.1 * env.textHeight;
  let textPoint = useStored ? stored : own;
  if (d.textUserDefined) env.flags.textKept = true;
  // Above, below and outside: the text sits at gap + half a height beside the line, across its own direction.
  const offset = gap + box.height / 2;
  let centre: Pt = textPoint;
  const textOnLine = !useStored || onLine(stored);
  if (textOnLine) {
    if (st.dimtad === 1) centre = add(textPoint, mul(up, offset));
    else if (st.dimtad === 4) centre = add(textPoint, mul(up, -offset));
    else if (st.dimtad === 2 || st.dimtad === 3) centre = add(textPoint, mul(horizontal ? perpSign(away, up) : away, offset));
  }
  const rotation = ta + d.textRotation;
  if (!useStored) textPoint = own;

  // The dimension line breaks round a text that sits on it (DIMTAD 0, text inside).
  if (st.dimtad === 0 && textIn && parts.text !== '') {
    const centreOn = dot(sub(textPoint, q1), u12);
    const half = box.width / 2;
    const b0 = centreOn - half - gap;
    const b1 = centreOn + half + gap;
    const out: Array<[number, number]> = [];
    for (const [s0, s1] of segs) {
      if (b1 <= s0 || b0 >= s1) {
        out.push([s0, s1]);
        continue;
      }
      if (b0 > s0) out.push([s0, b0]);
      if (b1 < s1) out.push([b1, s1]);
    }
    segs = out;
  }
  for (const [s0, s1] of segs) addLine(env, along(s0), along(s1), 'dim');

  // A leader from the line to a text that was moved outside (DIMTMOVE 1), plain: from the nearest point of the line.
  if (d.textUserDefined && st.dimtmove === 1 && !textIn && parts.text !== '') {
    const t = Math.max(0, Math.min(avail, dot(sub(centre, q1), u12)));
    addLine(env, along(t), centre, 'leader');
    env.flags.approximateKind = true;
  }

  addText(env, parts.text, { centre, rotation });
  addDefPoint(env, d.firstPoint);
  addDefPoint(env, d.secondPoint);
  addDefPoint(env, d.definitionPoint);
  return finish(env, textPoint, measurement);
}

/** `away` is across the dimension line; text turned to horizontal takes the vertical sense of that side instead. */
function perpSign(away: Pt, up: Pt): Pt {
  return dot(away, up) >= 0 ? up : mul(up, -1);
}

export type { DimEnv };
