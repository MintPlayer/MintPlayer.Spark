import { afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, effect, ElementRef, inject, Injector, signal, untracked, viewChild, viewChildren } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import {
  BsDockManagerComponent,
  BsDockManagerPaneDirective,
  closeDockPane,
  dockOpenPanes,
  openDockPane,
  showDockPane,
  type DockLabels,
  type DockLayoutInput,
  type DockLayoutSnapshot,
  type DockPanesOptions,
} from '@mintplayer/ng-bootstrap/dock';
import { BsDropdownDirective, BsDropdownItemComponent, BsDropdownMenuComponent } from '@mintplayer/ng-bootstrap/dropdown';
import { BsPriorityNavComponent, BsPriorityNavItemTemplateDirective, BsPriorityNavMoreTemplateDirective } from '@mintplayer/ng-bootstrap/priority-nav';
import { SparkPriorityNavItemDirective, sparkPriorityNavItems } from '@mintplayer/ng-spark/grid';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { map } from 'rxjs';
import { menuHeight } from '../menu-height';
import { DrawingViewerComponent } from '../viewer/drawing-viewer.component';
import type { SketchView } from '../viewer/sketch-view';
import type { ButtonBarChange, ButtonBarCommand, ButtonBarFold } from '@mintplayer/ng-bootstrap/button-bar';
import { mainPointerIsFinger } from '../finger';
import { LayerListComponent } from '../viewer/layer-list.component';
import { isStarterKey } from '../viewer/local-source';
import { PointsPanelComponent } from '../viewer/points/points-panel.component';
import { TypedNumbersPanelComponent } from '../viewer/dimensions/typed-numbers-panel.component';
import { PcbBoardPanelComponent } from '../viewer/pcb/pcb-board-panel.component';
import { PcbPartsPanelComponent } from '../viewer/pcb/pcb-parts-panel.component';
import { AssemblyTreePanelComponent } from '../viewer/assembly/assembly-tree-panel.component';
import type { AssemblyLine } from '../viewer/assembly/assembly-tree';
import { Enclosure3dPanelComponent } from '../viewer/assembly/enclosure3d-panel.component';
import { PcbBoard3dPanelComponent } from '../viewer/pcb/pcb-board3d-panel.component';
import { Drawing3dPanelComponent } from '../viewer/space/drawing3d-panel.component';
import { PcbConnectionsPanelComponent } from '../viewer/pcb/pcb-connections-panel.component';
import { PcbChecksPanelComponent } from '../viewer/pcb/pcb-checks-panel.component';
import { LinksPanelComponent } from '../viewer/links/links-panel.component';
import { StylesPanelComponent } from '../viewer/styles-panel.component';
import { CustomizePanelComponent } from './customize-panel.component';
import { TimelineComponent } from './timeline/timeline.component';
import {
  foldSketches,
  keepSketches,
  keptSketches,
  type KeptSketches,
  openingPane,
  sketchesOf,
  sketchPaneOptions,
  sketchTree,
  unfoldSketches,
  withoutGoneSketches,
  withoutSketch,
  withSketchBeside,
  withSketchInPlace,
  KeptWindows,
  type Sketch,
} from './sketch-panes';
import { OverCornerDirective } from './over-corner.directive';
import { barMessages } from './tool-bar-messages';
import { ToolBarComponent } from './tool-bar.component';
import type { DrawingKind } from '../viewer/style-protocol';
import { foldedGroupsOf, isFolded, withFold, type FoldedGroups } from './folded-groups';
import { situationOf, toolCommands, toolShown } from './tool-commands';
import type { Situation, ToolTree } from './tool-presets';
import { modePressed } from './tool-modes';
import { ToolSetService } from './tool-set.service';
import { whenStill } from './when-still';
import { barGroups, isOwn, shownTree, withBarChange, type ToolBarGroup } from './tool-tree';
import {
  AIDS_PANE,
  arrangedLayout,
  BARE_LAYOUT,
  CUSTOMIZE_PANE,
  defaultToolLayout,
  DRAWING_PANE,
  isRecord,
  isSketchPane,
  keptLayout,
  LAYOUTS_PANE,
  snapshotOf,
  STATUS_PANE,
  POINTS_PANE,
  TYPED_NUMBERS_PANE,
  TIMELINE_PANE,
  BOARD_PANE,
  CONNECTIONS_PANE,
  PARTS_PANE,
  ASSEMBLY_PANE,
  SIMULATION_PANE,
  isInstrumentPane,
  BOARD3D_PANE,
  CASE3D_PANE,
  DRAWING3D_PANE,
  CHECKS_PANE,
  LINKS_PANE,
  STYLES_PANE,
  TAB_FONT,
  TOOLBAR_PANE,
  toolPaneOptions,
  toolWindows,
  withToolPane,
  withToolPaneShown,
  type ToolDock,
  WIDE_DOCK,
} from './tool-windows';
import { textWidthIn } from './text-width';
import { instrumentOf, instrumentPane, keepInstruments, keptInstruments, openInstruments, withInstruments } from './instrument-panes';
import { InstrumentPanelComponent } from '../viewer/simulation/instrument-panel.component';
import { SimulationPanelComponent } from '../viewer/simulation/simulation-panel.component';

