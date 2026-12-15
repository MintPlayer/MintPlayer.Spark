/**
 * The arrow blocks (annotation PRD F10, D5): the standard ones AutoCAD names `_Dot`, `_Oblique`, ... made when the drawing
 * lacks them. A block is drawn in unit size with its tip at the origin and its body towards -x, as the real `_DOT`,
 * `_OBLIQUE` and `_ORIGIN` of the S4 dump are; it is inserted at the end of the dimension line, scaled by DIMASZ x DIMSCALE
 * and turned so that -x runs along the dimension line.
 */
import type { AnnotEntity, Pt3 } from './types';

export type ArrowKind =
  | 'closed-filled'
  | 'dot'
  | 'dot-small'
  | 'dot-blank'
  | 'origin'
  | 'origin2'
  | 'open'
  | 'open90'
  | 'open30'
  | 'closed'
  | 'closed-blank'
  | 'small'
  | 'none'
  | 'oblique'
  | 'arch-tick'
  | 'box-filled'
  | 'box-blank'
  | 'datum-filled'
  | 'datum-blank'
  | 'integral'
  | 'user';

/** The standard names, as AutoCAD writes them in DIMBLK, to their kind. Compared case-insensitive without the underscore. */
const STANDARD: Readonly<Record<string, ArrowKind>> = {
  '': 'closed-filled',
  CLOSEDFILLED: 'closed-filled',
  DOT: 'dot',
  DOTSMALL: 'dot-small',
  DOTBLANK: 'dot-blank',
  ORIGIN: 'origin',
  ORIGIN2: 'origin2',
  OPEN: 'open',
  OPEN90: 'open90',
  OPEN30: 'open30',
  CLOSED: 'closed',
  CLOSEDBLANK: 'closed-blank',
  SMALL: 'small',
  NONE: 'none',
  OBLIQUE: 'oblique',
  ARCHTICK: 'arch-tick',
  BOXFILLED: 'box-filled',
  BOXBLANK: 'box-blank',
  DATUMFILLED: 'datum-filled',
  DATUMBLANK: 'datum-blank',
  INTEGRAL: 'integral',
};

/** The kind a DIMBLK name stands for; a name that is no standard one is the user's own block. */
export function arrowKindOf(name: string): ArrowKind {
  const key = name.replace(/^_/, '').toUpperCase();
  return STANDARD[key] ?? 'user';
}

/** The names AutoCAD gives the standard blocks (what DIMBLK holds); '' for the closed filled arrow, which is a SOLID. */
const BLOCK_NAMES: Readonly<Record<Exclude<ArrowKind, 'user'>, string>> = {
  'closed-filled': '',
  dot: '_Dot',
  'dot-small': '_DotSmall',
  'dot-blank': '_DotBlank',
  origin: '_Origin',
  origin2: '_Origin2',
  open: '_Open',
  open90: '_Open90',
  open30: '_Open30',
  closed: '_Closed',
  'closed-blank': '_ClosedBlank',
  small: '_Small',
  none: '_None',
  oblique: '_Oblique',
  'arch-tick': '_ArchTick',
  'box-filled': '_BoxFilled',
  'box-blank': '_BoxBlank',
  'datum-filled': '_DatumFilled',
  'datum-blank': '_DatumBlank',
  integral: '_Integral',
};
export const arrowBlockName = (kind: Exclude<ArrowKind, 'user'>): string => BLOCK_NAMES[kind];

/** A tick draws on the dimension line without a body, so the line is not trimmed by it (S4 rule). */
export const isTick = (kind: ArrowKind): boolean => kind === 'oblique' || kind === 'arch-tick' || kind === 'integral';

/** True when the kind draws nothing. */
export const isNoArrow = (kind: ArrowKind): boolean => kind === 'none';

const p = (x: number, y: number): Pt3 => [x, y, 0];
const line = (a: Pt3, b: Pt3): AnnotEntity => ({ kind: 'line', a, b });
const HALF = 1 / 6;

function triangle(halfWidth: number): readonly [Pt3, Pt3, Pt3] {
  return [p(0, 0), p(-1, halfWidth), p(-1, -halfWidth)];
}
const outline = (pts: readonly Pt3[]): AnnotEntity => ({ kind: 'polyline', points: pts, closed: true });
const disc = (r: number): AnnotEntity => ({ kind: 'polyline', points: [p(-r / 2, 0), p(r / 2, 0)], closed: true, width: r, bulges: [1, 1] });
const box = (half: number): readonly Pt3[] => [p(-half, -half), p(half, -half), p(half, half), p(-half, half)];

/**
 * The entities of a standard arrow block in unit size, or null for a kind with none (`none`, `closed-filled` which is a
 * SOLID, and `user`). Colours and weights are by block, so the insert's own decide.
 */
export function arrowBlockEntities(kind: ArrowKind): AnnotEntity[] | null {
  switch (kind) {
    case 'dot':
      return [disc(0.5), line(p(-0.5, 0), p(-1, 0))];
    case 'dot-small':
      return [disc(0.25)];
    case 'dot-blank':
      return [{ kind: 'circle', center: p(0, 0), radius: 0.5 }, line(p(-0.5, 0), p(-1, 0))];
    case 'small':
      return [{ kind: 'circle', center: p(0, 0), radius: 0.25 }];
    case 'origin':
      return [{ kind: 'circle', center: p(0, 0), radius: 0.5 }, line(p(0, 0), p(-1, 0))];
    case 'origin2':
      return [
        { kind: 'circle', center: p(0, 0), radius: 0.5 },
        { kind: 'circle', center: p(0, 0), radius: 0.25 },
        line(p(0, 0), p(-1, 0)),
      ];
    case 'open':
      return [line(p(0, 0), p(-1, 0)), line(p(0, 0), p(-1, HALF)), line(p(0, 0), p(-1, -HALF))];
    case 'open90':
      return [line(p(0, 0), p(-1, 0)), line(p(0, 0), p(-0.5, 0.5)), line(p(0, 0), p(-0.5, -0.5))];
    case 'open30':
      return [line(p(0, 0), p(-1, 0)), line(p(0, 0), p(-1, Math.tan(Math.PI / 12))), line(p(0, 0), p(-1, -Math.tan(Math.PI / 12)))];
    case 'closed':
      return [{ kind: 'fill', points: triangle(HALF) }];
    case 'closed-blank':
      return [outline(triangle(HALF))];
    case 'oblique':
      return [line(p(-0.5, -0.5), p(0.5, 0.5))];
    case 'arch-tick':
      return [{ kind: 'polyline', points: [p(-0.5, -0.5), p(0.5, 0.5)], closed: false, width: 0.15 }];
    case 'box-filled':
      return [{ kind: 'fill', points: box(0.5) }, line(p(-0.5, 0), p(-1, 0))];
    case 'box-blank':
      return [outline(box(0.5)), line(p(-0.5, 0), p(-1, 0))];
    case 'datum-filled':
      return [{ kind: 'fill', points: [p(0, 0), p(-1, 0.5), p(-1, -0.5)] }];
    case 'datum-blank':
      return [outline([p(0, 0), p(-1, 0.5), p(-1, -0.5)])];
    case 'integral':
      return [{ kind: 'polyline', points: [p(-0.5, -0.5), p(-0.2, -0.4), p(0, 0), p(0.2, 0.4), p(0.5, 0.5)], closed: false }];
    default:
      return null;
  }
}
