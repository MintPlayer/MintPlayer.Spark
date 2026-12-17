import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsBadgeComponent } from '@mintplayer/ng-bootstrap/badge';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsListGroupComponent, BsListGroupItemComponent } from '@mintplayer/ng-bootstrap/list-group';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { dictToNestedPo } from '@mintplayer/ng-spark/models';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { sparkLanguageParams } from '@mintplayer/ng-spark/routes';
import { SparkLanguageService, SparkService } from '@mintplayer/ng-spark/services';
import { firstValueFrom, map } from 'rxjs';
import { fillText } from '../fill-text';
import { rowTypeResolver } from '../pcb/pcb-component-rows';
import { failureText } from '../pcb/pcb-parts';
import {
  addBody,
  editCommands,
  groupMembers,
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
  type ProjectOverview,
} from './project-page';

/**
 * A project (docs/mercator_pcb_PRD.md D21, §5.8 J3), the .sln of Mercator: its documents by kind, each opening in its own page; the
 * links between them with their state; Add, Remove from project (which deletes nothing) and "New …" inside the project.
 * The page reads what the server holds of each document (names, kinds, modified times and links), never a drawing's content (D32).
 */
@Component({
  selector: 'app-project-page',
  imports: [
    BsAlertComponent,
    BsBadgeComponent,
    BsButtonTypeDirective,
    BsCheckboxComponent,
    BsFormComponent,
    BsListGroupComponent,
    BsListGroupItemComponent,
    BsSelectComponent,
    BsSelectOption,
    FormsModule,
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
  private readonly lang = inject(SparkLanguageService);

  private readonly key = toSignal(this.route.paramMap.pipe(map((p) => projectKeyOf(p.get('id')))), { initialValue: projectKeyOf(this.route.snapshot.paramMap.get('id')) });

  protected readonly overview = signal<ProjectOverview | null>(null);
  protected readonly loading = signal(true);
  protected readonly failed = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly working = signal(false);

  protected readonly groups = computed(() => groupMembers(this.overview()?.members ?? []));
  protected readonly links = computed(() => this.overview()?.links ?? []);

  // The Add picker.
  protected readonly pickerKinds: readonly MemberGroup[] = PICKER_KINDS;
  protected readonly adding = signal(false);
  protected readonly pickKind = signal('drawing');
  protected readonly candidates = signal<readonly Candidate[]>([]);
  protected readonly picked = signal<ReadonlySet<string>>(new Set());

  constructor() {
    void this.load();
  }

  protected labelOf(member: ProjectMember): string {
    return member.name ?? this.lang.t('app.projectGone');
  }

  protected stateLabel = linkStateLabel;
  protected kindLabel = linkKindLabel;

  /** A link's state as a badge colour. */
  protected stateColor(state: string): 'success' | 'warning' | 'info' | 'secondary' {
    return state === 'upToDate' ? 'success' : state === 'updatesWaiting' ? 'warning' : state === 'frozen' ? 'info' : 'secondary';
  }

  protected async load(): Promise<void> {
    const key = this.key();
    if (key === null) return;
    this.loading.set(true);
    try {
      this.overview.set(await firstValueFrom(this.http.get<ProjectOverview>(`/api/mercator/projects/${encodeURIComponent(key)}`)));
      this.failed.set(null);
    } catch (error) {
      this.failed.set(failureText(error, this.lang));
    } finally {
      this.loading.set(false);
    }
  }

  private go(commands: string[]): void {
    const here = this.route.snapshot;
    void this.router.navigate(commands, { queryParams: sparkLanguageParams(here.queryParams) });
  }

  protected open(member: ProjectMember): void {
    if (member.available) this.go(openCommands(member));
  }

  protected openSource(key: string | null): void {
    if (key !== null) this.go(['/d', `drawings/${key}`]);
  }

  protected edit(): void {
    const overview = this.overview();
    if (overview !== null) this.go(editCommands(overview.id));
  }

  /** Sends a change of the members, and reads the overview again. */
  private async change(body: object): Promise<void> {
    const key = this.key();
    if (key === null) return;
    await firstValueFrom(this.http.post(`/api/mercator/projects/${encodeURIComponent(key)}/members`, body));
    await this.load();
  }

  /** Takes a document out of the project. It is not deleted. */
  protected async remove(member: ProjectMember): Promise<void> {
    this.working.set(true);
    this.notice.set(null);
    try {
      await this.change(removeBody(member));
      this.notice.set(fillText(this.lang.t('app.projectRemoved'), this.labelOf(member)));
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
      this.adding.set(false);
      this.notice.set(fillText(this.lang.t('app.projectAdded'), chosen.length));
    } catch (error) {
      this.failed.set(failureText(error, this.lang));
    } finally {
      this.working.set(false);
    }
  }

  // ---------------------------------------------------------------- New

  /** Makes a document and adds it to the project in one go. A document made but not added is deleted again. */
  protected async make(what: NewKind): Promise<void> {
    this.working.set(true);
    this.notice.set(null);
    this.failed.set(null);
    let made: { type: 'drawing' | 'component'; id: string; key: string } | null = null;
    try {
      if (what === 'component') {
        const id = await this.makeComponent();
        made = { type: 'component', id, key: id };
      } else {
        const name = this.lang.t(what === 'pcbDesign' ? 'app.projectNewPcbDesignName' : 'app.projectNewDrawingName');
        const body = { name, kind: what === 'pcbDesign' ? 'PcbDesign' : 'Drawing' };
        const created = await firstValueFrom(this.http.post<{ key: string; id: string }>('/api/mercator/drawings', body));
        made = { type: 'drawing', id: created.id, key: created.key };
      }
      await this.change(addBody([made]));
      this.notice.set(this.lang.t('app.projectMade'));
    } catch (error) {
      this.failed.set(failureText(error, this.lang));
      if (made?.type === 'drawing') await firstValueFrom(this.http.delete(`/api/mercator/drawings/${encodeURIComponent(made.key)}`)).catch(() => undefined);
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
