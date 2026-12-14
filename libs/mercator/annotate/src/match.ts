/**
 * Does the block stored in the file equal what the builder would make (annotation PRD D28)? Used once: to say that a
 * dimension that was changed will look different from before. Opening, plotting and saving never rebuild a block.
 *
 * The comparison is the S4 spike's: every aspect within 0.04 text heights (0.1 mm for a text of 2.5 mm), in parts so that a
 * check over a corpus can say which part differs: extension lines, dimension line, arrows, text value, text place.
 */
import { buildDimension } from './build-dimension';
import type { BuildOptions } from './dim-linear';
import type { DimensionData } from './dim-style';
import type { AnnotContext, AnnotEntity, LineEntity, Pt, MTextEntity, TextLineEntity } from './types';
import { dir, dist, dot, len, perp, sub, xy } from './vec';

export interface BlockComparison {
  readonly extensionLines: boolean;
  readonly dimensionLine: boolean;
  readonly arrows: boolean;
  readonly textValue: boolean;
  readonly textPlace: boolean;
  /** Every aspect agrees. */
  readonly same: boolean;
  /** The tolerance used, in drawing units. */
  readonly tolerance: number;
}

/** The text of a block, as a person reads it: codes stripped. */
export function plainText(value: string): string {
  return value
    .replace(/\\A\d;/g, '')
    .replace(/\\[Ff][^;]*;/g, '')
    .replace(/\\[Hh][\d.]+x?;/g, '')
    .replace(/\\[Cc]\d+;/g, '')
    .replace(/\\[LlOoKk]/g, '')
    .replace(/[{}]/g, '')
    .replace(/\\P/g, '\n')
    .replace(/\\~/g, ' ')
    .replace(/%%[Pp]/g, '±')
    .replace(/%%[Dd]/g, '°')
    .replace(/%%[Cc]/g, 'Ø')
    .replace(/\s+/g, ' ')
    .trim();
}

const lineDistance = (a: LineEntity, b: LineEntity): number => {
  const as = xy(a.a);
  const ae = xy(a.b);
  const bs = xy(b.a);
  const be = xy(b.b);
  return Math.min(Math.max(dist(as, bs), dist(ae, be)), Math.max(dist(as, be), dist(ae, bs)));
};

/** Matches each stored line to a built one; the worst distance, or Infinity when the counts differ. */
function worstLine(stored: LineEntity[], built: LineEntity[]): number {
  if (stored.length !== built.length) return Infinity;
  const used = new Set<number>();
  let worst = 0;
  for (const s of stored) {
    let best = Infinity;
    let at = -1;
    built.forEach((b, i) => {
      if (used.has(i)) return;
      const dd = lineDistance(s, b);
      if (dd < best) {
        best = dd;
        at = i;
      }
    });
    if (at < 0) return Infinity;
    used.add(at);
    worst = Math.max(worst, best);
  }
  return worst;
}

/** The tip of an arrow entity: an insert's point, a solid's repeated corner. */
function arrowTip(e: AnnotEntity): Pt | null {
  if (e.kind === 'insert') return xy(e.at);
  if (e.kind === 'solid') {
    const c = e.corners.map(xy);
    for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) if (dist(c[i], c[j]) < 1e-6) return c[i];
    return c[0];
  }
  return null;
}

const arrowName = (e: AnnotEntity): string => (e.kind === 'solid' ? '' : e.kind === 'insert' ? e.block.replace(/^_/, '').toUpperCase() : '?');

/** The centre of a stored text, from its insertion point and attachment, for one line. */
function textCentre(t: MTextEntity | TextLineEntity): { centre: Pt; anchor: 'L' | 'C' | 'R'; rotation: number; height: number } {
  const rot = t.rotation;
  const up: Pt = [-Math.sin(rot), Math.cos(rot)];
  const at = xy(t.at);
  if (t.kind === 'mtext') {
    const a = t.attachment;
    const row = Math.floor((a - 1) / 3); // 0 top, 1 middle, 2 bottom
    const col = (a - 1) % 3;
    const v = row === 0 ? -t.height / 2 : row === 2 ? t.height / 2 : 0;
    return { centre: [at[0] + up[0] * v, at[1] + up[1] * v], anchor: col === 0 ? 'L' : col === 2 ? 'R' : 'C', rotation: rot, height: t.height };
  }
  const v = t.vertical === 'top' ? -t.height / 2 : t.vertical === 'bottom' || t.vertical === 'baseline' ? t.height / 2 : 0;
  return { centre: [at[0] + up[0] * v, at[1] + up[1] * v], anchor: t.horizontal === 'left' ? 'L' : t.horizontal === 'right' ? 'R' : 'C', rotation: rot, height: t.height };
}

/**
 * Compares two blocks of one dimension. `direction` is the dimension line's direction and `origin` a point on it, to tell
 * the dimension line from the extension lines in a stored block (which has no part names).
 */
