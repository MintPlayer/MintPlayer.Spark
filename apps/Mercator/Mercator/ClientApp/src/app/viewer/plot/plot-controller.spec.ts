import { emptyNotes } from '@mintplayer/mercator-plot';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlotController, type PlotBoard } from './plot-controller';
import { NAMED_PEN } from './plot-settings';
import type { PlotDrawingInfo, PlotRequest } from './plot-types';

const info: PlotDrawingInfo = {
  unitsPerMetre: 1,
  drawingScale: 500,
  sheets: [
    { name: 'Plan', widthMm: 841, heightMm: 594, rotation: 0, penTableName: 'Office.ctb' },
    { name: 'Detail', widthMm: 297, heightMm: 210, rotation: 0, penTableName: null },
  ],
};

const asset = (id: string, name: string) => ({ id, name, kind: 'ctb', bytes: 4, sha256: id, download: `/api/mercator/assets/${id}`, createdAt: '' });

function setup(tables: ReturnType<typeof asset>[] = [], board: PlotBoard | null = null) {
  const posted: PlotRequest[] = [];
  const held = new Map<string, string>();
  const downloads: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => (String(url).endsWith('/assets') ? new Response(JSON.stringify({ assets: tables })) : new Response(new Uint8Array([1, 2, 3, 4]))))
  );
  const controller = new PlotController({
    post: (r) => posted.push(r),
    drawingKey: () => 'd1',
    drawingName: () => 'survey.dwg',
    openSheet: () => (board?.inView === true ? null : 'Plan'),
    board: () => board,
    storage: { getItem: (k) => held.get(k) ?? null, setItem: (k, v) => void held.set(k, v) },
    download: (_blob, name) => void downloads.push(name),
    previewDelayMs: 100,
  });
  return { controller, posted, held, downloads };
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

