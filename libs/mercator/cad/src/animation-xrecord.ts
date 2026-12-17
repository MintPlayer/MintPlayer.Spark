import { AnimationClip, AnimationKey, AnimationTrack, EntityAnimation, LayerAnimation } from './generated/animation';
import type { CadObject } from './generated/cadobject';
import type { CadDocument } from './generated/document';
import type { Entity } from './generated/entities/entity';
import { XRecord } from './generated/objects/xrecord';
import { attachRecord as attach, detachRecord as detach, jsonOf, recordIn as recordOf, textRecord } from './xrecord-json';

// The animation in a DXF or DWG (docs/mercator_image_icon_export_PRD.md D15, S5): the model keeps it as members (Entity.animation,
// Layer.animation, CadHeader.animationClips), and the generated writers write only members with a DXF code. So on export each member
// becomes an XRecord named MERCATOR_ANIMATION in the object's extension dictionary (the clips: MERCATOR_ANIMATION_CLIPS in the root
// dictionary), and on import `restoreAnimations` puts them back in the members and takes the records out again, so the model holds
// the animation in one place only.
//
// An XRecord needs no application id, unlike xdata (which AutoCAD checks against the APPID table, and caps at 16 KB an object): its
// name is the dictionary key. AutoCAD keeps the extension dictionaries and XRecords of any object by the format.

/** The key of an entity's or a layer's XRecord in its extension dictionary. */
export const ANIMATION_RECORD = 'MERCATOR_ANIMATION';
/** The key of the clips' XRecord in the root dictionary. */
export const ANIMATION_CLIPS_RECORD = 'MERCATOR_ANIMATION_CLIPS';

const VERSION = 1;

// ---- The member as JSON (arrays, so a vertex key costs numbers, not names) ----

type Json = number | string | Json[];

const keysJson = (track: AnimationTrack): Json[] => track.keys.map((key) => [key.time, key.easing, ...key.values]);
const tracksJson = (tracks: readonly AnimationTrack[]): Json[] =>
  tracks.map((track) => [track.clip, track.property, track.baseX, track.baseY, track.baseZ, track.vertex, keysJson(track)]);

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function tracksFrom(value: unknown): AnimationTrack[] | null {
  if (!Array.isArray(value)) return null;
  const tracks: AnimationTrack[] = [];
  for (const row of value as unknown[]) {
    if (!Array.isArray(row) || row.length !== 7 || !row.slice(0, 6).every(isNumber) || !Array.isArray(row[6])) return null;
    const track = new AnimationTrack();
    [track.clip, track.property, track.baseX, track.baseY, track.baseZ, track.vertex] = row as number[];
    for (const item of row[6] as unknown[]) {
      if (!Array.isArray(item) || item.length < 2 || !item.every(isNumber)) return null;
      const key = new AnimationKey();
      key.time = item[0] as number;
      key.easing = item[1] as number;
      key.values = (item as number[]).slice(2);
      track.keys.push(key);
    }
    tracks.push(track);
  }
  return tracks;
}

function clipsFrom(value: unknown): AnimationClip[] | null {
  if (!Array.isArray(value)) return null;
  const clips: AnimationClip[] = [];
  for (const row of value as unknown[]) {
    if (!Array.isArray(row) || row.length !== 4 || !isNumber(row[0]) || typeof row[1] !== 'string' || !isNumber(row[2]) || !isNumber(row[3])) return null;
    const clip = new AnimationClip();
    clip.id = row[0];
    clip.name = row[1];
    clip.duration = row[2];
    clip.loops = row[3] !== 0;
    clips.push(clip);
  }
  return clips;
}

/**
 * The XRecords of these entities' animations, in their extension dictionaries, for a writer. `allocate` gives each new object (a
 * dictionary, a record) its handle; an entity with no animation gets none. The export calls it for each cell it loads.
 */
export function attachEntityAnimations(entities: Iterable<Entity>, allocate: () => number): void {
  for (const entity of entities) {
    const animation = entity.animation;
    if (animation === null || animation.tracks.length === 0) continue;
    attach(entity, ANIMATION_RECORD, textRecord({ v: VERSION, t: tracksJson(animation.tracks) }), allocate);
  }
}

/** The XRecords of the document's layers' animations and of its clips (in the root dictionary), for a writer. */
export function attachDocumentAnimations(document: CadDocument, allocate: () => number): void {
  for (const layer of document.layers.entries()) {
    if (layer.animation === null || layer.animation.tracks.length === 0) continue;
    attach(layer, ANIMATION_RECORD, textRecord({ v: VERSION, t: tracksJson(layer.animation.tracks) }), allocate);
  }
  const root = document.rootDictionary;
  const clips = document.header.animationClips;
  if (root !== null && clips.length > 0) {
    root.remove(ANIMATION_CLIPS_RECORD);
    const record = textRecord({ v: VERSION, c: clips.map((clip) => [clip.id, clip.name, clip.duration, clip.loops ? 1 : 0]) });
    record.handle = allocate();
    root.add(ANIMATION_CLIPS_RECORD, record);
  }
}

/** Whether the document has any animation to write (its clips: a track names its clip, so no clips means no animation). */
export const hasAnimation = (document: CadDocument): boolean => document.header.animationClips.length > 0;

/**
 * Puts the animation a DXF or DWG carried back in the model's members, and takes its XRecords out, so the document holds it once.
 * Call it on a document `readDxf` or `readDwg` returned, before `toRecords`. A record that is not Mercator's (a wrong version or shape)
 * is left where it is, and the member stays empty.
 */
export function restoreAnimations(document: CadDocument): void {
  restoreHeadAnimations(document);
  for (const block of document.blockRecords.entries()) for (const entity of block.entities) restoreEntityAnimation(entity);
}

/** An owner's tracks, taken out of its XRecord; null when it has none of Mercator's. */
function restoredTracks(owner: CadObject): AnimationTrack[] | null {
  const found = recordOf(owner.xDictionary, ANIMATION_RECORD);
  if (found === null) return null;
  const json = jsonOf(found) as { v?: unknown; t?: unknown } | undefined;
  const tracks = json?.v === VERSION ? tracksFrom(json.t) : null;
  if (tracks === null) return null;
  detach(owner, ANIMATION_RECORD);
  return tracks;
}

/**
 * The head's part of `restoreAnimations`: the clips and the layers' tracks. An import that streams the drawing (docs/mercator_PRD.md
 * D33) calls it once the head is built, and `restoreEntityAnimation` for each entity as it comes (`StreamedRestore`).
 */
export function restoreHeadAnimations(document: CadDocument): void {
  const root = document.rootDictionary;
  const clipsRecord = root === null ? null : root.get(ANIMATION_CLIPS_RECORD);
  if (root !== null && clipsRecord instanceof XRecord) {
    const json = jsonOf(clipsRecord) as { v?: unknown; c?: unknown } | undefined;
    const clips = json?.v === VERSION ? clipsFrom(json.c) : null;
    if (clips !== null) {
      document.header.animationClips = clips;
      root.remove(ANIMATION_CLIPS_RECORD);
    }
  }
  for (const layer of document.layers.entries()) {
    const tracks = restoredTracks(layer);
    if (tracks === null) continue;
    layer.animation = new LayerAnimation();
    layer.animation.tracks = tracks;
  }
}

/** One entity's part of `restoreAnimations`: its tracks, back in its member. */
export function restoreEntityAnimation(entity: Entity): void {
  const tracks = restoredTracks(entity);
  if (tracks === null) return;
  entity.animation = new EntityAnimation();
  entity.animation.tracks = tracks;
}
