import { afterNextRender, ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { BsDockManagerComponent, BsDockManagerPaneDirective, type DockLabels, type DockLayoutInput } from '@mintplayer/ng-bootstrap/dock';
import { BsDropdownDirective, BsDropdownItemComponent, BsDropdownMenuComponent } from '@mintplayer/ng-bootstrap/dropdown';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { map } from 'rxjs';
import { DrawingViewerComponent } from '../viewer/drawing-viewer.component';
import { ToolPaletteComponent } from './tool-palette.component';
import {
  BAR_TITLES,
  defaultToolLayout,
  DRAWING_PANE,
  panesOf,
  restoreToolLayout,
  snapshotOf,
  TOOL_PANES,
  TOOLBAR_PANE,
  withKeptPanes,
  withoutPane,
  withPane,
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

/**
 * The editor's route, Drawing's own (`d/{id}`, Stage 1): the drawing, drawn by tiles (S17), its tool windows (§5.50)
 * and its toolbar (§5.51) in a dock, and its status bar below the dock. The windows float over the drawing, dock beside
 * it, close, and open again from the Windows menu; the toolbar docks above it, at its content's height
 * (`editor.component.scss`).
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
    NgTemplateOutlet,
    SparkIconComponent,
    ToolPaletteComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './editor.component.html',
  styleUrl: './editor.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class EditorComponent {
  private readonly key = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => drawingKeyOf(p.get('id')))));
  private readonly lang = inject(SparkLanguageService);
  /** Counts the restores of a snapshot (§5.44): a restored drawing is another generation, so its viewer is made again. */
  protected readonly reopened = signal(0);
  protected readonly keys = computed(() => {
    const key = this.key();
    return key ? [{ key, id: `${key}#${this.reopened()}` }] : [];
  });

  protected readonly drawingPane = DRAWING_PANE;
  protected readonly toolbarPane = TOOLBAR_PANE;
  protected readonly panes = TOOL_PANES;
  protected readonly reset = RESET;
  private readonly dock = viewChild.required(BsDockManagerComponent);
  /** The viewer in the drawing's pane: the windows run its commands and show its tool, the bars' panes show its bars. */
  protected readonly viewer = viewChild(DrawingViewerComponent);

  /** The panes' titles, in the page's language: the windows' bars and tabs. */
  private readonly titles = computed(() => {
    this.lang.language();
    return Object.fromEntries([
      ...TOOL_PANES.map((p) => [p.pane, this.lang.t(p.title)]),
      ...Object.entries(BAR_TITLES).map(([pane, title]) => [pane, this.lang.t(title)]),
    ]);
  });
  protected readonly labels = computed<Partial<DockLabels>>(() => ({
    dock: this.lang.t('app.windows'),
    closeFloating: this.lang.t('app.windowClose'),
  }));

  /** The dock's layout, two-way: the drawing alone until the dock's size is known, then the visit's (below). */
  protected readonly layout = signal<DockLayoutInput>(defaultToolLayout(0, 0));
  /** The panes the layout shows, for the Windows menu's marks. */
  protected readonly open = computed(() => new Set(panesOf(snapshotOf(this.layout()))));
  /** Whether the layout is the visit's own, which is kept as it changes; the drawing-alone one before it is not. */
  private readonly settled = signal(false);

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
      this.layout.set({ ...(restoreToolLayout(saved, width, height) ?? defaultToolLayout(width, height)), titles: this.titles() });
      this.settled.set(true);
    });
    // The titles follow the language.
    effect(() => {
      const titles = this.titles();
      untracked(() => this.layout.update((layout) => ({ ...snapshotOf(layout), titles })));
    });
    // The drawing and the bars stay: a layout without one (its window closed, after its tab was dragged into one) gets
    // it back, docked.
    effect(() => {
      const layout = snapshotOf(this.layout());
      const kept = withKeptPanes(layout);
      if (kept !== layout) untracked(() => this.layout.set(kept));
    });
    // The arrangement is kept as it changes, without its titles: the next visit writes them in its own language.
    effect(() => {
      const layout = snapshotOf(this.layout());
      if (!this.settled()) return;
      try {
        localStorage.setItem(LAYOUT_KEY, JSON.stringify({ root: layout.root, floating: layout.floating }));
      } catch {
        // A browser that keeps nothing (a private window's quota): the next visit opens with the default.
      }
    });
  }

  protected toolsOf(pane: string) {
    return TOOL_PANES.find((p) => p.pane === pane)?.tools ?? [];
  }

  /** The Windows menu: a pane's window closes or opens again, or the arrangement goes back to the default. */
  protected windowChosen(value: unknown): void {
    const { width, height } = this.dockSize();
    const layout = snapshotOf(this.layout());
    if (value === RESET) {
      this.layout.set({ ...defaultToolLayout(width, height), titles: layout.titles });
      return;
    }
    const pane = TOOL_PANES.find((p) => p.pane === value)?.pane;
    if (pane === undefined) return;
    this.layout.set(panesOf(layout).includes(pane) ? withoutPane(layout, pane) : withPane(layout, pane, width, height));
  }

  private dockSize(): { width: number; height: number } {
    const host = this.dock().elementRef.nativeElement;
    return { width: host.clientWidth, height: host.clientHeight };
  }
}
