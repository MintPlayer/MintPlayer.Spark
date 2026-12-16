import {
  AnimationEasing,
  AnimationProperty,
  animateEntity,
  blockModelSpaceName,
  clipTime,
  EntityAnimation,
  layerOpacityAt,
  trackValueAt,
  type AnimationClip,
  type AnimationTrack,
  type CadDocument,
  type Entity,
  type Layer,
} from '@mintplayer/mercator-cad';
import { zoneGeometry, type PlotSource, type ZoneSheet } from '@mintplayer/mercator-plot';
import type { ClipInfo } from './image-export-types';

// The clips of a drawing as an export reads them (docs/mercator_image_icon_export_PRD.md D13 to D18, M6): a frame is the zone's plot source
// at a time, with every animated shape replaced by its animated copy (every frame from the rest pose, so a frame is the same pixels
// whenever it is asked for), and, for an animated SVG, the tracks as they are, in the page's own units.

// ------------------------------------------------------------------------------------------------ what an export asks of a clip

export type SvgEasing = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | 'step';

export interface SvgKey<T> {
  /** Seconds in the clip. */
  readonly t: number;
  readonly value: T;
  /** The easing from this key to the next. */
  readonly easing: SvgEasing;
}

/** One animated property of a shape, in the SVG page's units (millimetres, y down, degrees). */
export type SvgChannel =
  | { readonly kind: 'move'; readonly keys: readonly SvgKey<readonly [number, number]>[] }
  | { readonly kind: 'rotate'; readonly base: readonly [number, number]; readonly keys: readonly SvgKey<number>[] }
  | { readonly kind: 'scale'; readonly base: readonly [number, number]; readonly keys: readonly SvgKey<number>[] }
  | { readonly kind: 'colour'; readonly keys: readonly SvgKey<string>[] }
  | { readonly kind: 'opacity'; readonly keys: readonly SvgKey<number>[] };

/** The vertex tracks of one shape: its path changes shape, so the writer needs the path at the keys' times (or at every frame). */
export interface SvgVertexTrack {
  /** The key times every vertex track of the shape shares, or null when they differ in times or easing. */
  readonly sharedTimes: readonly number[] | null;
  /** The easing from each of `sharedTimes` to the next. */
  readonly easings: readonly SvgEasing[];
}

export interface SvgEntityTrack {
  /** The entity's handle in upper case hex: its group's `data-handle`. */
  readonly handle: string;
  readonly channels: readonly SvgChannel[];
  readonly vertex: SvgVertexTrack | null;
}

export interface SvgLayerTrack {
  /** The layer's name: its group's `data-layer`. */
  readonly layer: string;
  readonly opacity: readonly SvgKey<number>[];
}

export interface SvgClipTracks {
  readonly entities: readonly SvgEntityTrack[];
  readonly layers: readonly SvgLayerTrack[];
}

/** A clip of the drawing, as an export plays it. */
export interface ClipFrames {
  readonly name: string;
  readonly durationS: number;
  readonly loops: boolean;
  /** The plot source of the drawing at `t` seconds. A looping clip wraps `t`; one that does not holds its ends. */
  sourceAt(t: number): PlotSource;
  /** The same with only the vertex keys applied, for the paths of an animated SVG (the move, turn and scale are groups of their own there). */
  vertexSourceAt(t: number): PlotSource;
  /** The clip's tracks for an SVG of `zone`, in the page's units. */
  svgTracks(zone: ZoneSheet): Promise<SvgClipTracks>;
}

/** What `clipFramesOf` needs of an opened drawing: its document, and a copy of an entity to animate. */
export interface ClipDrawing {
  readonly document: CadDocument;
  detach(entity: Entity): Entity;
}

// ------------------------------------------------------------------------------------------------ the list of clips

/** The drawing's clips, in the order the drawing keeps them. */
export function clipsOf(document: CadDocument): ClipInfo[] {
  return document.header.animationClips.map((clip) => ({ name: clip.name, durationS: clip.duration, loops: clip.loops }));
}

// ------------------------------------------------------------------------------------------------ the frames

