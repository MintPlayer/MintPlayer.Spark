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
import type { SceneCameras, SceneView, WindowMemory } from '../cameras/scene-cameras';
import { AssemblyModel, readerOf, type AssemblySource, type AssemblyWish } from '../assembly/assembly-model';
import { caseRound, nameOfBoard } from '../assembly/assembly-scene';
import { Assembly3dComponent } from '../assembly/assembly3d.component';
import { DrawingFilesService } from '../files/drawing-files.service';
import type { CameraScene } from '../images/image-setup';
import { linkIdOf } from '../links/document-links';
import { drawingBaseName } from '../plot/plot-settings';
import { Stage3dComponent } from '../stage3d/stage3d.component';
import { ModelCache } from './board3d-models';
import { BOARD3D_LAYERS, boardScene } from './board3d-scene';

/** What the 3D window asks of the drawing's viewer: the board as the worker reads it now, and the colours set in the design. */
export interface Board3DSource {
  readonly cameras?: SceneCameras;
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
  readonly rest: AssemblySource & {
    wish(): Omit<AssemblyWish, 'open' | 'lit'> | null;
    /** The board in view, by its PcbBoard.id, and the implementation it is of. */
    board(): number | null;
    implementation(): number | null;
  };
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
 * window says which. The board is drawn again after each edit of the design. One switch puts the enclosure round the board, another adds
 * everything else too: the other boards and the cables (docs/mercator_multi_board_PRD.md D23).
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
  /** The enclosure and the lit copper: beside the board's scene and not in it, so the `.glb` is the board's alone. */
  protected readonly beside = new SceneNode();
  /** The case that the board stands in, see-through, or the lines of the enclosure's drawing while it has no case. */
  private readonly enclosure = this.beside.add(new SceneNode());
  protected readonly framing: readonly SceneNode[] = [this.enclosure];
  private lit: SceneNode | null = null;
  private layerNodes: ReadonlyMap<Board3DLayer, SceneNode> = new Map();
  protected readonly hasEnclosure = computed(() => this.viewer().enclosureRuns().length > 0 || (this.viewer().rest.wish()?.enclosures.length ?? 0) > 0);
  /** Off at first: the window is about the board, and the case takes other drawings to be read. */
  protected readonly enclosureShown = signal(false);
  private readonly enclosureOn = computed(() => this.enclosureShown() && this.hasEnclosure());
  private generation = 0;
  private litGeneration = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private restTimer: ReturnType<typeof setTimeout> | undefined;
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
  protected readonly implementations = computed<Readonly<Record<string, number>>>(() => this.viewer().rest.wish()?.implementations ?? {});
  private readonly memory: WindowMemory = { before: null };
  /** The board alone, as a camera keeps it. */
  protected readonly view: SceneView = {
    memory: () => this.memory,
    scene: () => {
      const { rest } = this.viewer();
      const [key, board, implementation] = [rest.drawingKey(), rest.board() ?? 0, rest.implementation()];
      const layers = BOARD3D_LAYERS.filter((layer) => this.hidden().has(layer));
      return {
        board,
        cases: this.enclosureOn() ? 'clear' : 'off',
        lids: true,
        apart: 0,
        hidden: layers.length === 0 ? [] : [{ kind: 'board', id: nameOfBoard({ design: linkIdOf(key), board, copy: null }), layers }],
        implementations: implementation === null ? [] : [{ design: key, implementation }],
      };
    },
    // A camera of everything is shown by the other picture, which takes this one's place.
    show: (scene: CameraScene) => {
      this.withRest.set(scene.board === null);
      if (scene.board === null) return;
      this.hidden.set(new Set(BOARD3D_LAYERS.filter((layer) => scene.hidden.some(({ layers }) => layers?.includes(layer)))));
      for (const [layer, node] of this.layerNodes) node.visible = this.shown(layer);
      this.enclosureShown.set(scene.cases !== 'off');
    },
    sees: (scene: CameraScene) => {
      if (scene.drawing != null) return false;
      if (scene.board !== null) return scene.board === this.viewer().rest.board();
      const now = this.implementations();
      return this.hasRest() && scene.implementations.every(({ design, implementation }) => (now[design] ?? implementation) === implementation);
    },
  };
  /** What stands round the board in view; undefined until it is known. */
  private readonly round = computed(() => {
    const { rest } = this.viewer();
    const [assembly, board] = [this.rest()?.assembly(), rest.board()];
    return assembly === undefined || board === null ? undefined : caseRound(assembly, rest.drawingKey(), board);
  });
  /** What the picture of the board alone has round it. */
  protected readonly enclosed = computed<'case' | 'lines' | null>(() => {
    if (!this.enclosureOn() || this.restShown()) return null;
    return this.round()?.case != null ? 'case' : this.viewer().enclosureRuns().length > 0 ? 'lines' : null;
  });
  /** What there is to say of the enclosure while it is asked for; null when it is simply there. */
  protected readonly enclosureState = computed<'failed' | 'busy' | 'none' | null>(() => {
    if (!this.enclosureOn()) return null;
    const model = this.rest();
    if (model !== null && model.failed() !== null) return 'failed';
    if (this.round() === undefined) return 'busy';
    return this.round()!.stands || this.viewer().enclosureRuns().length > 0 ? null : 'none';
  });
  /** The exports' name: the drawing's, without its extension, as the plot names its files. */
  protected readonly fileName = computed(() => drawingBaseName(this.viewer().name()));
  /** Alone a board lies where its own drawing has it, and among the others where it stands: a cut of one is none of the other. */
  protected readonly remembers = computed(() => {
    const { rest } = this.viewer();
    return this.restShown() ? `boards/${rest.drawingKey()}` : `board/${rest.drawingKey()}/${rest.board() ?? 0}`;
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.timer);
      clearTimeout(this.restTimer);
      this.generation++;
      this.rest()?.stop();
    });
  }

  /** The enclosure as it is read, shown or hidden: drawn again without the board. */
  private readonly followEnclosure = effect(() => {
    const shown = this.enclosureOn();
    const body = this.round()?.case ?? null;
    const runs = this.viewer().enclosureRuns();
    untracked(() => {
      for (const before of [...this.enclosure.children]) this.enclosure.remove(before);
      if (body !== null) this.enclosure.add(body);
      const points: number[] = [];
      if (body === null) for (let i = 0; i + 1 < runs.length; i += 2) points.push(runs[i], runs[i + 1], 0);
      this.enclosure.lines = points.length === 0 ? null : Float32Array.from(points);
      this.enclosure.color = ENCLOSURE_COLOR;
      this.enclosure.visible = shown;
      this.stage()?.redraw();
      this.stage()?.reframe();
    });
  });

  /** Everything is with the enclosure too, until the user takes that away. */
  protected showRest(on: boolean): void {
    this.withRest.set(on);
    if (on) this.enclosureShown.set(true);
  }

  /** Each edit of the design: the board is read again, once the edits pause. */
  private readonly follow = effect(() => {
    this.edits();
    const alone = !this.restShown();
    untracked(() => {
      clearTimeout(this.timer);
      if (alone) this.timer = setTimeout(() => void this.load(), REFRESH_MS);
    });
  });

  /** And what the board belongs to, while some of that is shown: also when another net is lit, for the other boards. */
  private readonly followRest = effect(() => {
    this.edits();
    const all = this.restShown();
    const wanted = all || this.enclosureOn();
    if (wanted) this.viewer().rest.wish();
    if (all) this.viewer().litNets();
    untracked(() => {
      clearTimeout(this.restTimer);
      if (wanted) this.restTimer = setTimeout(() => void this.loadRest(), REFRESH_MS);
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
