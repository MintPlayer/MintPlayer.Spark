import { distance, type Vec2 } from '@mintplayer/mercator-core';
import {
  DEFAULT_PLANE_FILL,
  primitiveSegments,
  SHADING_LEVELS,
  type LayerFilter,
  type PlaneFill,
  type PlaneFillKind,
  type PlaneSource,
  type Primitive,
  type PropertyChange,
  type ShadingLevel,
  type SnapCellSet,
} from '@mintplayer/mercator-snap';

// The page's side of the Plane command (styles PRD D7, D33): the curves the command searches, and the fill it makes.

/** Two ends closer than this are one point: a closed polyline's last end on its first. */
const CLOSED = 1e-6;

/**
 * An entity's primitives as a source a boundary can name, or null when it has no curve to name. An entity drawn in chords
 * alone (a spline, a fill's edge, an ellipse) is left out: the page has no entity type to tell a hatch's own edges from an
 * ellipse, and a plane must not be bounded by another plane's outline.
 */
export function planeSourceOfPrimitives(id: string, primitives: readonly Primitive[]): PlaneSource | null {
  const curves = primitives.filter((p) => p.k !== 'point');
  if (curves.length === 0 || curves.every((p) => p.k === 'segment' && p.chord === true)) return null;
  const segments = curves.flatMap(primitiveSegments);
  const wholeCircle = curves.length === 1 && curves[0].k === 'arc' && curves[0].full;
  const closed = wholeCircle || (segments.length > 1 && distance(segments[0].a, segments[segments.length - 1].b) < CLOSED);
  return { id, segments, closed };
}

/**
 * The entities whose boxes meet the square of `reach` drawing units around `point`, as sources, on the layers `hidden`
 * lets through (D33): the host's `sourcesNear`. One selection of the cells' index and one pass over their items.
 */
export function planeSourcesNear(snaps: SnapCellSet, point: Vec2, reach: number, drawn: Iterable<number>, hidden: LayerFilter, edits?: string): PlaneSource[] {
  const near = snaps.select([point[0] - reach, point[1] - reach, point[0] + reach, point[1] + reach], true, drawn, hidden, edits);
  const primitives = snaps.primitivesByEntity(new Set(near.map((entity) => entity.handle)), drawn, edits, hidden);
  const sources: PlaneSource[] = [];
  for (const [id, own] of primitives) {
    const source = planeSourceOfPrimitives(id, own);
    if (source !== null) sources.push(source);
  }
  return sources;
}

const KINDS: readonly PlaneFillKind[] = ['solid', 'pattern', 'shading', 'none'];

/**
 * The fill the user's current style gives a new plane (D34, #761 §4.4): the Plane tab's rows, as the style holds them,
 * over the default (a 45 degree pattern).
 */
export function planeFillOf(current: readonly PropertyChange[] | undefined): PlaneFill {
  const taken = new Map((current ?? []).map((change) => [change.key, change.value]));
  const kind = taken.get('fill');
  const shading = taken.get('shading');
  const background = taken.get('backgroundColor');
  const number = (key: string): number | null => (typeof taken.get(key) === 'number' ? (taken.get(key) as number) : null);
  return {
    kind: typeof kind === 'string' && (KINDS as readonly string[]).includes(kind) ? (kind as PlaneFillKind) : DEFAULT_PLANE_FILL.kind,
    pattern: typeof taken.get('pattern') === 'string' ? (taken.get('pattern') as string) : DEFAULT_PLANE_FILL.pattern,
    shading: typeof shading === 'number' && (SHADING_LEVELS as readonly number[]).includes(shading) ? (shading as ShadingLevel) : DEFAULT_PLANE_FILL.shading,
    patternScale: number('patternScale') ?? DEFAULT_PLANE_FILL.patternScale,
    patternAngle: number('patternAngle') ?? DEFAULT_PLANE_FILL.patternAngle,
    color: null,
    background: typeof background === 'number' && background >= 0 ? background : null,
    transparency: null,
  };
}
