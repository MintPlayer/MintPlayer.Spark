// The Timeline's edits of keys (docs/mercator_image_icon_export_PRD.md D17, M7): retime, easing, delete, copy and paste. They work on
// the structure of an animation (`{ tracks: [{ keys: [...] }] }`), which both the model's classes (a shape's) and a layer's plain
// record satisfy, and change it in place: the caller hands them a copy.

export interface KeyShape {
  time: number;
  easing: number;
  values: number[];
}

export interface TrackShape {
  clip: number;
  property: number;
  baseX: number;
  baseY: number;
  baseZ: number;
  vertex: number;
  keys: KeyShape[];
}

export interface AnimationShape {
  tracks: TrackShape[];
}

/** A key of an animation: the track by its index in `tracks` and the key by its index in the track. */
export interface KeyAt {
  readonly track: number;
  readonly key: number;
}

/** Two keys this close are one. */
const SAME = 1e-6;

const bySelection = (animation: AnimationShape, refs: readonly KeyAt[]): Map<TrackShape, Set<KeyShape>> => {
  const chosen = new Map<TrackShape, Set<KeyShape>>();
  for (const { track, key } of refs) {
    const owner = animation.tracks[track];
    const found = owner?.keys[key];
    if (owner === undefined || found === undefined) continue;
    let keys = chosen.get(owner);
    if (keys === undefined) chosen.set(owner, (keys = new Set()));
    keys.add(found);
  }
  return chosen;
};

/**
 * Moves the keys by `delta` seconds, kept inside 0 to `duration`. A moved key that lands on another key of its track takes its place.
 * Returns the keys' times as they are now, by their old reference, so the selection can follow.
 */
export function retimeKeys(animation: AnimationShape, refs: readonly KeyAt[], delta: number, duration: number): Map<string, number> {
  const moved = new Map<string, number>();
  const chosen = bySelection(animation, refs);
  // A group keeps its spread: the delta is limited so that no key leaves the clip.
  let least = Infinity;
  let most = -Infinity;
  for (const keys of chosen.values()) for (const key of keys) {
    least = Math.min(least, key.time);
    most = Math.max(most, key.time);
  }
  if (chosen.size === 0) return moved;
  const allowed = Math.min(Math.max(delta, -least), Math.max(duration - most, 0));
  for (const [track, keys] of chosen) {
    const index = animation.tracks.indexOf(track);
    track.keys.forEach((key, i) => {
      if (keys.has(key)) moved.set(`${index}:${i}`, Math.round((key.time + allowed) * 1e6) / 1e6);
    });
    for (const key of keys) key.time = Math.round((key.time + allowed) * 1e6) / 1e6;
    // The ones that stayed and are now under a moved key are replaced by it.
    track.keys = track.keys.filter((key) => keys.has(key) || !track.keys.some((other) => keys.has(other) && Math.abs(other.time - key.time) <= SAME));
    track.keys.sort((a, b) => a.time - b.time);
  }
  return moved;
}

/** Gives every key its easing. */
export function setEasing(animation: AnimationShape, refs: readonly KeyAt[], easing: number): void {
  for (const keys of bySelection(animation, refs).values()) for (const key of keys) key.easing = easing;
}

/** Removes the keys, and the tracks that have none left. */
export function deleteKeys(animation: AnimationShape, refs: readonly KeyAt[]): void {
  for (const [track, keys] of bySelection(animation, refs)) track.keys = track.keys.filter((key) => !keys.has(key));
  animation.tracks = animation.tracks.filter((track) => track.keys.length > 0);
}

/** A key as copied: where it was in time from the earliest copied, and what track it was in. */
export interface CopiedKey {
  readonly property: number;
  readonly vertex: number;
  readonly base: readonly [number, number, number];
  readonly offset: number;
  readonly easing: number;
  readonly values: readonly number[];
}

/** The keys as copied: their times counted from the earliest one. */
export function copyKeys(animation: AnimationShape, refs: readonly KeyAt[]): CopiedKey[] {
  const found: { track: TrackShape; key: KeyShape }[] = [];
  for (const [track, keys] of bySelection(animation, refs)) for (const key of keys) found.push({ track, key });
  if (found.length === 0) return [];
  const start = Math.min(...found.map(({ key }) => key.time));
  return found.map(({ track, key }) => ({
    property: track.property,
    vertex: track.vertex,
    base: [track.baseX, track.baseY, track.baseZ],
    offset: key.time - start,
    easing: key.easing,
    values: [...key.values],
  }));
}

/**
 * Pastes copied keys into an animation of clip `clip`, the earliest at `time`: each goes to the track of its property (and vertex)
 * in the clip, made when there is none; a key at the same time is replaced. Keys that would fall past `duration` are left out.
 * Returns how many were pasted.
 */
export function pasteKeys(animation: AnimationShape, clip: number, items: readonly CopiedKey[], time: number, duration: number): number {
  let pasted = 0;
  for (const item of items) {
    const at = Math.round((time + item.offset) * 1e6) / 1e6;
    if (at > duration + SAME) continue;
    let track = animation.tracks.find((candidate) => candidate.clip === clip && candidate.property === item.property && candidate.vertex === item.vertex);
    if (track === undefined) {
      track = { clip, property: item.property, baseX: item.base[0], baseY: item.base[1], baseZ: item.base[2], vertex: item.vertex, keys: [] };
      animation.tracks.push(track);
    }
    const same = track.keys.find((key) => Math.abs(key.time - at) <= SAME);
    if (same === undefined) track.keys.push({ time: at, easing: item.easing, values: [...item.values] });
    else {
      same.easing = item.easing;
      same.values = [...item.values];
    }
    track.keys.sort((a, b) => a.time - b.time);
    pasted++;
  }
  return pasted;
}

/** Removes every track of a clip (a deleted clip leaves none behind). Returns whether anything went. */
export function dropClip(animation: AnimationShape, clip: number): boolean {
  const before = animation.tracks.length;
  animation.tracks = animation.tracks.filter((track) => track.clip !== clip);
  return animation.tracks.length !== before;
}

/** The time a time is snapped to on the grid of `fps` frames a second. */
export const snapToFrame = (time: number, fps: number): number => Math.round(time * fps) / fps;
