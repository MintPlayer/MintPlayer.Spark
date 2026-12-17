import { PcbJunction, PcbLabel, PcbLabelKind, PcbNoConnect, PcbPowerStyle, XYZ } from '@mintplayer/mercator-cad';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadPdfJs } from '../../pdf/src/testing/pdfjs';
import { plotPdf } from './plot-pdf';
import { plotOptionsWithFonts } from './testing/fonts';
import { invented, line, paperLayout, paperViewport, sourceOf } from './testing/invented';
import { read, strokedSegments, textsOf, type ReadSegment } from './testing/pdf-read';

// A design's sheet prints its schematic marks (docs/mercator_pcb_PRD.md §5.5 C8): the plot draws each entity as the screen does
// (`drawEntity`), so a junction, a no-connect flag, a net label and a power port reach the PDF beside the wires.

beforeAll(() => loadPdfJs(), 60_000);

const length = (s: ReadSegment): number => Math.hypot(s.x1 - s.x0, s.y1 - s.y0);
const middle = (s: ReadSegment): [number, number] => [(s.x0 + s.x1) / 2, (s.y0 + s.y1) / 2];

describe('a design sheet on paper', () => {
  it('prints its wires, junction, no-connect flag, net label and power port', async () => {
    const d = invented();
    const { layout, block } = paperLayout(d, 'Sheet 1', 420, 297);
    paperViewport(d, block);
    d.add(line(100, 100, 150, 100), block);
    d.add(Object.assign(new PcbJunction(), { location: new XYZ(120, 100, 0), diameter: 1 }), block);
    d.add(Object.assign(new PcbNoConnect(), { location: new XYZ(200, 150, 0), size: 2 }), block);
    d.add(Object.assign(new PcbLabel(), { location: new XYZ(150, 100, 0), name: 'SDA', kind: PcbLabelKind.Local, height: 2 }), block);
    d.add(Object.assign(new PcbLabel(), { location: new XYZ(250, 100, 0), name: 'GND', kind: PcbLabelKind.Power, style: PcbPowerStyle.Ground, height: 2 }), block);

    const { output } = await plotPdf(sourceOf(d, 1), [{ kind: 'layout', layout }], await plotOptionsWithFonts());
    const { doc } = await read(output);
    const segments = await strokedSegments(doc, 1);
    const texts = (await textsOf(doc, 1)).map((t) => t.str).join(' ');

    // The no-connect flag: a cross of its size, two diagonals of 2√2 mm through one point.
    const diagonals = segments.filter((s) => Math.abs(length(s) - 2 * Math.SQRT2) < 0.05);
    const crossing = diagonals.some((a) => diagonals.some((b) => a !== b && Math.hypot(middle(a)[0] - middle(b)[0], middle(a)[1] - middle(b)[1]) < 0.01));
    expect(crossing).toBe(true);
    // The wire: 50 mm on paper.
    expect(segments.some((s) => Math.abs(length(s) - 50) < 0.05)).toBe(true);
    // The ground glyph: three bars of 2, 1.3 and 0.6 times its height (2 mm).
    for (const bar of [4, 2.6, 1.2]) expect(segments.some((s) => Math.abs(length(s) - bar) < 0.05)).toBe(true);
    // The labels' names.
    expect(texts).toContain('SDA');
    expect(texts).toContain('GND');
  });
});
