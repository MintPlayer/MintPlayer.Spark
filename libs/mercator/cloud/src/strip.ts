import { mat4Multiply, mat4Translate, vec3Dot, vec3Sub, type Mat4, type PointBlock, type StripFrame, type Vec3 } from '@mintplayer/mercator-view3d';

// The points of a strip, laid flat (docs/mercator_3d_views_PRD.md D43, D45). A strip along a facade can have tens of millions of them. One real
// point is kept for each cell of a grid, and memory is taken only where there are points, so nothing grows with their number.

/** Cells a side in one piece of the grid. */
const PIECE = 64;
const NO_COLOR = 170;
/** The widest hole that a picture closes, to each side, in cells. */
const MOST_REACH = 12;

interface Piece {
  /** How far each cell's point is from the depth that is wanted, plus 1; 0 for an empty cell. */
  readonly off: Float32Array;
  readonly depth: Float32Array;
  /** Where the point is in its cell, in 256ths. */
  readonly in: Uint8Array;
  readonly rgb: Uint8Array;
}

/** Points on the flat picture, in the scene's unit: x to the right and y up from its left bottom corner. */
export interface FlatPoints {
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly depth: Float32Array;
  readonly colors: Uint8Array;
  /** There is at most one in each cell of this size. */
  readonly cell: number;
}

export interface FlatPicture {
  readonly width: number;
  readonly height: number;
  /** The size of a pixel, in the scene's unit. */
  readonly pixel: number;
  /** Red, green, blue and alpha a pixel, from the top left; nothing where there are no points. */
  readonly data: Uint8ClampedArray<ArrayBuffer>;
}

export class StripPoints {
  /** All that lay in the strip. */
  seen = 0;
  /** How many are kept: one for each cell that has any. */
  kept = 0;
  readonly columns: number;
  readonly rows: number;
  private readonly pieces = new Map<number, Piece>();
  private readonly across: number;

  constructor(
    private readonly frame: StripFrame,
    readonly cell: number,
    /** Of the points in one cell, the one nearest to this depth is kept: 0 for what is in front, as on a facade; half of the strip's for a cut through walls. */
    private readonly wanted = 0,
  ) {
    this.columns = Math.max(1, Math.ceil(frame.width / cell));
    this.rows = Math.max(1, Math.ceil(frame.height / cell));
    this.across = Math.ceil(this.columns / PIECE);
  }

  /** A block of points, and where the numbers of its cloud are in the scene. What lies outside the strip is left out. */
  add({ origin, positions, colors }: PointBlock, place: Mat4): void {
    const { frame } = this;
    const m = mat4Multiply(place, mat4Translate(...origin));
    // The block's own small numbers straight to the flat picture: the large ones are taken off here, in 64-bit.
    const row = (axis: Vec3): readonly [number, number, number, number] => [
      m[0] * axis[0] + m[1] * axis[1] + m[2] * axis[2],
      m[4] * axis[0] + m[5] * axis[1] + m[6] * axis[2],
      m[8] * axis[0] + m[9] * axis[1] + m[10] * axis[2],
      vec3Dot(axis, vec3Sub([m[12], m[13], m[14]], frame.origin)),
    ];
    const [[xx, xy, xz, x0], [yx, yy, yz, y0], [dx, dy, dz, d0]] = [frame.right, frame.up, frame.forward].map(row);
    const { width, height, depth } = frame;
    for (let i = 0; i < positions.length; i += 3) {
      const [a, b, c] = [positions[i], positions[i + 1], positions[i + 2]];
      const x = xx * a + xy * b + xz * c + x0;
      if (x < 0 || x > width) continue;
      const y = yx * a + yy * b + yz * c + y0;
      if (y < 0 || y > height) continue;
      const d = dx * a + dy * b + dz * c + d0;
      if (d < 0 || d > depth) continue;
      this.seen++;
      if (colors === undefined) this.put(x, y, d, NO_COLOR, NO_COLOR, NO_COLOR);
      else this.put(x, y, d, colors[i], colors[i + 1], colors[i + 2]);
    }
  }

  /** At most `most` of them: with larger cells, when there are more. */
  points(most = Infinity): FlatPoints {
    if (this.kept > most) return this.coarser(Math.max(2, Math.ceil(Math.sqrt(this.kept / most)))).points(most);
    const { kept, cell } = this;
    const [x, y, depth, colors] = [new Float64Array(kept), new Float64Array(kept), new Float32Array(kept), new Uint8Array(3 * kept)];
    let to = 0;
    this.each((px, py, d, r, g, b) => {
      [x[to], y[to], depth[to]] = [px, py, d];
      colors.set([r, g, b], 3 * to++);
    });
    return { x, y, depth, colors, cell };
  }

  /**
   * At true scale, no side longer than `most` pixels. A scan seldom has a point in each cell, so holes as wide as its own spacing take the colour of the
   * nearest point. What is wider, as a window is, stays open and as large as it was.
   */
  picture(most = 4096): FlatPicture {
    const times = Math.ceil(Math.max(this.columns, this.rows) / most);
    if (times > 1) return this.coarser(times).picture(most);
    const { columns: width, rows: height, cell } = this;
    const data = new Uint8ClampedArray(4 * width * height);
    this.each((x, y, _, r, g, b) => {
      const at = 4 * ((height - 1 - this.at(y, height)) * width + this.at(x, width));
      data[at] = r;
      data[at + 1] = g;
      data[at + 2] = b;
      data[at + 3] = 255;
    });
    closeHoles(data, width, height, this.reach());
    return { width, height, pixel: cell, data };
  }

