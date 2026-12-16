import { AnimationClip, AnimationEasing, AnimationKey, AnimationProperty, AnimationTrack, EntityAnimation, LayerAnimation } from './generated/animation';
import { Color } from './generated/color';
import { Spline } from './generated/entities/curves';
import { Entity } from './generated/entities/entity';
import { Hatch, HatchLineEdge, HatchPolylineEdge } from './generated/entities/hatch';
import { Line } from './generated/entities/line';
import { LwPolyline } from './generated/entities/lwpolyline';
import { Polyline2D, Polyline3D } from './generated/entities/polyline';
import { Solid } from './generated/entities/solid';
import type { Layer } from './generated/tables/layer';
import { XY, XYZ } from './generated/math/points';
import { composeSimilarity, rotationAbout, scalingAbout, transformEntity, translation } from './transform';
import type { Similarity } from './transform';

// The evaluation of an animation (docs/mercator_image_icon_export_PRD.md D13 to D16, M6): the entity at time t of a clip, every frame
// from the rest pose (Iconic's D19), so scrubbing, playing and every export give the same pixels. Pure functions over the model's
// members (generated/animation.ts); the model stores the tracks, this reads them.

/** An entity that cannot take a vertex key (only the shapes listed at {@link vertexCount} can). */
export class AnimationRefused extends Error {
  constructor(readonly typeName: string) {
    super(`A ${typeName} has no vertices to animate.`);
    this.name = 'AnimationRefused';
  }
}

// Values per property: how many numbers a key holds.
const VALUES: Readonly<Record<number, number>> = {
  [AnimationProperty.Move]: 3,
  [AnimationProperty.Rotate]: 1,
  [AnimationProperty.Scale]: 1,
  [AnimationProperty.Colour]: 3,
  [AnimationProperty.Opacity]: 1,
  [AnimationProperty.Vertex]: 3,
};

/** How many numbers a key of this property holds (3 for a vector or a colour, 1 for an angle, a factor or an opacity). */
export const valueCount = (property: number): number => VALUES[property] ?? 0;

/** A key at `time` holding `values`. */
export function animationKey(time: number, values: readonly number[], easing: number = AnimationEasing.Linear): AnimationKey {
  const key = new AnimationKey();
  key.time = time;
  key.easing = easing;
  key.values = [...values];
  return key;
}

/** A track of `property` in `clip`; a rotation or a scale is about `base`, a vertex track moves vertex `vertex`. Keys are sorted by time. */
export function animationTrack(clip: number, property: number, keys: readonly AnimationKey[], base: readonly [number, number, number] = [0, 0, 0], vertex = -1): AnimationTrack {
  const track = new AnimationTrack();
  track.clip = clip;
  track.property = property;
  [track.baseX, track.baseY, track.baseZ] = base;
  track.vertex = vertex;
  track.keys = [...keys].sort((a, b) => a.time - b.time);
  return track;
}

/** A clip. */
export function animationClip(id: number, name: string, duration: number, loops = true): AnimationClip {
  const clip = new AnimationClip();
  clip.id = id;
  clip.name = name;
  clip.duration = duration;
  clip.loops = loops;
  return clip;
}

/** The clip with this id, or undefined. */
export const clipById = (clips: readonly AnimationClip[], id: number): AnimationClip | undefined => clips.find((clip) => clip.id === id);

/** A new clip id: one above the largest in use. */
export const nextClipId = (clips: readonly AnimationClip[]): number => clips.reduce((top, clip) => Math.max(top, clip.id), 0) + 1;

/**
 * The length of a clip in seconds: what the clip says, or, past it, the last key of any of `tracks` in the clip (the editor grows a clip as
 * keys are placed past its end).
 */
export function clipDuration(clip: AnimationClip, tracks: Iterable<AnimationTrack> = []): number {
  let end = clip.duration;
  for (const track of tracks) {
    if (track.clip !== clip.id || track.keys.length === 0) continue;
    end = Math.max(end, track.keys[track.keys.length - 1].time);
  }
  return end;
}