const hasTracksIn = (animation: EntityAnimation | null, clip: number, only?: number): boolean =>
  animation !== null && animation.tracks.some((track) => track.clip === clip && (only === undefined || track.property === only));

/**
 * The clip named `name` as frames, or null when the drawing has no such clip. `base` is the drawing's plot source (`opened.source(...)`).
 */
export function clipFramesOf(drawing: ClipDrawing, base: PlotSource, name: string): ClipFrames | null {
  const clips = drawing.document.header.animationClips;
  const clip = clips.find((c) => c.name === name);
  if (clip === undefined) return null;

  const frame = (t: number, vertexOnly: boolean): PlotSource => {
    const opacity = new WeakMap<Entity, number>();
    const look = (entity: Entity): Entity => {
      const layer: Layer | null = entity.layer;
      const layerOpacity = layer === null || layer.animation === null ? 1 : layerOpacityAt(layer, clips, clip.id, t);
      if (vertexOnly) {
        if (!hasTracksIn(entity.animation, clip.id, AnimationProperty.Vertex)) return entity;
      } else if (!hasTracksIn(entity.animation, clip.id)) {
        // Nothing of the shape moves: only its layer may fade it, and that is not a copy of it.
        if (layerOpacity !== 1) opacity.set(entity, layerOpacity);
        return entity;
      }
      const copy = drawing.detach(entity);
      if (vertexOnly) {
        // The vertex keys alone: the animation the evaluation reads is cut down to them, on the copy.
        const only = new EntityAnimation();
        only.tracks = entity.animation!.tracks.filter((track) => track.property === AnimationProperty.Vertex);
        copy.animation = only;
      }
      try {
        const result = animateEntity(copy, clips, clip.id, t);
        const own = vertexOnly ? null : result.opacity;
        const total = (own ?? 1) * (vertexOnly ? 1 : layerOpacity);
        if (total !== 1) opacity.set(copy, total);
        return copy;
      } catch {
        // A shape that cannot be transformed stays as drawn.
        return entity;
      }
    };
    return {
      ...base,
      opacityOf: (entity) => opacity.get(entity),
      async *entities(block, signal, window) {
        for await (const entity of base.entities(block, signal, window)) yield look(entity);
      },
    };
  };

  return {
    name: clip.name,
    durationS: clip.duration,
    loops: clip.loops,
    sourceAt: (t) => frame(t, false),
    vertexSourceAt: (t) => frame(t, true),
    svgTracks: (zone) => svgTracksOf(drawing.document, base, clip, zone),
  };
}

// ------------------------------------------------------------------------------------------------ the tracks for an SVG

const EASINGS: Readonly<Record<number, SvgEasing>> = {
  [AnimationEasing.Linear]: 'linear',
  [AnimationEasing.EaseIn]: 'easeIn',
  [AnimationEasing.EaseOut]: 'easeOut',
  [AnimationEasing.EaseInOut]: 'easeInOut',
  [AnimationEasing.Step]: 'step',
};
const easingOf = (easing: number): SvgEasing => EASINGS[easing] ?? 'linear';

/** The page's mapping of a zone: model units to the SVG's millimetres, with the y axis turned down (the SVG sink writes `height - y`). */
export function svgMappingOf(zone: ZoneSheet): {
  point(x: number, y: number): [number, number];
  vector(dx: number, dy: number): [number, number];
  angleDeg(radians: number): number;
} {
  const geometry = zoneGeometry({ ...zone, square: true });
  if (geometry === null) throw new Error('The zone has no size.');
  const [a, b, c, d, e, f] = geometry.matrix;
  const height = geometry.heightMm;
  return {
    point: (x, y) => [a * x + c * y + e, height - (b * x + d * y + f)],
    vector: (dx, dy) => [a * dx + c * dy, -(b * dx + d * dy)],
    // Turning the picture's y axis down makes a counter-clockwise turn clockwise.
    angleDeg: (radians) => (-radians * 180) / Math.PI,
  };
}

const hex2 = (n: number): string => Math.min(255, Math.max(0, Math.round(n))).toString(16).padStart(2, '0');