/**
 * A drawing's key from the route's id (PRD §5.26). Spark's links name a drawing by its document id, `Drawings/{key}`
 * (the type's route `d/{id}`); a bare key, as the earlier links had it, is taken as it is.
 */
export function drawingKeyOf(id: string | null): string | null {
  if (!id) return null;
  const key = id.slice(id.lastIndexOf('/') + 1);
  return key === '' ? null : key;
}

/**
 * Where the browser keeps the windows' arrangements (§5.50): one for every drawing, and others for a design's sheets and board and for
 * a symbol or a footprint (command UI PRD D14). The single one of before stood under another key, which is let go.
 */
const LAYOUT_KEY = 'mercator.toolLayouts';
const OLD_LAYOUT_KEY = 'mercator.toolWindows';
/** And the groups of tools that are folded (command UI PRD D10). */
const FOLDED_KEY = 'mercator.foldedGroups';
/** And where it keeps each drawing's sketches (§5.56, D88). */
const SKETCHES_KEY = 'mercator.sketches';
/** And each drawing's open instruments (docs/mercator_simulation_PRD.md D36). */
const INSTRUMENTS_KEY = 'mercator.instrumentPanes';

/** The Windows menu's items that are no window; no window's id has a colon. */
const RESET = 'menu:reset';
const CUSTOMIZE = 'menu:customize';
const RETRY = 'menu:retry';
const SIZE = 'menu:size';
/** The tool behind the size item. */
const SIZE_TOOL = 'cycleSize';

/**
 * The editor's route, Drawing's own (`d/{id}`, Stage 1): the drawing, drawn by tiles (S17), its tool windows (§5.50)
 * and its bars (§5.51) in a dock (§5.52). The windows float over the drawing, dock beside it, close, and open again
 * from the Windows menu. The toolbar stands in the dock's top tray and the status bar in its bottom one; both move by
 * their thumbs. Which windows there are and what stands in them is the user's own (docs/mercator_tool_customization_PRD.md),
 * and they change it in the windows themselves.
 *
 * Each of the drawing's layouts can have a pane of its own, side by side (§5.56): the viewer is the session they share, and
 * the dock shows its sketches.
 */