  /** How far a hole between the points of one surface goes, in cells: by how full the cells are, there where there are any. */
  private reach(): number {
    const blocks = new Set<number>();
    const across = Math.ceil(this.columns / 8);
    this.each((x, y) => blocks.add((this.at(y, this.rows) >> 3) * across + (this.at(x, this.columns) >> 3)));
    const full = this.kept / (64 * Math.max(1, blocks.size));
    return full > 0.8 ? 0 : Math.min(MOST_REACH, Math.ceil(1.5 / Math.sqrt(full)));
  }

  private coarser(times: number): StripPoints {
    const larger = new StripPoints(this.frame, this.cell * times, this.wanted);
    this.each((x, y, d, r, g, b) => larger.put(x, y, d, r, g, b));
    larger.seen = this.seen;
    return larger;
  }

  /** The edge itself belongs to the last cell. */
  private at(place: number, cells: number): number {
    return Math.min(Math.floor(place / this.cell), cells - 1);
  }

  private put(x: number, y: number, depth: number, r: number, g: number, b: number): void {
    const [column, row] = [this.at(x, this.columns), this.at(y, this.rows)];
    const key = Math.floor(row / PIECE) * this.across + Math.floor(column / PIECE);
    let piece = this.pieces.get(key);
    if (piece === undefined) {
      const cells = PIECE * PIECE;
      this.pieces.set(key, (piece = { off: new Float32Array(cells), depth: new Float32Array(cells), in: new Uint8Array(2 * cells), rgb: new Uint8Array(3 * cells) }));
    }
    const i = (row % PIECE) * PIECE + (column % PIECE);
    const off = 1 + Math.abs(depth - this.wanted);
    if (piece.off[i] === 0) this.kept++;
    else if (piece.off[i] <= off) return;
    piece.off[i] = off;
    piece.depth[i] = depth;
    piece.in[2 * i] = Math.min(255, 256 * (x / this.cell - column));
    piece.in[2 * i + 1] = Math.min(255, 256 * (y / this.cell - row));
    piece.rgb[3 * i] = r;
    piece.rgb[3 * i + 1] = g;
    piece.rgb[3 * i + 2] = b;
  }

  private each(visit: (x: number, y: number, depth: number, r: number, g: number, b: number) => void): void {
    for (const [key, { off, depth, in: within, rgb }] of this.pieces) {
      const [left, bottom] = [(key % this.across) * PIECE, Math.floor(key / this.across) * PIECE];
      for (let i = 0; i < off.length; i++) {
        if (off[i] === 0) continue;
        const x = (left + (i % PIECE) + (within[2 * i] + 0.5) / 256) * this.cell;
        const y = (bottom + Math.floor(i / PIECE) + (within[2 * i + 1] + 0.5) / 256) * this.cell;
        visit(x, y, depth[i], rgb[3 * i], rgb[3 * i + 1], rgb[3 * i + 2]);
      }
    }
  }
}

const FAR = 60_000;

/** Grows what is there by `reach` pixels and takes as much off again, so that holes close and edges stay where they were. */
function closeHoles(data: Uint8ClampedArray, width: number, height: number, reach: number): void {
  if (reach === 0) return;
  const count = width * height;
  const nearest = new Int32Array(count);
  const away = new Uint16Array(count);
  for (let i = 0; i < count; i++) {
    nearest[i] = i;
    away[i] = data[4 * i + 3] === 0 ? FAR : 0;
  }
  spread(away, width, height, nearest);
  // A pixel aside is 3, and one across a corner 4.
  const most = 3 * reach;
  const inside = away.map((far) => (far <= most ? FAR : 0));
  spread(inside, width, height);
  for (let i = 0; i < count; i++) {
    if (away[i] === 0 || inside[i] <= most) continue;
    const from = 4 * nearest[i];
    data.copyWithin(4 * i, from, from + 4);
  }
}

/** Gives each pixel how far the nearest 0 is, and in `nearest` which one that is. */
function spread(away: Uint16Array, width: number, height: number, nearest?: Int32Array): void {
  const look = (i: number, from: number, step: number): void => {
    if (away[from] + step >= away[i]) return;
    away[i] = away[from] + step;
    if (nearest !== undefined) nearest[i] = nearest[from];
  };
  for (const way of [1, -1]) {
    for (let row = 0; row < height; row++) {
      const y = way === 1 ? row : height - 1 - row;
      for (let column = 0; column < width; column++) {
        const x = way === 1 ? column : width - 1 - column;
        const i = y * width + x;
        const [before, after] = [x - way >= 0 && x - way < width, x + way >= 0 && x + way < width];
        if (before) look(i, i - way, 3);
        if (row === 0) continue;
        const above = i - way * width;
        look(i, above, 3);
        if (before) look(i, above - way, 4);
        if (after) look(i, above + way, 4);
      }
    }
  }
}
