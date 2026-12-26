import { mat4Multiply, mat4Translate, transformPoint, vec3Dot, vec3Sub, type Mat4, type PointBlock, type StripFrame } from '@mintplayer/mercator-view3d';

/** So many heights are told apart. */
const HEIGHTS = 32;
/** A wall has points at this many of them at least; a floor, a ceiling and a table have them at one or two. */
const LEAST_HEIGHTS = 4;

interface Column {
  heights: number;
  count: number;
  x: number;
  y: number;
}

const bitsOf = (value: number): number => {
  let count = 0;
  for (let left = value; left !== 0; left &= left - 1) count++;
  return count;
};

/**
 * Where something stands upright, seen from above (docs/mercator_3d_views_PRD.md D43, *Along the wall*): the places with points above each
 * other. `frame` is a level one, and `cell` the size of a place, both in the scene's unit.
 */
export class UprightPoints {
  private readonly columns = new Map<number, Column>();
  private readonly wide: number;

  constructor(
    private readonly frame: StripFrame,
    private readonly cell: number,
  ) {
    this.wide = Math.ceil(frame.width / cell) + 1;
  }

  add({ origin, positions }: PointBlock, place: Mat4): void {
    const { frame, cell } = this;
    const m = mat4Multiply(place, mat4Translate(...origin));
    for (let i = 0; i < positions.length; i += 3) {
      const at = vec3Sub(transformPoint(m, [positions[i], positions[i + 1], positions[i + 2]]), frame.origin);
      const [x, y, down] = [vec3Dot(at, frame.right), vec3Dot(at, frame.up), vec3Dot(at, frame.forward)];
      if (x < 0 || x > frame.width || y < 0 || y > frame.height || down < 0 || down > frame.depth) continue;
      const key = Math.floor(y / cell) * this.wide + Math.floor(x / cell);
      let column = this.columns.get(key);
      if (column === undefined) this.columns.set(key, (column = { heights: 0, count: 0, x: 0, y: 0 }));
      column.heights |= 1 << Math.min(HEIGHTS - 1, Math.floor((HEIGHTS * down) / frame.depth));
      column.count++;
      column.x += x;
      column.y += y;
    }
  }

  /** The middle of each such place: to the right and up from the frame's corner. */
  places(): { readonly x: Float64Array; readonly y: Float64Array } {
    const all = [...this.columns.values()].map((column) => ({ column, high: bitsOf(column.heights) }));
    const most = all.reduce((high, one) => Math.max(high, one.high), 0);
    const upright = all.filter(({ high }) => high >= Math.max(LEAST_HEIGHTS, most / 4));
    return { x: Float64Array.from(upright, ({ column }) => column.x / column.count), y: Float64Array.from(upright, ({ column }) => column.y / column.count) };
  }
}