/**
 * The time inside a clip that `t` stands for: a looping clip wraps `t` into [0, duration); one that does not holds its ends. A clip of
 * no length is always at 0.
 */
export function clipTime(clip: AnimationClip, t: number): number {
  if (!(clip.duration > 0)) return 0;
  if (clip.loops) return ((t % clip.duration) + clip.duration) % clip.duration;
  return Math.min(Math.max(t, 0), clip.duration);
}

/** The easing curve: the share (0 to 1) of the way from a key to the next at `u` (0 to 1). */
export function ease(easing: number, u: number): number {
  switch (easing) {
    case AnimationEasing.EaseIn:
      return u * u;
    case AnimationEasing.EaseOut:
      return 1 - (1 - u) * (1 - u);
    case AnimationEasing.EaseInOut:
      return u < 0.5 ? 2 * u * u : 1 - 2 * (1 - u) * (1 - u);
    case AnimationEasing.Step:
      return 0;
    default:
      return u;
  }
}

/**
 * A track's values at `t` (already inside the clip): before its first key the first key's, after its last the last key's, between two
 * keys the first key's easing from one to the other. Null for a track with no key.
 */
export function trackValueAt(track: AnimationTrack, t: number): number[] | null {
  const keys = track.keys;
  if (keys.length === 0) return null;
  if (t <= keys[0].time) return [...keys[0].values];
  const last = keys[keys.length - 1];
  if (t >= last.time) return [...last.values];
  let next = 1;
  while (keys[next].time <= t) next++;
  const from = keys[next - 1];
  const to = keys[next];
  const share = ease(from.easing, (t - from.time) / (to.time - from.time));
  return from.values.map((value, i) => value + ((to.values[i] ?? value) - value) * share);
}

/** The tracks of this clip and property. */
const tracksOf = (animation: { tracks: AnimationTrack[] } | null, clip: number, property: number): AnimationTrack[] =>
  animation === null ? [] : animation.tracks.filter((track) => track.clip === clip && track.property === property);

/**
 * The opacity (0 to 1) of a layer at `t` of a clip, or 1 when the layer has no opacity track in it. A shape's own opacity multiplies
 * with it.
 */
export function layerOpacityAt(layer: Layer, clips: readonly AnimationClip[], clipId: number, t: number): number {
  const clip = clipById(clips, clipId);
  if (clip === undefined) return 1;
  const animation: LayerAnimation | null = layer.animation;
  const track = tracksOf(animation, clipId, AnimationProperty.Opacity)[0];
  const value = track === undefined ? null : trackValueAt(track, clipTime(clip, t));
  return value === null ? 1 : clamp01(value[0] ?? 1);
}

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));

// ---- The vertices a key can move ----

// The sign that takes a world x to the OCS x of an entity: an entity with its normal along -Z has its x mirrored.
// A line, a 3D polyline and a spline are in world coordinates, with no OCS.
const inWorld = (entity: Entity): boolean => entity instanceof Line || entity instanceof Polyline3D || entity instanceof Spline;
const xSign = (entity: Entity): number => (!inWorld(entity) && ((entity as unknown as { normal?: XYZ }).normal?.z ?? 1) < 0 ? -1 : 1);

interface Vertices {
  readonly count: number;
  get(index: number): XYZ;
  /** Sets the vertex at `index` to this place, in the entity's own coordinates. */
  set(index: number, place: XYZ): void;
}

