import { CadDictionary, Color, toRecords, travelsWith, type BlockRecord, type CadRecords, type RecordObject } from '@mintplayer/mercator-cad';
import { documentSource, plotPdf, writePenTable, allBlackPen } from '@mintplayer/mercator-plot';
import { createFontSet } from '@mintplayer/mercator-text';
import { describe, expect, it } from 'vitest';
import { invented, line, paperLayout, type Invented } from '../../../../../../../../../libs/mercator/plot/src/testing/invented';
import { diskLoader } from '../../../../../../../../../libs/mercator/text/src/test-support';
import type { PlotJob } from '../../plot/plot-types';
import { drawingInfoOf, failureOf, PlotJobError, requestsOf, runPlot } from './plot-run';
import { openForPlot, type PlotHost } from './plot-source';

// The plot reads a drawing the way the worker holds it: the head and the blocks in memory, the layouts' entities in cells. These tests
// split an invented drawing the way the server does, and prove that what is plotted from the cells is what is plotted from memory.

const isLayout = (name: string): boolean => /^\*(model|paper)_space/i.test(name);

// An invented drawing has no handles: every object it reaches gets one, as a file's objects have.
function giveHandles(root: object): void {
  const seen = new Set<object>();
  let next = 1;
  const walk = (value: unknown): void => {
    if (typeof value !== 'object' || value === null || seen.has(value)) return;
    seen.add(value);
    const holder = value as { handle?: unknown };
    if (typeof holder.handle === 'number' && holder.handle === 0) holder.handle = next++;
    if (value instanceof Map) for (const item of value.values()) walk(item);
    else if (Array.isArray(value)) for (const item of value) walk(item);
    else for (const item of Object.values(value)) walk(item);
  };
  walk(root);
}

function hostOf(d: Invented, perCell: number, leaveUnsaved = false): PlotHost & { opened: string[] } {
  giveHandles(d.document);
  const stored = toRecords(d.document);
  const records = new Map([...stored.records].map(([key, record]) => [key, JSON.parse(JSON.stringify(record)) as RecordObject]));
  const layouts = new Set(d.document.blockRecords.entries().filter((r: BlockRecord) => isLayout(r.name)).map((r: BlockRecord) => r.handle.toString(16).toUpperCase()));
  const head = new Map<string, RecordObject>();
  const blocks: [string, RecordObject][] = [];
  const byOwner = new Map<string, Map<number, [string, RecordObject][]>>();
  for (const [key, record] of records) {
    const entity = travelsWith(records, key);
    if (entity === null) {
      head.set(key, record);
      continue;
    }
    const owner = (records.get(entity)!['owner'] as { $h: string }).$h;
    if (!layouts.has(owner)) {
      blocks.push([key, record]);
      continue;
    }
    const place = Math.floor((records.get(entity)!['$k'] as number) / perCell);
    if (!byOwner.has(owner)) byOwner.set(owner, new Map());
    const places = byOwner.get(owner)!;
    if (!places.has(place)) places.set(place, []);
    places.get(place)!.push([key, record]);
  }
  const cells = new Map<string, [string, RecordObject][]>();
  const named = new Map<string, string[]>();
  const unsaved = new Map<string, [string, RecordObject][]>();
  for (const [owner, places] of byOwner) {
    named.set(owner, []);
    const order = [...places.keys()].sort((a, b) => a - b);
    order.forEach((place, i) => {
      // The last cell stands for edits that are not saved: no cell holds it, the session does.
      if (leaveUnsaved && i === order.length - 1) {
        unsaved.set(owner, places.get(place)!);
        return;
      }
      const name = `${owner}:0:${place}:0`;
      named.get(owner)!.push(name);
      cells.set(name, places.get(place)!);
    });
  }
  const content: CadRecords = { schema: stored.schema, document: stored.document, records: head };
  const opened: string[] = [];
  return {
    key: 'drawing-1',
    opened,
    drawingScale: () => 500,
    head: () => ({ head: content, blocks }),
    layouts: () => named,
    cell: async (name) => {
      opened.push(name);
      return cells.get(name)!;
    },
    unsaved: (owner) => unsaved.get(owner) ?? [],
  };
}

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
    expect(host.opened).toHaveLength(3);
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
    expect(host.opened.length).toBeLessThan(3);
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
    expect(Buffer.from(bytes).equals(Buffer.from(expected))).toBe(true);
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
});
