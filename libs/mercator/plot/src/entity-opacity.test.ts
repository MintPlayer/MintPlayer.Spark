import { type Entity } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { plotPixels } from './plot-image';
import { documentSource } from './sheet';
import { invented, line } from './testing/invented';

// An animation frame fades a shape through the source's `opacityOf` (D14): the PNG and pixel plots stroke it at that alpha, and the
// shapes next to it keep theirs.

/** A 2D context that notes the alpha every stroke was made at. */
class Recorder {
  alphas: number[] = [];
  globalAlpha = 1;
  fillStyle: unknown = '';
  strokeStyle: unknown = '';
  lineWidth = 1;
  lineCap = 'butt';
  lineJoin = 'miter';
  lineDashOffset = 0;
  constructor(readonly width: number, readonly height: number) {}
  stroke(): void {
    this.alphas.push(this.globalAlpha);
  }
  getImageData(_x: number, _y: number, w: number, h: number): { data: Uint8ClampedArray } {
    return { data: new Uint8ClampedArray(w * h * 4) };
  }
  setTransform(): void {}
  fillRect(): void {}
  save(): void {}
  restore(): void {}
  beginPath(): void {}
  moveTo(): void {}
  lineTo(): void {}
  bezierCurveTo(): void {}
  arc(): void {}
  closePath(): void {}
  fill(): void {}
  clip(): void {}
  transform(): void {}
  drawImage(): void {}
  setLineDash(): void {}
}

async function strokeAlphas(opacityOf?: (entity: Entity) => number | undefined): Promise<number[]> {
  const d = invented();
  // Three lines of one pen, side by side: without the flush they would be one merged path.
  d.add(line(2, 5, 30, 5)).handle = 0x1a;
  d.add(line(2, 15, 30, 15)).handle = 0x1b;
  d.add(line(2, 25, 30, 25)).handle = 0x1c;
  const source = { ...documentSource(d.document, { drawingScale: 1000 }), ...(opacityOf === undefined ? {} : { opacityOf }) };
  const made: Recorder[] = [];
  await plotPixels(
    source,
    { kind: 'zone', zone: { centre: { x: 16, y: 16 }, width: 32, height: 32, angle: 0 } },
    {
      sizePx: { width: 16, height: 16 },
      createCanvas: (w, h) => {
        const r = new Recorder(w, h);
        made.push(r);
        return { getContext: () => r };
      },
    },
  );
  return made.flatMap((r) => r.alphas);
}

describe('an entity at another opacity', () => {
  it('strokes every shape as drawn when the source has no opacity', async () => {
    const alphas = await strokeAlphas();
    expect(alphas.length).toBeGreaterThan(0);
    expect(alphas.every((a) => a === 1)).toBe(true);
  });

  it('strokes the shape that fades at its opacity and keeps the others, in separate paths', async () => {
    const alphas = await strokeAlphas((entity) => (Number(entity.handle) === 0x1b ? 0.25 : undefined));
    // Some shape was drawn faded, and the path is written again where the opacity changes.
    expect(alphas.some((a) => a === 0.25)).toBe(true);
    expect(alphas.some((a) => a === 1)).toBe(true);
  });

  it('fades by the opacity the callback gives, clamped to 0..1', async () => {
    const alphas = await strokeAlphas(() => 7);
    expect(alphas.every((a) => a === 1)).toBe(true);
    const half = await strokeAlphas(() => 0.5);
    expect(half.every((a) => a === 0.5)).toBe(true);
  });
});
