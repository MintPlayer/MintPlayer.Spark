import { ChangeDetectionStrategy, Component, computed, effect, inject, input, model, output, signal, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { mat4Identity, mat4Multiply, mat4Translate, type Drag, type HeightRange, type Mat4, type RayHit, type SceneSource } from '@mintplayer/mercator-view3d';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsRangeComponent } from '@mintplayer/ng-bootstrap/range';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { boardName } from '../pcb/board-names';
import type { SceneCameras, SceneView } from '../cameras/scene-cameras';
import { MILLIMETRES, type SceneMeasure } from '../cuts/scene-cuts';
import type { CameraScene } from '../images/image-setup';
import { Stage3dComponent } from '../stage3d/stage3d.component';
import type { AssemblyModel } from './assembly-model';
import { AssemblyScene, nameOfBoard, type CaseLook } from './assembly-scene';
import type { AssembledBoard } from './assembly.protocol';

/** How the cases can look while they are shown, with the names on the list. */
const CASE_LOOKS: readonly { readonly look: CaseLook; readonly key: string }[] = [
  { look: 'solid', key: 'app.case3dSolid' },
  { look: 'clear', key: 'app.case3dClear' },
];

/** Drawings that are shown among the boards and the cases (docs/mercator_3d_views_PRD.md D27): in a project. */
export interface AssemblyDrawings {
  sources(): readonly SceneSource[];
  /** Shown in colour between these. */
  heights(): HeightRange | null;
  /** A new one each time something of them arrives. */
  facts(): { readonly some: boolean; readonly reading: boolean };
  /** What a camera keeps of them. */
  scene(): Pick<CameraScene, 'hidden' | 'drawing'>;
  show(scene: CameraScene): void;
  /** How many times larger than they are all heights are shown. */
  stretched(): number;
  /** What the places of cuts are shown in. */
  measure(): SceneMeasure;
}

/**
 * What belongs together, in 3D (docs/mercator_multi_board_PRD.md D23, D36): the boards where they stand, their cases and the cables between them, with switches
 * for the case, the lid and each board, and a slider that takes it apart. An enclosure's window, a board's and a project's page each put their own
 * tools under it.
 */
