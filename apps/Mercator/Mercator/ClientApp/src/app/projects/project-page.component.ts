import { NgTemplateOutlet } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { afterRenderEffect, ChangeDetectionStrategy, Component, computed, effect, ElementRef, inject, signal, untracked, viewChild } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink, type Params } from '@angular/router';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsBadgeComponent } from '@mintplayer/ng-bootstrap/badge';
import { BsButtonGroupComponent } from '@mintplayer/ng-bootstrap/button-group';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCardBodyComponent, BsCardComponent, BsCardHeaderComponent } from '@mintplayer/ng-bootstrap/card';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsDropdownDirective, BsDropdownItemComponent, BsDropdownMenuComponent } from '@mintplayer/ng-bootstrap/dropdown';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsListGroupComponent, BsListGroupItemComponent } from '@mintplayer/ng-bootstrap/list-group';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { dictToNestedPo } from '@mintplayer/ng-spark/models';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { sparkLanguageParams } from '@mintplayer/ng-spark/routes';
import { SparkLanguageService, SparkLiveService, SparkService } from '@mintplayer/ng-spark/services';
import { firstValueFrom, map, Subject, throttleTime } from 'rxjs';
import { fillText } from '../fill-text';
import { OpenCloudDialogComponent } from '../clouds/open-cloud-dialog.component';
import { DrawingUploadService } from '../import/drawing-upload.service';
import { rowTypeResolver } from '../pcb/pcb-component-rows';
import { failureText } from '../pcb/pcb-parts';
import { followChannel } from '../viewer/drawing-news';
import { DrawingFilesService } from '../viewer/files/drawing-files.service';
import { sourceOfJob } from '../viewer/files/keep-job';
import { Project3dComponent } from './project-3d.component';
import { drawnLines, type Box, type DrawnLine } from './overview-lines';
import { buildsOf, projectMap, type BoardCard, type DesignBuild, type ImplementationFrame } from './project-overview';
import {
  addBody,
  documentsOf,
  editCommands,
  groupMembers,
  has3d,
  linkKindLabel,
  linkStateLabel,
  openCommands,
  PICKER_KINDS,
  projectKeyOf,
  removeBody,
  type Candidate,
  type MemberGroup,
  type NewKind,
  type ProjectMember,
  type ProjectNews,
  type ProjectOverview,
} from './project-page';

/** While people work in a project, its documents change every few seconds: the page reads them at most this often. */
const READ_MS = 1000;

/** Where every card stands in the map. */
function placesIn(map: HTMLElement, cards: readonly HTMLElement[]): Map<string, Box> {
  const { left, top } = map.getBoundingClientRect();
  return new Map(
    cards.map((card) => {
      const box = card.getBoundingClientRect();
      return [card.dataset['anchor']!, { x: box.left - left, y: box.top - top, width: box.width, height: box.height }];
    }),
  );
}

/**
 * A project (docs/mercator_pcb_PRD.md D21, §5.8 J3), the .sln of Mercator. What belongs together is shown together (docs/mercator_multi_board_PRD.md D26): a
 * design's schematic, its boards and the enclosures these stand in, with a line for each link; the other documents are lists by kind. The page follows
 * the project, so what is saved in another tab shows here (D31).
 * It reads what the server holds of each document (names, kinds, modified times, links and what a design's editor stated), never a drawing's content (D32).
 */
