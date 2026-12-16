import { AnimationProperty, Color, animateEntity, clipById, type AnimationClip, type Entity } from '@mintplayer/mercator-cad';
import { rgbOf } from './key-making';

// S9 (docs/mercator_image_icon_export_PRD.md): the frame in the editor. The drawing's cells are prebuilt GPU scenes, so a frame at
// another time is not drawn by rebuilding them. The shapes the clip animates are drawn from a tile set of their own (the renderer's
// overlay, which the edit layer uses too), and their rest poses are left out of the cells (the builder's `hidden`). This file
// chooses which shapes those are and makes each one's picture at a time.

/** The editor's dark background, 0 to 255: what a faded shape fades towards (the renderer has no opacity for lines). */
export const FRAME_BACKGROUND: readonly [number, number, number] = [30, 30, 30];

/** Whether a shape has a track in the clip. */
export const animatedIn = (entity: Entity, clipId: number): boolean => entity.animation?.tracks.some((track) => track.clip === clipId && track.keys.length > 0) === true;

/**
 * Whether the frame draws the shape: it has a track in the clip, or it is on a layer whose opacity the clip animates (a flipbook's
 * layers fade every shape on them).
 */
export const isFramed = (entity: Entity, clipId: number, fadedLayers: ReadonlySet<string>): boolean =>
  animatedIn(entity, clipId) || fadedLayers.has(entity.layer?.name ?? '');

/** The names of the layers that have an opacity track in the clip. */
export function fadedLayerNames(layers: Iterable<{ name: string; animation: { tracks: { clip: number; property: number; keys: unknown[] }[] } | null }>, clipId: number): Set<string> {
  const names = new Set<string>();
  for (const layer of layers) {
    if (layer.animation?.tracks.some((track) => track.clip === clipId && track.property === AnimationProperty.Opacity && track.keys.length > 0)) names.add(layer.name);
  }
  return names;
}

/**
 * The shape at `time` of the clip, in place: posed from its rest pose, and faded by its opacity times its layer's. Returns false
 * when it is not seen at all (its opacity is 0), and the shape then is left out of the frame. `copy` is a detached copy.
 */
export function frameEntity(
  copy: Entity,
  clips: readonly AnimationClip[],
  clipId: number,
  time: number,
  layerOpacity: number,
  background: readonly [number, number, number] = FRAME_BACKGROUND,
): boolean {
  if (clipById(clips, clipId) === undefined) return true;
  const look = animateEntity(copy, clips, clipId, time);
  const alpha = (look.opacity ?? 1) * layerOpacity;
  if (alpha <= 0.02) return false;
  if (alpha < 0.999) {
    const [r, g, b] = rgbOf(copy);
    const mix = (from: number, to: number): number => Math.round(background[to] + (from - background[to]) * alpha);
    copy.color = Color.fromRgb(mix(r, 0), mix(g, 1), mix(b, 2));
  }
  return true;
}
