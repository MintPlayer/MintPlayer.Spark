import { Color } from '@mintplayer/mercator-cad';
import type { DrawContext, Rgb } from './draw';

/**
 * The layer state the GPU applies (PRD §5.21): each layer's colour and whether it is shown, off or frozen, in a texture
 * the vector shaders and the raster shader read by a primitive's (or a pixel's) layer index. A toggle is one upload.
 */
export interface LayerState {
  name: string;
  /** Its colour as drawn: ACI 7 follows the background. */
  rgb: Rgb;
  on: boolean;
  frozen: boolean;
  /** Shown and toggled; it means something once editing does (Stage 2). */
  locked: boolean;
}

/** A layer-state texel's alpha: what is on the layer is drawn. */
export const LAYER_SHOWN = 255;
/** The layer is off: what is on it is hidden. */
export const LAYER_OFF = 128;
/** The layer is frozen: what is on it is hidden, and so is a block's whole content when it is its INSERT's layer. */
export const LAYER_FROZEN = 0;

/** Layers per row of the texture. A primitive's layer index has 15 bits, so the texture has at most 128 rows. */
export const LAYER_TEXTURE_WIDTH = 256;

/** The largest layer index a primitive can carry; the next one is "no layer". */
export const MAX_LAYER_INDEX = 0x7ffe;
/** A primitive with no layer (none resolved, or past {@link MAX_LAYER_INDEX}): always shown, in its own colour. */
export const NO_LAYER = 0x7fff;

/** The drawing's layers as it has them, in the draw context's order (the indexes primitives carry). */
export function layerStatesOf(context: DrawContext): LayerState[] {
  return context.layers.map((layer) => ({
    name: layer.name,
    // A layer's own colour is never ByLayer or ByBlock; were it so, it reads as ACI 7.
    rgb: context.rgbOf(layer.color) ?? context.rgbOf(Color.fromIndex(7))!,
    on: layer.isOn,
    frozen: context.frozen(layer),
    locked: context.locked(layer),
  }));
}

/** The texture's RGBA pixels: a row per 256 layers, each texel the layer's colour and its state in alpha. */
export function layerStatePixels(states: readonly LayerState[]): Uint8Array {
  const rows = Math.max(1, Math.ceil(states.length / LAYER_TEXTURE_WIDTH));
  const pixels = new Uint8Array(rows * LAYER_TEXTURE_WIDTH * 4);
  states.forEach((state, i) => {
    pixels.set([state.rgb[0], state.rgb[1], state.rgb[2], state.frozen ? LAYER_FROZEN : state.on ? LAYER_SHOWN : LAYER_OFF], i * 4);
  });
  return pixels;
}

/** A layer index as a primitive carries it: 15 bits, {@link NO_LAYER} for none. */
export function layerIndexBits(index: number): number {
  return index < 0 || index > MAX_LAYER_INDEX ? NO_LAYER : index;
}
