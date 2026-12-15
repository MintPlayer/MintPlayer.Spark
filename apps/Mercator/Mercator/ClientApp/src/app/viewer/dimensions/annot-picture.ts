import type { AnnotEntity, Pt3 } from '@mintplayer/mercator-annotate';

// The small pictures of the forms (annotation PRD D4, D7, D8): what the builder made, as plain parts for an SVG. The entities are the
// builder's own, so a picture shows what the drawing will get. Colours are left out: a picture is in the text's colour, so it reads
// on a light and a dark window alike. Nothing here knows Angular.

export type PicturePart =
  | { readonly k: 'line'; readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number }
  | { readonly k: 'path'; readonly d: string; readonly fill: boolean }
  | { readonly k: 'circle'; readonly cx: number; readonly cy: number; readonly r: number }
  | { readonly k: 'text'; readonly x: number; readonly y: number; readonly size: number; readonly turn: number; readonly anchor: 'start' | 'middle' | 'end'; readonly baseline: 'hanging' | 'central' | 'auto'; readonly value: string };

export interface Picture {
  /** The SVG's `viewBox`. */
  readonly viewBox: string;
  readonly parts: readonly PicturePart[];
}

/** A similarity: a point is turned by `rotation`, scaled and moved. Blocks are placed this way. */
interface Place {
  readonly cos: number;
  readonly sin: number;
  readonly scale: number;
  readonly tx: number;
  readonly ty: number;
}

const IDENTITY: Place = { cos: 1, sin: 0, scale: 1, tx: 0, ty: 0 };

const apply = (p: Place, x: number, y: number): [number, number] => [p.tx + p.scale * (p.cos * x - p.sin * y), p.ty + p.scale * (p.sin * x + p.cos * y)];

const compose = (outer: Place, at: Pt3, rotation: number, scale: number): Place => {
  const [tx, ty] = apply(outer, at[0], at[1]);
  const turn = Math.atan2(outer.sin, outer.cos) + rotation;
  return { cos: Math.cos(turn), sin: Math.sin(turn), scale: outer.scale * scale, tx, ty };
};

/** The text of an MTEXT without its codes: what a picture writes. */
export function plainText(value: string): string {
  return value
    .replace(/\\P/g, ' ')
    .replace(/\\[A-Za-z][^;]*;/g, '')
    .replace(/\\\\/g, '\\')
    .replace(/[{}]/g, '')
    .replace(/%%[cC]/g, '⌀')
    .replace(/%%[dD]/g, '°')
    .replace(/%%[pP]/g, '±')
    .trim();
}

// `|| 0` keeps a rounded -0 from showing up as "-0" in a path.
const round = (n: number): number => Math.round(n * 1e4) / 1e4 || 0;

