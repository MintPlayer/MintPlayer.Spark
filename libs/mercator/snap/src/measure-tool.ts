import { Measurement, type MeasureKind, type MeasureResult, type Vec2 } from '@mintplayer/mercator-core';
import type { LayerFilter, SnapCellSet } from './cell-snaps';
import type { SnapResult } from './snap-index';
import type { Guide, InputContext } from './tracking';

/**
 * Where the page's tool looks for snaps: the aperture in drawing units, the cells' snaps and those drawn as vectors,
 * and the layout whose edit layer snaps too (its block record's handle, PRD §5.33).
 */
export interface MeasureContext {
  radius: number;
  snaps: SnapCellSet;
  drawn: Iterable<number>;
  /** What picking, selecting and editing leave out: `layerFilter(states, 'pick')`, Edit layers only (styles PRD D43). */
  hidden?: LayerFilter;
  /** What snaps and extend or trim boundaries leave out: `layerFilter(states, 'snap')`, Edit and Snap layers. */
  snapHidden?: LayerFilter;
  edits?: string;
  /** The view shows the drawing from behind (docs/mercator_pcb_quality_PRD.md Q-D24): what runs to the right on the screen runs to the left in it. */
  mirrored?: boolean;
  /** The drafting aids (§5.39): ortho, polar, tracking and the grid snap; a command session applies them. */
  input?: InputContext;
}

/** Where a click would pick: at a snap, at an area's first point (which closes it), or where the cursor is. */
export interface MeasureCursor {
  point: Vec2;
  snap: SnapResult | null;
  closes: boolean;
  /** The tracking line, ortho or polar ray the point lies on, which the overlay draws dotted (§5.39). */
  guide?: Guide | null;
}

/**
 * A measuring tool as the viewer arms it (PRD §5.24): its measurement, the cursor snapped, and the rubber band. A pick
 * after a measurement is done starts the next of its kind. Snaps run until `snapping` is turned off (F3).
 */
export class MeasureTool {
  measurement: Measurement;
  snapping = true;
  cursor: MeasureCursor | null = null;

  constructor(readonly kind: MeasureKind) {
    this.measurement = new Measurement(kind);
  }

  /** Whether a measurement has begun and not ended: moving the tool elsewhere would lose its points (§5.56, D84). */
  get given(): boolean {
    return this.measurement.points.length > 0 && !this.measurement.done;
  }

  hover(world: Vec2 | null, context: MeasureContext): void {
    this.cursor = world === null ? null : this.locate(world, context);
  }

  pick(world: Vec2, context: MeasureContext): void {
    if (this.measurement.done) this.measurement = new Measurement(this.kind);
    const cursor = this.locate(world, context);
    this.measurement.add(cursor.point);
    this.cursor = this.measurement.done ? null : cursor;
  }

  /** A point given by its number (surveying PRD D6), where a pick would look for a snap. */
  give(point: Vec2): void {
    if (this.measurement.done) this.measurement = new Measurement(this.kind);
    this.measurement.add(point);
    this.cursor = null;
  }

  /** Ends an area (Enter): true when it has its three points. */
  finish(): boolean {
    const done = this.measurement.finish();
    if (done) this.cursor = null;
    return done;
  }

  /** The live result, the cursor standing in for the next point. */
  result(): MeasureResult | null {
    return this.measurement.result(this.cursor?.closes ? undefined : this.cursor?.point);
  }

  /** The rubber band: the points and the cursor in drawing order, an angle's arms through its vertex. */
  outline(): { points: Vec2[]; closed: boolean } {
    const picked = this.measurement.points;
    const points = this.cursor !== null && !this.cursor.closes && !this.measurement.done ? [...picked, this.cursor.point] : [...picked];
    switch (this.kind) {
      case 'point':
        return { points: [], closed: false };
      case 'angle':
        return { points: points.length >= 3 ? [points[1], points[0], points[2]] : points, closed: false };
      case 'area':
        return { points, closed: points.length >= 3 };
      case 'distance':
        return { points, closed: false };
    }
  }

  private locate(world: Vec2, context: MeasureContext): MeasureCursor {
    const picked = this.measurement.done ? [] : this.measurement.points;
    // An area closes on its first point, whatever snaps there.
    if (this.kind === 'area' && picked.length >= 3 && Math.hypot(world[0] - picked[0][0], world[1] - picked[0][1]) <= context.radius) {
      return { point: picked[0], snap: null, closes: true };
    }
    const options = picked.length > 0 ? { from: picked[picked.length - 1] } : {};
    const snap = this.snapping ? context.snaps.snap(world, context.radius, options, context.drawn, context.snapHidden, context.edits) : null;
    return { point: snap?.point ?? world, snap, closes: false };
  }
}
