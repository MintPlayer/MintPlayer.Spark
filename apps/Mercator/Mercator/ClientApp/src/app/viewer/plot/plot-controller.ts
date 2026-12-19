import { computed, signal } from '@angular/core';
import type { PlotNotes } from '@mintplayer/mercator-plot/settings';
import { fetchPenTable, listPenTables, type PenTableEntry } from '../files/account-pen-tables';
import {
  buildJob,
  chosenSheets,
  highestDpi,
  loadPlotSettings,
  NAMED_PEN,
  paperOf,
  plotFileNames,
  pngReport,
  problemsOf,
  savePlotSettings,
  type PlotProblem,
  type PlotSettings,
  type PngReport,
  type SettingsStorage,
} from './plot-settings';
import type { Box, PlotDrawingInfo, PlotFailure, PlotFile, PlotJob, PlotRequest, PlotResponse, PlotSheetInfo } from './plot-types';

// The plot dialog's state and its talk with the drawing's worker (annotation PRD D13 to D16, M7, M13). It is a plain class over signals, so
// the viewer makes one beside its worker and passes it to the dialog: `post` sends a request to the worker, `handle` takes its answers.
// Nothing here knows the DOM except the download, which `download` replaces in a test.

export type PenState = 'none' | 'loading' | 'ready' | 'missing' | 'failed';

export interface PreviewState {
  readonly state: 'idle' | 'busy' | 'ready' | 'failed';
  /** An object URL of the last picture made: it stays while a newer one is made, so the preview never blinks. */
  readonly url: string | null;
  readonly widthPx: number;
  readonly heightPx: number;
  /** The sheet of the job the picture shows. */
  readonly index: number;
  readonly reason: PlotFailure | null;
  readonly message: string | null;
}

export interface RunState {
  readonly state: 'idle' | 'running' | 'done' | 'failed';
  readonly fraction: number;
  readonly phase: string;
  readonly sheet: number;
  readonly sheets: number;
  readonly reason: PlotFailure | null;
  readonly message: string | null;
}

const IDLE_PREVIEW: PreviewState = { state: 'idle', url: null, widthPx: 0, heightPx: 0, index: 0, reason: null, message: null };
const IDLE_RUN: RunState = { state: 'idle', fraction: 0, phase: '', sheet: 0, sheets: 0, reason: null, message: null };

/** How long the dialog waits after the last choice before it asks for a new preview. */
export const PREVIEW_DELAY_MS = 350;

/** A board of a PCB design, as the dialog offers it in model space's place. */
export interface PlotBoard {
  readonly name: string;
  /** The layout it stands in, by its block record (hex); absent for model space. */
  readonly owner?: string;
  /** Whether it is what the viewer shows, and not one of the design's sheets. */
  readonly inView: boolean;
}

export interface PlotControllerOptions {
  /** Sends to the drawing's worker. */
  post(request: PlotRequest): void;
  readonly drawingKey: () => string;
  /** The drawing's name, for the file names. */
  readonly drawingName: () => string;
  /** The sheet the viewer shows: null when model space is open. */
  readonly openSheet: () => string | null;
  /** The board the dialog offers: the one in view, or model space's while a sheet is; null where no board is. */
  readonly board?: () => PlotBoard | null;
  readonly storage?: SettingsStorage | null;
  /** How a file reaches the user: the browser downloads it. */
  readonly download?: (file: Blob, name: string) => void;
  readonly previewDelayMs?: number;
}

