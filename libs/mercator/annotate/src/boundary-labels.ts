/**
 * One command labels a boundary (annotation PRD D7): the length of every segment, and the name of every corner. The law
 * asks for both (F3). Labels are specs for MTEXT with a stable key, so that they are made again when the line changes.
 *
 * Sizes are in paper millimetres times the drawing scale: a text of 2.5 mm on a 1:500 plan is 1.25 m on the ground.
 */
import { formatLength } from './number-format';
import { defaultDimStyle } from './dim-style';
import type { MTextEntity, Pt } from './types';
import { add, angleOf, cross, dist, dot, len, lerp, mul, norm2pi, sub, unit } from './vec';

export interface BoundaryVertex {
  at: Pt;
  /** The corner's name, when it has one. */
  name?: string;
  /** The bulge of the segment that starts here (an arc): tan(sweep / 4), positive counter-clockwise. */
  bulge?: number;
}

export interface BoundaryLine {
  /** The line's id, the first part of every label's key, and what the xdata link names. */
  key: string;
  vertices: readonly BoundaryVertex[];
  closed: boolean;
}

export interface LabelOptions {
  /** The scale denominator: 500 for 1:500. */
  scale: number;
  /** How many drawing units are one metre; 1 for a drawing in metres. */
  unitsPerMetre?: number;
  /** The text height on paper, in mm. */
  textHeightMm?: number;
  /** The decimals of a length. */
  decimals?: number;
  decimalSeparator?: string;
  /** Which side of the line the lengths go: of a closed line, the outside is the side away from its area. */
  side?: 'outside' | 'inside';
  /** The gap between line and text, in text heights. */
  gap?: number;
  textStyle?: string;
  /** How wide a character is, in text heights, for the text's extent. Default 0.6. */
  charWidth?: number;
  /** Measures a text: its width in drawing units. Defaults to characters x charWidth x height. */
  textWidth?: (text: string, height: number) => number;
  /** Whether corner names are put (default true). */
  corners?: boolean;
}

export interface LabelSpec {
  /** Stable: `<line key>:seg:<index>` or `<line key>:corner:<index>`. */
  key: string;
  kind: 'length' | 'corner';
  /** The segment or corner index. */
  index: number;
  text: string;
  entity: MTextEntity;
  /** The label lies over another label or over the line and could not be moved (a hint for the user). */
  crowded: boolean;
}

/** Paper millimetres to drawing units at a scale: 2.5 mm at 1:500 is 1.25 m. */
export const paperToDrawing = (mm: number, scale: number, unitsPerMetre = 1): number => ((mm * scale) / 1000) * unitsPerMetre;

interface Box {
  c: Pt;
  w: number;
  h: number;
  a: number;
}

const corners = (b: Box): Pt[] => {
  const u: Pt = [Math.cos(b.a), Math.sin(b.a)];
  const v: Pt = [-u[1], u[0]];
  const hw = b.w / 2;
  const hh = b.h / 2;
  return [
    add(add(b.c, mul(u, -hw)), mul(v, -hh)),
    add(add(b.c, mul(u, hw)), mul(v, -hh)),
    add(add(b.c, mul(u, hw)), mul(v, hh)),
    add(add(b.c, mul(u, -hw)), mul(v, hh)),
  ];
};

/** Separating-axis test of two boxes. */
function overlaps(a: Box, b: Box): boolean {
  const pa = corners(a);
  const pb = corners(b);
  for (const ang of [a.a, a.a + Math.PI / 2, b.a, b.a + Math.PI / 2]) {
    const axis: Pt = [Math.cos(ang), Math.sin(ang)];
    const ra = pa.map((p) => dot(p, axis));
    const rb = pb.map((p) => dot(p, axis));
    if (Math.max(...ra) < Math.min(...rb) - 1e-9 || Math.max(...rb) < Math.min(...ra) - 1e-9) return false;
  }
  return true;
}

function boxHitsSegment(b: Box, p: Pt, q: Pt): boolean {
  const pts = corners(b);
  // The segment against the box's four sides, or an end inside it.
  const inside = (x: Pt): boolean => {
    const u: Pt = [Math.cos(b.a), Math.sin(b.a)];
    const v: Pt = [-u[1], u[0]];
    const d = sub(x, b.c);
    return Math.abs(dot(d, u)) <= b.w / 2 && Math.abs(dot(d, v)) <= b.h / 2;
  };
  if (inside(p) || inside(q)) return true;
  for (let i = 0; i < 4; i++) {
    const r = pts[i];
    const s = pts[(i + 1) % 4];
    const d1 = cross(sub(q, p), sub(r, p));
    const d2 = cross(sub(q, p), sub(s, p));
    const d3 = cross(sub(s, r), sub(p, r));
    const d4 = cross(sub(s, r), sub(q, r));
    if (d1 * d2 < 0 && d3 * d4 < 0) return true;
  }
  return false;
}

