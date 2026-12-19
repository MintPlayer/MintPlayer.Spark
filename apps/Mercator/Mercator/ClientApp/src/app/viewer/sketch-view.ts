import { afterNextRender, contentChild, DestroyRef, Directive, ElementRef, inject, input, signal } from '@angular/core';
import { joinedBox, TiledView, VIEW_BUDGETS, viewIndexOf, type View, type ViewEvictor, type ViewHolder, type ViewportView } from '@mintplayer/mercator-render';
import type { AxesOverlay } from './ucs-view';
import type { OpenedLayout } from './view.protocol';
import type { SheetInfo } from './sheets/sheet-info';
import type { SheetOverlay } from './sheets/sheet-views';

/** What a sketch's pane holds: the element its presses come through, and the canvas the pointer is over. */
export interface SketchElements {
  readonly host: HTMLElement;
  readonly canvas: HTMLCanvasElement;
}

type Box = [minX: number, minY: number, maxX: number, maxY: number];

/** A sketch on screen: what a frame draws. */
export type ShownSketch = SketchView & { layout: OpenedLayout; tiled: TiledView; elements: SketchElements };

/** Where the renderer's canvas stands over a pane, in CSS percentages of it: the pane shows its bottom-left part. */
export interface StageStyle {
  readonly width: string;
  readonly height: string;
}

/** What a sketch shows: model space, a board in a layout of its own (multi-board PRD D2), which is drawn as model space is, or a sheet. */
export type SketchKind = 'model' | 'board' | 'sheet';

/**
 * A sketch as its pane shows it (PRD §5.56, D87): a layout, model space or a paper one, with its tiles, the camera on it
 * and what describes that view. The viewer draws it, and holds everything there is one of: the worker, the renderer, the
 * commands and the selection.
 */
export class SketchView implements ViewHolder {
  /** Its layout: model space's once the drawing has opened. */
  layout: OpenedLayout | null = null;
  /** The layout's tiles: model space's from the opening on, a paper layout's while its pane is on screen (D90). */
  tiled: TiledView | null = null;
  /** The box of what this session drew and changed in it (§5.33), which the layout's own extent, from the opening, may lack. */
  edits: Box | null = null;
  /** A paper layout's viewports, once the worker has read them (§5.23), and whether it was asked. */
  viewports: ViewportView[] | null = null;
  asked = false;
  /** A paper layout's sheet: its paper and its views, as the worker read them and as a gesture of the user has them now (annotation PRD D9). */
  sheet: SheetInfo | null = null;
  /** The views' frames and grips on screen, in this view's CSS pixels (annotation PRD M5). */
  readonly sheetOverlay = signal<SheetOverlay | null>(null);
  elements: SketchElements | null = null;
  /** Whether its pane is on screen: not closed, and not behind another tab. */
  visible = false;
  /** Whether the next frame draws it (D86). */
  dirty = true;
  /**
   * Whether it still shows the whole layout (§5.51): a pane takes its size after its sketch opens, and the fit follows it
   * until the user chooses a view or touches the drawing.
   */
  fitting = true;
  /** The fit takes what was drawn since it opened too: a board the page put in an empty enclosure (command UI PRD D56). */
  fitsDrawn = false;
  detachGestures: (() => void) | undefined;
  /** GRID's lines (§5.39) as one SVG path, and the active system's axes (styles PRD D38), in this view's CSS pixels. */
  readonly grid = signal('');
  readonly axes = signal<AxesOverlay | null>(null);
  private view: View = { x: 0, y: 0, pixel: 1 };
  /** A board seen from below (docs/mercator_pcb_quality_PRD.md Q-D24): the pane's own, whatever view is put in it. */
  readonly below = signal(false);
  /** Whether the pane's own canvas holds a copy of a frame. */
  private copied = false;

  /** `shown` is told when its pane's content is on the page, and what it answers is called when that goes. */
  constructor(
    readonly kind: SketchKind,
    private readonly shown: (sketch: SketchView, elements: SketchElements) => () => void,
  ) {
    this.model = kind !== 'sheet';
  }

  /** Drawn as model space is, dark and without paper: model space itself, or a board. */
  readonly model: boolean;

