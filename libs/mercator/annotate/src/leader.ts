/**
 * Leaders and multileaders (annotation PRD D4, M12): the entities a renderer can draw and a file can hold, from a style, an
 * arrow, a landing, and a text or block content, with straight or spline lines.
 */
import { makeEnv, measureText, placeArrow, arrowOf } from './dim-env';
import { defaultDimStyle } from './dim-style';
import type { AnnotColor, AnnotContext, AnnotEntity, Pt, Pt3 } from './types';
import { add, angleOf, lift, mul, sub, unit, xy } from './vec';

export interface LeaderStyle {
  /** The arrow block's name, '' for the closed filled one. */
  arrow: string;
  arrowSize: number;
  textHeight: number;
  textStyle: string;
  /** The gap between the end of the landing and the text. */
  textGap: number;
  /** The length of the landing (the hook line), 0 for none. */
  landing: number;
  spline: boolean;
  lineColor: AnnotColor;
  lineWeight: number;
  textColor: AnnotColor;
}

export const defaultLeaderStyle: LeaderStyle = {
  arrow: '',
  arrowSize: 2.5,
  textHeight: 2.5,
  textStyle: 'Standard',
  textGap: 1,
  landing: 3,
  spline: false,
  lineColor: 0,
  lineWeight: -2,
  textColor: 0,
};

export type TextSide = 'left' | 'right' | 'above' | 'auto';

export interface BlockContent {
  name: string;
  scale: number;
  rotation: number;
}

export interface LeaderInput {
  /** From the arrow's tip to the last vertex, the point the landing hangs on. At least two. */
  points: readonly Pt3[];
  text?: string;
  block?: BlockContent;
  side?: TextSide;
  style?: Partial<LeaderStyle>;
}

export interface LeaderResult {
  entities: AnnotEntity[];
  blocks: Map<string, AnnotEntity[]>;
}