export function compareBlocks(
  built: readonly AnnotEntity[],
  stored: readonly AnnotEntity[],
  direction: Pt,
  origin: Pt,
  tolerance: number,
  textHeight: number,
): BlockComparison {
  const nrm = perp(direction);
  const isDim = (l: LineEntity): boolean => {
    const v = sub(xy(l.b), xy(l.a));
    const length = len(v);
    if (length < 1e-9) return false;
    if (Math.abs(v[0] * direction[1] - v[1] * direction[0]) / length > 1e-4) return false;
    return Math.abs(dot(sub(xy(l.a), origin), nrm)) < 0.5 * textHeight;
  };
  const longEnough = (l: LineEntity): boolean => dist(xy(l.a), xy(l.b)) > 1e-9;
  const sl = stored.filter((e): e is LineEntity => e.kind === 'line').filter(longEnough);
  const bl = built.filter((e): e is LineEntity => e.kind === 'line').filter(longEnough);
  const sDim = sl.filter(isDim);
  const sExt = sl.filter((l) => !isDim(l));
  const bDim = bl.filter((l) => l.part === 'dimension-line' || (l.part !== 'extension-line' && isDim(l)));
  const bExt = bl.filter((l) => !bDim.includes(l));
  const extOk = worstLine(sExt, bExt) <= tolerance;
  let dimOk: boolean;
  if (sDim.length === 0 && bDim.length === 0) dimOk = true;
  else if (sDim.length === 0 || bDim.length === 0) dimOk = false;
  else {
    const span = (ls: LineEntity[]): [number, number] => {
      let lo = Infinity;
      let hi = -Infinity;
      for (const l of ls) {
        for (const p of [l.a, l.b]) {
          const t = dot(sub(xy(p), origin), direction);
          lo = Math.min(lo, t);
          hi = Math.max(hi, t);
        }
      }
      return [lo, hi];
    };
    const [a0, a1] = span(sDim);
    const [b0, b1] = span(bDim);
    dimOk = Math.max(Math.abs(a0 - b0), Math.abs(a1 - b1)) <= tolerance;
  }
  // Arrows: the same count, tips in place, the same kinds.
  const sa = stored.filter((e) => e.kind === 'solid' || e.kind === 'insert');
  const ba = built.filter((e) => e.kind === 'solid' || e.kind === 'insert');
  let arrowsOk = sa.length === ba.length;
  if (arrowsOk) {
    const used = new Set<number>();
    for (const s of sa) {
      const tip = arrowTip(s);
      let best = Infinity;
      let at = -1;
      ba.forEach((b, i) => {
        const bt = arrowTip(b);
        if (used.has(i) || !tip || !bt) return;
        const dd = dist(tip, bt);
        if (dd < best) {
          best = dd;
          at = i;
        }
      });
      if (at < 0 || best > tolerance) arrowsOk = false;
      else used.add(at);
    }
    const kinds = (es: AnnotEntity[]): string => es.map(arrowName).sort().join('|');
    if (arrowsOk && sa.length > 0 && kinds(sa) !== kinds(ba)) arrowsOk = false;
  }
  // Text.
  const st = stored.find((e): e is MTextEntity | TextLineEntity => e.kind === 'mtext' || e.kind === 'text');
  const bt = built.find((e): e is MTextEntity | TextLineEntity => e.kind === 'mtext' || e.kind === 'text');
  let valueOk = st === undefined && bt === undefined;
  let placeOk = valueOk;
  if (st && bt) {
    valueOk = plainText(st.value) === plainText(bt.value);
    const s = textCentre(st);
    const b = textCentre(bt);
    const delta = sub(s.centre, b.centre);
    const up: Pt = [-Math.sin(s.rotation), Math.cos(s.rotation)];
    const along: Pt = dir(s.rotation);
    placeOk = Math.abs(dot(delta, up)) <= tolerance && (s.anchor !== 'C' || Math.abs(dot(delta, along)) <= tolerance);
  }
  return {
    extensionLines: extOk,
    dimensionLine: dimOk,
    arrows: arrowsOk,
    textValue: valueOk,
    textPlace: placeOk,
    same: extOk && dimOk && arrowsOk && valueOk && placeOk,
    tolerance,
  };
}

/**
 * Whether the stored block is what the builder makes from the dimension's own style (D28). With no stored block the answer is
 * `null`: there is nothing to differ from.
 */
export function matchesStored(
  d: DimensionData,
  ctx: AnnotContext,
  options: BuildOptions & { tolerance?: number } = {},
): BlockComparison | null {
  if (!d.storedBlock || d.storedBlock.length === 0) return null;
  const built = buildDimension(d, ctx, options);
  const textEntity = built.entities.find((e) => e.kind === 'mtext') as MTextEntity | undefined;
  const textHeight = textEntity?.height ?? 1;
  const tolerance = (options.tolerance ?? 0.04) * textHeight;
  const angle = d.kind === 'linear' ? d.rotation : Math.atan2(d.secondPoint[1] - d.firstPoint[1], d.secondPoint[0] - d.firstPoint[0]);
  // The dimension line's own direction: the builder's dimension lines give it best; fall back to the rotation.
  const dimLine = built.entities.find((e): e is LineEntity => e.kind === 'line' && e.part === 'dimension-line');
  const direction: Pt = dimLine ? normalise(sub(xy(dimLine.b), xy(dimLine.a)), angle) : dir(angle);
  const origin: Pt = dimLine ? xy(dimLine.a) : xy(d.definitionPoint);
  return compareBlocks(built.entities, d.storedBlock, direction, origin, tolerance, textHeight);
}

function normalise(v: Pt, fallbackAngle: number): Pt {
  const l = len(v);
  return l > 1e-12 ? [v[0] / l, v[1] / l] : dir(fallbackAngle);
}