@Component({
  selector: 'app-project-page',
  imports: [
    BsAlertComponent,
    BsBadgeComponent,
    BsButtonGroupComponent,
    BsButtonTypeDirective,
    BsCardBodyComponent,
    BsCardComponent,
    BsCardHeaderComponent,
    BsCheckboxComponent,
    BsDropdownDirective,
    BsDropdownItemComponent,
    BsDropdownMenuComponent,
    BsFormComponent,
    BsListGroupComponent,
    BsListGroupItemComponent,
    BsModalComponent,
    BsModalFooterDirective,
    BsModalHeaderDirective,
    BsSelectComponent,
    BsSelectOption,
    FormsModule,
    NgTemplateOutlet,
    OpenCloudDialogComponent,
    Project3dComponent,
    RouterLink,
    SparkIconComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './project-page.component.html',
  styleUrl: './project-page.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class ProjectPageComponent {
  protected readonly colors = Color;
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly spark = inject(SparkService);
  private readonly live = inject(SparkLiveService);
  private readonly uploads = inject(DrawingUploadService);
  private readonly lang = inject(SparkLanguageService);
  private readonly drawingFiles = inject(DrawingFilesService);

  private readonly key = toSignal(this.route.paramMap.pipe(map((p) => projectKeyOf(p.get('id')))), { initialValue: projectKeyOf(this.route.snapshot.paramMap.get('id')) });
  /** The project as a map, or in 3D (docs/mercator_multi_board_PRD.md D36): the address says which, so that Back and a link work. */
  protected readonly in3d = toSignal(this.route.queryParamMap.pipe(map((p) => p.get('view') === '3d')), { initialValue: this.route.snapshot.queryParamMap.get('view') === '3d' });
  private readonly language = toSignal(this.route.queryParams.pipe(map(sparkLanguageParams)), { initialValue: {} as Params });

  protected readonly overview = signal<ProjectOverview | null>(null);
  protected readonly loading = signal(true);
  protected readonly failed = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly working = signal(false);

  protected readonly map = computed(() => {
    // The texts follow the language.
    this.lang.language();
    const overview = this.overview();
    return overview === null ? null : projectMap(overview, (key) => this.lang.t(key));
  });
  protected readonly groups = computed(() => groupMembers(this.map()?.others ?? []));
  protected readonly has3d = computed(() => {
    const overview = this.overview();
    return overview !== null && has3d(overview);
  });
  private readonly mapElement = viewChild<ElementRef<HTMLElement>>('mapElement');
  protected readonly lines = signal<readonly DrawnLine[]>([]);

  /** The documents whose changes the project's channel tells: it takes them once, so it is followed anew when they are others. */
  private readonly documents = computed(() => {
    const overview = this.overview();
    return overview === null ? null : documentsOf(overview).join();
  });
  private readonly news = new Subject<void>();
  private loads = 0;

  // The Add picker.
  protected readonly pickerKinds: readonly MemberGroup[] = PICKER_KINDS;
  protected readonly adding = signal(false);
  protected readonly pickKind = signal('drawing');
  protected readonly candidates = signal<readonly Candidate[]>([]);
  protected readonly picked = signal<ReadonlySet<string>>(new Set());

  // "New": a board and an enclosure belong to a design.
  protected readonly builds = computed<readonly DesignBuild[]>(() => {
    this.lang.language();
    const overview = this.overview();
    return overview === null ? [] : buildsOf(overview, (key) => this.lang.t(key));
  });
  /** What is made once the user has said for which design. */
  protected readonly asking = signal<'board' | 'enclosure' | null>(null);
  protected readonly chosen = signal(0);

  constructor() {
    effect(() => {
      this.key();
      untracked(() => {
        this.overview.set(null);
        this.adding.set(false);
        void this.load();
      });
    });
    effect((onCleanup) => {
      const key = this.key();
      if (key === null || this.documents() === null) return;
      const following = followChannel<ProjectNews>(this.live, 'project', key).subscribe(({ type }) => {
        // `state` is the first message: what changed between the page's first reading and this is not told any more.
        if (type === 'message' || type === 'gone') this.news.next();
      });
      onCleanup(() => following.unsubscribe());
    });
    this.news.pipe(throttleTime(READ_MS, undefined, { leading: true, trailing: true }), takeUntilDestroyed()).subscribe(() => void this.load());
    // The lines go between the cards as these stand: drawn anew whenever one of them moves or grows.
    afterRenderEffect((onCleanup) => {
      const element = this.mapElement()?.nativeElement;
      const lines = this.map()?.lines ?? [];
      if (element === undefined) return;
      const cards = [...element.querySelectorAll<HTMLElement>('[data-anchor]')];
      const sizes = new ResizeObserver(() => this.lines.set(drawnLines(lines, placesIn(element, cards))));
      for (const one of [element, ...cards]) sizes.observe(one);
      onCleanup(() => sizes.disconnect());
    });
  }

  protected labelOf(member: ProjectMember): string {
    return member.name ?? this.lang.t('app.projectGone');
  }

  protected stateLabel = linkStateLabel;
  protected kindLabel = linkKindLabel;
  protected commandsOf = openCommands;

  /** A link's state as a badge colour. */
  protected stateColor(state: string): 'success' | 'warning' | 'info' | 'secondary' {
    return state === 'upToDate' ? 'success' : state === 'updatesWaiting' ? 'warning' : state === 'frozen' ? 'info' : 'secondary';
  }

  /** The address of a document, on one of its views: the page's language goes along. */
  protected paramsOf(view: string | null = null): Params {
    return view === null ? this.language() : { ...this.language(), view };
  }

  protected say(key: string, ...values: readonly unknown[]): string {
    return fillText(this.lang.t(key), ...values);
  }

  /** Whether lines go round beside the boards. */
  protected isJoined = ({ boards }: ImplementationFrame): boolean => boards.some(({ joints }) => joints.length > 0);

  /** What a board's card says of it, a piece each. */
  protected factsOf({ facts }: BoardCard): string[] {
    if (facts === null) return [];
    const number = new Intl.NumberFormat(this.lang.language() || 'en', { maximumFractionDigits: 1 });
    return [
      ...(facts.width > 0 && facts.height > 0 ? [this.say('app.projectBoardSize', number.format(facts.width), number.format(facts.height))] : []),
      this.say('app.projectBoardParts', number.format(facts.parts)),
    ];
  }

  protected async load(): Promise<void> {
    const key = this.key();
    if (key === null) return;
    const load = ++this.loads;
    this.loading.set(true);
    try {
      const overview = await firstValueFrom(this.http.get<ProjectOverview>(`/api/mercator/projects/${encodeURIComponent(key)}`));
      if (load !== this.loads) return;
      this.overview.set(overview);
      this.failed.set(null);
    } catch (error) {
      if (load === this.loads) this.failed.set(failureText(error, this.lang));
    } finally {
      if (load === this.loads) this.loading.set(false);
    }
  }

  protected show(view: '3d' | null): void {
    void this.router.navigate([], { relativeTo: this.route, queryParams: { view }, queryParamsHandling: 'merge', preserveFragment: true });
  }

  private go(commands: string[], view: string | null = null): void {
    void this.router.navigate(commands, { queryParams: this.paramsOf(view) });
  }

  protected edit(): void {
    const overview = this.overview();
    if (overview !== null) this.go(editCommands(overview.id));
  }

  /** Sends a change of the members. */
  private async change(body: object): Promise<void> {
    const key = this.key();
    if (key !== null) await firstValueFrom(this.http.post(`/api/mercator/projects/${encodeURIComponent(key)}/members`, body));
  }

  /** Takes a document out of the project. It is not deleted. */
  protected async remove(member: ProjectMember): Promise<void> {
    this.working.set(true);
    this.notice.set(null);
    try {
      await this.change(removeBody(member));
      await this.load();
      this.notice.set(this.say('app.projectRemoved', this.labelOf(member)));
    } catch (error) {
      this.failed.set(failureText(error, this.lang));
    } finally {
      this.working.set(false);
    }
  }

  // ---------------------------------------------------------------- Add

  protected async startAdd(): Promise<void> {
    this.adding.set(true);
    this.picked.set(new Set());
    await this.setPickKind(this.pickKind());
  }

  protected cancelAdd(): void {
    this.adding.set(false);
  }

  protected async setPickKind(kind: string): Promise<void> {
    this.pickKind.set(kind);
    this.picked.set(new Set());
    const group = this.pickerKinds.find((g) => g.kind === kind);
    const key = this.key();
    if (group === undefined || key === null) return;
    const query = group.type === 'drawing' ? `type=drawing&kind=${encodeURIComponent(kind)}` : `type=${group.type}`;
    try {
      const answer = await firstValueFrom(this.http.get<{ documents: Candidate[] }>(`/api/mercator/projects/${encodeURIComponent(key)}/candidates?${query}`));
      this.candidates.set(answer.documents);
    } catch (error) {
      this.candidates.set([]);
      this.failed.set(failureText(error, this.lang));
    }
  }

  protected toggle(id: string, on: boolean): void {
    const next = new Set(this.picked());
    if (on) next.add(id);
    else next.delete(id);
    this.picked.set(next);
  }

  /** Adds the ticked documents, several at once. */
  protected async addPicked(): Promise<void> {
    const chosen = this.candidates().filter((c) => this.picked().has(c.id));
    if (chosen.length === 0) return;
    this.working.set(true);
    this.notice.set(null);
    try {
      await this.change(addBody(chosen));
      await this.load();
      this.adding.set(false);
      this.notice.set(this.say('app.projectAdded', chosen.length));
    } catch (error) {
      this.failed.set(failureText(error, this.lang));
    } finally {
      this.working.set(false);
    }
  }

  // ---------------------------------------------------------------- A point cloud

  protected readonly openingCloud = signal(false);
  /**
   * The source a job is among the project's drawings (docs/mercator_field_notes_PRD.md D42): the cloud of its scans names it, so that the
   * drawing's corrections of the job move the scans. Null when none of them keeps it.
   */
  protected readonly jobSourceOf = async (name: string, bytes: Uint8Array): Promise<string | null> => {
    const drawings = this.overview()?.members.filter(({ kind, available }) => kind === 'drawing' && available) ?? [];
    for (const { key } of drawings) {
      const source = await sourceOfJob(this.drawingFiles, key, bytes, name).catch(() => null);
      if (source !== null) return source;
    }
    return null;
  };
  /** The one that was opened last. */
  protected readonly cloudId = signal<string | null>(null);

  /** It has its document now, and is seen at once. */
  protected cloudOpened({ id }: { readonly id: string }): Promise<void> {
    return this.run(async () => {
      await this.change(addBody([{ type: 'pointCloud', id }]));
      await this.load();
      this.cloudId.set(id);
      this.show('3d');
    });
  }

  // ---------------------------------------------------------------- New

  /** The menu's choice. A board and an enclosure are a design's: with several, or one that is built in several ways, the user says which. */
  protected pickNew(value: unknown): void {
    const what = value as NewKind;
    if (what !== 'board' && what !== 'enclosure') {
      void this.make(what);
      return;
    }
    this.chosen.set(0);
    if (this.builds().length === 1) void this.makeFor(what, 0);
    else if (this.builds().length > 1) this.asking.set(what);
  }

  protected async makeFor(what: 'board' | 'enclosure' | null, at: number): Promise<void> {
    this.asking.set(null);
    const build = this.builds()[at];
    if (what === null || build === undefined) return;
    // The editor makes the board, with the form of "New board": another tab may be working on the design.
    if (what === 'board') return this.go(['/d', build.design.id], build.implementation === null ? 'new-board' : `new-board-${build.implementation}`);
    await this.run(async () => {
      const { key } = await this.uploads.makeEnclosure(this.say('app.enclosureName', build.name), { id: build.design.id, boards: build.boards });
      this.go(['/d', `drawings/${key}`]);
    });
  }

  /** Makes a document, adds it to the project and opens it. A drawing that was made but not added is deleted again. */
  private make(what: 'drawing' | 'pcbDesign' | 'component'): Promise<void> {
    return this.run(async () => {
      if (what === 'component') {
        const made = { type: 'component' as const, id: await this.makeComponent() };
        await this.change(addBody([made]));
        this.go(openCommands(made));
        return;
      }
      const name = this.lang.t(what === 'pcbDesign' ? 'app.projectNewPcbDesignName' : 'app.projectNewDrawingName');
      const { id, key } = await firstValueFrom(this.http.post<{ key: string; id: string }>('/api/mercator/drawings', { name, kind: what === 'pcbDesign' ? 'PcbDesign' : 'Drawing' }));
      const made = { type: 'drawing' as const, id };
      try {
        await this.change(addBody([made]));
      } catch (error) {
        await this.uploads.discard(key);
        throw error;
      }
      this.go(openCommands(made));
    });
  }

  private async run(making: () => Promise<void>): Promise<void> {
    this.working.set(true);
    this.notice.set(null);
    this.failed.set(null);
    try {
      await making();
    } catch (error) {
      this.failed.set(failureText(error, this.lang));
    } finally {
      this.working.set(false);
    }
  }

  /** A component with one empty gate's worth of nothing: a name and a prefix, which its own page then fills in. */
  private async makeComponent(): Promise<string> {
    const types = await this.spark.getEntityTypes();
    const type = types.find((t) => t.name === 'PcbComponent');
    if (type === undefined) throw new Error('The model has no PcbComponent.');
    const po = dictToNestedPo({ Name: this.lang.t('app.projectNewComponentName'), Prefix: 'U' }, type, rowTypeResolver(type, types));
    const created = await this.spark.create(type.id, po);
    if (created === null || !created.id) throw new Error(this.lang.t('app.pcbNewCancelled'));
    return created.id;
  }
}