/** The text angle that reads from below or from the right: in (-90, 90] degrees. */
export function readableAngle(angle: number): number {
  let a = norm2pi(angle);
  if (a > Math.PI / 2 + 1e-9 && a <= (3 * Math.PI) / 2 + 1e-9) a += Math.PI;
  return norm2pi(a);
}

interface SegmentInfo {
  index: number;
  a: Pt;
  b: Pt;
  bulge: number;
  mid: Pt;
  length: number;
  radius: number;
  /** The unit normal pointing out of the area for a closed line, to the left of the way otherwise. */
  out: Pt;
  direction: Pt;
}

function area(points: readonly Pt[]): number {
  let s = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const q = points[(i + 1) % points.length];
    s += p[0] * q[1] - q[0] * p[1];
  }
  return s / 2;
}

function segmentsOf(line: BoundaryLine): SegmentInfo[] {
  const v = line.vertices;
  const n = v.length;
  const count = line.closed ? n : n - 1;
  const ccw = line.closed ? area(v.map((x) => x.at)) > 0 : true;
  const out: SegmentInfo[] = [];
  for (let i = 0; i < count; i++) {
    const a = v[i].at;
    const b = v[(i + 1) % n].at;
    const bulge = v[i].bulge ?? 0;
    const chord = dist(a, b);
    const direction = unit(sub(b, a));
    // Left of the way is outside a clockwise ring and inside a counter-clockwise one.
    const left: Pt = [-direction[1], direction[0]];
    const outward = ccw ? mul(left, -1) : left;
    let mid = lerp(a, b, 0.5);
    let length = chord;
    let radius = 0;
    if (Math.abs(bulge) > 1e-9) {
      const sweep = 4 * Math.atan(bulge);
      radius = chord / (2 * Math.sin(Math.abs(sweep) / 2));
      length = radius * Math.abs(sweep);
      const sag = (Math.abs(bulge) * chord) / 2;
      const bulgeSide = bulge > 0 ? left : mul(left, -1);
      mid = add(mid, mul(bulgeSide, sag));
    }
    out.push({ index: i, a, b, bulge, mid, length, radius, out: outward, direction });
  }
  return out;
}

/** A length as a label: `12.34`, and for an arc `12.34 (R 5.00)`. */
export function lengthText(s: { length: number; radius: number }, decimals: number, separator: string, unitsPerMetre: number): string {
  const style = { ...defaultDimStyle, dimdec: decimals, dimdsep: separator, dimzin: 0 };
  const length = formatLength(s.length / unitsPerMetre, style);
  return s.radius > 0 ? `${length} (R ${formatLength(s.radius / unitsPerMetre, style)})` : length;
}

/**
 * The labels of a boundary line: per segment its length along the line, readable from below or the right, on the outside or
 * inside; per corner its name. A label that lies over another one, or over the line, is moved along its segment, then put on
 * the other side; one that cannot be placed freely is marked `crowded` and kept in its first place.
 */
