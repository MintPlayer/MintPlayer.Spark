import { DOCUMENT } from '@angular/common';
import { afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, effect, ElementRef, inject, input, signal, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MASK_COLORS, SILK_COLORS, type Board3D, type Board3DLayer } from '@mintplayer/mercator-pcb';
import { SceneNode, Viewer3D, writeGlb, type Rgba, type ViewName } from '@mintplayer/mercator-view3d';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { Board3DFacts } from '../annotate/annotation.protocol';
import { DrawingFilesService } from '../files/drawing-files.service';
import { downloadFile } from '../images/image-export-delivery';
import { drawingBaseName } from '../plot/plot-settings';
import { ModelCache } from './board3d-models';
import { BOARD3D_LAYERS, boardScene } from './board3d-scene';

/** What the 3D window asks of the drawing's viewer: the board as the worker reads it now, and the colours set in the design. */
export interface Board3DSource {
  board3d(): Promise<Board3DFacts>;
  setBoardColors(mask: string, silk: string): void;
  /** The drawing's name, which the exports take. */
  name(): string;
  /** The lines of the design's enclosure, x0, y0, x1, y1 each, on the board's plane (docs/mercator_command_ui_PRD.md D58); none without one. */
  enclosureRuns(): readonly number[];
}

/** The colour of the enclosure's lines round the board. */
const ENCLOSURE_COLOR: Rgba = [0.62, 0.68, 0.82, 1];

/** The views the window offers, in its row of buttons, with their names. */
export const BOARD3D_VIEWS: readonly { readonly view: ViewName; readonly key: string }[] = [
  { view: 'iso', key: 'app.pcbBoard3dViewIso' },
  { view: 'top', key: 'app.pcbBoard3dViewTop' },
  { view: 'bottom', key: 'app.pcbBoard3dViewBottom' },
  { view: 'front', key: 'app.pcbBoard3dViewFront' },
  { view: 'back', key: 'app.pcbBoard3dViewBack' },
  { view: 'left', key: 'app.pcbBoard3dViewLeft' },
  { view: 'right', key: 'app.pcbBoard3dViewRight' },
];

/** The layers' names on their switches. */
export const BOARD3D_LAYER_KEYS: Readonly<Record<Board3DLayer, string>> = {
  board: 'app.pcbBoard3dLayerBoard',
  copper: 'app.pcbBoard3dLayerCopper',
  mask: 'app.pcbBoard3dLayerMask',
  silk: 'app.pcbBoard3dLayerSilk',
  parts: 'app.pcbBoard3dLayerParts',
};

/** How long the window waits after an edit before it draws the board again: a run of edits is drawn once. */
const REFRESH_MS = 300;

/** A colour's name as the selects show it: `matteBlack` is `app.pcbColorMatteBlack`. */
export const colorKey = (name: string): string => `app.pcbColor${name.charAt(0).toUpperCase()}${name.slice(1)}`;

/**
 * The 3D window (docs/mercator_pcb_PRD.md §5.10 T7, D20): the board in 3D, turned with the mouse or a finger (orbit, pan, zoom), seen
 * from the named views, with switches for its layers, the mask's and silkscreen's colours of the design, and its exports: the view as
 * PNG and the board as `.glb`. The parts' models are read once and kept; a part whose model cannot be read keeps its box, and the
 * window says which. The board is drawn again after each edit of the design.
 */
