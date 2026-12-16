// gifenc ships no types; this is the part the GIF writer uses.
declare module 'gifenc' {
  export type Palette = number[][];

  export interface GifFrameOptions {
    palette?: Palette;
    /** Milliseconds; gifenc stores hundredths of a second. */
    delay?: number;
    /** 0 loops forever, -1 writes no loop block, n loops n more times. */
    repeat?: number;
    transparent?: boolean;
    transparentIndex?: number;
    /** 0 none, 1 keep, 2 restore to background, 3 restore to previous. */
    dispose?: number;
  }

  export interface GifEncoder {
    writeFrame(index: Uint8Array, width: number, height: number, options?: GifFrameOptions): void;
    finish(): void;
    bytes(): Uint8Array;
  }

  export function GIFEncoder(options?: { initialCapacity?: number; auto?: boolean }): GifEncoder;
  export function quantize(rgba: Uint8Array | Uint8ClampedArray, maxColors: number, options?: { format?: 'rgb565' | 'rgb444' | 'rgba4444' }): Palette;
  export function applyPalette(rgba: Uint8Array | Uint8ClampedArray, palette: Palette, format?: 'rgb565' | 'rgb444' | 'rgba4444'): Uint8Array;
}
