/**
 * The one way a changed dimension is built again (annotation PRD D28, refined by the coordinator on 2026-12-14).
 *
 * The aim is that a plan does not change its look when a dimension is edited. So the settings are read back from the old
 * block first (`inferStyleFromStored`), and the result says which of them differ from the style in the file, as a patch of
 * overrides to store. The next rebuild, from the new block or from the stored overrides, then gives the same look.
 *
 * Only when the old block cannot be read (it has no text and no lines), or its arrows are a program's own marks (exploded
 * circles, hand-made polylines), do our own style rules apply. Then `looksDifferent` is true and the page says so once.
 */
import { CODES, effectiveStyle, type DimensionData, type DimStyle, type OverrideRecord } from './dim-style';
import { inferStyleFromStored, withStyle } from './infer';
import { matchesStored } from './match';
import { buildDimension } from './build-dimension';
import type { AnnotContext, AnnotEntity, BuildResult } from './types';

export type RebuildBasis = 'stored' | 'style';

export interface RebuildResult {
  /** The new block. */
  readonly result: BuildResult;
  /** The style the new block was made with. */
  readonly style: DimStyle;
  /** `stored`: settings read back from the old block; `style`: our own rules, from the dimension's own style. */
  readonly basis: RebuildBasis;
  /** Why `basis` is `style`: no block, an unreadable one, or arrows that are a program's own marks. */
  readonly reason: 'readBack' | 'noBlock' | 'unreadable' | 'ownMarks';
  /** The variables to store as the dimension's own overrides, so the next rebuild gives the same look. */
  readonly overrides: Partial<DimStyle>;
  /** `overrides` as DSTYLE pairs (group code, value), in the order of the table of codes. */
  readonly overrideRecords: readonly OverrideRecord[];
  /** Whether the new block differs from the old one beyond the tolerance. False when there was no old block. */
  readonly looksDifferent: boolean;
}

/** A block whose arrows are not an insert, a SOLID or a tick: a program's own marks (circles or polylines at the line ends). */
export function hasOwnArrowMarks(block: readonly AnnotEntity[], style: DimStyle): boolean {
  if (style.dimtsz > 0) return false;
  const hasArrow = block.some((e) => e.kind === 'insert' || e.kind === 'solid');
  if (hasArrow) return false;
  const hasLines = block.some((e) => e.kind === 'line');
  const hasMarks = block.some((e) => e.kind === 'circle' || e.kind === 'polyline');
  return hasLines && hasMarks;
}

/** The block says nothing we can read: no text and no line. */
const unreadable = (block: readonly AnnotEntity[]): boolean => !block.some((e) => e.kind === 'mtext' || e.kind === 'text' || e.kind === 'line');

/** The variables of `next` that differ from `base`, limited to the ones a DSTYLE can hold. */
export function styleDifference(base: DimStyle, next: DimStyle): Partial<DimStyle> {
  const out: Record<string, unknown> = {};
  for (const [, [key]] of Object.entries(CODES)) {
    if (base[key] !== next[key]) {
      const a = base[key];
      const b = next[key];
      if (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= 1e-9 * (1 + Math.abs(a))) continue;
      out[key] = b;
    }
  }
  return out as Partial<DimStyle>;
}

/** Overrides as DSTYLE pairs: `[1070, code]` then the value record. Names (handles) are left out: they need the table. */
export function overrideRecordsOf(patch: Partial<DimStyle>): OverrideRecord[] {
  const out: OverrideRecord[] = [];
  const codes = Object.keys(CODES).map(Number).sort((a, b) => a - b);
  for (const code of codes) {
    const [key, kind] = CODES[code];
    const value = patch[key];
    if (value === undefined || kind === 'name') continue;
    const record: string | number = kind === 'bool' ? (value ? 1 : 0) : kind === 'char' ? String(value).charCodeAt(0) : (value as string | number);
    out.push([1070, code], [kind === 'str' ? 1000 : kind === 'int' || kind === 'bool' || kind === 'char' ? 1070 : 1040, record]);
  }
  return out;
}

/**
 * The new block of a dimension that changed, with what to store and whether it looks different. `stored` is the old block;
 * pass `dimension.storedBlock` when it is the dimension's own, or another when the page holds it elsewhere. When the dimension's points
 * moved (a followed shape, a grip), `before` is the dimension as the old block was made for it.
 */
export function rebuildDimension(dimension: DimensionData, stored: readonly AnnotEntity[] | undefined, context: AnnotContext, before: DimensionData = dimension): RebuildResult {
  const own = effectiveStyle(before);
  // The old block is read against the dimension it was made for: after a move its points are not the new dimension's.
  const withBlock: DimensionData = stored === undefined ? before : { ...before, storedBlock: stored };
  let style = own;
  let basis: RebuildBasis = 'style';
  let reason: RebuildResult['reason'] = 'noBlock';
  if (stored !== undefined && stored.length > 0) {
    if (unreadable(stored)) reason = 'unreadable';
    else if (hasOwnArrowMarks(stored, own)) reason = 'ownMarks';
    else {
      style = inferStyleFromStored(withBlock, context);
      basis = 'stored';
      reason = 'readBack';
    }
  }
  const overrides = basis === 'stored' ? styleDifference(own, style) : {};
  const rebuilt = withStyle({ ...dimension, storedBlock: stored }, style);
  const result = buildDimension(rebuilt, context, { useStoredTextPoint: dimension.textUserDefined });
  let looksDifferent = false;
  if (stored !== undefined && stored.length > 0) {
    // Whether the old block is what our rules make from the dimension as it was: only then the change is the user's own.
    const comparison = matchesStored(withStyle(withBlock, style), context, { useStoredTextPoint: before.textUserDefined });
    looksDifferent = comparison !== null && !comparison.same;
  }
  return { result, style, basis, reason, overrides, overrideRecords: overrideRecordsOf(overrides), looksDifferent };
}
