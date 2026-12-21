import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, input, signal, untracked } from '@angular/core';
import type { EnclosureCase } from '@mintplayer/mercator-cad';
import { lidForPrint, problemKey } from '@mintplayer/mercator-enclosure';
import { meshBounds, threeMfFiles, transformMesh, writeStl, type MeshData } from '@mintplayer/mercator-view3d';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import type { SceneCameras } from '../cameras/scene-cameras';
import { DrawingFilesService } from '../files/drawing-files.service';
import { downloadFile, zipOf } from '../images/image-export-delivery';
import { linkIdOf } from '../links/document-links';
import { boardName } from '../pcb/board-names';
import { drawingBaseName } from '../plot/plot-settings';
import { AssemblyModel, readerOf, type AssemblySource, type NamedDrawing } from './assembly-model';
import type { AssembledBoard } from './assembly.protocol';
import { Assembly3dComponent } from './assembly3d.component';
import { CaseBoardsComponent } from './case-boards.component';
import { CaseSettingsComponent } from './case-settings.component';
import { boardNames, problemText, tenths } from './case-texts';

/** What the enclosure's window asks of the drawing's viewer. */
export interface EnclosureSource extends AssemblySource {
  readonly cameras?: SceneCameras;
  name(): string;
  /** The designs whose boards stand in it. */
  designsIn(): readonly NamedDrawing[];
  holdsLease(): boolean;
  setCase(settings: EnclosureCase): void;
  /** Mirrors a board's copy over the upright line at `x` mm, so that the board lies on its other side. */
  turnOver(copy: string, x: number): void;
}

const EDITS_MS = 300;

/**
 * The enclosure's window (docs/mercator_multi_board_PRD.md D20-D25): its case with its boards in 3D, and under it the numbers the case is made from, where
 * each board stands, the openings for its connectors, what is wrong, and the files for a 3D printer. Each change is one step of the drawing's undo.
 */
@Component({
  selector: 'app-enclosure3d-panel',
  imports: [Assembly3dComponent, BsButtonTypeDirective, CaseBoardsComponent, CaseSettingsComponent, TranslateKeyPipe],
  templateUrl: './enclosure3d-panel.component.html',
  styleUrl: './enclosure3d-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // The rest goes to the drawing: Ctrl+Z takes a change back, a letter starts a command.
  host: { 'data-own-keys': 'ArrowDown ArrowUp Enter Space' },
})
export class Enclosure3dPanelComponent {
  private readonly language = inject(SparkLanguageService);
  private readonly files = inject(DrawingFilesService);

  readonly viewer = input.required<EnclosureSource>();
  /** The drawing's edits so far: each puts it together again. */
  readonly edits = input(0);

  protected readonly colors = Color;
  protected readonly model = signal<AssemblyModel | null>(null);
  protected readonly fileName = computed(() => drawingBaseName(this.viewer().name()));
  protected readonly remembers = computed(() => `enclosure/${this.viewer().drawingKey()}`);
  protected readonly unit = computed(() => this.model()?.assembly()?.units[0] ?? null);
  protected readonly enclosure = computed(() => this.unit()?.enclosure ?? null);
  protected readonly boards = computed(() => (this.unit()?.boards ?? []).map((board) => ({ ...board, label: this.labelOf(board) })));
  protected readonly problems = computed(() => {
    const nameOf = boardNames(this.boards());
    const said = new Map((this.unit()?.problems ?? []).map((problem) => [problemKey(problem), problemText((key) => this.language.t(key), this.language.language(), problem, nameOf)]));
    return [...said].map(([key, text]) => ({ key, text }));
  });
  protected readonly size = computed(() => {
    const made = this.enclosure()?.made;
    if (made == null) return null;
    const said = (sizes: readonly number[]): string => sizes.map((value) => tenths(value, this.language.language())).join(' × ');
    return { outside: said(made.outside), inside: said(made.inside), plastic: tenths(made.plastic.case + made.plastic.lid, this.language.language()) };
  });
  protected readonly whole = computed(() => {
    const made = this.enclosure()?.made;
    return made != null && made.defects.case === 0 && made.defects.lid === 0;
  });

  constructor() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    effect(() => {
      const viewer = this.viewer();
      const edits = this.edits();
      const designs = viewer.designsIn();
      untracked(() => {
        clearTimeout(timer);
        timer = setTimeout(() => this.show(viewer, designs, edits), this.model() === null ? 0 : EDITS_MS);
      });
    });
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(timer);
      this.model()?.stop();
    });
  }

  private show(viewer: EnclosureSource, designs: readonly NamedDrawing[], edits: number): void {
    const model = this.model() ?? new AssemblyModel(readerOf(viewer.live, this.files));
    this.model.set(model);
    const key = viewer.drawingKey();
    void model.show({
      enclosures: [{ key, id: linkIdOf(key), name: viewer.name() }],
      designs,
      open: { key, edits, read: () => viewer.wholeDrawing() },
      others: [],
      implementations: {},
      lit: {},
    });
  }

  private labelOf(board: AssembledBoard): string {
    const own = boardName((key) => this.language.t(key), { id: board.board, name: board.name }, board.among);
    const several = this.viewer().designsIn().length > 1;
    return several ? `${board.designName}: ${own}` : own;
  }

  protected change(settings: EnclosureCase): void {
    this.viewer().setCase(settings);
  }

  protected turnOver({ copy, matrix, look }: AssembledBoard): void {
    const board = this.model()?.lookOf(look)?.board;
    if (copy === null || board == null) return;
    // The middle of the board, as it lies in the drawing: it stays where it is.
    const [x, y] = [(board.min[0] + board.max[0]) / 2, (board.min[1] + board.max[1]) / 2];
    this.viewer().turnOver(copy, matrix[0] * x + matrix[4] * y + matrix[12]);
  }

  /** The case or the lid as it is printed: the lid on its outer face. */
  private forPrint(part: 'case' | 'lid'): MeshData | null {
    const enclosure = this.enclosure();
    if (enclosure?.made == null) return null;
    if (part === 'case') return enclosure.case;
    return enclosure.lid === null ? null : transformMesh(enclosure.lid, lidForPrint(enclosure.made));
  }

  protected exportStl(part: 'case' | 'lid'): void {
    const mesh = this.forPrint(part);
    if (mesh === null) return;
    downloadFile(new Blob([writeStl(mesh)], { type: 'model/stl' }), `${this.fileName()}-${this.language.t(part === 'case' ? 'app.casePrintCase' : 'app.casePrintLid').toLowerCase()}.stl`);
  }

  /** Both on one plate, beside each other. */
  protected async export3mf(): Promise<void> {
    const parts = (['case', 'lid'] as const).flatMap((part) => {
      const mesh = this.forPrint(part);
      const bounds = mesh === null ? null : meshBounds(mesh);
      return mesh === null || bounds === null ? [] : [{ name: this.language.t(part === 'case' ? 'app.casePrintCase' : 'app.casePrintLid'), mesh, bounds }];
    });
    let x = 0;
    const placed = parts.map(({ name, mesh, bounds: { min, max } }) => {
      const at = [x - min[0], -min[1], -min[2]] as const;
      x += max[0] - min[0] + 10;
      return { name, mesh, at };
    });
    const zip = await zipOf(threeMfFiles(placed).map(({ name, content }) => ({ name, blob: new Blob([content]) })));
    downloadFile(new Blob([zip], { type: 'model/3mf' }), `${this.fileName()}.3mf`);
  }
}
