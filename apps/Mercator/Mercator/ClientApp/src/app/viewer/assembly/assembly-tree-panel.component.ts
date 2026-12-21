import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, input, output, signal, untracked } from '@angular/core';
import { BsBadgeComponent } from '@mintplayer/ng-bootstrap/badge';
import { BsTreeviewComponent, BsTreeviewNodeDirective, type TreeNode, type TreeNodeSelectEventDetail } from '@mintplayer/ng-bootstrap/treeview';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { DrawingFilesService } from '../files/drawing-files.service';
import type { PcbMarker } from '../annotate/annotation.protocol';
import { boardName } from '../pcb/board-names';
import { markerText } from '../pcb/pcb-checks-state';
import { AssemblyModel, readerOf, type AssemblySource, type AssemblyWish } from './assembly-model';
import { assemblyTree, openLines, type AssemblyLine, type AssemblyMeta, type OwnBoard } from './assembly-tree';
import { problemText } from './case-texts';

/** What the Assembly window asks of the drawing's viewer (docs/mercator_multi_board_PRD.md D50, §8.7). */
export interface AssemblyTreeSource extends AssemblySource {
  /** What the drawing stands in: an enclosure's boards, or a design's enclosures and its other boards; null when nothing stands with it. */
  treeWish(): Omit<AssemblyWish, 'open' | 'lit' | 'checks'> | null;
  /** The open design with the boards in view; null for a drawing that is no design. */
  design(): { readonly key: string; readonly name: string; readonly boards: readonly OwnBoard[] } | null;
  /** The open design's markers, as its Checks window has them: they follow every change. Null before the first check. */
  markers(): readonly PcbMarker[] | null;
}

/** How long after an edit the assembly is made again, in ms. */
const EDITS_MS = 300;

/**
 * The Assembly window (docs/mercator_multi_board_PRD.md D50): the owner's tree, an assembly with its boards, what each board's checks found, the
 * enclosure with what is wrong with its case, and the physical conflicts, each once. It follows every change by itself: the open design's markers
 * are its Checks window's, the other designs' boards are checked by the assembly worker, and the collisions come with each assembly.
 */
@Component({
  selector: 'app-assembly-tree-panel',
  imports: [BsBadgeComponent, BsTreeviewComponent, BsTreeviewNodeDirective, SparkIconComponent, TranslateKeyPipe],
  templateUrl: './assembly-tree-panel.component.html',
  styleUrl: './assembly-tree-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // The rest goes to the drawing: Ctrl+Z takes a change back, a letter starts a command.
  host: { 'data-own-keys': 'ArrowDown ArrowUp ArrowLeft ArrowRight Enter Space Home End' },
})
export class AssemblyTreePanelComponent {
  private readonly language = inject(SparkLanguageService);
  private readonly files = inject(DrawingFilesService);

  /** The drawing the window is of; none on a project's page, which gives its assembly instead. */
  readonly source = input<AssemblyTreeSource | null>(null);
  /** An assembly that the page makes already, the project's 3D picture: the tree shows it rather than make its own. */
  readonly assembly = input<AssemblyModel | null>(null);
  /** The drawing's edits: the assembly is made again after each. */
  readonly edits = input(0);
  /** A line was pressed: a board goes to its tab, a marker is shown, a collision opens the 3D window. */
  readonly pressed = output<AssemblyLine>();

  private readonly own = signal<AssemblyModel | null>(null);
  protected readonly model = computed(() => this.assembly() ?? this.own());
  protected readonly expanded = signal<readonly string[]>([]);
  /** The lines that were opened by themselves once; one the user closed stays closed. */
  private readonly opened = new Set<string>();

  protected readonly roots = computed(() => {
    this.language.language();
    const source = this.source();
    const assembly = this.model()?.assembly() ?? null;
    const design = source?.design() ?? null;
    const markers = new Map<string, ReadonlyMap<number, readonly PcbMarker[]>>();
    for (const { design: key, boards } of assembly?.checks ?? []) markers.set(key, new Map(boards.map(({ board, markers: found }) => [board, found])));
    if (source !== null && design !== null) {
      const own = new Map<number, PcbMarker[]>();
      for (const marker of source.markers() ?? []) if (marker.board !== null) own.set(marker.board, [...(own.get(marker.board) ?? []), marker]);
      markers.set(design.key, own);
    }
    const units = assembly?.units ?? [];
    const several = new Set([...units.flatMap(({ boards }) => boards.map(({ designKey }) => designKey)), ...(design === null ? [] : [design.key])]).size > 1;
    const t = (key: string): string => this.language.t(key);
    return assemblyTree({
      units,
      open: design,
      markers,
      boardLabel: ({ designName, id, name, among }) => {
        const own = among === undefined ? name : boardName(t, { id, name }, among);
        return several ? `${designName}: ${own}` : own;
      },
      markerText: (marker) => markerText(marker, t),
      problemText: (problem, boardOf) => problemText(t, this.language.language(), problem, boardOf),
      physicalText: t('app.assemblyPhysical'),
      caseText: t('app.assemblyCase'),
    });
  });

  constructor() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    effect(() => {
      const source = this.source();
      const wish = this.assembly() === null ? (source?.treeWish() ?? null) : null;
      const edits = this.edits();
      untracked(() => {
        clearTimeout(timer);
        if (source === null || wish === null) {
          this.own()?.stop();
          this.own.set(null);
          return;
        }
        timer = setTimeout(() => this.show(source, wish, edits), this.own() === null ? 0 : EDITS_MS);
      });
    });
    // What holds something wrong is open at first, and a board that finds something later opens then.
    effect(() => {
      const lines = openLines(this.roots());
      untracked(() => {
        const fresh = lines.filter((id) => !this.opened.has(id));
        for (const id of fresh) this.opened.add(id);
        if (fresh.length > 0) this.expanded.update((ids) => [...ids, ...fresh]);
      });
    });
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(timer);
      this.own()?.stop();
    });
  }

  protected metaOf(node: TreeNode): AssemblyMeta {
    return node.meta as AssemblyMeta;
  }

  protected selected({ node }: TreeNodeSelectEventDetail): void {
    this.pressed.emit(this.metaOf(node).line);
  }

  private show(source: AssemblyTreeSource, wish: Omit<AssemblyWish, 'open' | 'lit' | 'checks'>, edits: number): void {
    const model = this.own() ?? new AssemblyModel(readerOf(source.live, this.files));
    this.own.set(model);
    const key = source.drawingKey();
    const own = source.design()?.key;
    void model.show({
      ...wish,
      open: { key, edits, read: () => source.wholeDrawing() },
      lit: {},
      // The open design checks itself; the assembly worker checks the others.
      checks: wish.designs.map(({ key: one }) => one).filter((one) => one !== own),
    });
  }
}
