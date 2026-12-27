// VexFlow draws every music symbol with fillText, so wrapping one context method yields each glyph's ink box.
// Stems, beams, ties, slurs, ledger and staff lines are paths: they are not covered.
import { Element, type RenderContext } from 'vexflow/bravura';

export interface Glyph { code: string; x: number; y: number; w: number; h: number; owner: string }

export function record(context: RenderContext, into: Glyph[], dx = 0, dy = 0) {
  const measure = Element.getTextMeasurementCanvas()!.getContext('2d') as CanvasRenderingContext2D;
  const groups: string[] = [];
  const fillText = context.fillText.bind(context);
  const openGroup = context.openGroup.bind(context);
  const closeGroup = context.closeGroup.bind(context);
  context.openGroup = (cls?: string, id?: string) => {
    groups.push(id ?? cls ?? '');
    return openGroup(cls, id);
  };
  context.closeGroup = () => {
    groups.pop();
    closeGroup();
  };
  context.fillText = (text: string, x: number, y: number) => {
    // Chrome rounds the box of small text out to whole pixels (a 30 px note head: 11 wide instead of 8.9), so measure it ten times as large.
    measure.font = context.getFont().replace(/([\d.]+)(px|pt)/, (_, size: string, unit: string) => `${Number(size) * 10}${unit}`);
    const big = measure.measureText(text);
    const m = {
      actualBoundingBoxLeft: big.actualBoundingBoxLeft / 10,
      actualBoundingBoxRight: big.actualBoundingBoxRight / 10,
      actualBoundingBoxAscent: big.actualBoundingBoxAscent / 10,
      actualBoundingBoxDescent: big.actualBoundingBoxDescent / 10,
    };
    if (text.trim()) {
      into.push({
        code: [...text].map((c) => c.codePointAt(0)!.toString(16)).join(' '),
        x: x - m.actualBoundingBoxLeft + dx,
        y: y - m.actualBoundingBoxAscent + dy,
        w: m.actualBoundingBoxLeft + m.actualBoundingBoxRight,
        h: m.actualBoundingBoxAscent + m.actualBoundingBoxDescent,
        owner: [...groups].reverse().find((g) => /^n\d/.test(g)) ?? groups.at(-1) ?? '',
      });
    }
    return fillText(text, x, y);
  };
}

const isFlag = (code: string) => /^e24[0-9a-f]$/.test(code);
const isHead = (code: string) => /^e0[a-f]/.test(code);
/**
 * A flag's box reaches back over its own note head although the ink does not. Counted, but told apart.
 */
export const ownFlag = ({ a, b }: Overlap) =>
  a.owner === b.owner && ((isFlag(a.code) && isHead(b.code)) || (isFlag(b.code) && isHead(a.code)));

export interface Overlap { a: Glyph; b: Glyph; dx: number; dy: number }

/** Pairs of glyph boxes that intersect by more than `tolerance` units in both directions. */
export function overlaps(glyphs: Glyph[], tolerance = 2): Overlap[] {
  const sorted = [...glyphs].sort((a, b) => a.x - b.x);
  const found: Overlap[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i];
    for (let j = i + 1; j < sorted.length && sorted[j].x < a.x + a.w - tolerance; j++) {
      const b = sorted[j];
      const dx = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const dy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (dx <= tolerance || dy <= tolerance) continue;
      // Two voices on one pitch share a head: the same glyph in the same place is not a collision.
      if (a.code === b.code && Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5) continue;
      found.push({ a, b, dx: Math.round(dx * 10) / 10, dy: Math.round(dy * 10) / 10 });
    }
  }
  return found;
}