// Where a hatch's vertices are: every polyline edge's vertices, and the start and end of every line edge, in the paths' order.
function hatchSlots(entity: Hatch): { edge: HatchLineEdge | HatchPolylineEdge; at: number; end: boolean }[] {
  const slots: { edge: HatchLineEdge | HatchPolylineEdge; at: number; end: boolean }[] = [];
  for (const path of entity.paths) {
    for (const edge of path.edges) {
      if (edge instanceof HatchLineEdge) {
        slots.push({ edge, at: 0, end: false }, { edge, at: 0, end: true });
      } else if (edge instanceof HatchPolylineEdge) {
        edge.vertices.forEach((_, at) => slots.push({ edge, at, end: false }));
      }
    }
  }
  return slots;
}

function verticesOf(entity: Entity): Vertices | null {
  if (entity instanceof Line) {
    return {
      count: 2,
      get: (i) => (i === 0 ? entity.startPoint : entity.endPoint),
      set: (i, place) => (i === 0 ? (entity.startPoint = place) : (entity.endPoint = place)),
    };
  }
  if (entity instanceof LwPolyline) {
    return {
      count: entity.vertices.length,
      get: (i) => new XYZ(entity.vertices[i].location.x, entity.vertices[i].location.y, 0),
      set: (i, place) => (entity.vertices[i].location = new XY(place.x, place.y)),
    };
  }
  if (entity instanceof Polyline2D) {
    return {
      count: entity.vertices.length,
      get: (i) => entity.vertices[i].location,
      set: (i, place) => (entity.vertices[i].location = place),
    };
  }
  if (entity instanceof Polyline3D) {
    return {
      count: entity.vertices.length,
      get: (i) => entity.vertices[i].location,
      set: (i, place) => (entity.vertices[i].location = place),
    };
  }
  if (entity instanceof Spline) {
    return {
      count: entity.controlPoints.length,
      get: (i) => entity.controlPoints[i],
      set: (i, place) => (entity.controlPoints[i] = place),
    };
  }
  if (entity instanceof Solid) {
    const names = ['firstCorner', 'secondCorner', 'thirdCorner', 'fourthCorner'] as const;
    return { count: 4, get: (i) => entity[names[i]], set: (i, place) => (entity[names[i]] = place) };
  }
  if (entity instanceof Hatch) {
    const slots = hatchSlots(entity);
    return {
      count: slots.length,
      get: (i) => {
        const { edge, at, end } = slots[i];
        if (edge instanceof HatchLineEdge) return new XYZ((end ? edge.end : edge.start).x, (end ? edge.end : edge.start).y, 0);
        return edge.vertices[at];
      },
      set: (i, place) => {
        const { edge, at, end } = slots[i];
        if (edge instanceof HatchLineEdge) {
          if (end) edge.end = new XY(place.x, place.y);
          else edge.start = new XY(place.x, place.y);
        } else {
          // z is the vertex's bulge, never a place: it stays.
          edge.vertices[at] = new XYZ(place.x, place.y, edge.vertices[at].z);
        }
      },
    };
  }
  return null;
}

/**
 * How many vertices a shape can key, or null for a type that takes no vertex key. A line has two (start, end); a lightweight, 2D or 3D
 * polyline its vertices; a spline its control points; a solid its four corners; a hatch, in the order of its paths and their edges, the
 * vertices of each polyline edge and the start and end of each line edge (arcs, ellipses and splines edges have none).
 */
export const vertexCount = (entity: Entity): number | null => verticesOf(entity)?.count ?? null;

/** The vertex `index` in the entity's own coordinates (a 2D shape's OCS, z 0), as a vertex key's offset adds to it. */
export function vertexAt(entity: Entity, index: number): XYZ {
  const vertices = verticesOf(entity);
  if (vertices === null) throw new AnimationRefused(entity.objectName());
  if (!(index >= 0 && index < vertices.count)) throw new RangeError(`The shape has no vertex ${index}.`);
  return vertices.get(index);
}

/**
 * Moves vertex `index` by a world-space offset. A 2D shape keeps its z (its elevation, a hatch's bulge), and one in a −Z OCS takes the
 * offset's x mirrored.
 */
