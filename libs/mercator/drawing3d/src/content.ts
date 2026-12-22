import type { DrawStyle } from '@mintplayer/mercator-render';
import { type Bend, type Bounds3, bentBounds, type Vec3 } from '@mintplayer/mercator-view3d';

// What a piece of a drawing has to draw in space, as numbers that can be handed from the worker to the page without a copy. They are counted
// from the piece's own origin: in 32-bit numbers a place at 150 km would be 16 mm coarse.

/** Line segments or points, with a colour (red, green, blue, 0..255) for each corner. */
export interface ColoredPlaces {
  readonly positions: Float32Array;
  readonly colors: Uint8Array;
}

/** Triangles. */
export interface ColoredFaces extends ColoredPlaces {
  readonly indices: Uint32Array;
}

/** Everything of one layer. `top` is the layer in model space that brought it here: the INSERT's, for what is in a block. */
export interface LayerContent {
  readonly layer: number;
  readonly top: number;
  readonly lines?: ColoredPlaces;
  readonly points?: ColoredPlaces;
  /** Faces that are in space of their own: they take light, by a normal at each corner. */
  readonly faces?: ColoredFaces & { readonly normals: Float32Array };
  /** What the plan fills opaque: letters. */
  readonly flats?: ColoredFaces;
  /** What the plan fills so that the drawing shows through: hatches. */
  readonly washes?: readonly (ColoredFaces & { readonly alpha: number })[];
}

export interface SpaceContent {
  readonly origin: Vec3;
  /** Null when there is nothing to draw. */
  readonly bounds: Bounds3 | null;
  readonly layers: readonly LayerContent[];
  /** Some of its heights, evenly taken, and never 0, which mostly means that nobody gave one. */
  readonly heights: Float32Array;
  /** Solids whose shape is only in a modeller's own format: they are marked where they stand. */
  readonly solids: number;
  /** It had more than fits (`most`): the rest was left out. */
  readonly trimmed: boolean;
}

/**
 * A cell in another system than the scene's, converted (docs/mercator_field_scans_PRD.md D41): every corner, counted from where its origin goes.
 * Heights stay, and so do the faces' normals: the conversion turns them by some seconds of arc, which no light shows.
 */
export function bentContent(content: SpaceContent, bend: Bend): SpaceContent {
  if (content.bounds === null) return content;
  const [x, y, z] = content.origin;
  const [ox, oy] = bend.point(x, y);
  const bent = <P extends ColoredPlaces>(places: P): P => ({ ...places, positions: bend.points([x, y], places.positions).positions });
  const layers = content.layers.map((layer) => {
    const { lines, points, faces, flats, washes } = layer;
    return {
      ...layer,
      ...(lines ? { lines: bent(lines) } : {}),
      ...(points ? { points: bent(points) } : {}),
      ...(faces ? { faces: bent(faces) } : {}),
      ...(flats ? { flats: bent(flats) } : {}),
      ...(washes ? { washes: washes.map(bent) } : {}),
    };
  });
  return { ...content, origin: [ox, oy, z], bounds: bentBounds(content.bounds, bend), layers };
}

type Numbers = Float32Array | Uint8Array | Uint32Array;

class Growing<A extends Numbers> {
  length = 0;
  private data: A;

  constructor(private readonly make: (size: number) => A) {
    this.data = make(96);
  }

  push3(a: number, b: number, c: number): void {
    if (this.length + 3 > this.data.length) {
      const grown = this.make(this.data.length * 2);
      grown.set(this.data);
      this.data = grown;
    }
    this.data[this.length++] = a;
    this.data[this.length++] = b;
    this.data[this.length++] = c;
  }

  done(): A {
    return this.data.slice(0, this.length) as A;
  }
}

const floats = (): Growing<Float32Array> => new Growing((n) => new Float32Array(n));
const bytes = (): Growing<Uint8Array> => new Growing((n) => new Uint8Array(n));

class Places {
  readonly positions = floats();
  readonly colors = bytes();

  get count(): number {
    return this.positions.length / 3;
  }

  done(): ColoredPlaces | undefined {
    return this.count === 0 ? undefined : { positions: this.positions.done(), colors: this.colors.done() };
  }
}

class Faces extends Places {
  readonly indices = new Growing((n) => new Uint32Array(n));
  readonly normals = floats();

  finished(): ColoredFaces | undefined {
    return this.indices.length === 0 ? undefined : { positions: this.positions.done(), colors: this.colors.done(), indices: this.indices.done() };
  }
}

class Layer {
  readonly lines = new Places();
  readonly points = new Places();
  readonly faces = new Faces();
  readonly flats = new Faces();
  readonly washes = new Map<number, Faces>();

  constructor(readonly layer: number, readonly top: number) {}

  done(): LayerContent {
    const lit = this.faces.finished();
    const washes = [...this.washes].flatMap(([alpha, faces]) => {
      const done = faces.finished();
      return done ? [{ ...done, alpha }] : [];
    });
    return {
      layer: this.layer,
      top: this.top,
      lines: this.lines.done(),
      points: this.points.done(),
      faces: lit && { ...lit, normals: this.faces.normals.done() },
      flats: this.flats.finished(),
      washes: washes.length > 0 ? washes : undefined,
    };
  }
}

/** The most corners one piece may have, about 60 MB of them. */
const MOST = 4_000_000;

/** The most heights that are kept, for the range that is shown. */
const HEIGHTS = 512;

