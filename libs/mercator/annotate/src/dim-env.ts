/** What every kind of dimension needs from its style and the host: the sizes in drawing units, the text and the arrows. */
import { arrowBlockEntities, arrowBlockName, arrowKindOf, isNoArrow, isTick, type ArrowKind } from './arrows';
import type { DimStyle } from './dim-style';
import type { AnnotContext, AnnotEntity, BuildFlags, BuildResult, MTextEntity, Pt, Pt3 } from './types';
import { add, angleOf, dir, lift, mul, norm2pi, perp, sub } from './vec';

export interface TextBox {
  width: number;
  height: number;
}

/** The sizes of one dimension, every one already times DIMSCALE (S4: the scale is a style or override matter, not a constant). */
export interface DimEnv {
  style: DimStyle;
  ctx: AnnotContext;
  /** DIMSCALE as used: a style with 0 means 1 here. */
  sc: number;
  asz: number;
  gap: number;
  exo: number;
  exe: number;
  dle: number;
  fxl: number;
  tsz: number;
  textHeight: number;
  /** The plane's z. */
  z: number;
  flags: BuildFlags;
  entities: AnnotEntity[];
  blocks: Map<string, AnnotEntity[]>;
}

export function makeEnv(style: DimStyle, ctx: AnnotContext, z: number): DimEnv {
  const sc = style.dimscale > 0 ? style.dimscale : 1;
  const spec = ctx.textStyle(style.dimtxsty) ?? (ctx.defaultTextStyle ? ctx.textStyle(ctx.defaultTextStyle) : undefined);
  return {
    style,
    ctx,
    sc,
    asz: style.dimasz * sc,
    gap: Math.abs(style.dimgap) * sc,
    exo: style.dimexo * sc,
    exe: style.dimexe * sc,
    dle: style.dimdle * sc,
    fxl: style.dimfxl * sc,
    tsz: style.dimtsz * sc,
    textHeight: spec && spec.height > 0 ? spec.height : style.dimtxt * sc,
    z,
    flags: { approximateTextParts: false, approximateKind: false, unsupportedPlane: false, textKept: false },
    entities: [],
    blocks: new Map(),
  };
}

const NO_STYLE = { font: { name: '' }, width: 1, oblique: 0, backward: false, upsideDown: false } as const;

/** The width and height of a dimension text, by the host's text engine. Nothing for an empty text. */
export function measureText(env: DimEnv, value: string): TextBox {
  if (value === '') return { width: 0, height: 0 };
  const spec = env.ctx.textStyle(env.style.dimtxsty);
  const layout = env.ctx.text.rich({
    value,
    height: env.textHeight,
    boxWidth: 0,
    attachment: 5,
    lineSpacing: 1,
    exactSpacing: false,
    style: spec?.info ?? NO_STYLE,
  });
  return { width: layout.width, height: layout.height > 0 ? layout.height : env.textHeight };
}

export const dimColor = {
  line: (s: DimStyle) => s.dimclrd,
  ext: (s: DimStyle) => s.dimclre,
  text: (s: DimStyle) => s.dimclrt,
};

export function addLine(env: DimEnv, a: Pt, b: Pt, part: 'dim' | 'ext' | 'leader'): void {
  const ext = part === 'ext';
  env.entities.push({
    kind: 'line',
    a: lift(a, env.z),
    b: lift(b, env.z),
    part: ext ? 'extension-line' : part === 'dim' ? 'dimension-line' : 'leader',
    color: ext ? env.style.dimclre : env.style.dimclrd,
    weight: ext ? env.style.dimlwe : env.style.dimlwd,
  });
}

export function addDefPoint(env: DimEnv, p: Pt3 | Pt): void {
  env.entities.push({ kind: 'point', at: lift([p[0], p[1]], env.z), part: 'definition-point', layer: 'Defpoints' });
}

export interface TextPlacement {
  /** The centre of the text: where the MTEXT sits with attachment 5. */
  centre: Pt;
  rotation: number;
}

export function addText(env: DimEnv, value: string, at: TextPlacement): void {
  if (value === '') return;
  const entity: MTextEntity = {
    kind: 'mtext',
    value,
    at: lift(at.centre, env.z),
    height: env.textHeight,
    rotation: at.rotation,
    attachment: 5,
    width: 0,
    style: env.style.dimtxsty,
    part: 'text',
    color: env.style.dimclrt,
    ...(env.style.dimtfill === 1 ? { background: { rgb: -1 } } : {}),
  };
  env.entities.push(entity);
}

/** The arrow of a name: its kind, and whether the name stands for a block the drawing has. */
export function arrowOf(env: DimEnv, name: string): { kind: ArrowKind; name: string } {
  const kind = env.style.dimtsz > 0 ? 'oblique' : arrowKindOf(name);
  return { kind, name };
}

/**
 * Puts an arrow with its tip at `tip`; `body` is the unit vector from the tip along the arrow's body (towards the other end
 * of the dimension line when the arrow is inside). Returns how much the dimension line is trimmed by it and how far a tick
 * extends it (S4 rules: closed, dot and user blocks trim by DIMASZ; a tick trims nothing and extends by DIMDLE).
 */
export function placeArrow(env: DimEnv, arrow: { kind: ArrowKind; name: string }, tip: Pt, body: Pt, size = env.asz): { trim: number; extend: number } {
  const { kind } = arrow;
  const color = env.style.dimclrd;
  const weight = env.style.dimlwd;
  if (isNoArrow(kind)) return { trim: 0, extend: 0 };
  if (env.style.dimtsz > 0) {
    // DIMTSZ: a stroke of that size at 45 degrees to the line, not a block.
    const a = angleOf(body) + Math.PI / 4;
    const half = env.tsz;
    env.entities.push({
      kind: 'line',
      a: lift(sub(tip, mul(dir(a), half)), env.z),
      b: lift(add(tip, mul(dir(a), half)), env.z),
      part: 'arrow',
      color,
      weight,
    });
    return { trim: 0, extend: env.dle };
  }
  if (kind === 'closed-filled') {
    const base = add(tip, mul(body, size));
    const w = size / 6;
    const n = perp(body);
    env.entities.push({
      kind: 'solid',
      corners: [lift(add(base, mul(n, w)), env.z), lift(add(base, mul(n, -w)), env.z), lift(tip, env.z), lift(tip, env.z)],
      part: 'arrow',
      color,
      weight,
    });
    return { trim: size, extend: 0 };
  }
  const blockName = kind === 'user' ? arrow.name : arrowNameOfKind(kind);
  const exists = env.ctx.hasBlock?.(blockName) ?? false;
  if (!exists && kind !== 'user' && !env.blocks.has(blockName)) {
    const entities = arrowBlockEntities(kind);
    if (entities) env.blocks.set(blockName, entities);
  }
  env.entities.push({
    kind: 'insert',
    block: blockName,
    at: lift(tip, env.z),
    rotation: norm2pi(angleOf(body) + Math.PI),
    scale: size,
    part: 'arrow',
    color,
    weight,
  });
  return isTick(kind) ? { trim: 0, extend: env.dle } : { trim: size, extend: 0 };
}

function arrowNameOfKind(kind: ArrowKind): string {
  return kind === 'user' ? '' : arrowBlockName(kind);
}

export function finish(env: DimEnv, textMiddle: Pt, measurement: number): BuildResult {
  return {
    entities: env.entities,
    blocks: env.blocks,
    textMiddlePoint: lift(textMiddle, env.z),
    measurement,
    flags: env.flags,
  };
}