export function downloadInBrowser(file: Blob, name: string): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export class PlotController {
  readonly info = signal<PlotDrawingInfo | null>(null);
  readonly settings = signal<PlotSettings>(loadPlotSettings(null, ''));
  /** What the screen shows in model space now, and a window the user chose: both are given by the viewer. */
  readonly screenBox = signal<Box | null>(null);
  readonly windowBox = signal<Box | null>(null);
  readonly penTables = signal<readonly PenTableEntry[]>([]);
  readonly penState = signal<PenState>('none');
  /** The file name the user typed; empty is the drawing's name. */
  readonly fileStem = signal('');
  readonly preview = signal<PreviewState>(IDLE_PREVIEW);
  /** The sheet of the job the preview shows: the dialog turns it. */
  readonly previewIndex = signal(0);
  readonly run = signal<RunState>(IDLE_RUN);
  /** What the last preview or plot left out or replaced. */
  readonly notes = signal<PlotNotes | null>(null);
  /** True when `notes` come from a plot that ran, not from a preview. */
  readonly notesFromPlot = signal(false);

  private penBytes: Uint8Array | null = null;
  private readonly penCache = new Map<string, Uint8Array>();
  private previewId = 0;
  private runId = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly options: PlotControllerOptions;
  private plotNames: string[] = [];

  constructor(options: PlotControllerOptions) {
    this.options = options;
  }

  // ------------------------------------------------------------------------------------------------ what the choices make

  readonly sheets = computed<readonly PlotSheetInfo[]>(() => this.info()?.sheets ?? []);

  readonly board = computed(() => this.options.board?.() ?? null);

  /** The sheets the job plots, or the one model page. */
  readonly pages = computed<{ name: string; widthMm: number; heightMm: number }[]>(() => {
    const settings = this.settings();
    if (settings.target === 'model') return [{ name: this.board()?.name ?? 'Model', ...paperOf(settings.paper, settings.orientation) }];
    return chosenSheets(settings, this.sheets(), this.options.openSheet()).map((s) => ({ name: s.name, widthMm: s.widthMm, heightMm: s.heightMm }));
  });

  readonly problems = computed<PlotProblem[]>(() =>
    problemsOf(this.settings(), this.sheets(), this.options.openSheet(), { screenBox: this.screenBox(), windowBox: this.windowBox() }),
  );

  /** What a PNG makes of each page, said before the plot (D16). Empty unless the format is PNG. */
  readonly pngReports = computed<{ name: string; report: PngReport; highest: number }[]>(() => {
    const settings = this.settings();
    if (settings.format !== 'png') return [];
    return this.pages().map((page) => ({ name: page.name, report: pngReport(page.widthMm, page.heightMm, settings.dpi), highest: highestDpi(page.widthMm, page.heightMm) }));
  });

  readonly pngBlocked = computed(() => this.pngReports().some((r) => !r.report.ok));

  /** The names of the files the plot will make. */
  readonly fileNames = computed<string[]>(() => {
    const names = this.pages().map((p) => p.name);
    return plotFileNames(this.fileStem(), this.options.drawingName(), names, this.settings().format);
  });

  readonly job = computed<PlotJob | null>(() => {
    // `penState` is read so that the job is made again when a table arrives.
    this.penState();
    const settings = this.settings();
    if (settings.penId !== '' && this.penState() === 'loading') return null;
    return buildJob({
      settings,
      sheets: this.sheets(),
      openName: this.options.openSheet(),
      model: { screenBox: this.screenBox(), windowBox: this.windowBox(), owner: this.board()?.owner },
      penBytes: this.penBytes,
      title: this.title(),
    });
  });

  readonly canPlot = computed(() => this.job() !== null && !this.pngBlocked() && this.run().state !== 'running' && this.problems().length === 0);

  title(): string {
    return this.options.drawingName().replace(/\.(dwg|dxf)$/i, '') || 'Mercator';
  }

  // ------------------------------------------------------------------------------------------------ opening

  /** The dialog opens: the sheets are asked for, the last choices of this drawing are read, the account's pen tables listed. */
  open(): void {
    const settings = loadPlotSettings(this.options.storage ?? safeStorage(), this.options.drawingKey());
    const board = this.board();
    // A design's dialog opens on what is in view, a board or a sheet, whatever was plotted last.
    this.settings.set(board === null ? settings : { ...settings, target: board.inView ? 'model' : 'sheets' });
    this.run.set(IDLE_RUN);
    this.previewIndex.set(0);
    this.options.post({ type: 'plotOpen' });
    void this.refreshPenTables();
  }

  async refreshPenTables(): Promise<void> {
    this.penTables.set(await listPenTables());
    await this.resolvePen();
  }

  /** The dialog closes: a running plot stops, a preview that is made is not wanted any more. */
  close(): void {
    this.cancel();
    this.clearTimer();
    if (this.preview().state === 'busy') this.cancelPreview();
    this.setPreview(IDLE_PREVIEW);
  }

  // ------------------------------------------------------------------------------------------------ the choices

  update(patch: Partial<PlotSettings>): void {
    const before = this.settings();
    const next = { ...before, ...patch };
    this.settings.set(next);
    savePlotSettings(this.options.storage ?? safeStorage(), this.options.drawingKey(), next);
    if (next.penId !== before.penId || (next.penId === NAMED_PEN && next.sheetScope !== before.sheetScope)) void this.resolvePen();
    this.keepIndexInRange();
    this.schedulePreview();
  }

  toggleSheet(name: string, on: boolean): void {
    const names = new Set(this.settings().sheetNames);
    if (on) names.add(name);
    else names.delete(name);
    this.update({ sheetNames: [...names] });
  }

  setScreenBox(box: Box | null): void {
    this.screenBox.set(box);
    if (this.settings().modelArea === 'screen') this.schedulePreview();
  }

  setWindowBox(box: Box | null): void {
    this.windowBox.set(box);
    if (this.settings().modelArea === 'window') this.schedulePreview();
  }

  turnPage(by: number): void {
    const count = this.pages().length;
    if (count === 0) return;
    this.previewIndex.set(Math.min(count - 1, Math.max(0, this.previewIndex() + by)));
    this.schedulePreview(0);
  }

  private keepIndexInRange(): void {
    const count = this.pages().length;
    if (this.previewIndex() >= count) this.previewIndex.set(Math.max(0, count - 1));
  }

  // ------------------------------------------------------------------------------------------------ the pen table

  /** The sheets' own named table, when the choice is "the one the drawing names": the first chosen sheet that names one. */
  namedPenTable(): string | null {
    const settings = this.settings();
    const sheets = settings.target === 'model' ? [] : chosenSheets(settings, this.sheets(), this.options.openSheet());
    return sheets.map((s) => s.penTableName).find((n): n is string => n !== null) ?? null;
  }

  /** The account's table the drawing names: its file name or its name without the extension, whatever the capitals. */
  tableNamed(name: string): PenTableEntry | null {
    const wanted = name.toLowerCase();
    const bare = wanted.replace(/\.(ctb|stb)$/, '');
    return this.penTables().find((t) => t.name.toLowerCase() === wanted || t.name.toLowerCase().replace(/\.(ctb|stb)$/, '') === bare) ?? null;
  }

  /** The table the choice stands for; null for none, or when the drawing names one the account does not have. */
  chosenEntry(): PenTableEntry | null {
    const { penId } = this.settings();
    if (penId === '') return null;
    if (penId === NAMED_PEN) {
      const named = this.namedPenTable();
      return named === null ? null : this.tableNamed(named);
    }
    return this.penTables().find((t) => t.id === penId) ?? null;
  }

  private async resolvePen(): Promise<void> {
    const { penId } = this.settings();
    if (penId === '') {
      this.penBytes = null;
      this.penState.set('none');
      return;
    }
    const entry = this.chosenEntry();
    if (entry === null) {
      // A table that is not in the account: the plot says so, and plots without a pen table until it is added.
      this.penBytes = null;
      this.penState.set(penId === NAMED_PEN ? 'missing' : 'failed');
      return;
    }
    this.penState.set('loading');
    let bytes = this.penCache.get(entry.id) ?? null;
    if (bytes === null) {
      bytes = await fetchPenTable(entry);
      if (bytes !== null) this.penCache.set(entry.id, bytes);
    }
    // The choice may have moved on while the file came.
    if (this.chosenEntry()?.id !== entry.id) return;
    this.penBytes = bytes;
    this.penState.set(bytes === null ? 'failed' : 'ready');
    this.schedulePreview();
  }

  /** The bytes of a pen table the account does not hold in the list yet (a new one the editor saved): the next list has it. */
  forgetPenTable(id: string): void {
    this.penCache.delete(id);
  }

  // ------------------------------------------------------------------------------------------------ the preview

  schedulePreview(delay = this.options.previewDelayMs ?? PREVIEW_DELAY_MS): void {
    this.clearTimer();
    if (this.info() === null) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.requestPreview();
    }, delay);
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Asks the worker for the picture of the page being looked at; the worker stops an older one that is still being made. */
  requestPreview(): void {
    const job = this.job();
    if (job === null || this.problems().length > 0) {
      this.setPreview({ ...this.preview(), state: 'idle', message: null, reason: null });
      return;
    }
    const id = ++this.previewId;
    this.setPreview({ ...this.preview(), state: 'busy', reason: null, message: null, index: this.previewIndex() });
    this.options.post({ type: 'plotPreview', id, job, index: Math.min(this.previewIndex(), job.sheets.length - 1) });
  }

  private cancelPreview(): void {
    this.options.post({ type: 'plotCancel', id: this.previewId });
    this.previewId++;
  }

  private setPreview(next: PreviewState): void {
    const old = this.preview();
    if (old.url !== null && old.url !== next.url) URL.revokeObjectURL(old.url);
    this.preview.set(next);
  }

  // ------------------------------------------------------------------------------------------------ the plot

  start(): void {
    const job = this.job();
    if (job === null || !this.canPlot()) return;
    this.plotNames = this.fileNames();
    const id = ++this.runId;
    this.run.set({ state: 'running', fraction: 0, phase: 'fonts', sheet: 0, sheets: job.sheets.length, reason: null, message: null });
    // A preview that is still being made would only slow the plot down.
    this.clearTimer();
    if (this.preview().state === 'busy') this.cancelPreview();
    this.options.post({ type: 'plot', id, job });
  }

  cancel(): void {
    if (this.run().state !== 'running') return;
    this.options.post({ type: 'plotCancel', id: this.runId });
    this.run.set(IDLE_RUN);
  }

  // ------------------------------------------------------------------------------------------------ the worker's answers

  handle(response: PlotResponse): boolean {
    switch (response.type) {
      case 'plotInfo':
        this.info.set(response.info);
        this.keepIndexInRange();
        void this.resolvePen();
        this.schedulePreview(0);
        return true;
      case 'plotProgress':
        if (response.id === this.runId && this.run().state === 'running') {
          this.run.update((r) => ({ ...r, fraction: response.fraction, phase: response.phase, sheet: response.sheet, sheets: response.sheets }));
        }
        return true;
      case 'plotPreviewed': {
        if (response.id !== this.previewId) return true;
        this.setPreview({ state: 'ready', url: URL.createObjectURL(response.picture), widthPx: response.widthPx, heightPx: response.heightPx, index: this.previewIndex(), reason: null, message: null });
        if (!this.notesFromPlot()) this.notes.set(response.notes);
        return true;
      }
      case 'plotDone': {
        if (response.id !== this.runId) return true;
        this.run.set({ ...IDLE_RUN, state: 'done', fraction: 1, sheets: this.run().sheets });
        this.notes.set(response.notes);
        this.notesFromPlot.set(true);
        this.deliver(response.files);
        return true;
      }
      case 'plotFailed': {
        if (response.id === this.runId && this.run().state === 'running') {
          this.run.set(response.cancelled ? IDLE_RUN : { ...IDLE_RUN, state: 'failed', reason: response.reason, message: response.message });
        } else if (response.id === this.previewId && !response.cancelled) {
          this.setPreview({ ...this.preview(), state: 'failed', reason: response.reason, message: response.message });
        }
        return true;
      }
    }
  }

  /** Hands the files to the browser, named as the dialog said. */
  private deliver(files: readonly PlotFile[]): void {
    const download = this.options.download ?? downloadInBrowser;
    files.forEach((file, i) => download(file.blob, this.plotNames[i] ?? file.name));
  }
}

function safeStorage(): SettingsStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