export function offsetVertex(entity: Entity, index: number, dx: number, dy: number, dz: number): void {
  const vertices = verticesOf(entity);
  if (vertices === null) throw new AnimationRefused(entity.objectName());
  if (!(index >= 0 && index < vertices.count)) throw new RangeError(`The shape has no vertex ${index}.`);
  const at = vertices.get(index);
  vertices.set(index, new XYZ(at.x + xSign(entity) * dx, at.y + dy, inWorld(entity) ? at.z + dz : at.z));
}

// ---- The frame ----

/** What of a frame the entity itself cannot hold: its opacity (0 to 1), null when it has no opacity track in the clip. */
export interface FrameLook {
  readonly opacity: number | null;
}

/**
 * Sets `entity` to how it stands at `t` of the clip, from the rest pose it is given (so give it a copy, `PartialDocument.detached`,
 * as `transformEntity` asks): the vertex offsets first; then the scale and the rotation about their base points, and the move
 * (`transformEntity`, which refuses a type it has no transform for); then the colour. The opacity does not fit the entity's own
 * transparency (0 to 90 percent), so it comes back for the renderer to apply, times its layer's. An entity with no track in the clip
 * is left as drawn.
 */
export function animateEntity(entity: Entity, clips: readonly AnimationClip[], clipId: number, t: number): FrameLook {
  const animation: EntityAnimation | null = entity.animation;
  const clip = clipById(clips, clipId);
  if (animation === null || clip === undefined) return { opacity: null };
  const time = clipTime(clip, t);
  const own = animation.tracks.filter((track) => track.clip === clipId);
  if (own.length === 0) return { opacity: null };

  // The animation is the model's, not the frame's: take it off while the shape is transformed, since transformEntity would otherwise
  // move the tracks along with it.
  entity.animation = null;
  try {
    for (const track of own) {
      if (track.property !== AnimationProperty.Vertex) continue;
      const value = trackValueAt(track, time);
      if (value !== null) offsetVertex(entity, track.vertex, value[0] ?? 0, value[1] ?? 0, value[2] ?? 0);
    }

    // Scale, then rotate (each about its own base point), then move: one similarity.
    let m: Similarity = [1, 0, 0, 1, 0, 0];
    let moved = false;
    for (const track of own) {
      const value = track.property === AnimationProperty.Scale ? trackValueAt(track, time) : null;
      if (value === null) continue;
      // A factor of zero is no similarity; the smallest one stands for it.
      m = composeSimilarity(scalingAbout([track.baseX, track.baseY], Math.max(Math.abs(value[0] ?? 1), 1e-9)), m);
      moved = true;
    }
    for (const track of own) {
      const value = track.property === AnimationProperty.Rotate ? trackValueAt(track, time) : null;
      if (value === null) continue;
      m = composeSimilarity(rotationAbout([track.baseX, track.baseY], value[0] ?? 0), m);
      moved = true;
    }
    for (const track of own) {
      if (track.property !== AnimationProperty.Move) continue;
      const value = trackValueAt(track, time);
      if (value === null) continue;
      m = composeSimilarity(translation(value[0] ?? 0, value[1] ?? 0), m);
      moved = true;
    }
    if (moved) transformEntity(entity, m);

    const colour = tracksOf(animation, clipId, AnimationProperty.Colour)[0];
    const rgb = colour === undefined ? null : trackValueAt(colour, time);
    if (rgb !== null) entity.color = Color.fromRgb(channel(rgb[0]), channel(rgb[1]), channel(rgb[2]));

    const opacity = tracksOf(animation, clipId, AnimationProperty.Opacity)[0];
    const alpha = opacity === undefined ? null : trackValueAt(opacity, time);
    return { opacity: alpha === null ? null : clamp01(alpha[0] ?? 1) };
  } finally {
    entity.animation = animation;
  }
}

const channel = (value: number | undefined): number => Math.min(255, Math.max(0, Math.round(value ?? 0)));