describe('the plot controller', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('asks for the sheets when the dialog opens, then makes a preview of the open sheet', async () => {
    const { controller, posted } = setup();
    controller.open();
    expect(posted).toEqual([{ type: 'plotOpen' }]);
    controller.handle({ type: 'plotInfo', info });
    await vi.advanceTimersByTimeAsync(10);
    const preview = posted.find((p) => p.type === 'plotPreview');
    expect(preview).toMatchObject({ type: 'plotPreview', index: 0, job: { format: 'pdf', sheets: [{ kind: 'layout', name: 'Plan' }] } });
  });

  it("opens a design on the board in view, by its name and in its layout, whatever was plotted last", async () => {
    const { controller, posted, held } = setup([], { name: 'Display', owner: '2F', inView: true });
    held.set('mercator.plot.d1', JSON.stringify({ target: 'sheets' }));
    controller.open();
    controller.handle({ type: 'plotInfo', info });
    await vi.advanceTimersByTimeAsync(10);
    expect(controller.settings().target).toBe('model');
    expect(controller.pages().map((page) => page.name)).toEqual(['Display']);
    expect(posted.find((p) => p.type === 'plotPreview')).toMatchObject({ job: { sheets: [{ kind: 'model', owner: '2F' }] } });
  });

  it('opens a design on the sheet in view when the last plot was of a board', () => {
    const { controller, held } = setup([], { name: 'Board 1', inView: false });
    held.set('mercator.plot.d1', JSON.stringify({ target: 'model' }));
    controller.open();
    expect(controller.settings().target).toBe('sheets');
  });

  it('makes one preview after a burst of choices, and ignores the answer of an older one', async () => {
    const { controller, posted } = setup();
    controller.open();
    controller.handle({ type: 'plotInfo', info });
    await vi.advanceTimersByTimeAsync(10);
    posted.length = 0;
    controller.update({ color: 'grey' });
    controller.update({ color: 'black' });
    controller.update({ lineweights: false });
    await vi.advanceTimersByTimeAsync(150);
    const previews = posted.filter((p) => p.type === 'plotPreview');
    expect(previews).toHaveLength(1);
    expect(previews[0]).toMatchObject({ job: { color: 'black', lineweights: false } });
    // The answer to a preview that was replaced does not show.
    const id = (previews[0] as Extract<PlotRequest, { type: 'plotPreview' }>).id;
    controller.handle({ type: 'plotPreviewed', id: id - 1, picture: new Blob(['x']), widthPx: 1, heightPx: 1, notes: emptyNotes() });
    expect(controller.preview().url).toBeNull();
    controller.handle({ type: 'plotPreviewed', id, picture: new Blob(['x']), widthPx: 10, heightPx: 20, notes: emptyNotes() });
    expect(controller.preview()).toMatchObject({ state: 'ready', widthPx: 10, heightPx: 20 });
    expect(controller.preview().url).not.toBeNull();
  });

  it('keeps the last choices per drawing', async () => {
    const { controller, held } = setup();
    controller.open();
    controller.update({ format: 'png', dpi: 300 });
    expect(JSON.parse(held.get('mercator.plot.d1') ?? '{}')).toMatchObject({ format: 'png', dpi: 300 });
    controller.open();
    expect(controller.settings()).toMatchObject({ format: 'png', dpi: 300 });
  });

  it('turns the pages of several sheets and keeps the page in range', async () => {
    const { controller, posted } = setup();
    controller.open();
    controller.handle({ type: 'plotInfo', info });
    controller.update({ sheetScope: 'all' });
    expect(controller.pages().map((p) => p.name)).toEqual(['Plan', 'Detail']);
    controller.turnPage(1);
    controller.turnPage(1);
    expect(controller.previewIndex()).toBe(1);
    await vi.advanceTimersByTimeAsync(10);
    expect(posted.filter((p) => p.type === 'plotPreview').at(-1)).toMatchObject({ index: 1 });
    controller.update({ sheetScope: 'open' });
    expect(controller.previewIndex()).toBe(0);
  });

  it('says before the plot that a PNG is too large, and does not start it', async () => {
    const { controller, posted } = setup();
    controller.open();
    controller.handle({ type: 'plotInfo', info });
    controller.update({ format: 'png', dpi: 600 });
    expect(controller.pngBlocked()).toBe(true);
    expect(controller.pngReports()[0]).toMatchObject({ name: 'Plan', highest: 300 });
    posted.length = 0;
    controller.start();
    expect(posted.filter((p) => p.type === 'plot')).toEqual([]);
    controller.update({ dpi: 300 });
    expect(controller.canPlot()).toBe(true);
  });

  it('finds the pen table the drawing names in the account, and says when it is missing', async () => {
    const withTable = setup([asset('t1', 'office.ctb')]);
    withTable.controller.open();
    withTable.controller.handle({ type: 'plotInfo', info });
    await flush();
    withTable.controller.update({ penId: NAMED_PEN });
    await flush();
    expect(withTable.controller.penState()).toBe('ready');
    expect(withTable.controller.job()?.penBytes).toEqual(new Uint8Array([1, 2, 3, 4]));

    const without = setup([]);
    without.controller.open();
    without.controller.handle({ type: 'plotInfo', info });
    await flush();
    without.controller.update({ penId: NAMED_PEN });
    await flush();
    expect(without.controller.penState()).toBe('missing');
    expect(without.controller.namedPenTable()).toBe('Office.ctb');
    // The plot still starts, without a pen table, and says so first.
    expect(without.controller.job()?.penBytes).toBeNull();
  });

  it('runs a plot, shows its progress, downloads the files under the names of the dialog and keeps the notes', async () => {
    const { controller, posted, downloads } = setup();
    controller.open();
    controller.handle({ type: 'plotInfo', info });
    controller.update({ sheetScope: 'all', format: 'svg' });
    controller.fileStem.set('Final');
    controller.start();
    const request = posted.find((p) => p.type === 'plot') as Extract<PlotRequest, { type: 'plot' }>;
    expect(request.job.sheets).toHaveLength(2);
    expect(controller.run().state).toBe('running');
    controller.handle({ type: 'plotProgress', id: request.id, fraction: 0.5, phase: 'paper', sheet: 1, sheets: 2 });
    expect(controller.run()).toMatchObject({ fraction: 0.5, sheet: 1 });
    const notes = emptyNotes();
    notes.missingImages = ['aerial.tif'];
    controller.handle({
      type: 'plotDone',
      id: request.id,
      files: [
        { name: 'Plan', blob: new Blob(['a']) },
        { name: 'Detail', blob: new Blob(['b']) },
      ],
      notes,
      entities: 10,
    });
    expect(downloads).toEqual(['Final - Plan.svg', 'Final - Detail.svg']);
    expect(controller.run().state).toBe('done');
    expect(controller.notes()?.missingImages).toEqual(['aerial.tif']);
    expect(controller.notesFromPlot()).toBe(true);
  });

  it('stops a plot on cancel and says nothing of the cancel', async () => {
    const { controller, posted } = setup();
    controller.open();
    controller.handle({ type: 'plotInfo', info });
    controller.start();
    const request = posted.find((p) => p.type === 'plot') as Extract<PlotRequest, { type: 'plot' }>;
    controller.cancel();
    expect(posted.at(-1)).toEqual({ type: 'plotCancel', id: request.id });
    controller.handle({ type: 'plotFailed', id: request.id, cancelled: true, reason: 'other', message: 'cancelled' });
    expect(controller.run().state).toBe('idle');
  });

  it('shows a failure with its reason', async () => {
    const { controller, posted } = setup();
    controller.open();
    controller.handle({ type: 'plotInfo', info });
    controller.start();
    const request = posted.find((p) => p.type === 'plot') as Extract<PlotRequest, { type: 'plot' }>;
    controller.handle({ type: 'plotFailed', id: request.id, cancelled: false, reason: 'tooLarge', message: 'too big' });
    expect(controller.run()).toMatchObject({ state: 'failed', reason: 'tooLarge' });
  });

  it('needs a screen box for the screen area, and plots model space at the scale chosen', async () => {
    const { controller, posted } = setup();
    controller.open();
    controller.handle({ type: 'plotInfo', info });
    controller.update({ target: 'model', modelArea: 'screen', denominator: 200, paper: 'A3', orientation: 'portrait' });
    expect(controller.problems()).toEqual(['noScreen']);
    expect(controller.canPlot()).toBe(false);
    controller.setScreenBox([10, 20, 110, 70]);
    expect(controller.canPlot()).toBe(true);
    controller.start();
    expect(posted.find((p) => p.type === 'plot')).toMatchObject({ job: { sheets: [{ kind: 'model', window: [10, 20, 110, 70], denominator: 200, widthMm: 297, heightMm: 420 }] } });
  });
});