/** Parts of the entities, the drawing's y up turned to the SVG's y down. `blocks` are the definitions of the blocks that are inserted. */
export function partsOf(entities: readonly AnnotEntity[], blocks: ReadonlyMap<string, readonly AnnotEntity[]> = new Map(), place: Place = IDENTITY, depth = 0): PicturePart[] {
  const parts: PicturePart[] = [];
  const pt = (p: Pt3): [number, number] => {
    const [x, y] = apply(place, p[0], p[1]);
    return [round(x), round(-y)];
  };
  const polygon = (points: readonly Pt3[], closed: boolean): string => points.map((p, i) => `${i === 0 ? 'M' : 'L'}${pt(p).join(' ')}`).join('') + (closed ? 'Z' : '');
  for (const e of entities) {
    switch (e.kind) {
      case 'line': {
        const [x1, y1] = pt(e.a);
        const [x2, y2] = pt(e.b);
        parts.push({ k: 'line', x1, y1, x2, y2 });
        break;
      }
      case 'polyline':
        parts.push({ k: 'path', d: polygon(e.points, e.closed), fill: false });
        break;
      case 'solid': {
        // The corners are in the order 1, 2, 4, 3; a triangle repeats a corner.
        const [a, b, c, d] = e.corners;
        parts.push({ k: 'path', d: polygon([a, b, d, c], true), fill: true });
        break;
      }
      case 'fill':
        parts.push({ k: 'path', d: polygon(e.points, true), fill: true });
        break;
      case 'circle': {
        const [cx, cy] = pt(e.center);
        parts.push({ k: 'circle', cx, cy, r: round(e.radius * place.scale) });
        break;
      }
      case 'arc': {
        const r = e.radius;
        const at = (a: number): Pt3 => [e.center[0] + r * Math.cos(a), e.center[1] + r * Math.sin(a), 0];
        const [sx, sy] = pt(at(e.start));
        const [ex, ey] = pt(at(e.end));
        let sweep = e.end - e.start;
        while (sweep < 0) sweep += 2 * Math.PI;
        // The y axis is turned over, so the counter-clockwise arc is the SVG's sweep 0.
        parts.push({ k: 'path', d: `M${sx} ${sy}A${round(r * place.scale)} ${round(r * place.scale)} 0 ${sweep > Math.PI ? 1 : 0} 0 ${ex} ${ey}`, fill: false });
        break;
      }
      case 'insert': {
        const body = blocks.get(e.block);
        if (body !== undefined && depth < 3) parts.push(...partsOf(body, blocks, compose(place, e.at, e.rotation, e.scale), depth + 1));
        break;
      }
      case 'mtext': {
        const value = plainText(e.value);
        if (value === '') break;
        const [x, y] = pt(e.at);
        const column = (e.attachment - 1) % 3;
        const row = Math.floor((e.attachment - 1) / 3);
        parts.push({
          k: 'text',
          x,
          y,
          size: round(e.height * place.scale),
          turn: round((-(e.rotation + Math.atan2(place.sin, place.cos)) * 180) / Math.PI),
          anchor: column === 0 ? 'start' : column === 1 ? 'middle' : 'end',
          baseline: row === 0 ? 'hanging' : row === 1 ? 'central' : 'auto',
          value,
        });
        break;
      }
      case 'text': {
        const value = plainText(e.value);
        if (value === '') break;
        const [x, y] = pt(e.at);
        parts.push({
          k: 'text',
          x,
          y,
          size: round(e.height * place.scale),
          turn: round((-(e.rotation + Math.atan2(place.sin, place.cos)) * 180) / Math.PI),
          anchor: e.horizontal === 'left' ? 'start' : e.horizontal === 'right' ? 'end' : 'middle',
          baseline: e.vertical === 'top' ? 'hanging' : e.vertical === 'baseline' ? 'auto' : 'central',
          value,
        });
        break;
      }
      case 'point':
        break;
    }
  }
  return parts;
}

/** The box around parts, texts counted by an estimate of their width. */
export function boundsOf(parts: readonly PicturePart[]): { minX: number; minY: number; maxX: number; maxY: number } | null {
  let box: { minX: number; minY: number; maxX: number; maxY: number } | null = null;
  const grow = (x: number, y: number): void => {
    box = box === null ? { minX: x, minY: y, maxX: x, maxY: y } : { minX: Math.min(box.minX, x), minY: Math.min(box.minY, y), maxX: Math.max(box.maxX, x), maxY: Math.max(box.maxY, y) };
  };
  for (const p of parts) {
    switch (p.k) {
      case 'line':
        grow(p.x1, p.y1);
        grow(p.x2, p.y2);
        break;
      case 'circle':
        grow(p.cx - p.r, p.cy - p.r);
        grow(p.cx + p.r, p.cy + p.r);
        break;
      case 'path':
        for (const m of p.d.matchAll(/([-\d.e]+) ([-\d.e]+)/g)) grow(Number(m[1]), Number(m[2]));
        break;
      case 'text': {
        const width = p.value.length * p.size * 0.6;
        const left = p.anchor === 'start' ? 0 : p.anchor === 'middle' ? -width / 2 : -width;
        grow(p.x + left, p.y - p.size);
        grow(p.x + left + width, p.y + p.size);
        break;
      }
    }
  }
  return box;
}

/** A picture of the parts: the viewBox fits them with a margin, never smaller than `least` in either direction. */
export function pictureOf(parts: readonly PicturePart[], margin = 0.08): Picture | null {
  const box = boundsOf(parts);
  if (box === null) return null;
  const w = Math.max(box.maxX - box.minX, 1e-9);
  const h = Math.max(box.maxY - box.minY, 1e-9);
  const m = Math.max(w, h) * margin;
  return { viewBox: `${round(box.minX - m)} ${round(box.minY - m)} ${round(w + 2 * m)} ${round(h + 2 * m)}`, parts };
}
