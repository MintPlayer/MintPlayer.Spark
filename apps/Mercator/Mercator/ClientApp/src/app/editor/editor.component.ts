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
import type { ButtonBarChange, ButtonBarCommand } from '@mintplayer/ng-bootstrap/button-bar';
import { mainPointerIsFinger } from '../finger';
import { LayerListComponent } from '../viewer/layer-list.component';
import { isStarterKey } from '../viewer/local-source';
import { StylesPanelComponent } from '../viewer/styles-panel.component';
import { CustomizePanelComponent } from './customize-panel.component';
import { barMessages } from './tool-bar-messages';
import { ToolBarComponent } from './tool-bar.component';
import { toolCommands, toolShown } from './tool-commands';
import { modePressed } from './tool-modes';
import { ToolSetService } from './tool-set.service';
import { barGroups, isOwn, withBarChange, type ToolBarGroup } from './tool-tree';
import {
  AIDS_PANE,
  arrangedLayout,
  BARE_LAYOUT,
  CUSTOMIZE_PANE,
  defaultToolLayout,
  DRAWING_PANE,
  keptLayout,
  LAYOUTS_PANE,
  snapshotOf,
  STATUS_PANE,
  STYLES_PANE,
  TOOLBAR_PANE,
  toolPaneOptions,
  toolWindows,
  withToolPane,
  withToolPaneShown,
  type ToolDock,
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
    SparkIconComponent,
    StylesPanelComponent,
    ToolBarComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './editor.component.html',
  styleUrl: './editor.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class EditorComponent {
  protected readonly key = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => drawingKeyOf(p.get('id')))));
  private readonly lang = inject(SparkLanguageService);
  protected readonly tools = inject(ToolSetService);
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
  protected readonly stylesPane = STYLES_PANE;
  protected readonly customizePane = CUSTOMIZE_PANE;
  protected readonly isStarter = isStarterKey;
  /** Styles PRD D23: whether the open drawing is a style drawing, which has the Styles panel and the Hotspot tools. */
  protected readonly styleDrawing = computed(() => this.viewer()?.styles.isStyleDrawing() ?? false);
  /** The windows of the top bar and the Windows menu, with their titles in the page's language. */
  protected readonly windows = computed(() => {
    this.lang.language();
    return toolWindows(this.tools.tree(), this.styleDrawing(), this.t);
  });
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
  /** The viewer in the drawing's pane: the windows run its commands and show its tool, the bars' panes show its bars. */
  protected readonly viewer = viewChild(DrawingViewerComponent);

  /** Whether the user is changing their tool windows: in every window at once, until Done (D17). */
  protected readonly customizing = signal(false);

  /** What each pane is (§5.52), with its title in the page's language: the windows' captions and tabs. */
  protected readonly paneOptions = computed(() => {
    this.lang.language();
    return toolPaneOptions(this.windows(), this.customizing(), this.t);
  });

  private readonly finger = mainPointerIsFinger();
  protected readonly commands = computed<readonly ButtonBarCommand[]>(() => {
    this.lang.language();
    return toolCommands(this.viewer()?.toolState(), this.t);
  });
  /** Each window's bar. What can't be used here is left out, but not while customizing: a change counts positions (D12). */
  protected readonly bars = computed<ReadonlyMap<string, readonly ToolBarGroup[]>>(() => {
    this.lang.language();
    const styleDrawing = this.styleDrawing();
    const finger = this.finger();
    const shown = this.customizing() ? undefined : (command: string) => toolShown(command, styleDrawing, finger);
    return new Map(this.tools.tree().map((window) => [window.id, barGroups(window, this.t, shown)]));
  });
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
    locale: this.lang.language(),
  }));

  /**
   * The dock's layout, two-way: the drawing and its bars until the dock's size and the user's windows are known, then the
   * visit's (below).
   */
  protected readonly layout = signal<DockLayoutInput>(BARE_LAYOUT);
  /** The panes the layout shows, for the Windows menu's marks. */
  protected readonly open = computed<ReadonlySet<string>>(() => new Set(dockOpenPanes(this.layout())));
  /** Whether the dock stands on the page, and has a size. */
  private readonly measured = signal(false);
  /** How often the windows were put as the browser kept them: not yet, once, or again after a failed load. */
  private readonly restored = signal(0);
  /** Whether the layout is kept as it changes. */
  private readonly keeping = signal(false);
  /** The panes there are, as one text, so that only another window arranges them again. */
  private readonly paneIds = computed(() => Object.keys(this.paneOptions()).join(' '));
  /** The Windows menu scrolls past the viewport's height (§5.53). */
  protected readonly menuHeight = menuHeight();

  constructor() {
    afterNextRender(() => this.measured.set(true));
    // The windows' places: the kept arrangement with the user's windows, and from then on the one on the screen each time a
    // window comes or goes (D14). Nothing is arranged before the settings are there, and nothing kept when they could not
    // be loaded (D15): the next try starts from the kept arrangement again.
    effect(() => {
      this.paneIds();
      const status = this.tools.status();
      if (!this.measured() || status === 'loading') return;
      untracked(() => this.arrange(status === 'loaded'));
    });
    // Styles PRD D23: a style drawing shows its Styles window once, when it opens; closing it keeps it closed.
    effect(() => {
      if (!this.styleDrawing() || this.restored() === 0) return;
      untracked(() => {
        if (!this.open().has(STYLES_PANE)) this.windowChosen(STYLES_PANE);
      });
    });
    // The arrangement is kept as it changes. It holds no titles: the panes' options give them (§5.52).
    effect(() => {
      const layout = snapshotOf(this.layout());
      if (!this.keeping()) return;
      try {
        localStorage.setItem(LAYOUT_KEY, JSON.stringify(keptLayout(layout, untracked(this.paneOptions))));
      } catch {
        // A browser that keeps nothing (a private window's quota): the next visit opens with the default.
      }
    });
    // Whoever signs out, or loses the connection while signing in again, has nothing to change.
    effect(() => {
      if (!this.tools.canCustomize()) this.customizing.set(false);
    });
  }

  private readonly t = (key: string): string => this.lang.t(key);

  private arrange(loaded: boolean): void {
    const again = this.keeping();
    const { layout, lost } = arrangedLayout(again ? snapshotOf(this.layout()) : this.kept(), this.toolDock());
    this.layout.set(layout);
    if (!again) this.restored.update((n) => n + 1);
    // A visitor without the windows that stood here is most likely the user themselves, signed out or offline: what the
    // browser keeps stays theirs.
    this.keeping.set(loaded && (this.tools.canCustomize() || lost.length === 0));
  }

  private kept(): unknown {
    try {
      return JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? 'null');
    } catch {
      return null;
    }
  }

  private toolDock(): ToolDock {
    return { tree: this.tools.tree(), options: this.paneOptions(), ...this.dockSize() };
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
        this.layout.set(defaultToolLayout(this.toolDock()));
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
