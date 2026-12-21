import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { LayerState } from '@mintplayer/mercator-render';
import { HEIGHT_OUTSIDE, HEIGHT_STOPS, SceneNode } from '@mintplayer/mercator-view3d';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import type { SceneCameras, SceneView } from '../cameras/scene-cameras';
import { STRETCHES, type CameraScene } from '../images/image-setup';
import { linkIdOf } from '../links/document-links';
import { drawingBaseName } from '../plot/plot-settings';
import { Stage3dComponent } from '../stage3d/stage3d.component';
import { DrawingInSpace, hiddenInPlan } from './drawing-in-space';
import type { WorkerSpace } from './worker-space';

/** What the 3D window asks of the drawing's viewer. */
export interface Drawing3DSource {
  readonly cameras?: SceneCameras;
  /** The drawing's name, which the exports take, and its key. */
  name(): string;
  drawingKey(): string;
  /** Model space in 3D; null until the drawing is open. */
  space(): WorkerSpace | null;
  /** Millimetres in one of the drawing's units. */
  unit(): number;
  /** The layers as the plan shows them. */
  layers(): readonly LayerState[];
}

const css = (color: readonly number[]): string => `rgb(${color.join(' ')})`;
const same = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => a.size === b.size && [...a].every((name) => b.has(name));

/**
 * An ordinary drawing in 3D (docs/mercator_3d_views_PRD.md D24), on the shared stage: everything stands at its own height, the layers show as
 * in the plan, and it follows each edit. Heights can be shown larger than they are, and in colour.
 */
@Component({
  selector: 'app-drawing3d-panel',
  imports: [BsButtonTypeDirective, BsCheckboxComponent, BsFormComponent, BsSelectComponent, BsSelectOption, FormsModule, Stage3dComponent, TranslateKeyPipe],
  templateUrl: './drawing3d-panel.component.html',
  styleUrl: './drawing3d-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Drawing3dPanelComponent {
  private readonly language = inject(SparkLanguageService);

  readonly viewer = input.required<Drawing3DSource>();

  protected readonly colors = Color;
  protected readonly stretches = STRETCHES;
  protected readonly gradient = `linear-gradient(to right, ${HEIGHT_STOPS.map(css).join(', ')})`;
  protected readonly outside = css(HEIGHT_OUTSIDE);
  /** The stage's own scene stays empty: a drawing is not made of nodes. */
  protected readonly scene = new SceneNode();
  private readonly stage = viewChild.required(Stage3dComponent);

  protected readonly stretch = signal(1);
  protected readonly byHeight = signal(false);
  private readonly inPlan = computed(() => hiddenInPlan(this.viewer().layers()), { equal: same });
  /** Of the camera that is looked through; null while the layers show as in the plan. */
  private readonly ofCamera = signal<ReadonlySet<string> | null>(null);
  private readonly hidden = computed(() => this.ofCamera() ?? this.inPlan());

  protected readonly shown = signal<DrawingInSpace | null>(null);
  /** Counts what came since: the source is no signal. */
  private readonly version = signal(0);
  protected readonly failed = signal(false);
  protected readonly sources = computed(() => {
    const shown = this.shown();
    return shown === null ? [] : [shown.source];
  });
  /** What of the source the window tells of. */
  protected readonly facts = computed(() => {
    this.version();
    const source = this.shown()?.source;
    if (source === undefined) return null;
    const { progress, solids } = source;
    const done = progress.read === progress.all || progress.full;
    return { ...progress, done, solids, some: source.bounds() !== null, heights: source.heights3d() };
  });
  protected readonly ready = computed(() => this.facts()?.some === true);
  protected readonly heights = computed(() => (this.byHeight() ? (this.facts()?.heights ?? null) : null));
  /** The ends of the scale of colours, in the drawing's unit. */
  protected readonly scale = computed(() => {
    const heights = this.heights();
    if (heights === null) return null;
    const each = this.viewer().unit() * this.stretch();
    const said = new Intl.NumberFormat(this.language.language(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return { low: said.format(heights.low / each), high: said.format(heights.high / each) };
  });
  protected readonly fileName = computed(() => drawingBaseName(this.viewer().name()));

  protected readonly view: SceneView = {
    scene: () => ({
      board: null,
      cases: 'off',
      lids: true,
      apart: 0,
      hidden: this.hidden().size === 0 ? [] : [{ kind: 'drawing', id: linkIdOf(this.viewer().drawingKey()), layers: [...this.hidden()].sort() }],
      implementations: [],
      drawing: { stretch: this.stretch(), byHeight: this.byHeight() },
    }),
    show: ({ hidden, drawing }: CameraScene) => {
      const names = new Set(hidden.flatMap(({ layers = [] }) => layers));
      this.ofCamera.set(same(names, this.inPlan()) ? null : names);
      this.stretch.set(drawing?.stretch ?? 1);
      this.byHeight.set(drawing?.byHeight ?? false);
    },
    sees: ({ drawing }: CameraScene) => drawing != null,
  };

  private readonly open = effect((onCleanup) => {
    const space = this.viewer().space();
    const shown = space === null ? null : new DrawingInSpace(space);
    if (shown !== null) {
      shown.source.failed = () => this.failed.set(true);
      const stop = shown.source.arrived(() => this.version.update((n) => n + 1));
      onCleanup(() => {
        stop();
        shown.stop();
      });
    }
    this.failed.set(false);
    this.shown.set(shown);
  });

  private readonly look = effect(() => {
    const [shown, viewer] = [this.shown(), this.viewer()];
    const look = { unit: viewer.unit(), layers: viewer.layers(), stretch: this.stretch(), hidden: this.hidden() };
    untracked(() => shown?.look(look));
  });

  /** A layer switched in the plan is switched here too, also while a camera with layers of its own is looked through. */
  private before: ReadonlySet<string> | null = null;
  private readonly followPlan = effect(() => {
    const now = this.inPlan();
    const before = this.before;
    this.before = now;
    if (before === null) return;
    this.ofCamera.update((own) => {
      if (own === null) return null;
      const next = new Set([...own].filter((name) => now.has(name) || !before.has(name)));
      for (const name of now) if (!before.has(name)) next.add(name);
      return next;
    });
  });

  /** The heights are known better with each cell, and the frame follows until the user turns the view. */
  private readonly fit = effect(() => {
    this.facts();
    untracked(() => this.stage().reframe());
  });

  protected retry(): void {
    this.failed.set(false);
    this.shown()?.source.changed([]);
  }
}
