/**
 * Leaders and multileaders (annotation PRD D4, D29, M12): a leader is one MULTILEADER, so the builder makes its geometry (roots, lines, the landing,
 * the place of the text) and lets the shared layout of the CAD library say what that draws. The same layout draws it on the screen and on paper
 * (`libs/mercator/cad/src/leader-layout.ts`), so what a preview shows is what the drawing holds. A file's leader changes through the same
 * geometry: `changeLeader` takes the geometry of any leader and gives the changed one.
 */
import {
  geometryOfMultiLeader,
  layoutMultiLeader,
  splinePoints,
  type LeaderBlockGeometry,
  type LeaderPart,
  type LeaderPoint,
  type LeaderRootGeometry,
  type LeaderTextGeometry,
  type MultiLeaderGeometry,
} from '@mintplayer/mercator-cad';
import { arrowOf, makeEnv, placeArrow } from './dim-env';
import { defaultDimStyle } from './dim-style';
import type { AnnotColor, AnnotContext, AnnotEntity, Pt, Pt3 } from './types';
import { lift, xy } from './vec';

export { splinePoints, geometryOfMultiLeader, layoutMultiLeader };
export type { MultiLeaderGeometry };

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
  /** A frame round the text. */
  frame?: boolean;
  /** A mask behind the text. */
  mask?: boolean;
  /** Where the leader meets the text (AutoCAD's text attachment type): 1 is the middle of the top line, the default. */
  attachment?: number;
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
  /** What the drawing stores: the leader as geometry, the style it was made from. Empty for input that makes no leader. */
  geometry: MultiLeaderGeometry | null;
  style: LeaderStyle;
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

const NO_STYLE = { font: { name: '' }, width: 1, oblique: 0, backward: false, upsideDown: false } as const;

/** The width and height a text takes in its style, by the host's text engine. */
export function measureLeaderText(ctx: AnnotContext, value: string, height: number, styleName: string): { width: number; height: number } {
  if (value === '') return { width: 0, height: 0 };
  const spec = ctx.textStyle(styleName) ?? (ctx.defaultTextStyle ? ctx.textStyle(ctx.defaultTextStyle) : undefined);
  const layout = ctx.text.rich({ value, height, boxWidth: 0, attachment: 1, lineSpacing: 1, exactSpacing: false, style: spec?.info ?? NO_STYLE });
  // The height is the engine's own, which is AutoCAD's group 43: a line, then 5/3 of the text height for each line after it (real MULTILEADERs, 99 of them in the corpus).
  const lines = (value.match(/\\P|\n/g) ?? []).length + 1;
  return { width: layout.width, height: height * (1 + ((lines - 1) * 5) / 3) };
}

interface Content {
  readonly landing: number;
  readonly text: LeaderTextGeometry | null;
  readonly block: LeaderBlockGeometry | null;
}

/**
 * How far the top of the text lies above the connection point, for the way the leader meets the text. From the real MULTILEADERs of the corpus
 * (annotation PRD D29, M12): the middle of the top line lies half a line below the top; the bottom of the text, and the underlines, lie a fifth
 * of the text height below the text itself; the middle of a single line lies a third of the text height lower than its middle, which a text of
 * more lines does not show. `textHeight` is the box of the text, `firstLine` the height of one line.
 */
export function attachmentRise(attachment: number, textHeight: number, firstLine: number): number {
  const lines = Math.max(1, Math.round(((textHeight / firstLine - 1) * 3) / 5) + 1);
  switch (attachment) {
    case 0:
      return 0;
    case 1:
      return firstLine / 2;
    case 3:
      return textHeight - firstLine / 2;
    case 4:
    case 5:
      return textHeight + firstLine / 5;
    case 6:
    case 7:
    case 8:
      return firstLine + firstLine / 5;
    default:
      return (textHeight + (lines === 1 ? firstLine / 3 : 0)) / 2;
  }
}

/**
 * Where the content goes for a connection point: the landing runs from it in the side's direction, then the gap, then the text's attachment
 * point. A text is attached at the middle of its top line, as AutoCAD's default style does; 'above' lets the text sit on the landing.
 */
