import {
  AnimationEasing,
  AnimationProperty,
  AnimationTrack,
  Color,
  EntityAnimation,
  Line,
  Polyline3D,
  Spline,
  animationKey,
  animationTrack,
  clipById,
  clipTime,
  composeSimilarity,
  rotationAbout,
  scalingAbout,
  similarityParts,
  trackValueAt,
  translation,
  vertexAt,
  vertexCount,
  type AnimationClip,
  type Entity,
  type Similarity,
  type XYZ,
} from '@mintplayer/mercator-cad';

// D17 (docs/mercator_image_icon_export_PRD.md, M7): the Animate mode. An edit made while it is on is not made to the drawing: the shape
// stays as drawn (its rest pose) and the edit becomes a key of the open clip at the current time. The arithmetic is here, apart
// from the worker, over three entities: `rest` (as drawn, with its animation), `posed` (what the view showed at that time, the
// rest pose with the clip's tracks applied) and `edited` (the posed copy after the edit). The result is the shape's animation
// such that posing the rest pose at that time gives the edited shape.
//
// Keys are offsets and transforms from the rest pose, so what the clip's other tracks already give is subtracted, never added twice:
// the edit goes in as the part of a similarity that the existing tracks do not already have.

/** Why an edit cannot become a key. */
export type KeyRefusal = 'clip' | 'mirror' | 'similarity' | 'vertices' | 'nothing';

/** An edit that cannot be a key: the line names the reason. */
export class KeyRefused extends Error {
  constructor(readonly reason: KeyRefusal) {
    super(`The edit cannot become a key: ${reason}.`);
    this.name = 'KeyRefused';
  }
}

/** What the edit was: a similarity the tool gave (move, rotate, scale), or whatever differs between the posed and the edited copy (a grip, Properties). */
export type KeyedEdit = { readonly kind: 'matrix'; readonly matrix: Similarity } | { readonly kind: 'diff' };

export interface KeyInput {
  /** The shape as drawn; only its animation, colour and layer are read. */
  readonly rest: Entity;
  readonly posed: Entity;
  readonly edited: Entity;
  readonly clips: readonly AnimationClip[];
  readonly clipId: number;
  /** The current time, in the clip's own seconds (it is wrapped into the clip the way a frame is). */
  readonly time: number;
  readonly edit: KeyedEdit;
}

const EPSILON = 1e-9;
/** Two keys this close are one: the key at a time is replaced, never doubled. */
export const SAME_TIME = 1e-6;

/** A copy of an animation (or none): the model's classes, so the caller may change it freely. */
export function cloneAnimation(animation: EntityAnimation | null): EntityAnimation {
  const copy = new EntityAnimation();
  for (const track of animation?.tracks ?? []) {
    copy.tracks.push(animationTrack(track.clip, track.property, track.keys.map((key) => animationKey(key.time, key.values, key.easing)), [track.baseX, track.baseY, track.baseZ], track.vertex));
  }
  return copy;
}

/**
 * The similarity the tracks of a clip give at `time`, as `animateEntity` composes them: every scale about its base, then every
 * rotation about its base, then every move. Vertex offsets come before all of it and are not part of this.
 */
export function poseOf(tracks: readonly AnimationTrack[], time: number, without: readonly number[] = []): Similarity {
  let m: Similarity = [1, 0, 0, 1, 0, 0];
  for (const track of tracks) {
    if (track.property !== AnimationProperty.Scale || without.includes(track.property)) continue;
    const value = trackValueAt(track, time);
    if (value !== null) m = composeSimilarity(scalingAbout([track.baseX, track.baseY], Math.max(Math.abs(value[0] ?? 1), 1e-9)), m);
  }
  for (const track of tracks) {
    if (track.property !== AnimationProperty.Rotate || without.includes(track.property)) continue;
    const value = trackValueAt(track, time);
    if (value !== null) m = composeSimilarity(rotationAbout([track.baseX, track.baseY], value[0] ?? 0), m);
  }
  for (const track of tracks) {
    if (track.property !== AnimationProperty.Move || without.includes(track.property)) continue;
    const value = trackValueAt(track, time);
    if (value !== null) m = composeSimilarity(translation(value[0] ?? 0, value[1] ?? 0), m);
  }
  return m;
}