export function boundaryLabels(line: BoundaryLine, options: LabelOptions): LabelSpec[] {
  const upm = options.unitsPerMetre ?? 1;
  const height = paperToDrawing(options.textHeightMm ?? 2.5, options.scale, upm);
  const gap = (options.gap ?? 0.4) * height;
  const decimals = options.decimals ?? 2;
  const sep = options.decimalSeparator ?? '.';
  const cw = options.charWidth ?? 0.6;
  const width = (t: string): number => (options.textWidth ? options.textWidth(t, height) : t.length * cw * height);
  const side = options.side ?? 'outside';
  const segs = segmentsOf(line);
  const placed: Box[] = [];
  const specs: LabelSpec[] = [];
  const segmentsOfLine = segs.map((s) => [s.a, s.b] as const);
  const clear = (box: Box): boolean =>
    placed.every((p) => !overlaps(p, box)) && segmentsOfLine.every(([p, q]) => !boxHitsSegment(box, p, q));
  const entity = (key: string, text: string, box: Box): MTextEntity => ({
    kind: 'mtext',
    value: text,
    at: [box.c[0], box.c[1], 0],
    height,
    rotation: box.a,
    attachment: 5,
    width: 0,
    style: options.textStyle,
    part: 'label',
    key,
  });
  for (const s of segs) {
    const text = lengthText(s, decimals, sep, upm);
    const w = width(text);
    const angle = readableAngle(angleOf(s.direction));
    const readable: Pt = [Math.cos(angle), Math.sin(angle)];
    const normal0: Pt = side === 'outside' ? s.out : mul(s.out, -1);
    const tries: Array<{ t: number; flip: boolean }> = [
      { t: 0, flip: false },
      { t: 0.2, flip: false },
      { t: -0.2, flip: false },
      { t: 0.35, flip: false },
      { t: -0.35, flip: false },
      { t: 0, flip: true },
      { t: 0.2, flip: true },
      { t: -0.2, flip: true },
    ];
    let chosen: Box | null = null;
    let first: Box | null = null;
    for (const t of tries) {
      const normal = t.flip ? mul(normal0, -1) : normal0;
      const base = t.t === 0 ? s.mid : add(s.mid, mul(unit(sub(s.b, s.a)), t.t * s.length));
      const centre = add(base, mul(normal, gap + height / 2));
      const box: Box = { c: centre, w, h: height, a: angle };
      if (!first) first = box;
      if (clear(box)) {
        chosen = box;
        break;
      }
    }
    const box = chosen ?? first!;
    placed.push(box);
    specs.push({ key: `${line.key}:seg:${s.index}`, kind: 'length', index: s.index, text, entity: entity(`${line.key}:seg:${s.index}`, text, box), crowded: chosen === null });
  }
  if (options.corners !== false) {
    const v = line.vertices;
    const n = v.length;
    v.forEach((vertex, i) => {
      if (!vertex.name) return;
      // On the bisector, away from the area (or to the left for an open line's end).
      const prev = i > 0 ? v[i - 1].at : line.closed ? v[n - 1].at : null;
      const next = i < n - 1 ? v[i + 1].at : line.closed ? v[0].at : null;
      const dIn = prev ? unit(sub(vertex.at, prev)) : null;
      const dOut = next ? unit(sub(next, vertex.at)) : null;
      let dirv: Pt;
      if (dIn && dOut) {
        const sum = add(mul(dIn, -1), dOut);
        const ccw = !line.closed || area(v.map((x) => x.at)) > 0;
        const convex = cross(dIn, dOut) * (ccw ? 1 : -1) > 0;
        // The sum points into the angle; the name goes away from the area: out of a convex corner, into a reflex one.
        const into = len(sum) > 1e-9 ? unit(sum) : ([-dIn[1], dIn[0]] as Pt);
        dirv = convex ? mul(into, -1) : into;
      } else dirv = dIn ?? dOut ?? ([1, 0] as Pt);
      const text = vertex.name;
      const w = width(text);
      const a = 0;
      let chosen: Box | null = null;
      let first: Box | null = null;
      for (const k of [1, -1, 2, -2]) {
        const sideSign = k > 0 ? 1 : -1;
        const dist0 = (gap + height) * Math.abs(k) + w / 2 * Math.abs(dirv[0]) + height / 2 * Math.abs(dirv[1]);
        const box: Box = { c: add(vertex.at, mul(dirv, sideSign * dist0)), w, h: height, a };
        if (!first) first = box;
        if (clear(box)) {
          chosen = box;
          break;
        }
      }
      const box = chosen ?? first!;
      placed.push(box);
      specs.push({ key: `${line.key}:corner:${i}`, kind: 'corner', index: i, text, entity: entity(`${line.key}:corner:${i}`, text, box), crowded: chosen === null });
    });
  }
  return specs;
}

/** What to do with the labels that exist when the line changed: the keys tell which is which. */
export interface LabelDiff {
  add: LabelSpec[];
  update: Array<{ key: string; spec: LabelSpec }>;
  remove: string[];
}

/** Compares the keys of the labels a drawing holds with the labels a changed line gives. */
export function diffLabels(existing: readonly { key: string; text: string }[], next: readonly LabelSpec[]): LabelDiff {
  const have = new Map(existing.map((e) => [e.key, e]));
  const out: LabelDiff = { add: [], update: [], remove: [] };
  for (const spec of next) {
    if (!have.has(spec.key)) out.add.push(spec);
    else out.update.push({ key: spec.key, spec });
    have.delete(spec.key);
  }
  out.remove = [...have.keys()];
  return out;
}

/** Mercator's xdata (application MERCATOR_ANNOT) that links a label to its line: proposed, nothing writes it yet. */
export const LABEL_KEYS = { labelOf: 'labelOf', labelKey: 'labelKey' } as const;
export const labelXData = (line: BoundaryLine, spec: LabelSpec): Record<string, string> => ({
  [LABEL_KEYS.labelOf]: line.key,
  [LABEL_KEYS.labelKey]: spec.key,
});