@Component({
  selector: 'app-assembly3d',
  imports: [BsCheckboxComponent, BsFormComponent, BsRangeComponent, BsSelectComponent, BsSelectOption, FormsModule, Stage3dComponent, TranslateKeyPipe],
  templateUrl: './assembly3d.component.html',
  styleUrl: './assembly3d.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Assembly3dComponent {
  private readonly language = inject(SparkLanguageService);

  readonly model = input.required<AssemblyModel>();
  readonly fileName = input.required<string>();
  /** What the note says when there is nothing to show. */
  readonly nothing = input('app.case3dNothing');
  /** Where the units stand, for a view with several. */
  readonly places = input<ReadonlyMap<string, Mat4>>(new Map());
  /** The drawings among them; null for a window that has none. */
  readonly drawings = input<AssemblyDrawings | null>(null);
  /** Whether the cases are in the picture. */
  readonly enclosure = model(true);
  /** A page with a button of its own for that has no need of the switch. */
  readonly enclosureSwitch = input(true);
  /** A press on a unit moves it. */
  readonly moving = input(false);
  /** The cameras of the drawing or the project. */
  readonly cameras = input<SceneCameras | null>(null);
  /** The implementation shown of each design, by its key, and how another is chosen; null when it is not chosen here. */
  readonly implementations = input<Readonly<Record<string, number>>>({});
  readonly choose = input<((implementations: Readonly<Record<string, number>>) => void) | null>(null);
  /** The window that shows one board alone, for the cameras that do. */
  readonly alone = input<Pick<SceneView, 'sees' | 'show' | 'memory'> | null>(null);
  /** What the browser keeps this window's cuts by; null: it doesn't. */
  readonly remembers = input<string | null>(null);
  /** A unit was let go, this far from where it stood. */
  readonly moved = output<{ readonly unit: string; readonly by: readonly [number, number] }>();

  protected readonly looks = CASE_LOOKS;
  protected readonly nameOf = nameOfBoard;
  protected readonly measure = computed(() => this.drawings()?.measure() ?? MILLIMETRES);
  protected readonly stretch = computed(() => this.drawings()?.stretched() ?? 1);
  protected readonly caseLook = signal<CaseLook>('clear');
  protected readonly lid = signal(true);
  protected readonly hidden = signal<ReadonlySet<string>>(new Set());
  protected readonly apart = signal(0);
  protected readonly scene = new AssemblyScene();
  private readonly stage = viewChild.required(Stage3dComponent);

  private readonly all = computed(() => (this.model().assembly()?.units ?? []).flatMap(({ boards }) => boards));
  /** The boards there is something of to see. */
  protected readonly boards = computed(() => this.all().filter(({ empty }) => !empty));
  protected readonly cases = computed(() => (this.model().assembly()?.units ?? []).some(({ enclosure }) => enclosure !== null));
  protected readonly built = computed(() => this.boards().length > 0 || (this.model().assembly()?.units ?? []).some(({ enclosure }) => enclosure?.case != null));
  protected readonly ready = computed(() => this.built() || this.drawings()?.facts().some === true);
  /** What the note says while it isn't known yet whether there is something to see; null once it is. */
  protected readonly reading = computed(() => {
    if (this.ready()) return null;
    if (this.drawings()?.facts().reading === true) return 'app.drawing3dReading';
    if (this.model().assembly() !== undefined) return null;
    return this.model().failed() === null ? 'app.case3dReading' : 'app.case3dFailed';
  });
  /** The parts whose file couldn't be read. */
  protected readonly missing = computed(() => {
    this.model().modelsRead();
    this.model().assembly();
    return this.model().missing();
  });

  /** The boards without an outline, whose plate is a stand-in. */
  protected readonly unedged = computed(() => this.labelsOf(this.boards().filter(({ plate }) => plate !== null)));
  /** The boards that are not in the picture, because they are still empty. */
  protected readonly empty = computed(() => this.labelsOf(this.all().filter(({ empty }) => empty)));

  private readonly build = effect(() => {
    const model = this.model();
    const assembly = model.assembly();
    model.modelsRead();
    untracked(() => {
      if (assembly === undefined) return;
      this.scene.build(
        assembly,
        (look) => model.lookOf(look),
        (facts) => model.modelsOf(facts),
      );
      this.stage().redraw();
    });
  });

  private readonly arrange = effect(() => {
    const places = this.places();
    this.model().assembly();
    untracked(() => {
      this.scene.place(places);
      this.stage().redraw();
      this.stage().reframe();
    });
  });

  private readonly show = effect(() => {
    this.scene.show({ case: this.enclosure() ? this.caseLook() : 'off', lid: this.lid(), hidden: this.hidden(), apart: this.apart() / 100 });
    untracked(() => this.stage().redraw());
  });

  /** A case that comes back is larger than its boards, which were in view alone, and a drawing is larger with each part that arrives. */
  private readonly fit = effect(() => {
    this.enclosure();
    this.drawings()?.facts();
    untracked(() => this.stage().reframe());
  });

  private labelsOf(boards: readonly AssembledBoard[]): string[] {
    return [...new Set(boards.map((board) => this.boardLabel(board)))];
  }

  protected boardLabel(board: AssembledBoard): string {
    const own = boardName((key) => this.language.t(key), { id: board.board, name: board.name }, board.among);
    const several = new Set(this.all().map(({ designKey }) => designKey)).size > 1;
    return several ? `${board.designName}: ${own}` : own;
  }

  protected toggle(board: AssembledBoard, on: boolean): void {
    this.hidden.update((now) => {
      const next = new Set(now);
      if (on) next.delete(nameOfBoard(board));
      else next.add(nameOfBoard(board));
      return next;
    });
  }

  protected readonly view: SceneView = {
    memory: () => this.alone()?.memory?.(),
    scene: () => ({
      board: null,
      cases: this.enclosure() ? this.caseLook() : 'off',
      lids: this.lid(),
      apart: this.apart() / 100,
      implementations: Object.entries(this.implementations()).map(([design, implementation]) => ({ design, implementation })),
      ...this.drawings()?.scene(),
      hidden: [...[...this.hidden()].sort().map((id) => ({ kind: 'board', id }) as const), ...(this.drawings()?.scene().hidden ?? [])],
    }),
    show: (scene: CameraScene) => {
      if (scene.board !== null) return this.alone()?.show(scene);
      this.enclosure.set(scene.cases !== 'off');
      if (scene.cases !== 'off') this.caseLook.set(scene.cases);
      this.lid.set(scene.lids);
      this.apart.set(Math.round(scene.apart * 100));
      this.hidden.set(new Set(scene.hidden.flatMap(({ kind, id }) => (kind === 'board' ? [id] : []))));
      this.drawings()?.show(scene);
      this.choose()?.(Object.fromEntries(scene.implementations.map(({ design, implementation }) => [design, implementation])));
    },
    sees: (scene: CameraScene) => {
      if (scene.drawing != null && this.drawings() === null) return false;
      if (scene.board !== null) return this.alone()?.sees(scene) ?? false;
      const now = this.implementations();
      return this.choose() !== null || scene.implementations.every(({ design, implementation }) => (now[design] ?? implementation) === implementation);
    },
  };

  /** A press on an enclosure, or on a board that stands in none, takes hold of it. */
  protected readonly grab = (hit: RayHit): Drag | null => {
    const unit = this.moving() ? this.scene.unitOf(hit.node) : null;
    if (unit === null) return null;
    const place = this.places().get(unit) ?? mat4Identity();
    let by: readonly [number, number] = [0, 0];
    return {
      to: ([toX, toY]) => {
        by = [toX - hit.point[0], toY - hit.point[1]];
        this.scene.place(new Map([...this.places(), [unit, mat4Multiply(mat4Translate(by[0], by[1], 0), place)]]));
        this.stage().redraw();
      },
      end: () => this.moved.emit({ unit, by }),
    };
  };
}
