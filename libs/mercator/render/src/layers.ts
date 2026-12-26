import { Color, LAYER_APP, LayerFlags, readKeyValues, stripOfDrawing, writeKeyValues, type Layer } from '@mintplayer/mercator-cad';
import type { DrawContext, Rgb } from './draw';

/**
 * A layer's state (styles PRD D14, D43): Edit shows, snaps and edits; Snap shows and snaps; Frozen shows; Hidden shows
 * nothing. What each allows is the filters in `@mintplayer/mercator-snap`'s `layerFilter`.
 */
export type LayerStateMode = 'edit' | 'snap' | 'frozen' | 'hidden';

/**
 * The layer state the GPU applies (PRD §5.21): each layer's colour and its mode, in a texture the vector shaders and the
 * raster shader read by a primitive's (or a pixel's) layer index. Only Hidden is not drawn. A change is one upload.
 */
export interface LayerState {
  name: string;
  /** Its colour as drawn: ACI 7 follows the background. */
  rgb: Rgb;
  mode: LayerStateMode;
  /** What it is for on a circuit board (a `PcbLayerRole`), and which copper layer it is from the top, -1 the bottom (docs/mercator_command_ui_PRD.md D33). */
  pcb?: { readonly role: number; readonly copper: number };
  /** The drawing's own current layer, which its header names. */
  current?: true;
  /** Its points lie under everything else, the pictures too: those of a strip through a point cloud, to draw over (docs/mercator_3d_views_PRD.md D45). */
  under?: true;
}

/** A layer-state texel's alpha: what is on the layer is drawn. */
export const LAYER_SHOWN = 255;
/** The same, of a layer whose points lie under everything else ({@link LayerState.under}). */
export const LAYER_UNDER = 224;
/** The layer is hidden: what is on it is not drawn, and neither is a block's whole content when it is its INSERT's layer. */
export const LAYER_HIDDEN = 0;

/** The `LAYER_APP` key that makes a Locked layer Frozen rather than Snap (D43). */
const NO_SNAP = 'noSnap';

/** The mode a layer's flags store (D43): Off or Frozen is Hidden, Locked with `noSnap` is Frozen, Locked is Snap. */
export function layerModeOf(layer: Layer): LayerStateMode {
  if (!layer.isOn || (layer.layerFlags & LayerFlags.Frozen) !== 0) return 'hidden';
  if ((layer.layerFlags & LayerFlags.Locked) === 0) return 'edit';
  return readKeyValues(layer, LAYER_APP).get(NO_SNAP) === true ? 'frozen' : 'snap';
}

/** Stores a mode in a layer's flags as D43 maps it, leaving its other flags alone. */
export function applyLayerMode(layer: Layer, mode: LayerStateMode): void {
  const kept = layer.layerFlags & ~(LayerFlags.Frozen | LayerFlags.Locked);
  const flags = mode === 'hidden' ? LayerFlags.Frozen : mode === 'edit' ? 0 : LayerFlags.Locked;
  layer.isOn = true;
  layer.layerFlags = kept | flags;
  const values = readKeyValues(layer, LAYER_APP);
  if (mode === 'frozen') values.set(NO_SNAP, true);
  else values.delete(NO_SNAP);
  writeKeyValues(layer, LAYER_APP, values);
}

/** Whether new shapes may go on a layer (D43): Edit layers only. A layer the state does not know (none) accepts them. */
export function layerAcceptsShapes(state: LayerState | undefined): boolean {
  return state === undefined || state.mode === 'edit';
}

/** Layers per row of the texture. A primitive's layer index has 15 bits, so the texture has at most 128 rows. */
export const LAYER_TEXTURE_WIDTH = 256;

/** The largest layer index a primitive can carry; the next one is "no layer". */
export const MAX_LAYER_INDEX = 0x7ffe;
/** A primitive with no layer (none resolved, or past {@link MAX_LAYER_INDEX}): always shown, in its own colour. */
export const NO_LAYER = 0x7fff;

/** The drawing's layers as it has them, in the draw context's order (the indexes primitives carry). */
export function layerStatesOf(context: DrawContext): LayerState[] {
  const current = context.document.layers.get(context.document.header.currentLayerName) ?? context.document.layer('0');
  const strip = stripOfDrawing(context.document)?.layers.points;
  return context.layers.map((layer) => ({
    name: layer.name,
    // A layer's own colour is never ByLayer or ByBlock; were it so, it reads as ACI 7.
    rgb: context.rgbOf(layer.color) ?? context.rgbOf(Color.fromIndex(7))!,
    mode: layerModeOf(layer),
    ...(layer.pcb === null || layer.pcb === undefined ? {} : { pcb: { role: layer.pcb.role, copper: layer.pcb.copper } }),
    ...(layer === current ? { current: true as const } : {}),
    ...(layer.name === strip ? { under: true as const } : {}),
  }));
}

/** The texture's RGBA pixels: a row per 256 layers, each texel the layer's colour and its state in alpha. */
export function layerStatePixels(states: readonly LayerState[]): Uint8Array {
  const rows = Math.max(1, Math.ceil(states.length / LAYER_TEXTURE_WIDTH));
  const pixels = new Uint8Array(rows * LAYER_TEXTURE_WIDTH * 4);
  states.forEach((state, i) => {
    pixels.set([state.rgb[0], state.rgb[1], state.rgb[2], state.mode === 'hidden' ? LAYER_HIDDEN : state.under ? LAYER_UNDER : LAYER_SHOWN], i * 4);
  });
  return pixels;
}

/** A layer index as a primitive carries it: 15 bits, {@link NO_LAYER} for none. */
export function layerIndexBits(index: number): number {
  return index < 0 || index > MAX_LAYER_INDEX ? NO_LAYER : index;
}
