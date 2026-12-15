import { signal } from '@angular/core';
import { annotationContext } from '../worker/annotations/annotation-context';
import type { AnnotContext, CoordinateRow, LegendItem, ShapeLookup } from '@mintplayer/mercator-annotate';
import { checkBoundaryPlan, type BlockInfo, type PlanFinding, type SelectedEntity, type SheetViewFacts, type TextStyleSpec, type TypedNumberRow } from '@mintplayer/mercator-snap';
import { workerFonts } from '../fonts/drawing-fonts';
import type { ViewRequest } from '../view.protocol';
import type { AnnotateAnswer, AnnotateQuery, AnnotateResponse } from '../worker/annotations/annotate.protocol';
import { AnnotatePageHost } from './annotate-page-host';

// The page's side of dimensions, leaders, labels, tables, the panel of typed numbers and the check of a boundary plan (annotation PRD
// D4 to D8, D12, D23; M4, M10, M11, M14): what the worker says is kept here, the questions go to it, and the viewer reads the rest.

/** What this needs of the viewer. */
export interface AnnotateViewerOptions {
  send(request: ViewRequest): void;
  /** The geometry of the shapes a link can name, from the snaps the page holds. */
  shapes: ShapeLookup;
  textStyles(): readonly TextStyleSpec[];
  blocks(): readonly BlockInfo[];
  currentTextStyle(): string | null;
  /** The views of the active sheet for the north arrow and the scale bar: each with its handle, its scale n of 1:n, the turn of north and its frame. None in model space. */
  views(): readonly SheetViewFacts[];
  /** The marks on the screen changed: the overlay is drawn again. */
  marksChanged(): void;
  /** The notice the worker asked for, by its message key (said once per drawing). */
  notice(key: string): void;
}

/** A typed number's mark on the screen (D23): the dimension's id and where its text stands. Never drawn on paper. */
export interface TypedMark {
  readonly id: string;
  readonly at: readonly [number, number];
}

/** What the check before plotting shows: the findings, as the decree's list gives them (D12). */
export interface PlotCheckResult {
  readonly findings: readonly PlanFinding[];
  readonly present: readonly string[];
}

export class AnnotateViewer {
  readonly host: AnnotatePageHost;
  /** The rows of the typed numbers' panel, and the marks on the screen. */
  readonly rows = signal<readonly TypedNumberRow[]>([]);
  readonly marks = signal<readonly TypedMark[]>([]);
  readonly reading = signal(false);
  /** Whether the drawing has dimensions at all: the typed numbers are only read when it has. */
  private hasDimensions = false;
  private panelOpen = false;
  private seq = 0;
  private readonly waiting = new Map<number, (answer: AnnotateAnswer) => void>();
  private typedSeq = 0;

  constructor(private readonly options: AnnotateViewerOptions) {
    this.host = new AnnotatePageHost((query) => this.ask(query), options.shapes);
    this.host.setContextProvider(() => this.context());
    this.host.setViews(() => options.views());
  }

  /** The builder's context: the page's own text engine and the drawing's text styles, for the preview while a dimension is placed. */
  private context(): AnnotContext {
    const styles = this.options.textStyles().map((style) => ({
      name: style.name,
      filename: style.font,
      bigFontFilename: style.bigFont === '' ? undefined : style.bigFont,
      width: style.widthFactor,
      obliqueAngle: style.oblique,
      height: style.fixedHeight,
    }));
    return annotationContext(workerFonts().engine, styles, new Set(this.options.blocks().map((block) => block.name)), this.options.currentTextStyle() ?? 'Standard');
  }

  /** A new drawing opens: nothing of the old one is true. */
  reset(): void {
    this.rows.set([]);
    this.marks.set([]);
    this.reading.set(false);
    this.hasDimensions = false;
    this.host.reset();
    for (const resolve of this.waiting.values()) resolve({ kind: 'legend', items: [] });
    this.waiting.clear();
  }

  /** The panel is open or closed: open, it follows the dimensions. */
  panel(open: boolean): void {
    this.panelOpen = open;
    if (open) this.refreshTyped();
  }

  receive(message: AnnotateResponse): void {
    switch (message.type) {
      case 'annotateSnapshot':
        this.host.take(message.snapshot);
        this.hasDimensions = message.snapshot.lastDimension !== null;
        // The dimensions changed or may have: the panel and the marks follow, once per snapshot (the worker sends one after the edits settle).
        if (this.hasDimensions || this.rows().length > 0) this.refreshTyped();
        return;
      case 'annotateAnswer':
        this.waiting.get(message.seq)?.(message.answer);
        this.waiting.delete(message.seq);
        return;
      case 'annotateNotice':
        this.options.notice(message.key);
        return;
    }
  }

  /** Asks the worker; the answer has the same `seq`. */
  ask(query: AnnotateQuery): Promise<AnnotateAnswer> {
    const seq = ++this.seq;
    return new Promise((resolve) => {
      this.waiting.set(seq, resolve);
      this.options.send({ type: 'annotate', seq, query });
    });
  }

  /** The rows and the marks, read again by the worker. Only the newest answer counts. */
  refreshTyped(): void {
    const mine = ++this.typedSeq;
    this.reading.set(true);
    void this.ask({ kind: 'typedNumbers' }).then((answer) => {
      if (mine !== this.typedSeq || answer.kind !== 'typedNumbers') return;
      this.rows.set(answer.rows);
      this.marks.set(answer.marks);
      this.reading.set(false);
      this.options.marksChanged();
    });
  }

  /** What the drawing uses, for the legend: read when the legend command starts. */
  async legend(): Promise<void> {
    const answer = await this.ask({ kind: 'legend' });
    if (answer.kind === 'legend') this.host.setLegend(answer.items as readonly LegendItem[]);
  }

  /** The shapes with these handles as the selection takes them (with their cells): what a click on a finding of the check selects. */
  async locate(handles: readonly string[]): Promise<readonly SelectedEntity[]> {
    const answer = await this.ask({ kind: 'locate', handles });
    return answer.kind === 'locate' ? answer.entities : [];
  }

  /** The check before plotting, for the parcels among these shapes. */
  async check(parcels: readonly string[], coordinateSystem: string | null): Promise<PlotCheckResult> {
    const answer = await this.ask({ kind: 'plan', parcels, coordinateSystem });
    return answer.kind === 'plan' ? { findings: checkBoundaryPlan(answer.data), present: [] } : { findings: [], present: [] };
  }

  /** The rows a table of coordinates takes, from the survey points a selection holds (asked by `prefetch`). */
  rowsOf(handles: readonly string[]): readonly CoordinateRow[] {
    return this.host.pointRows(handles);
  }
}
