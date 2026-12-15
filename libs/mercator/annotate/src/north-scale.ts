/**
 * A north arrow and a scale bar as entities (annotation PRD F3, D24). Sizes are in paper millimetres, so they are made at
 * the drawing's scale: a bar of 50 mm on paper at 1:500 shows 25 m. The bar takes its length from the view's scale.
 */
import { formatLength } from './number-format';
import { defaultDimStyle } from './dim-style';
import type { AnnotEntity, Pt, Pt3 } from './types';
import { paperToDrawing } from './boundary-labels';

export type NorthForm = 'arrow' | 'half' | 'compass' | 'circle';

export interface NorthArrowOptions {
  at: Pt3;
  /** The height of the arrow on paper, in mm. */
  sizeMm: number;
  scale: number;
  unitsPerMetre?: number;
  /** The angle of north from the +y axis of the drawing, counter-clockwise, in radians (0 when north is up). */
  rotation?: number;
  form?: NorthForm;
  /** The letter above the arrow; null for none. */
  letter?: string | null;
  textStyle?: string;
}

/** The north arrow: a few plain forms, each a closed arrow shape (a fill) with an `N`. */
export function northArrow(options: NorthArrowOptions): AnnotEntity[] {
  const h = paperToDrawing(options.sizeMm, options.scale, options.unitsPerMetre ?? 1);
  const rot = options.rotation ?? 0;
  const [cx, cy, z] = options.at;
  // Local coordinates: x right, y up (north), the base at the origin; turned by the rotation.
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  const to = (x: number, y: number): Pt3 => [cx + x * c - y * s, cy + x * s + y * c, z];
  const w = h * 0.25;
  const out: AnnotEntity[] = [];
  const form = options.form ?? 'arrow';
  if (form === 'arrow' || form === 'half') {
    // A kite: the tip, the two sides, and the notch of the base.
    const right = [to(0, h), to(w, 0), to(0, h * 0.25)];
    const left = [to(0, h), to(-w, 0), to(0, h * 0.25)];
    out.push({ kind: 'fill', points: right, part: 'north-arrow', color: 0 });
    out.push({ kind: 'polyline', points: [...left], closed: true, part: 'north-arrow', color: 0 });
    if (form === 'arrow') out.push({ kind: 'line', a: to(0, h * 0.25), b: to(0, 0), part: 'north-arrow', color: 0 });
  } else if (form === 'circle') {
    const r = h * 0.35;
    out.push({ kind: 'circle', center: to(0, h * 0.35), radius: r, part: 'north-arrow', color: 0 });
    out.push({ kind: 'fill', points: [to(0, h * 0.35 + r * 1.2), to(r * 0.35, h * 0.35), to(-r * 0.35, h * 0.35)], part: 'north-arrow', color: 0 });
    out.push({ kind: 'line', a: to(0, h * 0.35 - r), b: to(0, h * 0.35 + r), part: 'north-arrow', color: 0 });
  } else {
    // Compass: four points round a centre, the north one filled.
    const m = h * 0.5;
    const k = h * 0.12;
    const point = (angle: number): Pt3 => to(-Math.sin(angle) * m * 1, m + Math.cos(angle) * m);
    const base = (angle: number, side: number): Pt3 => to(-Math.sin(angle) * k * 0 + Math.cos(angle) * k * side, m + Math.sin(angle) * k * side);
    out.push({ kind: 'fill', points: [point(0), base(0, 1), base(0, -1)], part: 'north-arrow', color: 0 });
    for (const angle of [Math.PI / 2, Math.PI, (3 * Math.PI) / 2]) {
      out.push({ kind: 'polyline', points: [point(angle), base(angle, 1), base(angle, -1)], closed: true, part: 'north-arrow', color: 0 });
    }
  }
  if (options.letter !== null) {
    out.push({
      kind: 'mtext',
      value: options.letter ?? 'N',
      at: to(0, h * 1.12),
      height: h * 0.28,
      rotation: rot,
      attachment: 8,
      width: 0,
      style: options.textStyle,
      part: 'north-letter',
    });
  }
  return out;
}

export interface ScaleBarOptions {
  at: Pt3;
  scale: number;
  unitsPerMetre?: number;
  /** The wanted length on paper, in mm; the bar takes the nearest round length in metres at or below it. */
  paperLengthMm?: number;
  /** Divisions, each a black or white box. */
  divisions?: number;
  heightMm?: number;
  textHeightMm?: number;
  textStyle?: string;
  decimalSeparator?: string;
  unit?: string;
}

/** The round length (1, 2, 5 x 10^n) at or below `value`. */
export function niceLength(value: number): number {
  if (value <= 0) return 0;
  const p = 10 ** Math.floor(Math.log10(value));
  for (const m of [5, 2, 1]) if (m * p <= value + 1e-12) return m * p;
  return p;
}

/** A scale bar with alternating boxes and the lengths under it, from the view's scale. */
export function scaleBar(options: ScaleBarOptions): { entities: AnnotEntity[]; lengthMeters: number; paperLengthMm: number } {
  const upm = options.unitsPerMetre ?? 1;
  const wanted = options.paperLengthMm ?? 50;
  const lengthMeters = niceLength((wanted * options.scale) / 1000);
  const paperLengthMm = (lengthMeters * 1000) / options.scale;
  const total = lengthMeters * upm;
  const divisions = Math.max(1, options.divisions ?? 4);
  const h = paperToDrawing(options.heightMm ?? 2, options.scale, upm);
  const th = paperToDrawing(options.textHeightMm ?? 2, options.scale, upm);
  const [x0, y0, z] = options.at;
  const entities: AnnotEntity[] = [];
  const step = total / divisions;
  for (let i = 0; i < divisions; i++) {
    const a: Pt = [x0 + i * step, y0];
    const box: Pt3[] = [[a[0], a[1], z], [a[0] + step, a[1], z], [a[0] + step, a[1] + h, z], [a[0], a[1] + h, z]];
    entities.push({ kind: 'polyline', points: box, closed: true, part: 'scale-bar', color: 0 });
    if (i % 2 === 0) entities.push({ kind: 'fill', points: box, part: 'scale-bar-fill', color: 0 });
  }
  const style = { ...defaultDimStyle, dimdec: 0, dimdsep: options.decimalSeparator ?? '.', dimzin: 8 };
  for (let i = 0; i <= divisions; i++) {
    const value = (lengthMeters * i) / divisions;
    const text = `${formatLength(value, { ...style, dimdec: value % 1 === 0 ? 0 : 1 })}${i === divisions ? ` ${options.unit ?? 'm'}` : ''}`;
    // Under the bar, a little below it: the text hangs from its top (2). Its bottom (8) put it 0.6 of its height into the bar (D37).
    entities.push({
      kind: 'mtext',
      value: text,
      at: [x0 + i * step, y0 - th * 0.4, z],
      height: th,
      rotation: 0,
      attachment: 2,
      width: 0,
      style: options.textStyle,
      part: 'scale-bar-text',
    });
  }
  return { entities, lengthMeters, paperLengthMm };
}
