import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MASK_COLORS, SILK_COLORS, type Board3D, type Board3DLayer, type Item3D } from '@mintplayer/mercator-pcb';
import { SceneNode, type Rgba } from '@mintplayer/mercator-view3d';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { Board3DFacts } from '../annotate/annotation.protocol';
import { AssemblyModel, readerOf, type AssemblySource, type AssemblyWish } from '../assembly/assembly-model';
import { Assembly3dComponent } from '../assembly/assembly3d.component';
import { DrawingFilesService } from '../files/drawing-files.service';
import { drawingBaseName } from '../plot/plot-settings';
import { Stage3dComponent } from '../stage3d/stage3d.component';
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
  /** The nets that are lit (docs/mercator_multi_board_PRD.md D45), and their copper on the board in view. */
  litNets(): readonly string[];
  litCopper(nets: readonly string[]): Promise<readonly Item3D[]>;
  /** What the board belongs to (docs/mercator_multi_board_PRD.md D23): its enclosures and the other boards; null when it stands alone. */
  readonly rest: AssemblySource & { wish(): Omit<AssemblyWish, 'open' | 'lit'> | null };
}

/** The colour of the enclosure's lines round the board. */
const ENCLOSURE_COLOR: Rgba = [0.62, 0.68, 0.82, 1];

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
 * The 3D window (docs/mercator_pcb_PRD.md §5.10 T7, D20): the board in 3D on the shared stage, with switches for its layers and the mask's and
 * silkscreen's colours of the design. The parts' models are read once and kept; a part whose model cannot be read keeps its box, and the
 * window says which. The board is drawn again after each edit of the design. One switch adds the rest: the enclosures and the other boards
 * (docs/mercator_multi_board_PRD.md D23).
 */
@Component({
  selector: 'app-pcb-board3d-panel',
  imports: [Assembly3dComponent, BsCheckboxComponent, BsFormComponent, BsSelectComponent, BsSelectOption, FormsModule, NgTemplateOutlet, Stage3dComponent, TranslateKeyPipe],
  templateUrl: './pcb-board3d-panel.component.html',
  styleUrl: './pcb-board3d-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcbBoard3dPanelComponent {
  private readonly files = inject(DrawingFilesService);

  readonly viewer = input.required<Board3DSource>();
  /** The design's edits so far: each change draws the board again. */
  readonly edits = input(0);

  protected readonly layers = BOARD3D_LAYERS;
  protected readonly layerKeys = BOARD3D_LAYER_KEYS;
  protected readonly maskColors = MASK_COLORS;
  protected readonly silkColors = SILK_COLORS;
  protected readonly colorKey = colorKey;

  /** There while the board is shown alone. */
  private readonly stage = viewChild(Stage3dComponent);
  /** The board's scene: the layers' nodes. */
  protected readonly scene = new SceneNode();
  /** The enclosure's lines and the lit copper: beside the board's scene and not in it, so the view frames the board, and the `.glb` is the board's alone. */
  protected readonly beside = new SceneNode();
  private readonly enclosure = this.beside.add(new SceneNode());
  private lit: SceneNode | null = null;
  private layerNodes: ReadonlyMap<Board3DLayer, SceneNode> = new Map();
  protected readonly hasEnclosure = computed(() => this.viewer().enclosureRuns().length > 0);
  protected readonly enclosureShown = signal(true);
  private generation = 0;
  private litGeneration = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly cache = new ModelCache((drawing, file) => this.files.download(drawing, file));
  private facts: Board3DFacts | null = null;

  /** The board as last read; undefined while the first is read, null for a drawing that is no design. */
  protected readonly board = signal<Board3D | null | undefined>(undefined);
  /** A design with nothing on its board yet (no outline, no part placed): the window says how to start one, not an empty picture. */
  protected readonly empty = computed(() => {
    const board = this.board();
    return board !== null && board !== undefined && board.items.length === 0;
  });
  protected readonly ready = computed(() => this.board() != null && !this.empty());
  protected readonly hidden = signal<ReadonlySet<Board3DLayer>>(new Set());
  protected readonly mask = signal('');
  protected readonly silk = signal('');
  /** The parts whose model could not be read: they show their box. */
  protected readonly missing = signal<readonly string[]>([]);
  protected readonly loadingModels = signal(false);

  protected readonly hasRest = computed(() => this.viewer().rest.wish() !== null);
  protected readonly withRest = signal(false);
  protected readonly restShown = computed(() => this.withRest() && this.hasRest());
  protected readonly rest = signal<AssemblyModel | null>(null);
  /** The exports' name: the drawing's, without its extension, as the plot names its files. */
  protected readonly fileName = computed(() => drawingBaseName(this.viewer().name()));

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.timer);
      this.generation++;
      this.rest()?.stop();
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
      this.stage()?.redraw(this.enclosure);
    });
  });

  protected showEnclosure(on: boolean): void {
    this.enclosureShown.set(on);
    this.enclosure.visible = on;
    this.stage()?.render();
  }

  /** Each edit of the design, or another net that is lit: what is shown is read again, once the edits pause. */
  private readonly follow = effect(() => {
    this.edits();
    const rest = this.restShown();
    if (rest) {
      this.viewer().rest.wish();
      this.viewer().litNets();
    }
    untracked(() => {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => void (rest ? this.loadRest() : this.load()), REFRESH_MS);
    });
  });

  private async loadRest(): Promise<void> {
    const viewer = this.viewer();
    const wish = viewer.rest.wish();
    if (wish === null) return;
    const model = this.rest() ?? new AssemblyModel(readerOf(viewer.rest.live, this.files));
    this.rest.set(model);
    const key = viewer.rest.drawingKey();
    await model.show({ ...wish, open: { key, edits: this.edits(), read: () => viewer.rest.wholeDrawing() }, lit: { [key]: viewer.litNets() } });
  }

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
    void this.light(this.viewer().litNets());
    if (facts.board === null || this.cache.settled(facts.models)) return;
    // The models not read yet: the parts show their boxes meanwhile, and the board is drawn again once they are in.
    this.loadingModels.set(true);
    await this.cache.read(facts.models);
    if (generation !== this.generation) return;
    this.loadingModels.set(false);
    this.draw();
  }

  /** The nets that are lit (D45): their copper over the board's own. */
  private readonly followNets = effect(() => {
    const nets = this.viewer().litNets();
    if (!this.restShown()) untracked(() => void this.light(nets));
  });

  private async light(nets: readonly string[]): Promise<void> {
    const generation = ++this.litGeneration;
    const items = nets.length === 0 || this.facts?.board == null ? [] : await this.viewer().litCopper(nets).catch(() => []);
    if (generation !== this.litGeneration || (items.length === 0 && this.lit === null)) return;
    if (this.lit !== null) this.beside.remove(this.lit);
    this.lit = boardScene({ items, min: [0, 0, 0], max: [0, 0, 0], thickness: 0 }, new Map()).get('copper') ?? null;
    if (this.lit !== null) this.beside.add(this.lit);
    this.stage()?.redraw();
  }

  /**
   * The scene made again from the board and the models read so far, and shown. The scene is the window's own node, so the `.glb` export
   * needs no WebGL.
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
    this.stage()?.redraw();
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
    this.stage()?.render();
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
}
