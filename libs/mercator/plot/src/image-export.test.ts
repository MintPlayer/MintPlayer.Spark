import { LineWeightType } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { plotPixels, plotPng, plotSvg, type PlotPngOptions } from './plot-image';
import { renderIconSample } from './icon-sample';
import { zoneGeometry, type ZoneSheet } from './sheet';
import { invented, line } from './testing/invented';
import { documentSource } from './sheet';

/** A 2D context that only remembers what it was asked: the sink's calls, the transform, the widths strokes had. */
class Recorder {
  transforms: number[][] = [];
  fills: { x: number; y: number; w: number; h: number; style: unknown }[] = [];
  strokes: number[] = [];
  fillStyle: unknown = '';
  strokeStyle: unknown = '';
  lineWidth = 1;
  lineCap = 'butt';
  lineJoin = 'miter';
  lineDashOffset = 0;
  globalAlpha = 1;
  constructor(readonly width: number, readonly height: number) {}
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void {
    this.transforms.push([a, b, c, d, e, f]);
  }
  fillRect(x: number, y: number, w: number, h: number): void {
    this.fills.push({ x, y, w, h, style: this.fillStyle });
  }
  stroke(): void {
    this.strokes.push(this.lineWidth);
  }
  getImageData(_x: number, _y: number, w: number, h: number): { data: Uint8ClampedArray } {
    return { data: new Uint8ClampedArray(w * h * 4) };
  }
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

/** Options that draw on recorders; `made` collects them in order. */
function recording(extra: Partial<PlotPngOptions> = {}): { options: PlotPngOptions; made: Recorder[] } {
  const made: Recorder[] = [];
  const options: PlotPngOptions = {
    ...extra,
    createCanvas: (w, h) => {
      const r = new Recorder(w, h);
      made.push(r);
      return { getContext: () => r };
    },
  };
  return { options, made };
}

const zoneOf = (width: number, centre = { x: 0, y: 0 }, angle = 0): ZoneSheet => ({ centre, width, height: width, angle });

/** A drawing with one 0.05 mm line, one 1 mm line, both inside a zone of 32 by 32 around (16, 16). */
function lines() {
  const d = invented();
  d.add(line(2, 10, 30, 10)).lineWeight = LineWeightType.W5;
  d.add(line(2, 20, 30, 20)).lineWeight = LineWeightType.W100;
  return documentSource(d.document, { drawingScale: 1000 });
}

describe('exact pixels', () => {
  it.each([[32], [100]])('fills exactly %i mm of page at 16, 32 and 256 px', async (mm) => {
    for (const px of [16, 32, 256]) {
      const { options, made } = recording({ sizePx: { width: px, height: px } });
      const result = await plotPixels(lines(), { kind: 'zone', zone: zoneOf(mm, { x: mm / 2, y: mm / 2 }) }, options);
      expect(result.output.width).toBe(px);
      expect(result.output.height).toBe(px);
      expect(result.output.data.length).toBe(px * px * 4);
      // The page's millimetres to pixels is the unrounded px / mm, y up from the bottom edge.
      const [a, , , d, , f] = made[0].transforms.at(-1)!;
      expect(a).toBeCloseTo(px / mm, 12);
      expect(d).toBeCloseTo(-px / mm, 12);
      expect(f).toBe(px);
    }
  });

  it('keeps the dpi path as it was: rounded pixels, the unrounded scale', async () => {
    const { options, made } = recording({ dpi: 25.4 * 0.16 });
    const result = await plotPng(lines(), { kind: 'zone', zone: zoneOf(100, { x: 50, y: 50 }) }, options);
    expect(result.output.widthPx).toBe(16);
    expect(made[0].transforms.at(-1)![0]).toBeCloseTo(0.16, 12);
  });
});

describe('background', () => {
  it('paints white paper by default and nothing when transparent', async () => {
    const zone = { kind: 'zone' as const, zone: zoneOf(32, { x: 16, y: 16 }) };
    const white = recording({ sizePx: { width: 16, height: 16 } });
    await plotPixels(lines(), zone, white.options);
    expect(white.made[0].fills).toEqual([{ x: 0, y: 0, w: 16, h: 16, style: '#ffffff' }]);
    const clear = recording({ sizePx: { width: 16, height: 16 }, background: 'transparent' });
    await plotPixels(lines(), zone, clear.options);
    expect(clear.made[0].fills).toEqual([]);
  });

  it('writes a transparent PNG as RGBA (colour type 6) and a plot as RGB (2)', async () => {
    const zone = { kind: 'zone' as const, zone: zoneOf(32, { x: 16, y: 16 }) };
    const colourType = async (extra: Partial<PlotPngOptions>): Promise<number> => {
      const { options } = recording({ sizePx: { width: 8, height: 8 }, ...extra });
      const { output } = await plotPng(lines(), zone, options);
      // The signature, then IHDR: length, type, width, height, depth, colour type.
      return output.parts[1][8 + 9];
    };
    expect(await colourType({ background: 'transparent' })).toBe(6);
    expect(await colourType({})).toBe(2);
  });

  it('leaves the white rectangle out of a transparent SVG', async () => {
    const zone = { kind: 'zone' as const, zone: zoneOf(32, { x: 16, y: 16 }) };
    expect((await plotSvg(lines(), zone)).output.join('')).toContain('<rect');
    expect((await plotSvg(lines(), zone, { background: 'transparent' })).output.join('')).not.toContain('<rect');
  });
});

describe('line floor', () => {
  const zone = { kind: 'zone' as const, zone: zoneOf(32, { x: 16, y: 16 }) };

  it('is off by default: a 0.05 mm line stays 0.05 mm', async () => {
    const { options, made } = recording({ sizePx: { width: 16, height: 16 } });
    await plotPixels(lines(), zone, options);
    expect(made[0].strokes.sort((x, y) => x - y)).toEqual([0.05, 1]);
  });

  it('lifts a thin line to the pixels asked for and leaves a thick one its share of the page', async () => {
    // 16 px for 32 mm is 0.5 px per mm: one pixel is 2 mm, so the thin line is 2 mm and the 1 mm line is lifted too.
    const small = recording({ sizePx: { width: 16, height: 16 }, minLinePx: 1 });
    await plotPixels(lines(), zone, small.options);
    expect(small.made[0].strokes.map((w) => +w.toFixed(6)).sort((x, y) => x - y)).toEqual([2, 2]);
    // At 256 px a pixel is 0.125 mm: the thin line is lifted to it, the 1 mm line keeps its weight (1 mm is 8 px).
    const big = recording({ sizePx: { width: 256, height: 256 }, minLinePx: 1 });
    await plotPixels(lines(), zone, big.options);
    expect(big.made[0].strokes.map((w) => +w.toFixed(6)).sort((x, y) => x - y)).toEqual([0.125, 1]);
  });

  it('holds for hatch lines and the sample drawing at every icon size', async () => {
    const sample = await renderIconSample({ createCanvas: recording().options.createCanvas });
    expect(sample.map((s) => s.size)).toEqual([16, 24, 32, 48, 256]);
    for (const { size, plain, floored } of sample) {
      expect(plain.width).toBe(size);
      expect(floored.data.length).toBe(size * size * 4);
    }
  });

  it('puts a floor under every stroke of the sample, hatch lines included', async () => {
    const { iconSampleSource, iconSampleZone } = await import('./icon-sample');
    for (const px of [16, 24, 32, 48]) {
      const { options, made } = recording({ sizePx: { width: px, height: px }, minLinePx: 1, background: 'transparent' });
      await plotPixels(iconSampleSource(), { kind: 'zone', zone: iconSampleZone }, options);
      const floor = 32 / px;
      expect(made[0].strokes.length).toBeGreaterThan(3);
      for (const w of made[0].strokes) expect(w).toBeGreaterThanOrEqual(floor - 1e-9);
    }
  });
});

describe('zones', () => {
  it('turns the world by minus the angle about the zone centre and puts the centre in the middle of the page', () => {
    const g = zoneGeometry({ centre: { x: 10, y: 20 }, width: 8, height: 4, angle: Math.PI / 2 })!;
    const at = (x: number, y: number): [number, number] => [g.matrix[0] * x + g.matrix[2] * y + g.matrix[4], g.matrix[1] * x + g.matrix[3] * y + g.matrix[5]];
    expect(g.widthMm).toBe(8);
    expect(g.heightMm).toBe(4);
    expect(at(10, 20)[0]).toBeCloseTo(4, 12);
    expect(at(10, 20)[1]).toBeCloseTo(2, 12);
    // The frame's own x axis points along the world's y when the angle is 90 degrees: a step of 3 up the world is 3 along the page.
    expect(at(10, 23)[0]).toBeCloseTo(7, 12);
    expect(at(10, 23)[1]).toBeCloseTo(2, 12);
  });

  it('centres a zone on a page of another shape when asked', () => {
    const wide = { centre: { x: 0, y: 0 }, width: 8, height: 4, angle: 0 };
    const square = zoneGeometry({ ...wide, aspect: 1 })!;
    expect([square.widthMm, square.heightMm]).toEqual([8, 8]);
    expect(square.frame).toEqual([0, 2, 8, 2, 8, 6, 0, 6]);
    const wider = zoneGeometry({ ...wide, aspect: 4 })!;
    expect([wider.widthMm, wider.heightMm]).toEqual([16, 4]);
    expect(wider.frame).toEqual([4, 0, 12, 0, 12, 4, 4, 4]);
  });

  it('refuses an empty zone', () => {
    expect(zoneGeometry({ centre: { x: 0, y: 0 }, width: 0, height: 4, angle: 0 })).toBeNull();
  });

  it('skips a shape outside the turned frame that the unturned frame would have drawn, and draws the one inside', async () => {
    const d = invented();
    // The frame is 20 wide and 10 high around (50, 50), turned 90 degrees: it covers x 45..55 and y 40..60 in the world.
    d.add(line(50, 57, 50, 58));
    d.add(line(57, 50, 58, 50));
    const zone = { kind: 'zone' as const, zone: { centre: { x: 50, y: 50 }, width: 20, height: 10, angle: Math.PI / 2 } };
    const turned = recording({ sizePx: { width: 20, height: 10 } });
    await plotPixels(documentSource(d.document), zone, turned.options);
    expect(turned.made[0].strokes).toHaveLength(1);
    const upright = recording({ sizePx: { width: 20, height: 10 } });
    await plotPixels(documentSource(d.document), { kind: 'zone', zone: { ...zone.zone, angle: 0 } }, upright.options);
    expect(upright.made[0].strokes).toHaveLength(1);
    // With the frame turned back to 0 the first line is the one outside (y 57 is beyond 55) and the second is inside (x 57 within 40..60).
  });
});

describe('SVG groups per entity', () => {
  /** Two lines that touch end to end on one layer, and one on another layer. */
  function touching() {
    const d = invented();
    const other = d.layer('Other');
    d.add(line(0, 0, 5, 0)).handle = 0x1a;
    d.add(line(5, 0, 10, 0)).handle = 0x1b;
    d.add(line(0, 5, 10, 5), undefined, other).handle = 0x1c;
    return documentSource(d.document, { drawingScale: 1000 });
  }
  const zone = { kind: 'zone' as const, zone: { centre: { x: 5, y: 5 }, width: 12, height: 12, angle: 0 } };
  const count = (s: string, what: string): number => s.split(what).length - 1;

  it('is unchanged without the option', async () => {
    const plain = (await plotSvg(touching(), zone)).output.join('');
    expect(plain).not.toContain('data-handle');
    expect(count(plain, 'stroke-width')).toBe(2);
  });

  it('gives each entity its own group, ends the merged path at the entity, and nests them in the layers', async () => {
    const svg = (await plotSvg(touching(), zone, { entityGroups: true })).output.join('');
    expect(svg).toContain('<g data-handle="1A">');
    expect(svg).toContain('<g data-handle="1B">');
    expect(svg).toContain('<g data-handle="1C">');
    expect(count(svg, 'stroke-width')).toBe(3);
    expect(count(svg, '<g')).toBe(count(svg, '</g>'));
    // The third entity's group is inside the group of its own layer.
    expect(svg.indexOf('data-layer="Other"')).toBeLessThan(svg.indexOf('data-handle="1C"'));
  });
});
