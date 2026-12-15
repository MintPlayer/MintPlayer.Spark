import { describe, expect, it } from 'vitest';
import { PRIMITIVE_BYTES, type LayerState, type Tile } from '@mintplayer/mercator-render';
import { lightLayers, lightTile } from './light-tiles';

/** A tile with a few primitives whose colours are given; the other arrays are empty. */
function tileOf(colours: readonly (readonly [number, number, number])[]): Tile {
  const bytes = new Uint8Array(colours.length * PRIMITIVE_BYTES);
  colours.forEach(([r, g, b], i) => bytes.set([r, g, b, 7, 1, 2, 3, 4], i * PRIMITIVE_BYTES));
  return {
    key: '0,0',
    ox: 0,
    oy: 0,
    bounds: [0, 0, 1, 1],
    segments: new Float32Array(0),
    segmentBytes: bytes,
    arcs: new Float32Array(0),
    arcBytes: new Uint8Array(0),
    points: new Float32Array(0),
    pointBytes: new Uint8Array(0),
    glyphs: new Float32Array(0),
    glyphBytes: new Uint8Array(0),
    hatchVertices: new Float32Array(0),
    hatchBytes: new Uint8Array(0),
    hatchSpacing: new Float32Array(0),
    hatchIndices: new Uint32Array(0),
    maxTextHeight: 0,
    arcClasses: [],
  };
}

describe('a tile for white paper', () => {
  it('makes white black and leaves every other colour and byte as it was', () => {
    const tile = tileOf([[255, 255, 255], [255, 0, 0], [0, 0, 0], [255, 255, 254]]);
    const light = lightTile(tile);
    expect([...light.segmentBytes.slice(0, 8)]).toEqual([0, 0, 0, 7, 1, 2, 3, 4]);
    expect([...light.segmentBytes.slice(8, 16)]).toEqual([255, 0, 0, 7, 1, 2, 3, 4]);
    expect([...light.segmentBytes.slice(16, 24)]).toEqual([0, 0, 0, 7, 1, 2, 3, 4]);
    expect([...light.segmentBytes.slice(24, 32)]).toEqual([255, 255, 254, 7, 1, 2, 3, 4]);
  });

  it('does not touch the tile it copies, which the dark screen still draws', () => {
    const tile = tileOf([[255, 255, 255]]);
    lightTile(tile);
    expect([...tile.segmentBytes.slice(0, 3)]).toEqual([255, 255, 255]);
  });

  it('is the same tile when nothing in it is white', () => {
    const tile = tileOf([[10, 20, 30]]);
    expect(lightTile(tile)).toBe(tile);
  });

  it('shares what it does not change', () => {
    const tile = tileOf([[255, 255, 255]]);
    const light = lightTile(tile);
    expect(light.segments).toBe(tile.segments);
    expect(light.bounds).toBe(tile.bounds);
  });
});

describe('the layers for white paper', () => {
  it('makes a white layer black, and keeps the others and the modes', () => {
    const states: LayerState[] = [
      { name: 'a', rgb: [255, 255, 255], mode: 'edit' },
      { name: 'b', rgb: [255, 0, 0], mode: 'snap' },
      { name: 'c', rgb: [255, 255, 255], mode: 'hidden' },
    ];
    const light = lightLayers(states);
    expect(light.map((s) => s.rgb)).toEqual([[0, 0, 0], [255, 0, 0], [0, 0, 0]]);
    expect(light.map((s) => s.mode)).toEqual(['edit', 'snap', 'hidden']);
    expect(states[0].rgb).toEqual([255, 255, 255]);
  });
});