function placeContent(connection: LeaderPoint, side: 'left' | 'right' | 'above', sign: 1 | -1, style: LeaderStyle, text: string | undefined, block: BlockContent | undefined, ctx: AnnotContext): Content {
  const gap = style.textGap;
  if (block) {
    const distance = style.landing + gap;
    return { landing: style.landing, text: null, block: { name: block.name, at: [connection[0] + sign * distance, connection[1]], rotation: block.rotation, scale: [block.scale, block.scale] } };
  }
  if (text === undefined || text === '') return { landing: style.landing, text: null, block: null };
  const box = measureLeaderText(ctx, text, style.textHeight, style.textStyle);
  const common = {
    value: text,
    direction: [1, 0] as const,
    height: style.textHeight,
    boxWidth: 0,
    boxHeight: box.height,
    attachment: (sign > 0 ? 1 : 3) as 1 | 3,
    styleName: style.textStyle,
    frame: style.frame === true,
    lineSpacing: 1,
    mask: style.mask === true,
  };
  if (side === 'above') {
    return { landing: box.width + gap, text: { ...common, at: [connection[0], connection[1] + gap + box.height] }, block: null };
  }
  const at: LeaderPoint = [connection[0] + sign * (style.landing + gap), connection[1] + attachmentRise(style.attachment ?? 1, box.height, measureLeaderText(ctx, 'X', style.textHeight, style.textStyle).height)];
  return { landing: style.landing, text: { ...common, at }, block: null };
}

/** The geometry of a leader: lines from the tips to one connection point, and the content past its landing. */
function geometryOf(lines: readonly (readonly Pt[])[], connection: Pt, z: number, side: 'left' | 'right' | 'above', sign: 1 | -1, style: LeaderStyle, text: string | undefined, block: BlockContent | undefined, ctx: AnnotContext): MultiLeaderGeometry {
  const content = placeContent(connection, side, sign, style, text, block, ctx);
  const root: LeaderRootGeometry = { lines: lines.map((points) => ({ points })), connection, direction: [sign, 0], landing: content.landing };
  return {
    z,
    scale: 1,
    arrow: style.arrow,
    arrowSize: style.arrowSize,
    landingOn: content.landing > 0,
    gap: style.textGap,
    path: style.spline ? 'spline' : 'straight',
    roots: [root],
    text: content.text,
    block: content.block,
  };
}

/** A LEADER, as the geometry of one multileader: its last vertex is the connection point. */
export function leaderGeometry(input: LeaderInput, ctx: AnnotContext): { geometry: MultiLeaderGeometry | null; style: LeaderStyle } {
  const style: LeaderStyle = { ...defaultLeaderStyle, ...input.style };
  const pts = input.points.map(xy);
  const z = input.points[0]?.[2] ?? 0;
  if (pts.length < 2) return { geometry: null, style };
  const last = pts[pts.length - 1];
  const before = pts[pts.length - 2];
  const side: 'left' | 'right' | 'above' = input.side === 'left' || input.side === 'right' || input.side === 'above' ? input.side : last[0] >= before[0] ? 'right' : 'left';
  const sign = side === 'left' || (side === 'above' && last[0] < before[0]) ? -1 : 1;
  return { geometry: geometryOf([pts.slice(0, -1)], last, z, side, sign, style, input.text, input.block, ctx), style };
}

/** A MULTILEADER: several lines to one content. The connection point lies the landing and the gap short of `contentAt`. */
export function multiLeaderGeometry(input: MultiLeaderInput, ctx: AnnotContext): { geometry: MultiLeaderGeometry | null; style: LeaderStyle } {
  const style: LeaderStyle = { ...defaultLeaderStyle, ...input.style };
  const z = input.contentAt[2];
  const at = xy(input.contentAt);
  const lines = input.lines.map((l) => l.points.map(xy)).filter((p) => p.length >= 1);
  if (lines.length === 0) return { geometry: null, style };
  // Lines that end together, away from the content, end at the connection point the caller chose.
  const lastOf = (p: readonly Pt[]): Pt => p[p.length - 1];
  const shared = lines.every((p) => p.length > 1 && dist(lastOf(p), lastOf(lines[0])) < 1e-9) && dist(lastOf(lines[0]), at) > 1e-9 ? lastOf(lines[0]) : null;
  if (shared !== null) {
    const toward: 1 | -1 = at[0] >= shared[0] ? 1 : -1;
    return { geometry: geometryOf(lines.map((p) => p.slice(0, -1)), shared, z, 'left', toward, style, input.text, input.block, ctx), style };
  }
  const firstTip = lines[0][0];
  const side = input.side === 'left' || input.side === 'right' ? input.side : firstTip[0] > at[0] ? 'right' : 'left';
  // The line that ends at the content itself ends at the connection point instead.
  const trimmed = lines.map((p) => (p.length > 1 && Math.hypot(p[p.length - 1][0] - at[0], p[p.length - 1][1] - at[1]) < 1e-9 ? p.slice(0, -1) : p));
  // The text is on the side the leaders do not come from: the leaders arrive from the `side`, so the content lies the other way.
  const sign: 1 | -1 = side === 'right' ? -1 : 1;
  const reach = style.landing + style.textGap;
  const connection: Pt = [at[0] - sign * reach, at[1] - (input.text !== undefined && input.text !== '' && !input.block ? attachmentRise(style.attachment ?? 1, measureLeaderText(ctx, input.text, style.textHeight, style.textStyle).height, measureLeaderText(ctx, 'X', style.textHeight, style.textStyle).height) : 0)];
  return { geometry: geometryOf(trimmed, connection, z, 'left', sign, style, input.text, input.block, ctx), style };
}

