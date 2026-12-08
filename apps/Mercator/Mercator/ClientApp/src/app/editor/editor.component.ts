import { afterNextRender, ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import {
  BsDockManagerComponent,
  BsDockManagerPaneDirective,
  closeDockPane,
  dockOpenPanes,
  type DockLabels,
  type DockLayoutInput,
} from '@mintplayer/ng-bootstrap/dock';
import { BsDropdownDirective, BsDropdownItemComponent, BsDropdownMenuComponent } from '@mintplayer/ng-bootstrap/dropdown';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { map } from 'rxjs';
import { menuHeight } from '../menu-height';
import { DrawingViewerComponent } from '../viewer/drawing-viewer.component';
import { LayerListComponent } from '../viewer/layer-list.component';
import { isStarterKey } from '../viewer/local-source';
import { STYLE_DRAWING_COMMANDS } from '../viewer/style-protocol';
import { StylesPanelComponent } from '../viewer/styles-panel.component';
import { ToolPaletteComponent } from './tool-palette.component';
import { modePressed } from './tool-modes';
import {
  AIDS_PANE,
  defaultToolLayout,
  DRAWING_PANE,
  LAYOUTS_PANE,
  restoreToolLayout,
  snapshotOf,
  STATUS_PANE,
  STYLES_PANE,
  TOOL_PANES,
  toolPaneOptions,
  toolPaneTitle,
  TOOLBAR_PANE,
  withToolPane,
  withToolPaneShown,
} from './tool-windows';

/**
 * A drawing's key from the route's id (PRD §5.26). Spark's links name a drawing by its document id, `Drawings/{key}`
 * (the type's route `d/{id}`); a bare key, as the earlier links had it, is taken as it is.
 */
export function drawingKeyOf(id: string | null): string | null {
  if (!id) return null;
  const key = id.slice(id.lastIndexOf('/') + 1);
  return key === '' ? null : key;
}

/** Where the browser keeps the windows' arrangement (§5.50): one for every drawing, as a CAD program keeps its own. */
const LAYOUT_KEY = 'mercator.toolWindows';

/** The Windows menu's last item: the default arrangement again. */
const RESET = 'reset';
const SIZE = 'cycleSize';

/**
 * The editor's route, Drawing's own (`d/{id}`, Stage 1): the drawing, drawn by tiles (S17), its tool windows (§5.50)
 * and its bars (§5.51) in a dock (§5.52). The windows float over the drawing, dock beside it, close, and open again
 * from the Windows menu. The toolbar stands in the dock's top tray and the status bar in its bottom one; both move by
 * their thumbs.
 */
@Component({
  selector: 'app-editor',
  imports: [
    BsDockManagerComponent,
    BsDockManagerPaneDirective,
    BsDropdownDirective,
    BsDropdownItemComponent,
    BsDropdownMenuComponent,
    DrawingViewerComponent,
    LayerListComponent,
    NgTemplateOutlet,
    SparkIconComponent,
    StylesPanelComponent,
    ToolPaletteComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './editor.component.html',
  styleUrl: './editor.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class EditorComponent {
  protected readonly key = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => drawingKeyOf(p.get('id')))));
  private readonly lang = inject(SparkLanguageService);
  /** Counts the restores of a snapshot (§5.44): a restored drawing is another generation, so its viewer is made again. */
  protected readonly reopened = signal(0);
  protected readonly keys = computed(() => {
    const key = this.key();
    return key ? [{ key, id: `${key}#${this.reopened()}` }] : [];
  });

  protected readonly drawingPane = DRAWING_PANE;
  protected readonly toolbarPane = TOOLBAR_PANE;
  protected readonly statusPane = STATUS_PANE;
  protected readonly layoutsPane = LAYOUTS_PANE;
  protected readonly aidsPane = AIDS_PANE;
  protected readonly panes = TOOL_PANES;
  protected readonly stylesPane = STYLES_PANE;
  protected readonly isStarter = isStarterKey;
  /** Styles PRD D23: whether the open drawing is a style drawing, which has the Styles panel and the Hotspot tools. */
  protected readonly styleDrawing = computed(() => this.viewer()?.styles.isStyleDrawing() ?? false);
  /**
   * The windows of the top bar and the Windows menu, with their titles' keys: the Styles window is the Layers window in
   * an ordinary drawing (styles PRD D54).
   */
  protected readonly visiblePanes = computed(() => {
    const styleDrawing = this.styleDrawing();
    return TOOL_PANES.map((p) => ({ ...p, title: toolPaneTitle(p, styleDrawing) }));
  });
  protected readonly reset = RESET;
  protected readonly sizeToggle = SIZE;
  /** Whether the palettes' size toggle is on (the Windows menu's item shows it pressed). */
  protected readonly sizePressed = computed(() => {
    const state = this.viewer()?.toolState();
    return state !== undefined && modePressed(SIZE, state) ? 'true' : 'false';
  });
  private readonly dock = viewChild.required(BsDockManagerComponent);
  /** The viewer in the drawing's pane: the windows run its commands and show its tool, the bars' panes show its bars. */
  protected readonly viewer = viewChild(DrawingViewerComponent);

  /** What each pane is (§5.52), with its title in the page's language: the windows' captions and tabs. */
  protected readonly paneOptions = computed(() => {
    this.lang.language();
    return toolPaneOptions((key) => this.lang.t(key), this.styleDrawing());
  });
  /** The dock's own words, in the page's language; a list of windows ("Draw, Modify and Organise") too. */
  protected readonly labels = computed<Partial<DockLabels>>(() => ({
    dock: this.lang.t('app.windows'),
    close: this.lang.t('app.windowClose'),
    locale: this.lang.language(),
  }));

  /** The dock's layout, two-way: the drawing and its bars until the dock's size is known, then the visit's (below). */
  protected readonly layout = signal<DockLayoutInput>(defaultToolLayout(0, 0));
  /** The panes the layout shows, for the Windows menu's marks. */
  protected readonly open = computed(() => new Set(dockOpenPanes(this.layout())));
  /** Whether the layout is the visit's own, which is kept as it changes; the one before the dock's size is known is not. */
  private readonly settled = signal(false);
  /** The Windows menu scrolls past the viewport's height (§5.53). */
  protected readonly menuHeight = menuHeight();

  constructor() {
    // The windows' places follow the dock's size: the kept arrangement, moved inside a smaller screen, or the default.
    afterNextRender(() => {
      const { width, height } = this.dockSize();
      let saved: unknown = null;
      try {
        saved = JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? 'null');
      } catch {
        saved = null;
      }
      this.layout.set(restoreToolLayout(saved, width, height) ?? defaultToolLayout(width, height));
      this.settled.set(true);
    });
    // Styles PRD D23: a style drawing shows its Styles window once, when it opens; closing it keeps it closed.
    effect(() => {
      if (!this.styleDrawing() || !this.settled()) return;
      untracked(() => {
        if (!this.open().has(STYLES_PANE)) this.windowChosen(STYLES_PANE);
      });
    });
    // The arrangement is kept as it changes. It holds no titles: the panes' options give them (§5.52).
    effect(() => {
      const layout = snapshotOf(this.layout());
      if (!this.settled()) return;
      try {
        localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout));
      } catch {
        // A browser that keeps nothing (a private window's quota): the next visit opens with the default.
      }
    });
  }

  protected groupsOf(pane: string) {
    const groups = TOOL_PANES.find((p) => p.pane === pane)?.groups ?? [];
    // Styles PRD D23: Hotspot and Snap point are offered in a style drawing only.
    if (this.styleDrawing()) return groups;
    return groups.map((group) => group.filter((tool) => !STYLE_DRAWING_COMMANDS.includes(tool.id))).filter((group) => group.length > 0);
  }

  /**
   * The Windows menu: a pane's window closes, or opens again where it last stood, or the arrangement goes back to the
   * default.
   */
  protected windowChosen(value: unknown): void {
    const { width, height } = this.dockSize();
    if (value === SIZE) {
      this.viewer()?.runTool(SIZE);
      return;
    }
    if (value === RESET) {
      this.layout.set(defaultToolLayout(width, height));
      return;
    }
    const pane = TOOL_PANES.find((p) => p.pane === value)?.pane;
    if (pane === undefined) return;
    const layout = snapshotOf(this.layout());
    this.layout.set(
      this.open().has(pane)
        ? closeDockPane(layout, pane, this.paneOptions())
        : withToolPane(layout, pane, this.paneOptions(), width, height),
    );
  }

  /** Styles PRD D54: an ordinary drawing's Layers command shows its Layers window: opened, or in front if it is open. */
  protected showWindow(pane: string): void {
    const { width, height } = this.dockSize();
    this.layout.set(withToolPaneShown(snapshotOf(this.layout()), pane, this.paneOptions(), width, height));
  }

  private dockSize(): { width: number; height: number } {
    const host = this.dock().elementRef.nativeElement;
    return { width: host.clientWidth, height: host.clientHeight };
  }
}