function keysOf<T>(track: AnimationTrack, value: (values: readonly number[]) => T): SvgKey<T>[] {
  return track.keys.map((key) => ({ t: key.time, value: value(key.values), easing: easingOf(key.easing) }));
}

/** The channels of one animation's tracks in the clip. Vertex tracks are not channels: see {@link vertexOf}. */
function channelsOf(tracks: readonly AnimationTrack[], map: ReturnType<typeof svgMappingOf>): SvgChannel[] {
  const channels: SvgChannel[] = [];
  // The order the evaluation applies them in: scale, then rotation, then move; colour and opacity are not geometry.
  const order = [AnimationProperty.Scale, AnimationProperty.Rotate, AnimationProperty.Move, AnimationProperty.Colour, AnimationProperty.Opacity];
  for (const property of order) {
    for (const track of tracks) {
      if (track.property !== property || track.keys.length === 0) continue;
      const base = map.point(track.baseX, track.baseY);
      if (property === AnimationProperty.Scale) channels.push({ kind: 'scale', base, keys: keysOf(track, (v) => Math.max(Math.abs(v[0] ?? 1), 1e-9)) });
      else if (property === AnimationProperty.Rotate) channels.push({ kind: 'rotate', base, keys: keysOf(track, (v) => map.angleDeg(v[0] ?? 0)) });
      else if (property === AnimationProperty.Move) channels.push({ kind: 'move', keys: keysOf(track, (v) => map.vector(v[0] ?? 0, v[1] ?? 0)) });
      else if (property === AnimationProperty.Colour) channels.push({ kind: 'colour', keys: keysOf(track, (v) => `#${hex2(v[0] ?? 0)}${hex2(v[1] ?? 0)}${hex2(v[2] ?? 0)}`) });
      else channels.push({ kind: 'opacity', keys: keysOf(track, (v) => Math.min(1, Math.max(0, v[0] ?? 1))) });
    }
  }
  return channels;
}

/** Whether every vertex track of a shape has the same key times and easings, and which. */
export function vertexOf(tracks: readonly AnimationTrack[]): SvgVertexTrack | null {
  const vertex = tracks.filter((track) => track.property === AnimationProperty.Vertex && track.keys.length > 0);
  if (vertex.length === 0) return null;
  const first = vertex[0];
  const same = vertex.every(
    (track) => track.keys.length === first.keys.length && track.keys.every((key, i) => key.time === first.keys[i].time && key.easing === first.keys[i].easing),
  );
  if (!same) return { sharedTimes: null, easings: [] };
  return { sharedTimes: first.keys.map((key) => key.time), easings: first.keys.map((key) => easingOf(key.easing)) };
}

async function svgTracksOf(document: CadDocument, base: PlotSource, clip: AnimationClip, zone: ZoneSheet): Promise<SvgClipTracks> {
  const map = svgMappingOf(zone);
  const entities: SvgEntityTrack[] = [];
  const model = document.blockRecords.get(blockModelSpaceName);
  if (model !== null && model !== undefined) {
    for await (const entity of base.entities(model)) {
      const animation = entity.animation;
      if (animation === null) continue;
      const tracks = animation.tracks.filter((track) => track.clip === clip.id);
      if (tracks.length === 0) continue;
      const channels = channelsOf(tracks, map);
      const vertex = vertexOf(tracks);
      if (channels.length > 0 || vertex !== null) entities.push({ handle: entity.handle.toString(16).toUpperCase(), channels, vertex });
    }
  }
  const layers: SvgLayerTrack[] = [];
  for (const layer of document.layers.entries()) {
    const track = layer.animation?.tracks.find((t) => t.clip === clip.id && t.property === AnimationProperty.Opacity && t.keys.length > 0);
    if (track !== undefined) layers.push({ layer: layer.name, opacity: keysOf(track, (v) => Math.min(1, Math.max(0, v[0] ?? 1))) });
  }
  return { entities, layers };
}

/** The value of a clip's key track at `t`, with the clip's own wrap: what the SVG's values must equal at a sampled time (for the specs). */
export const trackAt = (clip: AnimationClip, track: AnimationTrack, t: number): number[] | null => trackValueAt(track, clipTime(clip, t));
