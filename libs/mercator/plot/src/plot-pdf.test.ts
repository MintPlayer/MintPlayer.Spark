import { PlotFlags, PlotRotation, TextStyle, XY, XYZ } from '@mintplayer/mercator-cad';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadPdfJs } from '../../pdf/src/testing/pdfjs';
import { plotPdf } from './plot-pdf';
import { plotOptionsWithFonts } from './testing/fonts';
import { invented, line, paperLayout, paperViewport, polyline, sourceOf, text, viewport } from './testing/invented';
import { pageSizeMm, read, strokedSegments, textsOf } from './testing/pdf-read';

/** The longest stroked piece, in mm, that is not the viewport's frame. */
const lengthOf = (s: { x0: number; y0: number; x1: number; y1: number }): number => Math.hypot(s.x1 - s.x0, s.y1 - s.y0);

// pdf.js is several megabytes and imported on first use: on a cold cache its transform alone took over 5 s inside this file's first
// test (2026-12-16, #850), so it is loaded here with a budget of its own, and every test measures only its own work.
beforeAll(() => loadPdfJs(), 60_000);

describe('a layout on a PDF page', () => {
  it('measures a line of 10 m in a view of 1:200 as 50 mm on A3, with the view clipped', async () => {
    const d = invented();
    d.add(line(100, 100, 110, 100));
    const { layout, block } = paperLayout(d, 'Plan', 420, 297);
    paperViewport(d, block);
    viewport(d, block, [10, 10, 410, 287], [105, 100], 0.2);
    const { output, notes } = await plotPdf(sourceOf(d, 200), [{ kind: 'layout', layout }], await plotOptionsWithFonts());
    const { doc } = await read(output);
    expect(await pageSizeMm(doc, 1)).toEqual([expect.closeTo(420, 1), expect.closeTo(297, 1)]);
    const segments = await strokedSegments(doc, 1);
    const drawn = segments.filter((s) => Math.abs(lengthOf(s) - 50) < 0.05);
    expect(drawn).toHaveLength(1);
    // The view's centre (105, 100) is at the viewport's centre (210, 148.5).
    expect(drawn[0].x0).toBeCloseTo(185, 1);
    expect(drawn[0].x1).toBeCloseTo(235, 1);
    expect(drawn[0].y0).toBeCloseTo(148.5, 1);
    // A 0.25 mm line stays 0.25 mm in a view at the drawing's own scale (D22).
    expect(drawn[0].width).toBeCloseTo(0.25, 2);
    expect(notes.viewsWithoutScale).toEqual([]);
  });

  it('measures the same in a turned view and on a turned page', async () => {
    for (const rotation of [PlotRotation.NoRotation, PlotRotation.Degrees90, PlotRotation.Degrees180, PlotRotation.Degrees270]) {
      const d = invented();
      d.add(line(100, 100, 110, 100));
      const { layout, block } = paperLayout(d, 'Plan', 420, 297, rotation);
      paperViewport(d, block);
      viewport(d, block, [10, 10, 410, 287], [105, 100], 0.2, (v) => {
        v.twistAngle = Math.PI / 2;
        // A turned view: the target is the point at the middle, the view centre is in the turned screen axes.
        v.viewCenter = new XY(0, 0);
        v.viewTarget = new XYZ(105, 100, 0);
      });
      const { output } = await plotPdf(sourceOf(d, 200), [{ kind: 'layout', layout }], await plotOptionsWithFonts());
      const { doc } = await read(output);
      const [w, h] = await pageSizeMm(doc, 1);
      // The paper is 420 by 297 as it comes out of the printer, whatever the drawing is turned by.
      expect([Math.round(w), Math.round(h)]).toEqual([420, 297]);
      const drawn = (await strokedSegments(doc, 1)).filter((s) => Math.abs(lengthOf(s) - 50) < 0.05);
      expect(drawn).toHaveLength(1);
      // The world's X axis points to the viewport's right after a twist of 90 degrees: on the sheet it runs vertically.
      const dx = Math.abs(drawn[0].x1 - drawn[0].x0);
      const dy = Math.abs(drawn[0].y1 - drawn[0].y0);
      if (rotation % 2 === 0) expect([Math.round(dx), Math.round(dy)]).toEqual([0, 50]);
      else expect([Math.round(dx), Math.round(dy)]).toEqual([50, 0]);
    }
  });

  it('puts a text of paper space where it stands, in millimetres, as real searchable text', async () => {
    const d = invented();
    const { layout, block } = paperLayout(d, 'Plan', 420, 297);
    paperViewport(d, block);
    const arial = new TextStyle('Arial');
    arial.filename = 'arial.ttf';
    const label = d.add(text('Plan 12', 50, 40, 5), block);
    label.style = arial;
    const { output } = await plotPdf(sourceOf(d, 500), [{ kind: 'layout', layout }], await plotOptionsWithFonts());
    const { doc } = await read(output);
    const texts = await textsOf(doc, 1);
    expect(texts.map((t) => t.str).join('')).toContain('Plan');
    const first = texts[0];
    expect(first.x).toBeCloseTo(50, 0);
    expect(first.y).toBeCloseTo(40, 0);
  });

  it('writes a stroke font\'s text as strokes with invisible text over it, found where the strokes are', async () => {
    const d = invented();
    const { layout, block } = paperLayout(d, 'Plan', 420, 297);
    paperViewport(d, block);
    d.add(text('Plan 12', 50, 40, 5), block);
    const { output } = await plotPdf(sourceOf(d, 500), [{ kind: 'layout', layout }], await plotOptionsWithFonts());
    const { doc } = await read(output);
    const texts = await textsOf(doc, 1);
    expect(texts.map((t) => t.str).join('')).toBe('Plan 12');
    expect(texts[0].x).toBeGreaterThan(49);
    expect(texts[0].x).toBeLessThan(53);
    expect((await strokedSegments(doc, 1)).length).toBeGreaterThan(5);
  });

  it('plots a view\'s clip, a layer that does not plot, a layer frozen in the view and a hidden entity as nothing', async () => {
    const d = invented();
    const hidden = d.layer('Hidden');
    hidden.plotFlag = false;
    const frozenHere = d.layer('Frozen');
    d.add(line(0, 0, 10, 0));
    d.add(line(0, 1, 10, 1), d.model, hidden);
    d.add(line(0, 2, 10, 2), d.model, frozenHere);
    const invisible = d.add(line(0, 3, 10, 3));
    invisible.isInvisible = true;
    const { layout, block } = paperLayout(d, 'Plan', 420, 297);
    paperViewport(d, block);
    viewport(d, block, [10, 10, 410, 287], [5, 2], 0.2, (v) => v.frozenLayers.push(frozenHere));
    const { output, notes } = await plotPdf(sourceOf(d, 200), [{ kind: 'layout', layout }], await plotOptionsWithFonts());
    const { doc } = await read(output);
    const drawn = (await strokedSegments(doc, 1)).filter((s) => Math.abs(lengthOf(s) - 50) < 0.05);
    expect(drawn).toHaveLength(1);
    expect(notes.skipped.notPlotted).toBeGreaterThanOrEqual(2);
  });

  it('keeps a view\'s content when its viewport is on a layer that does not plot, and drops it on an off layer', async () => {
    const lengths = async (change: (frame: import('@mintplayer/mercator-cad').Layer) => void) => {
      const d = invented();
      d.add(line(0, 0, 10, 0));
      const frame = d.layer('Frames');
      change(frame);
      const { layout, block } = paperLayout(d, 'Plan', 420, 297);
      paperViewport(d, block);
      const v = viewport(d, block, [10, 10, 410, 287], [5, 0], 0.2);
      v.layer = frame;
      const { output } = await plotPdf(sourceOf(d, 200), [{ kind: 'layout', layout }], await plotOptionsWithFonts());
      const { doc } = await read(output);
      return (await strokedSegments(doc, 1)).filter((s) => Math.abs(lengthOf(s) - 50) < 0.05).length;
    };
    expect(await lengths((l) => (l.plotFlag = false))).toBe(1);
    expect(await lengths((l) => (l.isOn = false))).toBe(0);
  });

  it('draws viewports first and paper space after them, unless the layout says the drawing order decides', async () => {
    const make = (viewportsFirst: boolean) => {
      const d = invented();
      d.add(line(0, 0, 10, 0));
      const { layout, block } = paperLayout(d, 'Plan', 420, 297);
      if (!viewportsFirst) layout.flags &= ~PlotFlags.DrawViewportsFirst;
      paperViewport(d, block);
      d.add(line(5, 5, 55, 5), block);
      viewport(d, block, [10, 10, 410, 287], [5, 0], 0.2);
      return { d, layout };
    };
    for (const first of [true, false]) {
      const { d, layout } = make(first);
      const { output } = await plotPdf(sourceOf(d, 200), [{ kind: 'layout', layout }], await plotOptionsWithFonts());
      const { doc } = await read(output);
      const segments = (await strokedSegments(doc, 1)).filter((s) => Math.abs(lengthOf(s) - 50) < 0.05);
      expect(segments).toHaveLength(2);
      // The view's line is 10 m = 50 mm; the paper line is 50 mm. The paper line is drawn last when viewports are first.
      const paperLast = segments[1].x0 < 10;
      expect(paperLast).toBe(first);
    }
  });

  it('writes several sheets in one file with bookmarks, page labels and layers by name', async () => {
    const d = invented();
    const roads = d.layer('Roads');
    d.add(line(0, 0, 10, 0), d.model, roads);
    const a = paperLayout(d, 'Sheet A', 420, 297);
    paperViewport(d, a.block);
    viewport(d, a.block, [10, 10, 410, 287], [5, 0], 0.2);
    const b = paperLayout(d, 'Sheet B', 297, 210);
    paperViewport(d, b.block);
    viewport(d, b.block, [10, 10, 287, 200], [5, 0], 0.1);
    const { output } = await plotPdf(sourceOf(d, 200), [{ kind: 'layout', layout: a.layout }, { kind: 'layout', layout: b.layout }], await plotOptionsWithFonts({ title: 'Test' }));
    const { doc } = await read(output);
    expect(doc.numPages).toBe(2);
    expect(await doc.getPageLabels()).toEqual(['Sheet A', 'Sheet B']);
    const outline = await doc.getOutline();
    expect((outline ?? []).map((o) => o.title)).toEqual(['Sheet A', 'Sheet B']);
    const config = await doc.getOptionalContentConfig();
    const names = [...config].map(([, group]) => (group as { name: string }).name);
    expect(names.filter((n) => n === 'Roads')).toHaveLength(1);
    const meta = await doc.getMetadata();
    expect((meta.info as { Title?: string }).Title).toBe('Test');
    expect((meta.info as { Author?: string }).Author).toBeUndefined();
  });

  it('plots model space on a page of its own, fitted, at a ratio or in a window', async () => {
    const d = invented();
    d.add(polyline([[0, 0], [100, 0], [100, 50]]));
    const { output } = await plotPdf(sourceOf(d, 500), [{ kind: 'model', sheet: { widthMm: 297, heightMm: 210, marginMm: 10, area: { kind: 'extents' }, scale: { kind: 'ratio', mmPerUnit: 0.5 } } }], await plotOptionsWithFonts());
    const { doc } = await read(output);
    const lines = (await strokedSegments(doc, 1)).filter((s) => Math.abs(lengthOf(s) - 50) < 0.05);
    expect(lines.length).toBeGreaterThanOrEqual(1);
    const [w] = await pageSizeMm(doc, 1);
    expect(w).toBeCloseTo(297, 0);
  });

  it('stops when it is cancelled', async () => {
    const d = invented();
    for (let i = 0; i < 5000; i++) d.add(line(i, 0, i, 1));
    const { layout, block } = paperLayout(d, 'Plan', 420, 297);
    paperViewport(d, block);
    viewport(d, block, [10, 10, 410, 287], [5, 0], 10);
    const controller = new AbortController();
    const progress: string[] = [];
    const options = await plotOptionsWithFonts({
      signal: controller.signal,
      onProgress: (p) => {
        progress.push(p.phase);
        controller.abort();
      },
    });
    await expect(plotPdf(sourceOf(d, 200), [{ kind: 'layout', layout }], options)).rejects.toThrow();
    expect(progress.length).toBeGreaterThan(0);
  });

  it('places points of a turned view with a target in Lambert coordinates, by the render library\'s rule', async () => {
    const d = invented();
    const [tx, ty] = [150000, 170000];
    d.add(line(tx, ty, tx + 10, ty));
    d.add(line(tx + 10, ty, tx + 10, ty + 5));
    const { layout, block } = paperLayout(d, 'Plan', 420, 297);
    paperViewport(d, block);
    const twist = (30 * Math.PI) / 180;
    const scale = 0.2;
    const [vx, vy] = [7, -3];
    viewport(d, block, [10, 10, 410, 287], [vx, vy], scale, (v) => {
      v.viewTarget = new XYZ(tx, ty, 0);
      v.twistAngle = twist;
    });
    const { output } = await plotPdf(sourceOf(d, 200), [{ kind: 'layout', layout }], await plotOptionsWithFonts());
    const { doc } = await read(output);
    const segments = await strokedSegments(doc, 1);
    // translate(-target), scale, rotate(+twist), translate(paper centre - view centre / scale): the view centre is in the turned system.
    const place = (px: number, py: number): [number, number] => {
      const [dx, dy] = [(px - tx) / scale, (py - ty) / scale];
      const [c, s] = [Math.cos(twist), Math.sin(twist)];
      return [210 + c * dx - s * dy - vx / scale, 148.5 + s * dx + c * dy - vy / scale];
    };
    const [a0, a1] = [place(tx, ty), place(tx + 10, ty)];
    const found = segments.find((g) => Math.abs(g.x0 - a0[0]) < 0.01 && Math.abs(g.y0 - a0[1]) < 0.01 && Math.abs(g.x1 - a1[0]) < 0.01 && Math.abs(g.y1 - a1[1]) < 0.01);
    expect(found).toBeDefined();
    const [b1] = [place(tx + 10, ty + 5)];
    expect(segments.some((g) => Math.abs(g.x1 - b1[0]) < 0.01 && Math.abs(g.y1 - b1[1]) < 0.01)).toBe(true);
  });
});
