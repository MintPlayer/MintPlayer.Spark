// Path chaining (annotation PRD F4, D13). A CAD drawing arrives as separate segments and arcs, one call each, with the distance
// along their entity (for dashes) and a pen. Written one by one, every segment would restart its dashes and have no join with its
// neighbour, and the file would be twice the size (S1: a polyline of ten points was 7 to 8 bytes a segment compressed, single
// segments 14.5). The chainer joins the ones that belong together into one path and strokes it.

import type { Canvas } from './canvas';
import { arcToBeziers } from './geometry';

/** How to chain. */
export interface PathChainOptions<K> {
  /**
   * Called when a new path starts, before its first point: set the pen, the line width and the dash here (`canvas.setDash(pattern, dist)`;
   * `dist` is the distance along the entity at the start of the path, which is the dash phase).
   */
  readonly begin: (key: K, dist: number) => void;
  /** Whether a pen has a dash pattern. A solid pen chains whatever the distance says. Default: every pen is dashed. */
  readonly isDashed?: (key: K) => boolean;
  /** How near two points must be to meet, in the units of the coordinates. Default 1e-6. */
  readonly epsilon?: number;
  /** The tolerance of arcs turned into curves. Default 0.01. */
  readonly tolerance?: number;
}

/**
 * Feeds segments and arcs, in drawing order, and strokes them as paths. The pen is a key of your choice: a path ends when the key
 * changes, when a segment does not start where the last one ended, or (for a dashed pen) when its distance does not run on from the
 * last one's end. A path that ends where it began is closed. Call `flush()` at the end, and before changing anything else on the canvas.
 * Coordinates, radii and distances must all be in the same units.
 */
export class PathChainer<K> {
  private open = false;
  private key: K | undefined;
  private startX = 0;
  private startY = 0;
  private endX = 0;
  private endY = 0;
  private nextDist = 0;
  private lines = 0;
  private arcs = 0;
  private readonly epsilon: number;
  private readonly tolerance: number;

  public constructor(
    private readonly canvas: Canvas,
    private readonly options: PathChainOptions<K>,
  ) {
    this.epsilon = options.epsilon ?? 1e-6;
    this.tolerance = options.tolerance ?? 0.01;
  }

  /** A straight segment from a to b. `dist` is the distance along the entity at a. */
  public segment(ax: number, ay: number, bx: number, by: number, dist: number, key: K): void {
    this.join(ax, ay, dist, key);
    this.canvas.lineTo(bx, by);
    this.lines++;
    this.endX = bx;
    this.endY = by;
    this.nextDist = dist + Math.hypot(bx - ax, by - ay);
  }

  /** A circular arc; `sweep` is in radians, positive counter-clockwise. `dist` is the distance along the entity at its start. */
  public arc(cx: number, cy: number, radius: number, start: number, sweep: number, dist: number, key: K): void {
    const arc = arcToBeziers(cx, cy, radius, radius, 0, start, sweep, this.tolerance);
    this.join(arc.startX, arc.startY, dist, key);
    for (let i = 0; i < arc.curves.length; i += 6) {
      const c = arc.curves;
      this.canvas.curveTo(c[i] as number, c[i + 1] as number, c[i + 2] as number, c[i + 3] as number, c[i + 4] as number, c[i + 5] as number);
    }
    this.arcs++;
    this.endX = arc.endX;
    this.endY = arc.endY;
    this.nextDist = dist + Math.abs(radius * sweep);
  }

  /** Strokes the path that is open, if any. */
  public flush(): void {
    if (!this.open) {
      return;
    }
    this.open = false;
    const meets = this.near(this.startX, this.startY, this.endX, this.endY);
    // Two segments there and back are no closed shape.
    const degenerate = this.arcs === 0 && this.lines < 3;
    if (meets && !degenerate) {
      this.canvas.closeAndStroke();
    } else {
      this.canvas.stroke();
    }
  }

  private near(ax: number, ay: number, bx: number, by: number): boolean {
    return Math.abs(ax - bx) <= this.epsilon && Math.abs(ay - by) <= this.epsilon;
  }

  /** Continues the open path when the new piece belongs to it, else strokes it and starts a new one at (x, y). */
  private join(x: number, y: number, dist: number, key: K): void {
    if (this.open && this.key === key && this.near(x, y, this.endX, this.endY)) {
      const dashed = this.options.isDashed ? this.options.isDashed(key) : true;
      if (!dashed || Math.abs(dist - this.nextDist) <= Math.max(this.epsilon, Math.abs(dist) * 1e-9)) {
        return;
      }
    }
    this.flush();
    this.options.begin(key, dist);
    this.open = true;
    this.key = key;
    this.startX = x;
    this.startY = y;
    this.endX = x;
    this.endY = y;
    this.lines = 0;
    this.arcs = 0;
    this.canvas.moveTo(x, y);
  }
}
