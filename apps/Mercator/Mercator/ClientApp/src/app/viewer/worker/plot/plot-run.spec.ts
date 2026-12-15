import { CadDictionary, Color, PlotRotation } from '@mintplayer/mercator-cad';
import { documentSource, plotPdf, writePenTable, allBlackPen } from '@mintplayer/mercator-plot';
import { createFontSet } from '@mintplayer/mercator-text';
import { describe, expect, it } from 'vitest';
import { invented, line, paperLayout, viewport, type Invented } from '../../../../../../../../../libs/mercator/plot/src/testing/invented';
import { diskLoader } from '../../../repo-files-test-kit';
import type { PlotJob } from '../../plot/plot-types';
import { drawingInfoOf, failureOf, PlotJobError, requestsOf, runPlot } from './plot-run';
import { hostOf } from './plot-test-kit';
import { openForPlot } from './plot-source';

// The plot reads a drawing the way the worker holds it: the head and the blocks in memory, the layouts' entities in cells. These tests
// split an invented drawing the way the server does, and prove that what is plotted from the cells is what is plotted from memory.

function drawing(lines: number): Invented {
  const d = invented();
  // Red lines, so that a pen table that prints everything black changes the file.
  for (let i = 0; i < lines; i++) {
    const l = line(i * 10, 0, i * 10, 50 + i);
    l.color = Color.fromIndex(1);
    d.add(l);
  }
  return d;
}

const a4 = { kind: 'model', window: null, denominator: null, widthMm: 297, heightMm: 210, marginMm: 10 } as const;
const jobOf = (patch: Partial<PlotJob> = {}): PlotJob => ({ format: 'pdf', sheets: [a4], dpi: 150, penBytes: null, color: 'color', lineweights: true, title: 'Test', ...patch });
const hooksOf = (signal = new AbortController().signal) => ({ signal, fonts: createFontSet(diskLoader), now: new Date(Date.UTC(2026, 11, 14)) });

describe('reading a drawing for a plot, cell by cell', () => {
  it('gives every entity of model space, one cell after another, and lets each cell leave memory', async () => {
    const d = drawing(7);
    const host = hostOf(d, 3);
    const opened = openForPlot(host);
    const model = opened.document.blockRecords.entries().find((r) => /^\*model_space$/i.test(r.name))!;
    const seen: number[] = [];
    for await (const entity of opened.source().entities(model)) {
      // At most one cell is in memory at a time.
      seen.push(model.entities.length);
      expect(entity).toBeDefined();
    }
    expect(seen).toHaveLength(7);
    expect(Math.max(...seen)).toBeLessThanOrEqual(3);
    expect(host.opened).toHaveLength(6);
    expect(model.entities).toHaveLength(0);
  });

  it('reads the edits that are not saved as the last cell', async () => {
    const d = drawing(7);
    const opened = openForPlot(hostOf(d, 3, true));
    const model = opened.document.blockRecords.entries().find((r) => /^\*model_space$/i.test(r.name))!;
    let n = 0;
    for await (const entity of opened.source().entities(model)) n += entity ? 1 : 0;
    expect(n).toBe(7);
  });

  it('stops between two cells when the plot is cancelled', async () => {
    const d = drawing(7);
    const host = hostOf(d, 3);
    const opened = openForPlot(host);
    const model = opened.document.blockRecords.entries().find((r) => /^\*model_space$/i.test(r.name))!;
    const controller = new AbortController();
    let n = 0;
    await expect(
      (async () => {
        for await (const entity of opened.source().entities(model, controller.signal)) {
          if (entity && ++n === 2) controller.abort();
        }
      })(),
    ).rejects.toThrow();
    // The light pass and the first bucket have read their cells by the time the first entity is given.
    expect(host.opened.length).toBeLessThanOrEqual(6);
  });
});