  attach(elements: SketchElements): () => void {
    this.elements = elements;
    const gone = this.shown(this, elements);
    return () => {
      // A pane made again meanwhile has its own elements.
      if (this.elements === elements) this.elements = null;
      gone();
    };
  }

  getView(): View {
    return this.below() ? { ...this.view, mirror: true } : { ...this.view };
  }

  /** A view the user chose: it no longer follows the pane's size. */
  setView(view: View): void {
    this.fitting = false;
    this.place(view);
  }

  /** A view the viewer chose, as a fit is. */
  place(view: View): void {
    const { mirror: _, ...own } = view;
    this.view = own;
  }

  /** The box of everything in it, what this session drew too; null for an empty one. */
  extent(): Box | null {
    // A sheet shows its paper whole, whatever its cells hold (annotation PRD D9).
    const paper = this.sheet?.sheet?.paper;
    if (paper !== undefined) return [paper[0], paper[1], paper[2], paper[3]];
    const opened = this.tiled?.index.extent ?? null;
    return opened === null || this.edits === null ? (opened ?? this.edits) : joinedBox(opened, this.edits);
  }

  /** Its tiles, made when it comes on screen, with the keys the renderer knows them by (§5.23). */
  open(evictor: ViewEvictor): void {
    const layout = this.layout;
    if (layout !== null) this.tiled ??= new TiledView(viewIndexOf(layout.cells, this.model ? layout.rasters : []), evictor, VIEW_BUDGETS, `${layout.owner}/`);
  }

  /** A layout off the screen holds no tiles (D90); its camera stays. Model space's are the viewports' too. */
  release(): void {
    if (this.kind === 'model') return;
    this.tiled?.release();
    this.tiled = null;
    this.viewports = null;
    this.sheet = null;
    this.asked = false;
  }

  /** Its pane's canvas at its size on screen, in device pixels; false when it has none there. */
  measure(ratio: number): boolean {
    const canvas = this.elements?.canvas;
    this.visible = canvas !== undefined && canvas.clientWidth > 0 && canvas.clientHeight > 0;
    if (canvas === undefined || !this.visible) return false;
    const width = Math.max(1, Math.round(canvas.clientWidth * ratio));
    const height = Math.max(1, Math.round(canvas.clientHeight * ratio));
    // Setting either empties the canvas, so a size that did not change is left alone.
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    return true;
  }

  isShown(): this is ShownSketch {
    return this.visible && this.layout !== null && this.tiled !== null && this.elements !== null;
  }

  /** Takes the frame the renderer just drew for it in the bottom-left part of its canvas (D85). */
  copy(stage: HTMLCanvasElement): void {
    const canvas = this.elements?.canvas;
    const context = canvas?.getContext('2d');
    if (canvas === undefined || !context) return;
    context.drawImage(stage, 0, stage.height - canvas.height, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
    this.copied = true;
  }

  /** The renderer's canvas stands in this pane now: the copy over it goes. */
  uncover(): void {
    const canvas = this.elements?.canvas;
    if (!this.copied || canvas === undefined) return;
    canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
    this.copied = false;
  }
}

/** A canvas's size in device pixels. */
type Size = Pick<HTMLCanvasElement, 'width' | 'height'>;

/** The size the renderer's canvas needs for these panes: the largest width and the largest height among them. */
export function stageSize(panes: readonly Size[]): Size {
  return {
    width: Math.max(1, ...panes.map((pane) => pane.width)),
    height: Math.max(1, ...panes.map((pane) => pane.height)),
  };
}

/** The renderer's canvas over a pane smaller than it, so that one device pixel stays one. */
export function stageStyle(stage: Size, pane: Size): StageStyle {
  return {
    width: `${(stage.width / pane.width) * 100}%`,
    height: `${(stage.height / pane.height) * 100}%`,
  };
}

/** Ties a pane's content to its sketch: the canvas marked `#canvas` in it, for as long as it is on the page. */
@Directive({ selector: '[appSketchPane]' })
export class SketchPaneDirective {
  readonly appSketchPane = input.required<SketchView>();
  private readonly canvas = contentChild.required<ElementRef<HTMLCanvasElement>>('canvas');

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    let gone: (() => void) | undefined;
    afterNextRender(() => {
      gone = this.appSketchPane().attach({ host, canvas: this.canvas().nativeElement });
    });
    inject(DestroyRef).onDestroy(() => gone?.());
  }
}
