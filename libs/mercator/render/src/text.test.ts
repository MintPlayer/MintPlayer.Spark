import { describe, expect, it } from 'vitest';
import type { GlyphShape, LineTextInput, RichTextInput, TextStyleInfo } from '@mintplayer/mercator-text';
import { FixedTextEngine, SourceFont, flattenShape, plainContent } from './text';

const style: TextStyleInfo = { font: { name: '' }, width: 1, oblique: 0, backward: false, upsideDown: false };
const font = new SourceFont({ glyph: () => ({ index: 0, advance: 0.5 }) });
const engine = new FixedTextEngine(font);

const line = (change: Partial<LineTextInput> = {}): LineTextInput => ({
  value: 'AB', height: 2, width: 1, oblique: 0, horizontal: 'left', vertical: 'baseline', style, ...change,
});
const rich = (change: Partial<RichTextInput> = {}): RichTextInput => ({
  value: 'AB', height: 2, boxWidth: 0, attachment: 1, lineSpacing: 1, exactSpacing: false, style, ...change,
});

describe('FixedTextEngine.line', () => {
  it('lays characters along the baseline by their advances and heights', () => {
    const layout = engine.line(line());
    expect(layout.glyphs.map((g) => [g.char, g.x, g.y, g.advance])).toEqual([['A', 0, 0, 1], ['B', 1, 0, 1]]);
    expect(layout.width).toBe(2);
    expect(layout.box).toEqual([0, 0, 2, 2]);
  });

  it('shifts the line by its alignment', () => {
    expect(engine.line(line({ horizontal: 'center' })).glyphs.map((g) => g.x)).toEqual([-1, 0]);
    expect(engine.line(line({ horizontal: 'right' })).glyphs.map((g) => g.x)).toEqual([-2, -1]);
    expect(engine.line(line({ horizontal: 'middle' })).glyphs.map((g) => g.y)).toEqual([-1, -1]);
    expect(engine.line(line({ vertical: 'top' })).glyphs.map((g) => g.y)).toEqual([-2, -2]);
  });

  it('fits between two points: aligned by the height, fit by the width factor', () => {
    const aligned = engine.line(line({ horizontal: 'aligned', length: 4 })).glyphs;
    expect(aligned.map((g) => g.height)).toEqual([4, 4]);
    const fit = engine.line(line({ horizontal: 'fit', length: 4 })).glyphs;
    expect(fit.map((g) => [g.height, g.width])).toEqual([[2, 2], [2, 2]]);
  });

  it('mirrors a backward text: the pen runs left with a negative advance', () => {
    const layout = engine.line(line({ style: { ...style, backward: true, upsideDown: true } }));
    expect(layout.glyphs.map((g) => [g.x, g.advance, g.backward, g.upsideDown])).toEqual([[0, -1, true, true], [-1, -1, true, true]]);
    expect(layout.box).toEqual([-2, 0, 0, 2]);
  });

  it('carries the lean of the entity and the font', () => {
    expect(engine.line(line({ oblique: 0.2 })).glyphs[0].oblique).toBeCloseTo(0.2, 12);
  });
});

describe('FixedTextEngine.rich', () => {
  it('wraps words at the box width and steps lines by 5/3 of the height', () => {
    const layout = engine.rich(rich({ value: 'AAA BBB', boxWidth: 4 }));
    expect(layout.lines).toBe(2);
    const firstBaseline = layout.glyphs[0].y;
    const secondBaseline = layout.glyphs[layout.glyphs.length - 1].y;
    expect(firstBaseline - secondBaseline).toBeCloseTo(2 * (5 / 3), 12);
  });

  it('puts the first baseline one height under the top, and moves the block for a bottom attachment', () => {
    expect(engine.rich(rich()).glyphs[0].y).toBe(-2);
    expect(engine.rich(rich({ attachment: 7 })).glyphs[0].y).toBe(0);
    expect(engine.rich(rich({ attachment: 2 })).glyphs.map((g) => g.x)).toEqual([-1, 0]);
  });

  it('has no box for an empty text', () => {
    expect(engine.rich(rich({ value: '' })).box).toEqual([0, 0, 0, 0]);
  });
});

describe('plainContent', () => {
  it('writes a multiline text as its lines and a single line with its signs', () => {
    expect(plainContent('{\\fArial|b1;Hello}\\PWorld', true)).toBe('Hello\nWorld');
    expect(plainContent('%%c10 %%d', false)).toBe('Ø10 °');
  });
});

describe('flattenShape', () => {
  it('keeps strokes open and closes contours, cutting curves into chords', () => {
    const stroke: GlyphShape = { kind: 'stroke', commands: [['M', 0, 0], ['L', 1, 0], ['Q', 1.5, 0, 1.5, 0.5]] };
    const [open] = flattenShape(stroke, 4);
    expect(open[0]).toEqual([0, 0]);
    expect(open).toHaveLength(2 + 4);
    expect(open[open.length - 1]).toEqual([1.5, 0.5]);
    const outline: GlyphShape = { kind: 'outline', commands: [['M', 0, 0], ['L', 1, 0], ['L', 1, 1], ['Z']] };
    const [closed] = flattenShape(outline);
    expect(closed[closed.length - 1]).toEqual(closed[0]);
  });

  it('joins consecutive strokes at their shared end points', () => {
    const [path] = flattenShape({ kind: 'stroke', commands: [['M', 0, 0], ['C', 0, 1, 1, 1, 1, 0]] }, 5);
    expect(path[0]).toEqual([0, 0]);
    expect(path[path.length - 1][0]).toBeCloseTo(1, 12);
    expect(path[path.length - 1][1]).toBeCloseTo(0, 12);
  });
});