describe('a plot of the open drawing', () => {
  it('makes the same PDF from the cells as the plot library makes from the whole drawing in memory', async () => {
    const d = drawing(7);
    const direct = await plotPdf(documentSource(d.document, { drawingScale: 500 }), requestsOf(jobOf(), d.document), {
      fonts: createFontSet(diskLoader),
      creationDate: new Date(Date.UTC(2026, 11, 14)),
      title: 'Test',
    });
    const fromCells = await runPlot(hostOf(d, 3), jobOf(), hooksOf());
    expect(fromCells.files).toHaveLength(1);
    expect(fromCells.files[0].name).toBe('Test');
    const bytes = new Uint8Array(await fromCells.files[0].blob.arrayBuffer());
    expect(new TextDecoder().decode(bytes.subarray(0, 5))).toBe('%PDF-');
    const expected = new Uint8Array(await new Blob(direct.output as BlobPart[]).arrayBuffer());
    expect(bytes.length).toBe(expected.length);
    expect(bytes.findIndex((byte, i) => byte !== expected[i])).toBe(-1);
  });

  it('plots an SVG for each sheet, named by the sheet', async () => {
    const d = drawing(4);
    const result = await runPlot(hostOf(d, 2), jobOf({ format: 'svg' }), hooksOf());
    expect(result.files.map((f) => f.name)).toEqual(['Model']);
    expect(await result.files[0].blob.text()).toContain('<svg');
  });

  it('applies the pen table and the colour choice (all black)', async () => {
    const d = drawing(3);
    const plain = await runPlot(hostOf(d, 2), jobOf({ format: 'svg' }), hooksOf());
    const black = await runPlot(hostOf(d, 2), jobOf({ format: 'svg', color: 'black' }), hooksOf());
    const table = await runPlot(hostOf(d, 2), jobOf({ format: 'svg', penBytes: await writePenTable(allBlackPen()) }), hooksOf());
    expect(await black.files[0].blob.text()).not.toBe(await plain.files[0].blob.text());
    expect(await table.files[0].blob.text()).toBe(await black.files[0].blob.text());
  });

  it('reports progress, and a cancelled plot says so', async () => {
    const d = drawing(5);
    const progress: number[] = [];
    await runPlot(hostOf(d, 2), jobOf(), { ...hooksOf(), progress: (p) => progress.push(p.fraction) });
    expect(progress.length).toBeGreaterThan(0);
    expect(Math.max(...progress)).toBeLessThanOrEqual(1);
    const controller = new AbortController();
    controller.abort();
    const error = await runPlot(hostOf(d, 2), jobOf(), hooksOf(controller.signal)).catch((e: unknown) => e);
    expect(failureOf(error, controller.signal).cancelled).toBe(true);
  });

  it('refuses a sheet the drawing does not have, and a pen table that is not one', async () => {
    const d = drawing(2);
    expect(() => requestsOf(jobOf({ sheets: [{ kind: 'layout', name: 'Nowhere' }] }), d.document)).toThrow(PlotJobError);
    const bad = await runPlot(hostOf(d, 2), jobOf({ penBytes: new Uint8Array([1, 2, 3]) }), hooksOf()).catch((e: unknown) => e);
    expect(failureOf(bad)).toMatchObject({ cancelled: false, reason: 'penTable' });
  });

  it('lists the paper layouts with their page setup', () => {
    const d = drawing(1);
    const { layout } = paperLayout(d, 'Sheet 1', 841, 594);
    layout.styleSheet = ' office.ctb ';
    const layouts = new CadDictionary();
    layouts.add('Sheet 1', layout);
    const root = new CadDictionary();
    root.add('ACAD_LAYOUT', layouts);
    d.document.rootDictionary = root;
    const info = drawingInfoOf(d.document, 500);
    expect(info.drawingScale).toBe(500);
    expect(info.sheets.map((s) => ({ name: s.name, w: s.widthMm, h: s.heightMm }))).toEqual([{ name: 'Sheet 1', w: 841, h: 594 }]);
    expect(info.sheets[0].penTableName).toBe('office.ctb');
  });

  it('lists and plots a landscape sheet as the screen shows it: a landscape page, not the paper turned', async () => {
    // As AutoCAD stores "landscape" on A3: the paper upright, 297 by 420 mm, and a quarter turn (found by hand 2026-12-15).
    const d = drawing(2);
    const { layout } = paperLayout(d, 'Sheet 1', 297, 420, PlotRotation.Degrees90);
    const layouts = new CadDictionary();
    layouts.add('Sheet 1', layout);
    const root = new CadDictionary();
    root.add('ACAD_LAYOUT', layouts);
    d.document.rootDictionary = root;
    expect(drawingInfoOf(d.document, 500).sheets.map((s) => [s.widthMm, s.heightMm])).toEqual([[420, 297]]);

    const result = await runPlot(hostOf(d, 2), jobOf({ sheets: [{ kind: 'layout', name: 'Sheet 1' }] }), hooksOf());
    const text = new TextDecoder('latin1').decode(new Uint8Array(await result.files[0].blob.arrayBuffer()));
    const box = /\/MediaBox\s*\[([^\]]+)\]/.exec(text)![1].trim().split(/\s+/).map(Number);
    // 420 by 297 mm in points, and no /Rotate that would turn it back.
    expect((box[2] - box[0]) * (25.4 / 72)).toBeCloseTo(420, 1);
    expect((box[3] - box[1]) * (25.4 / 72)).toBeCloseTo(297, 1);
    expect(text).not.toMatch(/\/Rotate\s+[1-9]/);
  });

  it("plots a sheet from the cells as from memory: the paper's own viewport is left out, its frame and the model inside it (annotation PRD D44)", async () => {
    // Found by hand 2026-12-15: a frame stood up past the page of every sheet in landscape. The model's lines lie in the paper
    // viewport's 1:1 view, so plotting it would add them as well.
    const d = drawing(3);
    const { layout, block } = paperLayout(d, 'Sheet 1', 297, 420, PlotRotation.Degrees90);
    const layouts = new CadDictionary();
    layouts.add('Sheet 1', layout);
    const root = new CadDictionary();
    root.add('ACAD_LAYOUT', layouts);
    d.document.rootDictionary = root;
    viewport(d, block, [0, 0, 297, 420], [148.5, 210], 1);
    viewport(d, block, [20, 20, 120, 90], [30, 25], 1);
    const job = jobOf({ sheets: [{ kind: 'layout', name: 'Sheet 1' }] });
    const fromCells = await runPlot(hostOf(d, 1), job, hooksOf());
    // From memory as the app plots a sheet: upright, as the screen shows it (H9).
    const direct = await plotPdf(documentSource(d.document, { drawingScale: 500 }), requestsOf(job, d.document), {
      fonts: createFontSet(diskLoader),
      creationDate: new Date(Date.UTC(2026, 11, 14)),
      title: 'Test',
      uprightPages: true,
    });
    const bytes = new Uint8Array(await fromCells.files[0].blob.arrayBuffer());
    const expected = new Uint8Array(await new Blob(direct.output as BlobPart[]).arrayBuffer());
    expect(bytes.length).toBe(expected.length);
    expect(bytes.findIndex((byte, i) => byte !== expected[i])).toBe(-1);
  });
});