/**
 * Puts a key at `time` in the track: the key there is replaced (it keeps its easing), else a new one is inserted. A track that had no
 * key yet also gets a key at 0 with the rest values, so that the motion runs from the rest pose to the new key, and not from the start.
 */
export function setKey(track: AnimationTrack, time: number, values: readonly number[], rest: readonly number[]): void {
  if (track.keys.length === 0 && time > SAME_TIME) track.keys.push(animationKey(0, rest));
  const at = track.keys.findIndex((key) => Math.abs(key.time - time) <= SAME_TIME);
  if (at >= 0) {
    track.keys[at].values = [...values];
    return;
  }
  track.keys.push(animationKey(time, values));
  track.keys.sort((a, b) => a.time - b.time);
}

// The OCS sign and the entities that have no OCS, as `offsetVertex` has them: a vertex key's offset is a world-space one.
const inWorld = (entity: Entity): boolean => entity instanceof Line || entity instanceof Polyline3D || entity instanceof Spline;
const xSign = (entity: Entity): number => (!inWorld(entity) && ((entity as unknown as { normal?: XYZ }).normal?.z ?? 1) < 0 ? -1 : 1);

/** The colour of a shape as an rgb triple: its own, else its layer's, else white. */
export function rgbOf(entity: Entity): [number, number, number] {
  const own = entity.color;
  const colour = !own.isByLayer && !own.isByBlock ? own : (entity.layer?.color ?? Color.fromRgb(255, 255, 255));
  return [colour.r, colour.g, colour.b];
}

/** The fixed point of a similarity that is not a move: the centre a rotation or a scale was made about. */
function fixedPoint(m: Similarity): [number, number] {
  const [a, b, c, d, e, f] = m;
  // (I - L) p = t, with L = [a c; b d].
  const p = 1 - a;
  const q = -c;
  const r = -b;
  const s = 1 - d;
  const det = p * s - q * r;
  if (Math.abs(det) < EPSILON) return [0, 0];
  return [(s * e - q * f) / det, (p * f - r * e) / det];
}

/**
 * The animation that makes the shape show as `edited` at the time. Throws `KeyRefused` when the edit is no key (a mirror, a
 * shape whose vertex count changed, an edit that changed nothing a key can hold).
 */