@Component({
  selector: 'app-pcb-board3d-panel',
  imports: [BsButtonTypeDirective, BsCheckboxComponent, BsFormComponent, BsSelectComponent, BsSelectOption, FormsModule, SparkIconComponent, TranslateKeyPipe],
  templateUrl: './pcb-board3d-panel.component.html',
  styleUrl: './pcb-board3d-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcbBoard3dPanelComponent {
  private readonly files = inject(DrawingFilesService);

  readonly viewer = input.required<Board3DSource>();
  /** The design's edits so far: each change draws the board again. */
  readonly edits = input(0);

  protected readonly colors = Color;
  protected readonly views = BOARD3D_VIEWS;
  protected readonly layers = BOARD3D_LAYERS;
  protected readonly layerKeys = BOARD3D_LAYER_KEYS;
  protected readonly maskColors = MASK_COLORS;
  protected readonly silkColors = SILK_COLORS;
  protected readonly colorKey = colorKey;

  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly board3d = viewChild.required<ElementRef<HTMLElement>>('board3d');
  private readonly document = inject(DOCUMENT);
  /**
   * Full screen (followups PRD D10): the window, tools and all, through the browser's Fullscreen API. Hidden where there is
   * none (iPhone Safari has it for video only).
   */
  protected readonly fullScreenAvailable = this.document.fullscreenEnabled === true;
  /** Whether this window is in full screen: kept from the browser's event, since Esc leaves it without the button. */
  protected readonly fullScreen = signal(false);
  /** Null until the first board is drawn, and when the browser has no WebGL2. */
  private view: Viewer3D | null = null;
  /** The board's scene: the layers' nodes, under the viewer's root once there is a viewer. */
  private readonly scene = new SceneNode();
  private layerNodes: ReadonlyMap<Board3DLayer, SceneNode> = new Map();
  /** The enclosure's lines: beside the board's scene and not in it, so the view frames the board, and the `.glb` is the board's alone. */
  private readonly enclosure = new SceneNode();
  protected readonly hasEnclosure = computed(() => this.viewer().enclosureRuns().length > 0);
  protected readonly enclosureShown = signal(true);
  private framed = false;
  /** The user turned, panned or zoomed the view: a resize keeps their view rather than framing the board again. */
  private moved = false;
  private generation = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly cache = new ModelCache((drawing, file) => this.files.download(drawing, file));

  /** The board as last read; undefined while the first is read, null for a drawing that is no design. */
  protected readonly board = signal<Board3D | null | undefined>(undefined);
  /** A design with nothing on its board yet (no outline, no part placed): the window says how to start one, not an empty picture. */
  protected readonly empty = computed(() => {
    const board = this.board();
    return board !== null && board !== undefined && board.items.length === 0;
  });
  protected readonly unsupported = signal(false);
  protected readonly hidden = signal<ReadonlySet<Board3DLayer>>(new Set());
  protected readonly orthographic = signal(false);
  protected readonly mask = signal('');
  protected readonly silk = signal('');
  /** The parts whose model could not be read: they show their box. */
  protected readonly missing = signal<readonly string[]>([]);
  protected readonly loadingModels = signal(false);

  constructor() {
    const destroyed = inject(DestroyRef);
    afterNextRender(() => {
      try {
        this.view = new Viewer3D(this.canvas().nativeElement, { background: [0.16, 0.17, 0.19, 1] });
      } catch {
        // No WebGL2: the window says so instead.
        this.unsupported.set(true);
        return;
      }
      // The dock resizes the window, and the notes under the stage take room from it: the drawing buffer follows the canvas's own box.
      // Until the user moves the view, the board is framed again for the new size (the dock settles its panes after the first frame).
      const resize = new ResizeObserver(() => {
        this.view?.resize();
        if (this.framed && !this.moved) this.frame();
      });
      resize.observe(this.canvas().nativeElement);
      destroyed.onDestroy(() => resize.disconnect());
      const fullScreenChanged = () => this.fullScreen.set(this.document.fullscreenElement === this.board3d().nativeElement);
      this.document.addEventListener('fullscreenchange', fullScreenChanged);
      destroyed.onDestroy(() => this.document.removeEventListener('fullscreenchange', fullScreenChanged));
      this.draw();
    });
    destroyed.onDestroy(() => {
      clearTimeout(this.timer);
      this.generation++;
      this.view?.dispose();
      this.view = null;
    });
  }

  /** The enclosure's lines as they are read: drawn again without the board. */
  private readonly followEnclosure = effect(() => {
    const runs = this.viewer().enclosureRuns();
    untracked(() => {
      const points: number[] = [];
      for (let i = 0; i + 1 < runs.length; i += 2) points.push(runs[i], runs[i + 1], 0);
      this.enclosure.lines = points.length === 0 ? null : Float32Array.from(points);
      this.enclosure.color = ENCLOSURE_COLOR;
      this.view?.changed(this.enclosure);
      this.view?.render();
    });
  });

  protected showEnclosure(on: boolean): void {
    this.enclosureShown.set(on);
    this.enclosure.visible = on;
    this.view?.render();
  }

  /** The whole board in view. */
  private frame(): void {
    this.view?.fit(this.scene.worldBounds() ?? undefined);
  }

  /** Each edit of the design: the board read again, once the edits pause. */
  private readonly follow = effect(() => {
    this.edits();
    untracked(() => {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => void this.load(), REFRESH_MS);
    });
  });

  private async load(): Promise<void> {
    const generation = ++this.generation;
    let facts: Board3DFacts;
    try {
      facts = await this.viewer().board3d();
    } catch {
      return;
    }
    if (generation !== this.generation) return;
    this.board.set(facts.board);
    this.mask.set(facts.maskColor);
    this.silk.set(facts.silkColor);
    this.facts = facts;
    this.draw();
    if (facts.board === null || this.cache.settled(facts.models)) return;
    // The models not read yet: the parts show their boxes meanwhile, and the board is drawn again once they are in.
    this.loadingModels.set(true);
    await this.cache.read(facts.models);
    if (generation !== this.generation) return;
    this.loadingModels.set(false);
    this.draw();
  }

  private facts: Board3DFacts | null = null;

  /**
   * The scene made again from the board and the models read so far, and shown; framed the first time. The scene is the window's own
   * node, so the `.glb` export needs no WebGL.
   */
  private draw(): void {
    const facts = this.facts;
    if (facts === null) return;
    for (const node of [...this.scene.children]) this.scene.remove(node);
    const board = facts.board;
    this.layerNodes = new Map();
    if (board !== null) {
      this.layerNodes = boardScene(board, this.cache.ready(facts.models));
      const hidden = this.hidden();
      for (const [layer, node] of this.layerNodes) {
        node.visible = !hidden.has(layer);
        this.scene.add(node);
      }
      const failed = new Set(this.cache.failed(facts.models));
      const designators = board.items.flatMap((item) => (item.kind === 'model' && failed.has(item.key) ? [item.designator] : []));
      this.missing.set([...new Set(designators)].sort());
    }
    const view = this.view;
    if (view === null) return;
    if (this.scene.parent === null) view.root.add(this.scene);
    if (this.enclosure.parent === null) view.root.add(this.enclosure);
    view.changed();
    // Framed once, when there is something to frame: a board started later is framed when it first has an item.
    if (!this.framed && board !== null && board.items.length > 0) {
      this.framed = true;
      view.setView('iso');
      this.frame();
    }
  }

  protected setView(name: ViewName): void {
    this.moved = false;
    this.view?.setView(name);
    this.frame();
  }

  protected fit(): void {
    this.moved = false;
    this.frame();
  }

  /** In or out of full screen. A refusal (no user gesture, a policy) leaves the window as it is; the button stays. */
  protected toggleFullScreen(): void {
    if (this.document.fullscreenElement === this.board3d().nativeElement) {
      void this.document.exitFullscreen().catch(() => undefined);
      return;
    }
    void this.board3d().nativeElement.requestFullscreen().catch(() => undefined);
  }

  /** A press or a wheel on the canvas: the user takes the view over (the viewer's own controls turn, pan and zoom it). */
  protected userMoved(): void {
    this.moved = true;
  }

  protected setOrthographic(on: boolean): void {
    this.orthographic.set(on);
    if (this.view !== null) this.view.projection = on ? 'orthographic' : 'perspective';
  }

  protected shown(layer: Board3DLayer): boolean {
    return !this.hidden().has(layer);
  }

  protected toggle(layer: Board3DLayer, on: boolean): void {
    this.hidden.update((now) => {
      const next = new Set(now);
      if (on) next.delete(layer);
      else next.add(layer);
      return next;
    });
    const node = this.layerNodes.get(layer);
    if (node !== undefined) node.visible = on;
    this.view?.render();
  }

  /** A colour chosen: the design's rules change (one step to undo), and the edit draws the board again. */
  protected chooseColors(mask: string, silk: string): void {
    this.mask.set(mask);
    this.silk.set(silk);
    this.viewer().setBoardColors(mask, silk);
  }

  /** The colours offered: the named ones, and the design's own `#rrggbb` when it has one. */
  protected choices(names: readonly string[], current: string): readonly string[] {
    return current === '' || names.includes(current) ? names : [...names, current];
  }

  protected label(name: string): string {
    return name.startsWith('#') ? name : colorKey(name);
  }

  protected async exportPng(): Promise<void> {
    if (this.view === null) return;
    downloadFile(await this.view.toBlob('image/png'), `${this.fileName()}.png`);
  }

  protected exportGlb(): void {
    if (this.board() == null) return;
    const bytes = writeGlb(this.scene);
    downloadFile(new Blob([bytes as BlobPart], { type: 'model/gltf-binary' }), `${this.fileName()}.glb`);
  }

  /** The exports' name: the drawing's, without its extension, as the plot names its files. */
  private fileName(): string {
    return drawingBaseName(this.viewer().name());
  }
}