/** A Catmull-Rom curve through the points, as a polyline: what a spline leader is drawn as. */
export function splinePoints(points: readonly Pt[], perSegment = 8): Pt[] {
  if (points.length < 3) return [...points];
  const out: Pt[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    for (let s = 0; s < perSegment; s++) {
      const t = s / perSegment;
      const t2 = t * t;
      const t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number): number => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  out.push(points[points.length - 1]);
  return out;
}

function polyline(entities: AnnotEntity[], pts: readonly Pt[], z: number, style: LeaderStyle, part: string): void {
  for (let i = 0; i + 1 < pts.length; i++) {
    entities.push({ kind: 'line', a: lift(pts[i], z), b: lift(pts[i + 1], z), part, color: style.lineColor, weight: style.lineWeight });
  }
}

function content(
  entities: AnnotEntity[],
  ctx: AnnotContext,
  style: LeaderStyle,
  anchor: Pt,
  z: number,
  side: 'left' | 'right' | 'above',
  text: string | undefined,
  block: BlockContent | undefined,
): void {
  if (block) {
    entities.push({ kind: 'insert', block: block.name, at: lift(anchor, z), rotation: block.rotation, scale: block.scale, part: 'content', color: style.textColor });
    return;
  }
  if (!text) return;
  if (side === 'above') {
    entities.push({ kind: 'mtext', value: text, at: lift([anchor[0], anchor[1] + style.textGap], z), height: style.textHeight, rotation: 0, attachment: 8, width: 0, style: style.textStyle, part: 'text', color: style.textColor });
    return;
  }
  const dx = (side === 'right' ? 1 : -1) * style.textGap;
  entities.push({
    kind: 'mtext',
    value: text,
    at: lift([anchor[0] + dx, anchor[1]], z),
    height: style.textHeight,
    rotation: 0,
    attachment: side === 'right' ? 4 : 6,
    width: 0,
    style: style.textStyle,
    part: 'text',
    color: style.textColor,
  });
}

/** The entities of a LEADER: the line (straight or spline), the arrow, the landing and the text or block. */
export function buildLeader(input: LeaderInput, ctx: AnnotContext): LeaderResult {
  const style: LeaderStyle = { ...defaultLeaderStyle, ...input.style };
  const pts = input.points.map(xy);
  const z = input.points[0]?.[2] ?? 0;
  const entities: AnnotEntity[] = [];
  const blocks = new Map<string, AnnotEntity[]>();
  if (pts.length < 2) return { entities, blocks };
  // The arrow at the first point, pointing along the first segment's way back.
  const env = makeEnv({ ...defaultDimStyle, dimasz: style.arrowSize, dimclrd: typeof style.lineColor === 'number' ? style.lineColor : 0, dimlwd: style.lineWeight, dimblk: style.arrow }, ctx, z);
  const body = unit(sub(pts[1], pts[0]));
  const arrow = placeArrow(env, arrowOf(env, style.arrow), pts[0], body);
  const line = [...pts];
  line[0] = add(pts[0], mul(body, Math.min(arrow.trim, Math.hypot(...sub(pts[1], pts[0])))));
  polyline(entities, style.spline ? splinePoints(line) : line, z, style, 'leader');
  const last = pts[pts.length - 1];
  const before = pts[pts.length - 2];
  const side: 'left' | 'right' | 'above' = input.side === 'left' || input.side === 'right' || input.side === 'above' ? input.side : last[0] >= before[0] ? 'right' : 'left';
  let anchor = last;
  if (style.landing > 0 && side !== 'above') {
    anchor = [last[0] + (side === 'right' ? style.landing : -style.landing), last[1]];
    polyline(entities, [last, anchor], z, style, 'landing');
  } else if (side === 'above') {
    const w = input.text ? measureText(env, input.text).width : style.landing;
    anchor = [last[0] + (angleOf(sub(last, before)) > Math.PI / 2 || angleOf(sub(last, before)) < -Math.PI / 2 ? -w / 2 : w / 2), last[1]];
    polyline(entities, [last, [last[0] + (anchor[0] > last[0] ? w : -w), last[1]]], z, style, 'landing');
  }
  content(entities, ctx, style, anchor, z, side, input.text, input.block);
  for (const [k, v] of env.blocks) blocks.set(k, v);
  return { entities: [...env.entities, ...entities], blocks };
}

export interface MultiLeaderLine {
  /** From the arrow's tip to the point the landing hangs on. */
  points: readonly Pt3[];
}

export interface MultiLeaderInput {
  lines: readonly MultiLeaderLine[];
  /** Where the content sits: the text's attachment point or the block's insertion point. */
  contentAt: Pt3;
  text?: string;
  block?: BlockContent;
  /** Which side of the content the leaders come from; 'auto' takes it from the first line. */
  side?: 'left' | 'right' | 'auto';
  style?: Partial<LeaderStyle>;
}

/** A MULTILEADER: several leader lines to one content, each with its arrow, joined to the content by the landing. */
export function buildMultiLeader(input: MultiLeaderInput, ctx: AnnotContext): LeaderResult {
  const style: LeaderStyle = { ...defaultLeaderStyle, ...input.style };
  const z = input.contentAt[2];
  const at = xy(input.contentAt);
  const entities: AnnotEntity[] = [];
  const blocks = new Map<string, AnnotEntity[]>();
  const firstLast = input.lines[0]?.points[input.lines[0].points.length - 1];
  const side: 'left' | 'right' = input.side === 'left' || input.side === 'right' ? input.side : firstLast && firstLast[0] > at[0] ? 'right' : 'left';
  for (const l of input.lines) {
    const pts = l.points.map(xy);
    if (pts.length < 2) continue;
    const env = makeEnv({ ...defaultDimStyle, dimasz: style.arrowSize, dimclrd: typeof style.lineColor === 'number' ? style.lineColor : 0, dimlwd: style.lineWeight, dimblk: style.arrow }, ctx, z);
    const body = unit(sub(pts[1], pts[0]));
    const arrow = placeArrow(env, arrowOf(env, style.arrow), pts[0], body);
    const line = [...pts];
    line[0] = add(pts[0], mul(body, Math.min(arrow.trim, Math.hypot(...sub(pts[1], pts[0])))));
    // The landing joins the last point to the content.
    line.push(at);
    polyline(env.entities, style.spline ? splinePoints(line) : line, z, style, 'leader');
    entities.push(...env.entities);
    for (const [k, v] of env.blocks) blocks.set(k, v);
  }
  content(entities, ctx, style, at, z, side === 'right' ? 'right' : 'left', input.text, input.block);
  return { entities, blocks };
}