const frameLines = (g: LeaderTextGeometry, z: number, box: { width: number; height: number }, style: LeaderStyle): AnnotEntity[] => {
  const pad = g.height * 0.4;
  const left = g.attachment === 1 ? g.at[0] : g.attachment === 3 ? g.at[0] - box.width : g.at[0] - box.width / 2;
  const x0 = left - pad;
  const x1 = left + box.width + pad;
  const y1 = g.at[1] + pad;
  const y0 = g.at[1] - box.height - pad;
  const corners: Pt[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  return corners.map((c, i) => ({ kind: 'line', a: lift(c, z), b: lift(corners[(i + 1) % 4], z), part: 'frame', color: style.lineColor, weight: style.lineWeight }));
};

/** The entities a geometry draws: what the layout says, as the builder's plain values (a preview, a table's block, a test). */
export function leaderEntities(geometry: MultiLeaderGeometry, style: LeaderStyle, ctx: AnnotContext): { entities: AnnotEntity[]; blocks: Map<string, AnnotEntity[]> } {
  const z = geometry.z;
  const env = makeEnv({ ...defaultDimStyle, dimclrd: typeof style.lineColor === 'number' ? style.lineColor : 0, dimlwd: style.lineWeight }, ctx, z);
  const entities: AnnotEntity[] = [];
  const parts: LeaderPart[] = layoutMultiLeader(geometry);
  for (const part of parts) {
    if (part.kind === 'line') {
      for (let i = 0; i + 1 < part.points.length; i++) entities.push({ kind: 'line', a: lift(part.points[i], z), b: lift(part.points[i + 1], z), part: part.part, color: style.lineColor, weight: style.lineWeight });
    } else if (part.kind === 'arrow') {
      const arrowEnv = { ...env, style: { ...env.style, dimblk: part.name }, entities: [] as AnnotEntity[] };
      placeArrow(arrowEnv, arrowOf(arrowEnv, part.name), part.tip, part.body, part.size);
      entities.push(...arrowEnv.entities);
      for (const [k, v] of arrowEnv.blocks) env.blocks.set(k, v);
    } else if (part.kind === 'text') {
      entities.push({
        kind: 'mtext',
        value: part.value,
        at: lift(part.at, z),
        height: part.height,
        rotation: Math.atan2(part.direction[1], part.direction[0]),
        attachment: part.attachment,
        width: part.boxWidth,
        style: part.styleName ?? style.textStyle,
        part: 'text',
        color: style.textColor,
        ...(part.mask ? { background: { rgb: -1 } } : {}),
      });
      if (part.frame) entities.push(...frameLines(part, z, measureLeaderText(ctx, part.value, part.height, part.styleName ?? style.textStyle), style));
    } else {
      entities.push({ kind: 'insert', block: part.name, at: lift(part.at, z), rotation: part.rotation, scale: part.scale[0], part: 'content', color: style.textColor });
    }
  }
  return { entities, blocks: env.blocks };
}

function result(made: { geometry: MultiLeaderGeometry | null; style: LeaderStyle }, ctx: AnnotContext): LeaderResult {
  if (made.geometry === null) return { entities: [], blocks: new Map(), geometry: null, style: made.style };
  return { ...leaderEntities(made.geometry, made.style, ctx), geometry: made.geometry, style: made.style };
}

/** The entities of a LEADER and the geometry its MULTILEADER stores. */
export function buildLeader(input: LeaderInput, ctx: AnnotContext): LeaderResult {
  return result(leaderGeometry(input, ctx), ctx);
}

/** A MULTILEADER: several leader lines to one content, each with its arrow, joined to the content by the landing. */
export function buildMultiLeader(input: MultiLeaderInput, ctx: AnnotContext): LeaderResult {
  return result(multiLeaderGeometry(input, ctx), ctx);
}

/** What a user changes in a leader that is in the drawing (M12). */
export type LeaderChange =
  | { readonly kind: 'text'; readonly text: string }
  /** A style's values: the arrow, the sizes, the landing, the curve. The text and the landing are placed again. */
  | { readonly kind: 'style'; readonly style: Partial<LeaderStyle> }
  | { readonly kind: 'landing'; readonly distance: number }
  /** One more line from `to` to the nearest root. */
  | { readonly kind: 'addLine'; readonly to: Pt }
  /** The line with the tip nearest to the point goes; the last one stays. */
  | { readonly kind: 'removeLine'; readonly near: Pt }
  | { readonly kind: 'moveTip'; readonly root: number; readonly line: number; readonly to: Pt }
  /** The content, with the landing's end, moves to a place; the lines follow. */
  | { readonly kind: 'moveText'; readonly to: Pt };

/** The style a leader's geometry stands for. */
export function styleOfGeometry(g: MultiLeaderGeometry, base: LeaderStyle = defaultLeaderStyle): LeaderStyle {
  return {
    ...base,
    arrow: g.arrow,
    arrowSize: g.arrowSize,
    textHeight: g.text?.height ?? base.textHeight,
    textStyle: g.text?.styleName ?? base.textStyle,
    textGap: g.gap,
    landing: g.roots[0]?.landing ?? base.landing,
    spline: g.path === 'spline',
    frame: g.text?.frame ?? false,
    mask: g.text?.mask ?? false,
  };
}

const dist = (a: readonly [number, number], b: readonly [number, number]): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Places the content of a geometry again for its first root, with a style: after the landing, the gap or the text's size changed. */
function replace(g: MultiLeaderGeometry, style: LeaderStyle, text: string | undefined, ctx: AnnotContext): MultiLeaderGeometry {
  const root = g.roots[0];
  if (root === undefined) return g;
  const sign: 1 | -1 = root.direction[0] < 0 ? -1 : 1;
  const block = g.block === null ? undefined : { name: g.block.name, scale: g.block.scale[0], rotation: g.block.rotation };
  const content = placeContent(root.connection, 'left', sign, style, text, block, ctx);
  const landing = content.landing;
  return {
    ...g,
    arrow: style.arrow,
    arrowSize: style.arrowSize,
    gap: style.textGap,
    path: style.spline ? 'spline' : 'straight',
    landingOn: landing > 0,
    roots: g.roots.map((r, i) => (i === 0 ? { ...r, landing } : { ...r, landing: style.landing })),
    text: content.text,
    block: content.block,
  };
}

/** The leader's geometry after a change. The same geometry back for a change that does nothing. */
export function changeLeader(g: MultiLeaderGeometry, change: LeaderChange, ctx: AnnotContext): MultiLeaderGeometry {
  const style = styleOfGeometry(g);
  switch (change.kind) {
    case 'text': {
      if (g.text !== null) {
        if (change.text === '') return { ...g, text: null };
        const box = measureLeaderText(ctx, change.text, g.text.height, g.text.styleName ?? style.textStyle);
        return { ...g, text: { ...g.text, value: change.text, boxHeight: box.height } };
      }
      return replace(g, style, change.text, ctx);
    }
    case 'style': {
      const next = { ...style, ...change.style };
      return replace(g, next, g.text?.value, ctx);
    }
    case 'landing':
      return replace(g, { ...style, landing: Math.max(0, change.distance) }, g.text?.value, ctx);
    case 'addLine': {
      if (g.roots.length === 0) return g;
      let best = 0;
      g.roots.forEach((r, i) => {
        if (dist(r.connection, change.to) < dist(g.roots[best].connection, change.to)) best = i;
      });
      return { ...g, roots: g.roots.map((r, i) => (i === best ? { ...r, lines: [...r.lines, { points: [change.to] }] } : r)) };
    }
    case 'removeLine': {
      const total = g.roots.reduce((n, r) => n + r.lines.length, 0);
      if (total <= 1) return g;
      let rr = -1;
      let ll = -1;
      let nearest = Infinity;
      g.roots.forEach((r, ri) =>
        r.lines.forEach((line, li) => {
          const d = dist(line.points[0] ?? r.connection, change.near);
          if (d < nearest) {
            nearest = d;
            rr = ri;
            ll = li;
          }
        }),
      );
      if (rr < 0) return g;
      return { ...g, roots: g.roots.map((r, ri) => (ri === rr ? { ...r, lines: r.lines.filter((_, li) => li !== ll) } : r)).filter((r) => r.lines.length > 0) };
    }
    case 'moveTip':
      return { ...g, roots: g.roots.map((r, ri) => (ri !== change.root ? r : { ...r, lines: r.lines.map((line, li) => (li !== change.line ? line : { ...line, points: [change.to, ...line.points.slice(1)] })) })) };
    case 'moveText': {
      const anchor = g.text?.at ?? g.block?.at;
      if (anchor === undefined) return g;
      const dx = change.to[0] - anchor[0];
      const dy = change.to[1] - anchor[1];
      const shift = (p: LeaderPoint): LeaderPoint => [p[0] + dx, p[1] + dy];
      return {
        ...g,
        roots: g.roots.map((r, i) => (i === 0 ? { ...r, connection: shift(r.connection) } : r)),
        text: g.text === null ? null : { ...g.text, at: shift(g.text.at) },
        block: g.block === null ? null : { ...g.block, at: shift(g.block.at) },
      };
    }
  }
}
