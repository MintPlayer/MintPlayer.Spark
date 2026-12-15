/**
 * The settings a stored block was made with, read back from the block (annotation PRD D28, F10).
 *
 * S4 found that the style variables of a file are often not what its block was made with: a style says DIMSCALE 1 where the
 * text of the block is 50 times DIMTXT, and extension lines are fixed at a length that the file's style says nothing of.
 * When a dimension is changed, building it again with the style alone would change its look. These functions read the scale
 * and the extension line settings off the block, so the changed dimension can keep its look.
 */
import { effectiveStyle, type DimensionData, type DimStyle } from './dim-style';
import type { AnnotContext, AnnotEntity, LineEntity, MTextEntity, Pt } from './types';
import { dir, dist, dot, len, perp, sub, xy } from './vec';

function arrowSize(block: readonly AnnotEntity[]): number | null {
  for (const e of block) {
    if (e.kind === 'insert' && e.scale > 0) return e.scale;
    if (e.kind === 'solid') {
      const c = e.corners.map(xy);
      for (let i = 0; i < 4; i++) {
        for (let j = i + 1; j < 4; j++) {
          if (dist(c[i], c[j]) < 1e-6) {
            const others = c.filter((p) => dist(p, c[i]) > 1e-6);
            if (others.length >= 2) return dist([(others[0][0] + others[1][0]) / 2, (others[0][1] + others[1][1]) / 2], c[i]);
          }
        }
      }
    }
  }
  return null;
}

/** The DIMSCALE the block was made with, or null when the block does not say. */
export function inferScale(d: DimensionData, ctx: AnnotContext, style: DimStyle = effectiveStyle(d)): number | null {
  const textStyle = ctx.textStyle(style.dimtxsty);
  const text = d.storedBlock?.find((e): e is MTextEntity => e.kind === 'mtext');
  if (text && (!textStyle || textStyle.height === 0) && style.dimtxt > 0) return text.height / style.dimtxt;
  const size = d.storedBlock ? arrowSize(d.storedBlock) : null;
  return size && style.dimasz > 0 ? size / style.dimasz : null;
}

/**
 * The extension line settings of a linear or aligned block: DIMEXO, DIMEXE and, when the lines do not start at the offset
 * from the point, a fixed length (DIMFXL). All in style units, so divided by `scale`.
 */
export function inferExtensionLines(d: DimensionData, scale: number): Partial<DimStyle> | null {
  if (!d.storedBlock || (d.kind !== 'linear' && d.kind !== 'aligned')) return null;
  const p1 = xy(d.firstPoint);
  const p2 = xy(d.secondPoint);
  const dp = xy(d.definitionPoint);
  const a = d.kind === 'linear' ? d.rotation : Math.atan2(p2[1] - p1[1], p2[0] - p1[0]);
  const u = dir(a);
  const n = perp(u);
  const e = dir(d.extLineRotation !== 0 ? d.extLineRotation : a + Math.PI / 2);
  const en = dot(e, n);
  if (Math.abs(en) < 1e-9) return null;
  const lines = d.storedBlock.filter((x): x is LineEntity => x.kind === 'line');
  const ext = lines.filter((l) => {
    const v = sub(xy(l.b), xy(l.a));
    const length = len(v);
    return length > 1e-9 && Math.abs((v[0] * u[1] - v[1] * u[0]) / length) > 1e-3;
  });
  if (ext.length === 0) return null;
  // The line standing on the first point.
  const along = (p: Pt, l: LineEntity): { s: number; f: number; off: number } => {
    const s = dot(sub(xy(l.a), p), e);
    const f = dot(sub(xy(l.b), p), e);
    const off = Math.abs(dot(sub(xy(l.a), p), perp(e)));
    return { s, f, off };
  };
  let best: { s: number; f: number; off: number } | null = null;
  for (const l of ext) {
    const c = along(p1, l);
    if (!best || c.off < best.off) best = c;
  }
  if (!best || best.off > 1e-6 * (1 + Math.abs(best.s))) return null;
  const t = dot(sub(dp, p1), n) / en;
  const t2 = dot(sub(dp, p2), n) / en;
  const sgn = Math.abs(t) > 1e-6 ? Math.sign(t) : Math.abs(t2) > 1e-6 ? Math.sign(t2) : -1;
  const start = sgn * best.s;
  const past = sgn * best.f - sgn * t;
  const sc = scale > 0 ? scale : 1;
  const exo = d.style.dimexo * sc;
  const patch: Partial<DimStyle> = { dimexe: past / sc };
  if (Math.abs(start - exo) > 1e-4 * (1 + Math.abs(exo))) {
    patch.dimfxlon = true;
    patch.dimfxl = (sgn * t - start) / sc;
  } else {
    patch.dimexo = start / sc;
    patch.dimfxlon = false;
  }
  return patch;
}

/** The style a changed dimension keeps its look with: the effective style plus what the stored block shows. */
export function inferStyleFromStored(d: DimensionData, ctx: AnnotContext): DimStyle {
  const base = effectiveStyle(d);
  const scale = inferScale(d, ctx, base);
  const withScale: DimStyle = scale && scale > 0 ? { ...base, dimscale: scale } : base;
  const extension = inferExtensionLines(d, withScale.dimscale > 0 ? withScale.dimscale : 1);
  return extension ? { ...withScale, ...extension } : withScale;
}

/** The dimension with its style replaced, its own overrides folded in. */
export function withStyle(d: DimensionData, style: DimStyle): DimensionData {
  return { ...d, style, styleOverrides: undefined };
}
