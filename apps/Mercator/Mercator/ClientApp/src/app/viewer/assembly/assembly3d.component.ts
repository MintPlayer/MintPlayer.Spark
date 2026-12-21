import { ChangeDetectionStrategy, Component, computed, effect, inject, input, model, output, signal, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { Drag, RayHit } from '@mintplayer/mercator-view3d';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsRangeComponent } from '@mintplayer/ng-bootstrap/range';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { boardName } from '../pcb/board-names';
import type { SceneCameras, SceneView } from '../cameras/scene-cameras';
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
  readonly places = input<ReadonlyMap<string, readonly [number, number]>>(new Map());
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
  readonly alone = input<Pick<SceneView, 'sees' | 'show'> | null>(null);
  /** A unit was let go, this far from where its own drawing has it. */
  readonly moved = output<{ readonly unit: string; readonly by: readonly [number, number] }>();

  protected readonly looks = CASE_LOOKS;
  protected readonly nameOf = nameOfBoard;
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
  protected readonly ready = computed(() => this.boards().length > 0 || (this.model().assembly()?.units ?? []).some(({ enclosure }) => enclosure?.case != null));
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

  /** A case that comes back is larger than its boards, which were in view alone. */
  private readonly fit = effect(() => {
    this.enclosure();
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
    scene: () => ({
      board: null,
      cases: this.enclosure() ? this.caseLook() : 'off',
      lids: this.lid(),
      apart: this.apart() / 100,
      hidden: [...this.hidden()].sort().map((id) => ({ kind: 'board', id })),
      implementations: Object.entries(this.implementations()).map(([design, implementation]) => ({ design, implementation })),
    }),
    show: (scene: CameraScene) => {
      if (scene.board !== null) return this.alone()?.show(scene);
      this.enclosure.set(scene.cases !== 'off');
      if (scene.cases !== 'off') this.caseLook.set(scene.cases);
      this.lid.set(scene.lids);
      this.apart.set(Math.round(scene.apart * 100));
      this.hidden.set(new Set(scene.hidden.map(({ id }) => id)));
      this.choose()?.(Object.fromEntries(scene.implementations.map(({ design, implementation }) => [design, implementation])));
    },
    sees: (scene: CameraScene) => {
      if (scene.drawing != null) return false;
      if (scene.board !== null) return this.alone()?.sees(scene) ?? false;
      const now = this.implementations();
      return this.choose() !== null || scene.implementations.every(({ design, implementation }) => (now[design] ?? implementation) === implementation);
    },
  };

  /** A press on an enclosure, or on a board that stands in none, takes hold of it. */
  protected readonly grab = (hit: RayHit): Drag | null => {
    const unit = this.moving() ? this.scene.unitOf(hit.node) : null;
    if (unit === null) return null;
    const [x, y] = this.places().get(unit) ?? [0, 0];
    let by: readonly [number, number] = [x, y];
    return {
      to: ([toX, toY]) => {
        by = [x + toX - hit.point[0], y + toY - hit.point[1]];
        this.scene.place(new Map([...this.places(), [unit, by]]));
        this.stage().redraw();
      },
      end: () => this.moved.emit({ unit, by }),
    };
  };
}
