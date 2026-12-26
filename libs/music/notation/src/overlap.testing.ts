// VexFlow draws every music symbol with fillText, so wrapping that call gives each glyph's ink box. Stems, beams, ties, slurs,
// ledger and staff lines are paths: they are not covered.

export interface Ink {
  readonly code: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

interface Measured {
  readonly actualBoundingBoxLeft: number;
  readonly actualBoundingBoxRight: number;
  readonly actualBoundingBoxAscent: number;
  readonly actualBoundingBoxDescent: number;
}

interface TextContext {
  font: string;
  fillText(text: string, x: number, y: number): void;
  measureText(text: string): Measured;
}

/** Records what is written on a context from now on. */
export function recordGlyphs(context: TextContext, into: Ink[]): void {
  const fillText = context.fillText.bind(context);
  context.fillText = (text: string, x: number, y: number) => {
    // Small text is measured in whole pixels (a note head: 11 wide instead of 8.9), so measure it ten times as large.
    const font = context.font;
    context.font = font.replace(/([\d.]+)(px|pt)/, (_, size: string, unit: string) => `${Number(size) * 10}${unit}`);
    const big = context.measureText(text);
    context.font = font;
    if (text.trim() !== '') {
      into.push({
        code: [...text].map((c) => c.codePointAt(0)!.toString(16)).join(' '),
        x: x - big.actualBoundingBoxLeft / 10,
        y: y - big.actualBoundingBoxAscent / 10,
        w: (big.actualBoundingBoxLeft + big.actualBoundingBoxRight) / 10,
        h: (big.actualBoundingBoxAscent + big.actualBoundingBoxDescent) / 10,
      });
    }
    fillText(text, x, y);
  };
}

const isFlag = (code: string) => /^e24[0-9a-f]$/.test(code);
const isHead = (code: string) => /^e0[a-f]/.test(code);

export interface Overlap {
  readonly a: Ink;
  readonly b: Ink;
  readonly dx: number;
  readonly dy: number;
}

/**
 * Pairs of glyph boxes that intersect by more than `tolerance` in both directions. A flag against a head is left out: its box
 * reaches back over its own note head although its ink does not.
 */
export function overlaps(glyphs: readonly Ink[], tolerance = 2): readonly Overlap[] {
  const sorted = [...glyphs].sort((a, b) => a.x - b.x);
  const found: Overlap[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i];
    for (let j = i + 1; j < sorted.length && sorted[j].x < a.x + a.w - tolerance; j++) {
      const b = sorted[j];
      const dx = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const dy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (dx <= tolerance || dy <= tolerance) continue;
      // Two voices on one pitch share a head: the same glyph in the same place is no collision.
      if (a.code === b.code && Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5) continue;
      if ((isFlag(a.code) && isHead(b.code)) || (isFlag(b.code) && isHead(a.code))) continue;
      found.push({ a, b, dx: Math.round(dx * 10) / 10, dy: Math.round(dy * 10) / 10 });
    }
  }
  return found;
}