export function keyedAnimation(input: KeyInput): EntityAnimation {
  const { rest, posed, edited, clips, clipId, edit } = input;
  const clip = clipById(clips, clipId);
  if (clip === undefined) throw new KeyRefused('clip');
  const time = clipTime(clip, input.time);
  const animation = cloneAnimation(rest.animation);
  const own = (): AnimationTrack[] => animation.tracks.filter((track) => track.clip === clipId);
  let touched = false;

  // The first track of a property in this clip, made when the clip has none. `vertex` picks a vertex track.
  const track = (property: number, base: readonly [number, number, number] = [0, 0, 0], vertex = -1): AnimationTrack => {
    const found = own().find((candidate) => candidate.property === property && candidate.vertex === vertex);
    if (found !== undefined) return found;
    const made = animationTrack(clipId, property, [], base, vertex);
    animation.tracks.push(made);
    return made;
  };
  const valueOf = (candidate: AnimationTrack, fallback: readonly number[]): number[] => trackValueAt(candidate, time) ?? [...fallback];

  if (edit.kind === 'matrix') {
    let parts;
    try {
      parts = similarityParts(edit.matrix);
    } catch {
      throw new KeyRefused('similarity');
    }
    if (parts.mirrored) throw new KeyRefused('mirror');
    const turned = Math.abs(Math.atan2(Math.sin(parts.angle), Math.cos(parts.angle))) > EPSILON;
    const scaled = Math.abs(parts.scale - 1) > EPSILON;
    // What the shape shows after the edit, as one similarity of the rest pose: the edit after the pose it had.
    const desired = composeSimilarity(edit.matrix, poseOf(own(), time));
    if (turned || scaled) {
      // A rotation or a scale made about a point (the tool's base point) keeps that point as its base when the clip has no track yet.
      const [cx, cy] = fixedPoint(edit.matrix);
      if (turned) {
        const rotate = track(AnimationProperty.Rotate, [cx, cy, 0]);
        setKey(rotate, time, [valueOf(rotate, [0])[0] + parts.angle], [0]);
      }
      if (scaled) {
        const scale = track(AnimationProperty.Scale, [cx, cy, 0]);
        setKey(scale, time, [valueOf(scale, [1])[0] * parts.scale], [1]);
      }
      touched = true;
    }
    // The move is what is left: the translation that takes the pose without a move to the desired one.
    const without = poseOf(own(), time, [AnimationProperty.Move]);
    const dx = desired[4] - without[4];
    const dy = desired[5] - without[5];
    const moves = own().filter((candidate) => candidate.property === AnimationProperty.Move);
    if (Math.abs(dx) > EPSILON || Math.abs(dy) > EPSILON || (touched && moves.length > 0)) {
      const move = moves[0] ?? track(AnimationProperty.Move);
      // The other move tracks keep what they give at this time; the first one takes the rest of the move.
      let otherX = 0;
      let otherY = 0;
      for (const other of moves.filter((candidate) => candidate !== move)) {
        const value = trackValueAt(other, time);
        otherX += value?.[0] ?? 0;
        otherY += value?.[1] ?? 0;
      }
      const z = valueOf(move, [0, 0, 0])[2] ?? 0;
      setKey(move, time, [dx - otherX, dy - otherY, z], [0, 0, 0]);
      touched = true;
    }
  } else {
    // Vertices: the grip moved vertices of the posed shape; a key holds the offset that gives that, before the pose's own scale and turn.
    const count = vertexCount(posed);
    if (count !== null) {
      if (vertexCount(edited) !== count) throw new KeyRefused('vertices');
      const [a, b, c, d] = poseOf(own(), time);
      const det = a * d - b * c;
      const sign = xSign(posed);
      const world = inWorld(posed);
      for (let i = 0; i < count; i++) {
        const from = vertexAt(posed, i);
        const to = vertexAt(edited, i);
        const ex = sign * (to.x - from.x);
        const ey = to.y - from.y;
        const ez = world ? to.z - from.z : 0;
        if (Math.abs(ex) < EPSILON && Math.abs(ey) < EPSILON && Math.abs(ez) < EPSILON) continue;
        // The pose turns and scales an offset; the offset in the key is the one that comes out as (ex, ey).
        const ox = Math.abs(det) < EPSILON ? ex : (d * ex - c * ey) / det;
        const oy = Math.abs(det) < EPSILON ? ey : (-b * ex + a * ey) / det;
        const vertex = track(AnimationProperty.Vertex, [0, 0, 0], i);
        const now = valueOf(vertex, [0, 0, 0]);
        setKey(vertex, time, [(now[0] ?? 0) + ox, (now[1] ?? 0) + oy, (now[2] ?? 0) + ez], [0, 0, 0]);
        touched = true;
      }
    }
    // Properties' colour: an own colour (not ByLayer, not ByBlock) that the posed copy did not have.
    if (!edited.color.equals(posed.color) && !edited.color.isByLayer && !edited.color.isByBlock) {
      const colour = track(AnimationProperty.Colour);
      setKey(colour, time, [edited.color.r, edited.color.g, edited.color.b], rgbOf(rest));
      touched = true;
    }
    // Properties' transparency (0 to 90 percent) is the opacity of the key, 1 for a shape that is not transparent.
    const alpha = edited.transparency;
    if (!alpha.equals(posed.transparency) && !alpha.isByLayer && !alpha.isByBlock) {
      const opacity = track(AnimationProperty.Opacity);
      setKey(opacity, time, [1 - alpha.value / 100], [1]);
      touched = true;
    }
  }
  if (!touched) throw new KeyRefused('nothing');
  return animation;
}

/** The identity values of a new track at the rest pose, for the keys a key-making makes at 0. */
export const REST_VALUES: Readonly<Record<number, readonly number[]>> = {
  [AnimationProperty.Move]: [0, 0, 0],
  [AnimationProperty.Rotate]: [0],
  [AnimationProperty.Scale]: [1],
  [AnimationProperty.Opacity]: [1],
  [AnimationProperty.Vertex]: [0, 0, 0],
};

export { AnimationEasing };