/** Collects what is drawn. Places are in the drawing's own coordinates. */
export class ContentBuilder {
  solids = 0;
  private readonly layers = new Map<number, Layer>();
  private readonly min: Vec3 = [Infinity, Infinity, Infinity];
  private readonly max: Vec3 = [-Infinity, -Infinity, -Infinity];
  private readonly heights: number[] = [];
  private heightsSeen = 0;
  /** One height in this many is kept. */
  private heightStep = 1;
  private corners = 0;

  constructor(private readonly origin: Vec3, private readonly most = MOST) {}

  get full(): boolean {
    return this.corners >= this.most;
  }

  line(a: Vec3, b: Vec3, style: DrawStyle): void {
    if (this.full || !known(a) || !known(b)) return;
    const { lines } = this.layer(style);
    this.corner(lines, a, style);
    this.corner(lines, b, style);
  }

  point(at: Vec3, style: DrawStyle): void {
    if (this.full || !known(at)) return;
    this.corner(this.layer(style).points, at, style);
  }

  /** A surface in space, with light on it. Its corners go round it; it is flat, or nearly. */
  face(corners: readonly Vec3[], style: DrawStyle): void {
    const all = corners.filter((c, i) => i === 0 || !same(c, corners[i - 1]));
    if (all.length > 1 && same(all[0], all[all.length - 1])) all.pop();
    if (all.length < 3) return;
    const triangles: number[] = [];
    for (let i = 2; i < all.length; i++) triangles.push(0, i - 1, i);
    this.surface(all, triangles, style);
  }

  /** Triangles in one plane, with light on them. */
  surface(corners: readonly Vec3[], triangles: readonly number[], style: DrawStyle): void {
    if (this.full || triangles.length === 0 || !corners.every(known)) return;
    const { faces } = this.layer(style);
    const normal = normalOf(corners);
    const first = faces.count;
    for (const c of corners) {
      this.corner(faces, c, style);
      faces.normals.push3(normal[0], normal[1], normal[2]);
    }
    for (let i = 0; i + 2 < triangles.length; i += 3) faces.indices.push3(first + triangles[i], first + triangles[i + 1], first + triangles[i + 2]);
  }

  /** Triangles in their own colour, as the plan fills them. */
  fill(corners: readonly Vec3[], triangles: readonly number[], style: DrawStyle, alpha: number): void {
    if (this.full || triangles.length === 0 || !corners.every(known)) return;
    const layer = this.layer(style);
    let to = layer.flats;
    if (alpha < 1) {
      const step = Math.max(0.05, Math.round(alpha * 20) / 20);
      const wash = layer.washes.get(step) ?? new Faces();
      layer.washes.set(step, wash);
      to = wash;
    }
    const first = to.count;
    for (const c of corners) this.corner(to, c, style);
    for (let i = 0; i + 2 < triangles.length; i += 3) to.indices.push3(first + triangles[i], first + triangles[i + 1], first + triangles[i + 2]);
  }

  done(): SpaceContent {
    return {
      origin: this.origin,
      bounds: this.min[0] <= this.max[0] ? { min: this.min, max: this.max } : null,
      layers: [...this.layers.values()].map((layer) => layer.done()),
      heights: Float32Array.from(this.heights),
      solids: this.solids,
      trimmed: this.full,
    };
  }

  private corner(to: Places, at: Vec3, style: DrawStyle): void {
    this.corners++;
    to.positions.push3(at[0] - this.origin[0], at[1] - this.origin[1], at[2] - this.origin[2]);
    to.colors.push3(style.rgb[0], style.rgb[1], style.rgb[2]);
    for (let a = 0; a < 3; a++) {
      if (at[a] < this.min[a]) this.min[a] = at[a];
      if (at[a] > this.max[a]) this.max[a] = at[a];
    }
    if (at[2] !== 0 && this.heightsSeen++ % this.heightStep === 0) {
      this.heights.push(at[2]);
      if (this.heights.length === HEIGHTS) {
        // Every other one goes, and from here on one in twice as many is kept: they stay evenly taken.
        this.heights.splice(0, HEIGHTS, ...this.heights.filter((_, i) => i % 2 === 0));
        this.heightStep *= 2;
      }
    }
  }

  private layer(style: DrawStyle): Layer {
    // Both can be -1, for none.
    const key = (style.layer + 1) * 0x100000 + style.top + 1;
    let layer = this.layers.get(key);
    if (layer === undefined) this.layers.set(key, (layer = new Layer(style.layer, style.top)));
    return layer;
  }
}

const known = (p: Vec3): boolean => Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2]);
const same = (a: Vec3, b: Vec3): boolean => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

/** Newell's method: the normal of a ring of corners, also when three of them stand on one line. Counted from the first, as they may be far out. */
function normalOf(corners: readonly Vec3[]): Vec3 {
  const n: Vec3 = [0, 0, 0];
  const [ox, oy, oz] = corners[0];
  for (let i = 0; i < corners.length; i++) {
    const [ax, ay, az] = corners[i];
    const [bx, by, bz] = corners[(i + 1) % corners.length];
    n[0] += (ay - by) * (az + bz - 2 * oz);
    n[1] += (az - bz) * (ax + bx - 2 * ox);
    n[2] += (ax - bx) * (ay + by - 2 * oy);
  }
  const length = Math.hypot(n[0], n[1], n[2]);
  return length > 0 ? [n[0] / length, n[1] / length, n[2] / length] : [0, 0, 1];
}
