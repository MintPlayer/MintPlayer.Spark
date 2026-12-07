import { computed, signal } from '@angular/core';
import type { StyleLayerSettings } from '@mintplayer/mercator-snap';
import type { DrawingKind, StyleLayerRefusal, StyleOp, StyleResult, StyleRow } from './style-protocol';
import type { ViewRequest } from './view.protocol';

/** What the host needs of the page that owns it. */
export interface StyleDrawingPage {
  send(request: ViewRequest): void;
  /** Makes the layer the one new shapes go on. */
  setCurrentLayer(name: string): void;
  /** Shows [minX, minY, maxX, maxY] in the view. */
  zoomToBox(box: readonly number[]): void;
  /** A line in the command strip, and a note in the session's notifications. */
  say(text: string): void;
  /** Translates a key. */
  t(key: string): string;
}

/** The layer dialog's state: the name it opens with, or the layer it edits; and why the last try was refused. */
export interface StyleLayerDialog {
  readonly name: string;
  /** The layer being edited, or null for a new one. */
  readonly layer: string | null;
  readonly settings: StyleLayerSettings;
}

const NEW_SETTINGS: StyleLayerSettings = { kind: 'symbol', size: 'print', display: 'printed', rotatable: false, north: false };

/** A box a little larger than the item, and never empty, to zoom to. */
export function paddedBox(box: readonly [number, number, number, number]): [number, number, number, number] {
  const pad = Math.max(box[2] - box[0], box[3] - box[1]) * 0.15 || 1;
  return [box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad];
}

/**
 * The page's side of a style drawing (docs/mercator_styles_symbols_PRD.md D5, D23, M3, M14): its kind, the Styles panel's
 * rows, the "Add layer" dialog and the .lin and .pat files. A plain class with signals, so the viewer owns one and the
 * Styles panel and the dialog read it; the worker does the work (`style-ops.ts`).
 */
export class StyleDrawingHost {
  readonly kind = signal<DrawingKind>('Drawing');
  readonly isStyleDrawing = computed(() => this.kind() === 'StyleDrawing');
  readonly rows = signal<StyleRow[]>([]);
  /** The dialog, or null while it is closed. */
  readonly dialog = signal<StyleLayerDialog | null>(null);
  /** The refusal of the dialog's last try, or null. */
  readonly dialogRefusal = signal<StyleLayerRefusal | null>(null);
  /** Whether the drawing can be changed: the starter is read-only (D46). */
  readonly readOnly = signal(false);

  private seq = 0;
  private readonly waiting = new Map<number, (result: StyleResult) => void>();
  private asking: ((refusal: StyleLayerRefusal | 'cancelled' | null) => void) | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly page: StyleDrawingPage) {}

  /** The worker opened the drawing. */
  opened(kind: DrawingKind): void {
    this.kind.set(kind);
    if (kind === 'StyleDrawing') this.refresh();
  }

  /** The worker answered a request. */
  receive(message: { seq: number; result: StyleResult }): void {
    const done = this.waiting.get(message.seq);
    this.waiting.delete(message.seq);
    if (message.result.op === 'items') this.rows.set(message.result.rows);
    done?.(message.result);
  }

  private request(op: StyleOp): Promise<StyleResult> {
    return new Promise((resolve) => {
      const seq = ++this.seq;
      this.waiting.set(seq, resolve);
      this.page.send({ type: 'styles', seq, op });
    });
  }

  /** The items again, soon: an edit, an undo or another tab's save may have changed them. */
  changed(): void {
    if (!this.isStyleDrawing()) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.refresh(), 250);
  }

  refresh(): void {
    if (this.isStyleDrawing()) void this.request({ op: 'items' });
  }

  /**
   * "Add layer" in a style drawing (D5): opens the dialog with the name typed so far, and resolves once the layer is
   * added (null), or the dialog was closed ('cancelled').
   */
  askLayer(name: string): Promise<StyleLayerRefusal | 'cancelled' | null> {
    this.asking?.('cancelled');
    this.dialogRefusal.set(null);
    this.dialog.set({ name, layer: null, settings: NEW_SETTINGS });
    return new Promise((resolve) => (this.asking = resolve));
  }

  /** The layer's settings edited later (D5). */
  editLayer(row: StyleRow): void {
    this.dialogRefusal.set(null);
    this.dialog.set({ name: row.name, layer: row.layer, settings: { kind: row.kind, size: row.size, display: row.display, rotatable: row.rotatable, north: row.north } });
  }

  /** The dialog's OK. A refusal keeps it open, with the reason. */
  async confirmLayer(name: string, settings: StyleLayerSettings): Promise<void> {
    const dialog = this.dialog();
    if (dialog === null) return;
    if (dialog.layer !== null) {
      await this.request({ op: 'setSettings', layer: dialog.layer, settings });
      this.dialog.set(null);
      this.refresh();
      return;
    }
    const result = await this.request({ op: 'addLayer', name, settings });
    const refused = result.op === 'addLayer' ? result.refused : 'invalid';
    this.dialogRefusal.set(refused);
    if (refused !== null) return;
    // The new item is the one drawn next: its shapes, hotspot and snap points go on its layer.
    this.page.setCurrentLayer(name.trim());
    this.dialog.set(null);
    this.asking?.(null);
    this.asking = null;
    this.refresh();
  }

  /** The dialog closed without a layer. */
  cancelLayer(): void {
    this.dialog.set(null);
    this.asking?.('cancelled');
    this.asking = null;
  }

  /** Clicking an item: its layer takes the new shapes, and the view shows it. */
  select(row: StyleRow): void {
    this.page.setCurrentLayer(row.name);
    if (row.box !== null) this.page.zoomToBox(paddedBox(row.box));
  }

  /** A `.lin` or `.pat` file's text (M14), or Pythagoras' `.lib` (D48, M17), becomes items, as one command. */
  async importFile(file: File): Promise<void> {
    const result = /\.lib$/i.test(file.name)
      ? await this.request({ op: 'importFile', format: 'lib', bytes: new Uint8Array(await file.arrayBuffer()) })
      : await this.request({ op: 'importFile', format: /\.pat$/i.test(file.name) ? 'pat' : 'lin', text: await file.text() });
    if (result.op !== 'importFile') return;
    const skipped = result.unreadable + result.refused;
    const parts = [`${this.page.t('app.styleImportAdded')}: ${result.added}`];
    if (skipped > 0) parts.push(`${this.page.t('app.styleImportSkipped')}: ${skipped}`);
    if (result.dropped > 0) parts.push(`${this.page.t('app.styleImportDropped')}: ${result.dropped}`);
    this.page.say(parts.join(' · '));
    this.refresh();
  }

  /** The drawing's line styles or patterns as a file to download (M14). */
  async exportFile(format: 'lin' | 'pat', baseName: string): Promise<void> {
    const result = await this.request({ op: 'exportFile', format });
    if (result.op !== 'exportFile') return;
    if (result.count === 0) {
      this.page.say(this.page.t('app.styleExportNone'));
      return;
    }
    const url = URL.createObjectURL(new Blob([result.text], { type: 'text/plain' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${baseName.replace(/[\\/:*?"<>|]/g, '_') || 'styles'}.${format}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    this.page.say(`${this.page.t('app.styleExported')}: ${result.count}`);
  }
}
