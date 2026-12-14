import type { Font, GlyphShape } from '@mintplayer/mercator-text';
import { describe, expect, it } from 'vitest';
import { ATLAS_SIZE, CELL, CELL_ORIGIN, CELLS_PER_ROW, GlyphAtlas, PAGE_CELLS, relayoutOnFonts, traceShape, type GlyphRasteriser, type PathTarget } from './glyph-atlas';

function font(id: string, shape: GlyphShape | null = null): Font {
  return { id, kind: shape?.kind ?? 'outline', name: id, oblique: 0, lineSpacing: 5 / 3, has: () => true, advance: () => 0.5, shape: () => shape };
}

/** A rasteriser that draws a solid block in the cell's middle and counts what it was asked. */
function blocks(): GlyphRasteriser & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    capPx: 32,
    advance: () => 0.6,
    rasterise(f: Font, char: string): Uint8Array {
      asked.push(`${f.id}:${char}`);
      const rgba = new Uint8Array(CELL * CELL * 4);
      for (let y = 24; y < 40; y++) for (let x = 24; x < 40; x++) rgba[(y * CELL + x) * 4 + 3] = 255;
      return rgba;
    },
  };
}

describe('GlyphAtlas', () => {
  it('gives each (font, character) its own cell, once', () => {
    const rasteriser = blocks();
    const atlas = new GlyphAtlas({ rasteriser });
    const a = font('a');
    const b = font('b');
    const first = atlas.cell(a, 'x');
    expect(atlas.cell(a, 'x')).toBe(first);
    expect(atlas.cell(b, 'x')).not.toBe(first);
    expect(atlas.cell(a, 'y')).not.toBe(first);
    // The question mark of the fallback, then the three above.
    expect(rasteriser.asked).toEqual(['atlas:default:?', 'a:x', 'b:x', 'a:y']);
  });

  it('keys on the font\'s id: a stand-in at another cap height has its own cells', () => {
    const atlas = new GlyphAtlas({ rasteriser: blocks() });
    expect(atlas.cell(font('newstroke'), 'A')).not.toBe(atlas.cell(font('newstroke@0.7'), 'A'));
  });

  it('paints the signed distance into the cell\'s place, and moves the versions', () => {
    const atlas = new GlyphAtlas({ rasteriser: blocks() });
    const before = atlas.version;
    const pageBefore = atlas.pageVersions[0];
    const index = atlas.cell(font('a'), 'x');
    expect(atlas.version).toBeGreaterThan(before);
    expect(atlas.pageVersions[0]).toBeGreaterThan(pageBefore);
    const cx = (index % CELLS_PER_ROW) * CELL;
    const cy = Math.floor(index / CELLS_PER_ROW) * CELL;
    // Inside the block: above the edge's 128; far outside it: 0.
    expect(atlas.pixels[(cy + 32) * ATLAS_SIZE + cx + 32]).toBeGreaterThan(128);
    expect(atlas.pixels[(cy + 2) * ATLAS_SIZE + cx + 2]).toBe(0);
  });

  it('grows by pages beyond 256 cells, a cell\'s index counting across them', () => {
    const atlas = new GlyphAtlas({ rasteriser: blocks() });
    const f = font('many');
    let last = 0;
    for (let i = 0; i < PAGE_CELLS + 10; i++) last = atlas.cell(f, String.fromCharCode(0x4e00 + i));
    expect(atlas.pageCount).toBe(2);
    expect(last).toBeGreaterThanOrEqual(PAGE_CELLS);
    expect(atlas.pages[1]).toHaveLength(ATLAS_SIZE * ATLAS_SIZE);
    expect(atlas.bytes).toBe(2 * ATLAS_SIZE * ATLAS_SIZE);
    // Page 1 holds the cell, page 0 was not touched by it.
    const local = last % PAGE_CELLS;
    const cx = (local % CELLS_PER_ROW) * CELL;
    const cy = Math.floor(local / CELLS_PER_ROW) * CELL;
    expect(atlas.pages[1][(cy + 32) * ATLAS_SIZE + cx + 32]).toBeGreaterThan(128);
    expect(atlas.pageVersions[1]).toBeGreaterThan(1);
  });

  it('answers the question mark when it is full, rather than growing without end', () => {
    const atlas = new GlyphAtlas({ rasteriser: blocks(), maxPages: 1 });
    const f = font('many');
    const cells = new Set<number>();
    for (let i = 0; i < PAGE_CELLS + 5; i++) cells.add(atlas.cell(f, String.fromCharCode(0x4e00 + i)));
    expect(atlas.pageCount).toBe(1);
    expect(Math.max(...cells)).toBeLessThan(PAGE_CELLS);
  });

  it('keeps today\'s legacy glyph(char): the default font\'s cell and advance', () => {
    const atlas = new GlyphAtlas({ rasteriser: blocks() });
    const info = atlas.glyph('A');
    expect(info.advance).toBe(0.6);
    expect(info.index).toBe(atlas.cell(atlas.defaultFont, 'A'));
  });
});

describe('traceShape', () => {
  it('maps text heights to cell pixels, the baseline above the cell\'s bottom, y up', () => {
    const calls: string[] = [];
    const target: PathTarget = {
      beginPath: () => calls.push('begin'),
      moveTo: (x, y) => calls.push(`M ${x} ${y}`),
      lineTo: (x, y) => calls.push(`L ${x} ${y}`),
      quadraticCurveTo: (a, b, x, y) => calls.push(`Q ${a} ${b} ${x} ${y}`),
      bezierCurveTo: (a, b, c, d, x, y) => calls.push(`C ${a} ${b} ${c} ${d} ${x} ${y}`),
      closePath: () => calls.push('Z'),
    };
    traceShape(target, { kind: 'outline', commands: [['M', 0, 0], ['L', 1, 1], ['Q', 1, 0, 0, 0], ['Z']] }, 40);
    const baseline = CELL - CELL_ORIGIN[1];
    expect(calls).toEqual(['begin', `M ${CELL_ORIGIN[0]} ${baseline}`, `L ${CELL_ORIGIN[0] + 40} ${baseline - 40}`, `Q ${CELL_ORIGIN[0] + 40} ${baseline} ${CELL_ORIGIN[0]} ${baseline}`, 'Z']);
  });
});

describe('relayoutOnFonts', () => {
  it('calls once for the changes of one tick, and stops when unsubscribed', async () => {
    let listener = (): void => undefined;
    const fonts = { onChange: (l: () => void) => { listener = l; return () => { listener = () => undefined; }; } };
    let calls = 0;
    const stop = relayoutOnFonts(fonts, () => calls++);
    listener();
    listener();
    listener();
    await Promise.resolve();
    expect(calls).toBe(1);
    listener();
    await Promise.resolve();
    expect(calls).toBe(2);
    stop();
    listener();
    await Promise.resolve();
    expect(calls).toBe(2);
  });
});
