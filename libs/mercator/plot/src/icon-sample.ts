// A small drawing for spike S1 (image PRD §5): does a thin line, a thick line, a hatch and a text still read at icon sizes? The sample is
// a 32 by 32 millimetre zone, so a size in pixels is also its scale, and the app (or a test) calls `renderIconSample` and looks.

import { Hatch, HatchBoundaryPath, HatchLineEdge, HatchPatternLine, LineWeightType, XY } from '@mintplayer/mercator-cad';
import { plotPixels, type PlotPngOptions, type RgbaPixels } from './plot-image';
import { documentSource } from './sheet';
import { invented, line, polyline, text } from './testing/invented';
import type { PlotSource } from './types';

/** The sizes of the check: the ones an icon or a cursor has. */
export const iconSampleSizes: readonly number[] = [16, 24, 32, 48, 256];

/** The zone of the sample, in model units (millimetres at the sample's scale). */
export const iconSampleZone = { centre: { x: 16, y: 16 }, width: 32, height: 32, angle: 0 };

/** The sample drawing: lines of 0.05, 0.25 and 1 mm, a box with a hatch, and a text. */
export function iconSampleSource(): PlotSource {
  const d = invented();
  for (const [y, weight] of [[28, LineWeightType.W5], [25, LineWeightType.W25], [22, LineWeightType.W100]] as const) {
    const l = d.add(line(3, y, 29, y));
    l.lineWeight = weight;
  }
  const box = d.add(polyline([[3, 4], [15, 4], [15, 18], [3, 18]], true));
  box.lineWeight = LineWeightType.W25;
  const hatch = d.add(new Hatch());
  const path = new HatchBoundaryPath();
  for (const [x0, y0, x1, y1] of [[18, 4, 29, 4], [29, 4, 29, 18], [29, 18, 18, 18], [18, 18, 18, 4]]) {
    const edge = new HatchLineEdge();
    edge.start = new XY(x0, y0);
    edge.end = new XY(x1, y1);
    path.edges.push(edge);
  }
  hatch.paths.push(path);
  const family = new HatchPatternLine();
  family.angle = Math.PI / 4;
  family.offset = new XY(0, 1.5);
  hatch.pattern.lines.push(family);
  hatch.isSolid = false;
  d.add(text('Ab', 4, 7, 6));
  return documentSource(d.document, { drawingScale: 1000 });
}

/**
 * The sample at each size, on a transparent background, without and with the line floor (`minLinePx`, 1 by default), so the two can be
 * looked at side by side. Pass `options.fonts` to get the text.
 */
export async function renderIconSample(
  options: Omit<PlotPngOptions, 'sizePx' | 'minLinePx'> = {},
  sizes: readonly number[] = iconSampleSizes,
  minLinePx = 1,
): Promise<{ size: number; plain: RgbaPixels; floored: RgbaPixels }[]> {
  const source = iconSampleSource();
  const out: { size: number; plain: RgbaPixels; floored: RgbaPixels }[] = [];
  for (const size of sizes) {
    const base = { background: 'transparent' as const, ...options, sizePx: { width: size, height: size } };
    const request = { kind: 'zone' as const, zone: iconSampleZone };
    out.push({
      size,
      plain: (await plotPixels(source, request, base)).output,
      floored: (await plotPixels(source, request, { ...base, minLinePx })).output,
    });
  }
  return out;
}