@Component({
  selector: 'app-editor',
  imports: [
    BsDockManagerComponent,
    BsDockManagerPaneDirective,
    BsDropdownDirective,
    BsDropdownItemComponent,
    BsDropdownMenuComponent,
    CustomizePanelComponent,
    DrawingViewerComponent,
    LayerListComponent,
    NgTemplateOutlet,
    OverCornerDirective,
    PointsPanelComponent,
    TimelineComponent,
    TypedNumbersPanelComponent,
    PcbBoardPanelComponent,
    PcbPartsPanelComponent,
    Enclosure3dPanelComponent,
    AssemblyTreePanelComponent,
    PcbBoard3dPanelComponent,
    Drawing3dPanelComponent,
    PcbConnectionsPanelComponent,
    SimulationPanelComponent,
    InstrumentPanelComponent,
    PcbChecksPanelComponent,
    LinksPanelComponent,
    BsPriorityNavComponent,
    BsPriorityNavItemTemplateDirective,
    BsPriorityNavMoreTemplateDirective,
    SparkIconComponent,
    SparkPriorityNavItemDirective,
    StylesPanelComponent,
    ToolBarComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './editor.component.html',
  styleUrl: './editor.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class EditorComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly key = toSignal(this.route.paramMap.pipe(map((p) => drawingKeyOf(p.get('id')))));
  /** The view of a design the address asks for (`?view=board`); null for the one it was left on. */
  private readonly viewAsked = toSignal(this.route.queryParamMap.pipe(map((p) => p.get('view'))), { initialValue: null });
  private readonly lang = inject(SparkLanguageService);
  protected readonly tools = inject(ToolSetService);
  /** Counts the restores of a snapshot (§5.44): a restored drawing is another generation, so its viewer is made again. */
  protected readonly reopened = signal(0);
  protected readonly keys = computed(() => {
    const key = this.key();
    return key ? [{ key, id: `${key}#${this.reopened()}` }] : [];
  });

  protected readonly isSketchPane = isSketchPane;
  protected readonly toolbarPane = TOOLBAR_PANE;
  protected readonly statusPane = STATUS_PANE;
  protected readonly layoutsPane = LAYOUTS_PANE;
  protected readonly aidsPane = AIDS_PANE;
  protected readonly stylesPane = STYLES_PANE;
  protected readonly pointsPane = POINTS_PANE;
  protected readonly typedNumbersPane = TYPED_NUMBERS_PANE;
  protected readonly checksPane = CHECKS_PANE;
  protected readonly boardPane = BOARD_PANE;
  protected readonly partsPane = PARTS_PANE;
  protected readonly connectionsPane = CONNECTIONS_PANE;
  protected readonly simulationPane = SIMULATION_PANE;
  protected readonly isInstrumentPane = isInstrumentPane;
  protected readonly instrumentPane = instrumentPane;
  protected readonly instrumentOf = instrumentOf;
  protected readonly board3dPane = BOARD3D_PANE;
  protected readonly case3dPane = CASE3D_PANE;
  protected readonly drawing3dPane = DRAWING3D_PANE;
  protected readonly assemblyPane = ASSEMBLY_PANE;
  protected readonly linksPane = LINKS_PANE;
  protected readonly timelinePane = TIMELINE_PANE;
  protected readonly customizePane = CUSTOMIZE_PANE;
  protected readonly isStarter = isStarterKey;
  /** Styles PRD D23: whether the open drawing is a style drawing, which has the Styles panel and the Hotspot tools. */
  protected readonly styleDrawing = computed(() => this.viewer()?.styles.isStyleDrawing() ?? false);
  /** The open drawing's kind, as the server says it: a symbol and a footprint have tools of their own (PCB PRD §5.4 L6). */
  protected readonly drawingKind = computed<DrawingKind>(() => this.viewer()?.styles.kind() ?? 'Drawing');
  /** What the user works on (command UI PRD D8, D62): its tools show, and its windows stand. */
  private readonly situation = computed<Situation>(() => situationOf(this.drawingKind(), this.viewer()?.layerSpace()));
  /** The windows of the top bar and the Windows menu, with their titles in the page's language. */
  protected readonly windows = computed(() => {
    this.lang.language();
    const isEnclosure = (this.viewer()?.enclosures.designs().length ?? 0) > 0;
    return toolWindows(this.tools.tree(), this.styleDrawing(), this.t, this.drawingKind() === 'PcbDesign', this.drawingKind() === 'PcbFootprint', isEnclosure);
  });

  /**
   * The toolbar's toggles: every window but the typed numbers' list (annotation PRD D23, D30). It opens from its command in Annotate, from a
   * dimension's menu and from the Windows menu. With a toggle of its own, the toolbar took a fourth row on a phone, beside the Sheets and Insert
   * windows' toggles, and the drawing kept 25 pixels of height while the tools were customized (found by the E2E tests on CI, 2026-12-15).
   */
  protected readonly toggles = computed(() => this.windows().filter((window) => window.pane !== TYPED_NUMBERS_PANE && window.pane !== CHECKS_PANE));
  protected readonly reset = RESET;
  protected readonly customize = CUSTOMIZE;
  protected readonly retry = RETRY;
  protected readonly sizeToggle = SIZE;
  /** Whether the palettes' size toggle is on (the Windows menu's item shows it pressed). */
  protected readonly sizePressed = computed(() => {
    const state = this.viewer()?.toolState();
    return state !== undefined && modePressed(SIZE_TOOL, state) ? 'true' : 'false';
  });
  private readonly dock = viewChild.required(BsDockManagerComponent);
  private readonly dockHost = viewChild.required(BsDockManagerComponent, { read: ElementRef });
  /** The drawing's viewer: the windows run its commands and show its tool, the panes show its sketches and its bars. */
  protected readonly viewer = viewChild(DrawingViewerComponent);

  /** The route's guard (command UI PRD D65): the drawing's edits are saved before the app shows anything else. */
  mayLeave(): boolean | Promise<boolean> {
    return this.viewer()?.mayLeave() ?? true;
  }

  /** Whether the user is changing their tool windows: in every window at once, until Done (D17). */
  protected readonly customizing = signal(false);

  private readonly toolOptions = computed(() => {
    this.lang.language();
    const instruments = this.viewer()?.simulation.instruments() ?? [];
    return toolPaneOptions([...this.windows(), ...instruments.map(({ handle, designator }) => ({ pane: instrumentPane(handle), title: designator, icon: '' }))], this.customizing(), this.t);
  });
  /** The drawing's sketches (§5.56), once it has opened. */
  private readonly sketches = computed<readonly Sketch[]>(() => {
    const viewer = this.viewer();
    return viewer === undefined ? [] : sketchesOf(viewer.layouts(), (layout) => viewer.layoutName(layout));
  });
  /** The pane the drawing opens on when the browser keeps nothing for it. */
  private readonly opening = computed(() => openingPane(this.sketches(), this.drawingKind() === 'PcbDesign'));
  /** What each pane is (§5.52), with its title in the page's language: the windows' captions and tabs. */
  protected readonly paneOptions = computed(() => ({ ...this.toolOptions(), ...sketchPaneOptions(this.sketches(), this.open()) }));
  /** A window's title. The dock keeps the content of a window that has left the user's set, and that one has no options. */
  protected titleOf(pane: string): string {
    return (this.paneOptions() as DockPanesOptions)[pane]?.title ?? '';
  }
  /** The sketches that have a pane, by their layouts' owners: their buttons are marked. */
  protected readonly openSketches = computed<ReadonlySet<string>>(() => new Set(this.sketches().filter(({ pane }) => this.open().has(pane)).map(({ owner }) => owner)));

  private readonly windowButtons = viewChildren(SparkPriorityNavItemDirective);
  /** The toolbar's buttons of the windows, in order, each with its importance on a narrow screen (command UI PRD D64). */
  protected readonly windowItems = sparkPriorityNavItems(this.windowButtons);
  /** The whole toolbar's, for the priority nav: the drawing's and the windows'. */
  protected readonly barItems = computed(() => [...(this.viewer()?.barItems() ?? []), ...this.windowItems()]);
  /** Whether the dock is a phone's or a tablet's, where the toolbar is one row (D64). */
  protected readonly narrow = signal(false);

  private readonly finger = mainPointerIsFinger();
  protected readonly commands = computed<readonly ButtonBarCommand[]>(() => {
    this.lang.language();
    return toolCommands(this.viewer()?.toolState(), this.t);
  });
  /** Which buttons this drawing shows, on the tab it is on (command UI PRD D8). */
  private readonly shown = computed<(command: string) => boolean>(() => {
    const styleDrawing = this.styleDrawing();
    const finger = this.finger();
    const kind = this.drawingKind();
    const space = this.viewer()?.layerSpace();
    return (command) => toolShown(command, styleDrawing, finger, kind, space);
  });
  /** Each window's bar. What can't be used here is left out, but not while customizing: a change counts positions (D12). */
  protected readonly bars = computed<ReadonlyMap<string, readonly ToolBarGroup[]>>(() => {
    this.lang.language();
    if (this.customizing()) return new Map(this.tools.tree().map((window) => [window.id, barGroups(window, this.t)]));
    const shown = this.shown();
    const situation = this.situation();
    const folded = this.folded();
    return new Map(this.tools.tree().map((window) => [window.id, barGroups(window, this.t, shown, (group) => isFolded(folded, situation, group))]));
  });
  /** The groups the user folded, or opened, over what the set says. */
  private readonly folded = signal<FoldedGroups>(foldedGroupsOf(this.stored(FOLDED_KEY)));
  protected readonly messages = computed(() => {
    this.lang.language();
    return barMessages(this.t);
  });
  /** Resetting a window of the user's own empties it, since no set has it. */
  protected readonly ownMessages = computed(() => ({ ...this.messages(), confirmReset: this.lang.t('app.barConfirmEmpty') }));
  protected readonly isOwn = isOwn;
  /** The dock's own words, in the page's language; a list of windows ("Draw, Modify and Organise") too. */
  protected readonly labels = computed<Partial<DockLabels>>(() => ({
    dock: this.lang.t('app.windows'),
    close: this.lang.t('app.windowClose'),
    // Maximise and the pane menu (followups PRD D10, mintplayer-ng-bootstrap#507): the words a user sees and hears.
    maximize: this.lang.t('app.windowMaximize'),
    restore: this.lang.t('app.windowRestore'),
    maximized: this.lang.t('app.windowMaximized'),
    restored: this.lang.t('app.windowRestored'),
    paneMenu: this.lang.t('app.windowMenu'),
    menuMaximize: this.lang.t('app.windowMenuMaximize'),
    menuRestore: this.lang.t('app.windowMenuRestore'),
    menuMove: this.lang.t('app.windowMenuMove'),
    menuFloat: this.lang.t('app.windowMenuFloat'),
    menuAutoHide: this.lang.t('app.windowMenuAutoHide'),
    menuClose: this.lang.t('app.windowMenuClose'),
    locale: this.lang.language(),
  }));

  /**
   * The dock's layout, both ways (`layoutChanged`): the drawing and its bars until the dock's size and the user's windows
   * are known, then the visit's (below).
   */
  protected readonly layout = signal<DockLayoutInput>(BARE_LAYOUT);
  private readonly injector = inject(Injector);
  /** The windows beside the sketches, kept as large as they were across a move the dock tells of more than once (D81). */
  private readonly windowsKept = new KeptWindows();
  /** The panes the layout shows, for the Windows menu's marks. */
  protected readonly open = computed<ReadonlySet<string>>(() => new Set(dockOpenPanes(this.layout())));
  /** Whether the dock stands on the page, and has a size. */
  private readonly measured = signal(false);
  /** The arrangements there were, by what the user worked on: the browser's, and this visit's. */
  private arrangements: Partial<Record<Situation, unknown>> = {};
  /** Which of them the layout is. */
  private readonly arranged = signal<Situation>('drawing');
  /** How often the windows were put as the browser kept them: not yet, once, or again after a failed load. */
  private readonly restored = signal(0);
  /** Whether the layout is kept as it changes. */
  private readonly keeping = signal(false);
  /** The panes there are but for the sketches, as one text, so that only another window arranges them again. */
  private readonly paneIds = computed(() => Object.keys(this.toolOptions()).join(' '));
  /** The viewer whose sketches stand as the browser kept them (D88), by its id in `keys`; null while a drawing opens. */
  private readonly unfolded = signal<string | null>(null);
  /** The viewer whose instruments stand as the browser kept them, by its id in `keys`. */
  private instrumentsOf: string | null = null;
  /** Whether the sketches in the dock are the open drawing's. */
  private readonly sketched = computed(() => this.unfolded() !== null && this.unfolded() === this.keys()[0]?.id);
  /** The Windows menu scrolls past the viewport's height (§5.53). */
  protected readonly menuHeight = menuHeight();

  constructor() {
    // The dock has its size once the shell's content stands still (library update PRD D13): on a direct link it still slides
    // open at the first render, and the windows were placed for the wider area. The wait ends when the component does.
    const leaving = new AbortController();
    const destroyed = inject(DestroyRef);
    destroyed.onDestroy(() => leaving.abort());
    afterNextRender(() => {
      const dock = this.dockHost().nativeElement as HTMLElement;
      const watch = new ResizeObserver(() => this.narrow.set(dock.clientWidth < WIDE_DOCK));
      watch.observe(dock);
      destroyed.onDestroy(() => watch.disconnect());
      void whenStill(this.dockHost().nativeElement, { signal: leaving.signal }).then(() => {
        if (!leaving.signal.aborted) this.measured.set(true);
      });
    });
    // The windows' places: the kept arrangement with the user's windows, and from then on the one on the screen each time a
    // window comes or goes (D14). Nothing is arranged before the settings are there, and nothing kept when they could not
    // be loaded (D15): the next try starts from the kept arrangement again.
    effect(() => {
      this.paneIds();
      const status = this.tools.status();
      if (!this.measured() || status === 'loading') return;
      untracked(() => this.arrange(status === 'loaded'));
    });
    // Command UI PRD D14, D63: a design's sheet and its board have arrangements of their own, as a symbol has. Two sketches beside each
    // other share the one that is there: a click in the other one would move the windows under the mouse.
    effect(() => {
      const situation = this.situation();
      if (!this.sketched() || this.restored() === 0 || this.openSketches().size > 1 || situation === untracked(this.arranged)) return;
      untracked(() => {
        this.arranged.set(situation);
        const instruments = openInstruments(snapshotOf(this.layout()));
        this.layout.set(withInstruments(this.withSketches(arrangedLayout(this.arrangements[situation], this.windowDock(), situation).layout), instruments, this.toolDock()));
      });
    });
    // Annotation PRD D23: the viewer reads the typed numbers while their window is open, and keeps the marks on the screen always.
    effect(() => {
      const open = this.open().has(TYPED_NUMBERS_PANE);
      this.viewer()?.annotate.panel(open);
    });
    // D17 (M7): the open clip's frame is drawn only while the Timeline is: closing the window closes the clip.
    effect(() => {
      const open = this.open().has(TIMELINE_PANE);
      const animation = this.viewer()?.animation;
      if (!open && animation !== undefined) untracked(() => animation.clipId() !== null && animation.open(null));
    });
    // Styles PRD D23: a style drawing shows its Styles window once, when it opens; closing it keeps it closed.
    effect(() => {
      if (!this.styleDrawing() || this.restored() === 0) return;
      untracked(() => {
        if (!this.open().has(STYLES_PANE)) this.windowChosen(STYLES_PANE);
      });
    });
    // The drawing's sketches stand as they were left (§5.56, D88), once it has opened and the windows have their places.
    // Until another drawing has opened, its pane stands alone.
    effect(() => {
      const id = this.keys()[0]?.id ?? null;
      const opened = this.sketches().length > 0;
      if (this.restored() === 0) return;
      untracked(() => {
        if (!opened) this.foldDrawing();
        else if (this.unfolded() !== id) this.unfoldDrawing(id);
      });
    });
    // Simulation PRD D36: the instruments that were open in this drawing open again once it is known which it has; from then on they are kept.
    effect(() => {
      const id = this.keys()[0]?.id ?? null;
      const viewer = this.viewer();
      const layout = snapshotOf(this.layout());
      const drawing = this.key();
      if (!drawing || !this.sketched() || viewer === undefined || viewer.key() !== drawing || viewer.simulation.sheet() === null) return;
      untracked(() => {
        const stored = this.stored(INSTRUMENTS_KEY);
        if (this.instrumentsOf === id) {
          const open = openInstruments(layout);
          if (open.length > 0 || keptInstruments(stored, drawing).length > 0) this.store(INSTRUMENTS_KEY, keepInstruments(stored, drawing, open));
          return;
        }
        this.instrumentsOf = id;
        const kept = keptInstruments(stored, drawing);
        if (kept.length > 0) this.layout.set(withInstruments(layout, kept, this.toolDock()));
      });
    });
    // Command UI PRD D56: opened from the tabs of its enclosure, a design shows the view they name; the address is the design's again then.
    effect(() => {
      const view = this.viewAsked();
      const viewer = this.viewer();
      // Coming from the enclosure in the same tab, its own viewer is still there for a moment: the design's is waited for.
      if (view === null || viewer === undefined || viewer.key() !== this.key() || !this.sketched()) return;
      untracked(() => {
        viewer.openDesignView(view);
        void this.router.navigate([], { relativeTo: this.route, queryParams: { view: null }, queryParamsHandling: 'merge', replaceUrl: true });
      });
    });
    // A board or a sheet was deleted, here or by an undo: its pane goes with it.
    effect(() => {
      const sketches = this.sketches();
      if (sketches.length === 0 || !this.sketched()) return;
      const owner = this.viewer()?.activeOwner();
      const next = sketches.find((sketch) => sketch.owner === owner) ?? sketches[0];
      untracked(() => {
        const layout = snapshotOf(this.layout());
        const left = withoutGoneSketches(layout, this.sketchPanes(), next.pane);
        if (left !== layout) this.layout.set(left);
      });
    });
    // The active sketch's pane closed (D83): another one that is open takes over.
    effect(() => {
      const viewer = this.viewer();
      if (viewer === undefined || !this.sketched()) return;
      const open = this.openSketches();
      const active = viewer.activeOwner();
      if (active === null || open.has(active)) return;
      untracked(() => this.takeOver(viewer, active));
    });
    // The arrangement is kept as it changes. It holds no titles: the panes' options give them (§5.52).
    effect(() => {
      const layout = foldSketches(snapshotOf(this.layout()));
      if (this.restored() === 0) return;
      this.arrangements = { ...this.arrangements, [this.arranged()]: keptLayout(layout, untracked(this.paneOptions)) };
      if (this.keeping()) this.store(LAYOUT_KEY, this.arrangements);
    });
    effect(() => {
      const drawing = this.key();
      const root = sketchTree(snapshotOf(this.layout()));
      const active = this.sketches().find(({ owner }) => owner === this.viewer()?.activeOwner())?.pane;
      if (!this.sketched() || !drawing || root === null || active === undefined) return;
      const boards = this.viewer()?.boards;
      const about = boards?.active();
      const board = about === boards?.all()[0] ? undefined : about?.id;
      this.store(SKETCHES_KEY, keepSketches(this.stored(SKETCHES_KEY), drawing, { root, active, board }, this.opening()));
    });
    // Whoever signs out, or loses the connection while signing in again, has nothing to change.
    effect(() => {
      if (!this.tools.canCustomize()) this.customizing.set(false);
    });
  }

  private readonly t = (key: string): string => this.lang.t(key);

  private arrange(loaded: boolean): void {
    const again = this.keeping();
    const situation = this.arranged();
    if (!again) {
      const kept = this.stored(LAYOUT_KEY);
      this.arrangements = isRecord(kept) ? kept : {};
      this.forget(OLD_LAYOUT_KEY);
    }
    const { layout, lost } = again ? arrangedLayout(snapshotOf(this.layout()), this.toolDock(), situation) : arrangedLayout(this.arrangements[situation], this.windowDock(), situation);
    this.layout.set(again ? layout : this.withSketches(layout));
    if (!again) this.restored.update((n) => n + 1);
    // A visitor without the windows that stood here is most likely the user themselves, signed out or offline: what the
    // browser keeps stays theirs.
    this.keeping.set(loaded && (this.tools.canCustomize() || lost.length === 0));
  }

  private stored(key: string): unknown {
    try {
      return JSON.parse(localStorage.getItem(key) ?? 'null');
    } catch {
      return null;
    }
  }

  private store(key: string, value: unknown): void {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // A browser that keeps nothing (a private window's quota): the next visit opens with the default.
    }
  }

  private forget(key: string): void {
    try {
      localStorage.removeItem(key);
    } catch {
      // As in `store`.
    }
  }

  private sketchPanes(): ReadonlySet<string> {
    return new Set([DRAWING_PANE, ...this.sketches().map(({ pane }) => pane)]);
  }

  /** Another arrangement of the windows, with the sketches that are open now in the drawing's place. */
  private withSketches(layout: DockLayoutSnapshot): DockLayoutSnapshot {
    return unfoldSketches(layout, sketchTree(snapshotOf(this.layout())), this.sketchPanes());
  }

  private foldDrawing(): void {
    if (this.unfolded() === null) return;
    this.unfolded.set(null);
    this.layout.set(foldSketches(snapshotOf(this.layout())));
  }

  private unfoldDrawing(id: string | null): void {
    const viewer = this.viewer();
    const drawing = this.key();
    if (viewer === undefined || !drawing) return;
    const opening = this.opening();
    const asOpened: KeptSketches | null = opening === DRAWING_PANE ? null : { root: { kind: 'stack', panes: [opening] }, active: opening };
    const kept = keptSketches(this.stored(SKETCHES_KEY), drawing) ?? asOpened;
    const layout = unfoldSketches(foldSketches(snapshotOf(this.layout())), kept?.root ?? null, this.sketchPanes());
    const open = dockOpenPanes(layout);
    const active = this.sketches().find(({ pane }) => pane === kept?.active && open.includes(pane)) ?? this.sketches().find(({ pane }) => open.includes(pane));
    this.layout.set(active === undefined ? layout : showDockPane(layout, active.pane, this.paneOptions()));
    // The sheets are read for the implementation the user was in (multi-board PRD D42).
    viewer.boards.entered(viewer.boards.byId(kept?.board ?? null)?.owner ?? null);
    if (active !== undefined) viewer.openLayout(active.owner);
    this.unfolded.set(id);
  }

  /** The active sketch is not in the dock any more: one that is takes its place, or with none left it opens again. */
  private takeOver(viewer: DrawingViewerComponent, active: string): void {
    const next = this.sketches().find(({ owner }) => this.openSketches().has(owner));
    if (next !== undefined) {
      viewer.openLayout(next.owner);
      return;
    }
    const pane = this.sketches().find(({ owner }) => owner === active)?.pane;
    if (pane !== undefined) this.layout.set(openDockPane(snapshotOf(this.layout()), pane, this.paneOptions()));
  }

  /** The viewer's sketch a pane shows: model space's from the start, so its pane shows the drawing opening. */
  protected sketchIn(pane: string): SketchView | undefined {
    const viewer = this.viewer();
    if (pane === DRAWING_PANE) return viewer?.sketches()[0];
    const owner = this.sketches().find((sketch) => sketch.pane === pane)?.owner;
    return owner === undefined ? undefined : viewer?.sketchOf(owner);
  }

  /**
   * A layout's button, or its item in "Side by side" (§5.56, D81). A button shows its sketch in the active one's pane, or
   * goes to the pane it has. The menu, and Ctrl+click on a button, opens it beside the active one, which stays active, or
   * closes its pane.
   */
  protected sketchAsked(owner: string, beside: boolean, keepTool = false): void {
    const viewer = this.viewer();
    const asked = this.sketches().find((sketch) => sketch.owner === owner);
    const active = this.sketches().find((sketch) => sketch.owner === viewer?.activeOwner());
    if (viewer === undefined || asked === undefined || active === undefined) return;
    const layout = snapshotOf(this.layout());
    const open = this.openSketches();
    if (!beside) {
      this.layout.set(open.has(owner) ? showDockPane(layout, asked.pane, this.paneOptions()) : withSketchInPlace(layout, asked.pane, active.pane));
      // The app's own trips (the plot check's "Show", a command's window in model space) keep the running command (annotation PRD D36).
      if (keepTool) viewer.enterLayout(owner);
      else viewer.openLayout(owner);
    } else if (!open.has(owner)) {
      const host = viewer.activeSketch().elements?.host;
      const wide = host === undefined || host.clientWidth >= host.clientHeight;
      this.layout.set(withSketchBeside(layout, asked.pane, active.pane, wide ? 'horizontal' : 'vertical'));
    } else if (open.size > 1) this.layout.set(withoutSketch(layout, asked.pane));
  }

  /**
   * What the user did in the dock. A sketch they moved leaves the windows docked beside it as large as they were (D81).
   *
   * The dock tells of a drop while its drag still runs, and takes no layout until that has ended, a timer later. So the
   * sizes go to it after the next render and a timer of our own, which stands behind the dock's. A later layout of the same
   * move (the dropped pane's fit) takes the resize's place, measured against the layout before the move (`KeptWindows`).
   */
  protected layoutChanged(layout: DockLayoutInput): void {
    const kept = this.windowsKept.told(this.layout(), layout);
    this.layout.set(layout);
    if (kept === null) return;
    const resize = () => {
      if (this.layout() !== layout) return;
      this.windowsKept.given();
      this.layout.set(kept);
    };
    afterNextRender(() => setTimeout(resize), { injector: this.injector });
  }

  /** A sketch's tab makes it the active one (D83). */
  protected paneActivated(pane: string): void {
    const owner = this.sketches().find((sketch) => sketch.pane === pane)?.owner;
    if (owner !== undefined) this.viewer()?.openLayout(owner);
  }

  private toolDock(): ToolDock {
    return { tree: this.shownTools(), options: this.paneOptions(), textWidth: textWidthIn(this.dock().elementRef.nativeElement, TAB_FONT), ...this.dockSize() };
  }

  /**
   * And without the drawing's sketches, which an arrangement is made or kept without (§5.56): the drawing's pane stands for them, and
   * `withSketches` puts them there. A sketch that is open can't be closed, so the dock would float one it finds no place for.
   */
  private windowDock(): ToolDock {
    return { ...this.toolDock(), options: this.toolOptions() };
  }

  /** The tree the dock lays the windows out by: the buttons this drawing shows, as the bars do; all of them while customizing. */
  private shownTools(): ToolTree {
    return this.customizing() ? this.tools.tree() : shownTree(this.tools.tree(), this.shown());
  }

  /**
   * The Windows menu: a pane's window closes, or opens again where it last stood, the arrangement goes back to the default,
   * or the user changes the windows themselves.
   */
  protected windowChosen(value: unknown): void {
    switch (value) {
      case SIZE:
        this.viewer()?.runTool(SIZE_TOOL);
        return;
      case RESET:
        this.layout.set(this.withSketches(defaultToolLayout(this.windowDock(), this.arranged())));
        // Asked for, so it is kept whatever stood there.
        this.keeping.set(this.tools.status() === 'loaded');
        return;
      case CUSTOMIZE:
        this.customizing.set(true);
        return;
      case RETRY:
        void this.tools.reload();
        return;
    }
    const pane = this.windows().find((window) => window.pane === value)?.pane;
    if (pane === undefined) return;
    const layout = snapshotOf(this.layout());
    this.layout.set(this.open().has(pane) ? closeDockPane(layout, pane, this.paneOptions()) : withToolPane(layout, pane, this.toolDock()));
  }

  /** Styles PRD D54: an ordinary drawing's Layers command shows its Layers window: opened, or in front if it is open. */
  /** A line of the Assembly window (multi-board PRD D50): the viewer shows a board or a marker; a collision is seen in the 3D window. */
  protected assemblyPressed(viewer: DrawingViewerComponent, line: AssemblyLine): void {
    if (viewer.assemblyPressed(line)) this.showWindow(this.drawingKind() === 'PcbDesign' ? BOARD3D_PANE : CASE3D_PANE);
  }

  protected showWindow(pane: string): void {
    this.layout.set(withToolPaneShown(snapshotOf(this.layout()), pane, this.toolDock()));
  }

  /** Closing the Customize window means Done (D18). */
  protected panesClosed(panes: readonly string[]): void {
    if (panes.includes(CUSTOMIZE_PANE)) this.endCustomizing();
  }

  protected endCustomizing(): void {
    this.customizing.set(false);
    void this.tools.flush();
  }

  /** A press on a group's name: it folds under it, or opens (command UI PRD D10). */
  protected groupFolded({ group, folded }: ButtonBarFold): void {
    const node = (group as ToolBarGroup).node;
    if (node === undefined) return;
    this.folded.update((kept) => withFold(kept, this.situation(), node, folded));
    this.store(FOLDED_KEY, this.folded());
  }

  /** A change in one window's bar. Moving a button to another window changes both, so every bar gets it. */
  protected customized(pane: string, change: ButtonBarChange): void {
    if (change.type === 'reset') this.tools.resetWindow(pane);
    else this.tools.change(withBarChange(this.tools.tree(), this.bars(), change, this.t));
  }

  private dockSize(): { width: number; height: number } {
    const host = this.dock().elementRef.nativeElement;
    return { width: host.clientWidth, height: host.clientHeight };
  }
}
