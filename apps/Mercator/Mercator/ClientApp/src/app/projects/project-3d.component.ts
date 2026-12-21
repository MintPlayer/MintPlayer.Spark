import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, input, linkedSignal, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { crsName } from '@mintplayer/mercator-core';
import type { Mat4 } from '@mintplayer/mercator-view3d';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService, SparkLiveService } from '@mintplayer/ng-spark/services';
import { firstValueFrom } from 'rxjs';
import { fillText } from '../fill-text';
import { failureText } from '../pcb/pcb-parts';
import { AssemblyModel, readerOf } from '../viewer/assembly/assembly-model';
import { Assembly3dComponent } from '../viewer/assembly/assembly3d.component';
import { AssemblyTreePanelComponent } from '../viewer/assembly/assembly-tree-panel.component';
import type { AssemblyLine } from '../viewer/assembly/assembly-tree';
import type { Assembly } from '../viewer/assembly/assembly.protocol';
import { linkIdOf } from '../viewer/links/document-links';
import { DrawingFilesService } from '../viewer/files/drawing-files.service';
import { ImageExportDialogComponent } from '../viewer/images/image-export-dialog.component';
import { ImageSetupStore } from '../viewer/images/image-setup.store';
import { HeightToolsComponent } from '../viewer/space/height-tools.component';
import { choicesOf, drawingsOf, placeOf, placesAfter, standsOf, wishOf, type Stand } from './project-3d';
import { originIn, type ProjectOrigin } from './project-coordinates';
import { ProjectDrawings, type StandingDrawing } from './project-drawings';
import { ProjectImages } from './project-images';
import type { ProjectOverview, ProjectPlace } from './project-page';

/** The fields of a place. */
const PLACE = [
  { of: 'x', label: 'app.project3dPlaceX' },
  { of: 'y', label: 'app.project3dPlaceY' },
  { of: 'z', label: 'app.project3dPlaceZ' },
  { of: 'turn', label: 'app.project3dPlaceTurn' },
] as const;

/** Something without coordinates, that stands where it is put. */
interface Movable {
  readonly key: string;
  readonly name: string;
  readonly stand: Stand;
}

/**
 * The whole project in 3D (docs/mercator_multi_board_PRD.md D36, docs/mercator_3d_views_PRD.md D27): every enclosure with its boards, the boards that stand in none, and
 * the cables between them, one implementation of each design; and the ordinary drawings that are switched on. A button shows and hides the enclosures.
 * With "Move" on, a press takes hold of an enclosure and moves it, and fields say where each thing without coordinates stands; the project
 * remembers it. Its cameras and the images made of them are the project's own (docs/mercator_3d_views_PRD.md D9).
 */
@Component({
  selector: 'app-project-3d',
  imports: [
    Assembly3dComponent,
    AssemblyTreePanelComponent,
    BsButtonTypeDirective,
    BsCheckboxComponent,
    BsFormComponent,
    BsFormControlDirective,
    BsSelectComponent,
    BsSelectOption,
    FormsModule,
    HeightToolsComponent,
    ImageExportDialogComponent,
    RouterLink,
    SparkIconComponent,
    TranslateKeyPipe,
  ],
  providers: [ImageSetupStore],
  templateUrl: './project-3d.component.html',
  styleUrl: './project-3d.component.scss',
  host: { '(document:keydown)': 'images.key($event)' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Project3dComponent {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly language = inject(SparkLanguageService);

  readonly overview = input.required<ProjectOverview>();
  /** A place couldn't be saved: why, in words. */
  readonly failed = output<string>();

  protected readonly colors = Color;
  private readonly reader = readerOf(inject(SparkLiveService), inject(DrawingFilesService));
  private readonly setup = inject(ImageSetupStore);
  protected readonly model = new AssemblyModel(this.reader);
  protected readonly casesShown = signal(true);
  protected readonly moving = signal(false);

  protected readonly chosen = signal<ReadonlyMap<string, number>>(new Map());
  protected readonly choices = computed(() => {
    this.language.language();
    return choicesOf(this.overview(), (key) => this.language.t(key));
  });
  protected readonly wish = computed(() => wishOf(this.overview(), this.chosen()), { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) });

  /** Where things stand: as the project has them, with what the user moved here since. */
  private readonly stored = linkedSignal<readonly ProjectPlace[]>(() => this.overview().places);
  private readonly origin = linkedSignal<ProjectOrigin | null>(() => this.overview().origin);
  /** The project's ordinary drawings, to switch on and off. */
  protected readonly listed = computed(() => drawingsOf(this.overview(), this.wish()));
  protected readonly drawings = new ProjectDrawings({
    drawings: this.listed,
    alone: () => this.wish().designs.length + this.wish().enclosures.length === 0,
    placed: () => this.model.assembly() !== undefined,
    places: this.stored,
    origin: this.origin,
    keepOrigin: (origin) => this.keepOrigin(origin),
    keepPlaces: (places) => void this.keepPlaces(places),
  });
  /** The enclosures and the loose boards. */
  private readonly stands = computed<ReadonlyMap<string, Stand>>(() => {
    const assembly = this.model.assembly();
    return assembly === undefined ? new Map() : standsOf(assembly, this.stored());
  });
  protected readonly places = computed(() => this.placesOf(this.model.assembly(), this.drawings.stretched()));

  protected readonly fields = PLACE;
  protected readonly movable = computed<readonly Movable[]>(() => {
    const stands = this.stands();
    return [
      ...(this.model.assembly()?.units ?? []).flatMap(({ key, name }) => {
        const stand = stands.get(key);
        return stand === undefined ? [] : [{ key, name, stand }];
      }),
      ...this.drawings.standing().flatMap(({ key, name, stand }) => (stand === null ? [] : [{ key, name, stand }])),
    ];
  });
  /** What was pressed or chosen last. */
  private readonly taken = signal<string | null>(null);
  protected readonly held = computed(() => this.movable().find(({ key }) => key === this.taken()) ?? this.movable().at(0) ?? null);

  protected readonly images = new ProjectImages({
    store: this.setup,
    reader: this.reader,
    source: {
      wish: () => this.wish(),
      drawingKey: () => null,
      places: (assembly, { drawing }) => this.placesOf(assembly, drawing?.stretch ?? 1),
      drawings: (scene) => this.drawings.forCamera(scene),
      closed: () => this.drawings.camerasClosed(),
    },
    key: () => this.overview().key,
    newName: (n) => `${this.language.t('app.imgNewName')} ${n}`,
  });
  private readonly key = computed(() => this.overview().key);

  constructor() {
    effect(() => {
      const wish = this.wish();
      untracked(() => void this.model.show(wish));
    });
    effect(() => {
      const key = this.key();
      untracked(() => void this.setup.open({ kind: 'project', key }).catch((error: unknown) => console.error('The cameras could not be read:', error)));
    });
    effect(() => {
      if (!this.images.open()) untracked(() => this.images.closed());
    });
    inject(DestroyRef).onDestroy(() => {
      this.images.stop();
      this.drawings.stop();
      this.model.stop();
      void this.setup.flush();
    });
  }

  /** A camera shows the implementations that it was placed by. */
  protected readonly chooseAll = (implementations: Readonly<Record<string, number>>): void => this.chosen.update((now) => new Map([...now, ...Object.entries(implementations)]));

  /** A board or a marker of the tree opens its design on that board (D50); a collision is in the picture beside it already. */
  protected pressed(line: AssemblyLine): void {
    if (line.kind !== 'board' && line.kind !== 'marker') return;
    const board = line.kind === 'board' ? line.board : line.marker.board;
    void this.router.navigate(['/d', linkIdOf(line.designKey)], { queryParams: board === null ? {} : { view: `board-${board}` }, queryParamsHandling: 'merge' });
  }

  protected shownOf(key: string): number | undefined {
    return this.wish().implementations[key];
  }

  protected choose(key: string, implementation: number): void {
    this.chosen.update((now) => new Map([...now, [key, implementation]]));
  }

  protected moved({ unit, by: [x, y] }: { readonly unit: string; readonly by: readonly [number, number] }): void {
    this.taken.set(unit);
    const stand = this.stands().get(unit);
    if (stand !== undefined && (x !== 0 || y !== 0)) this.put(unit, { ...stand, x: stand.x + x, y: stand.y + y });
  }

  protected take(key: string): void {
    this.taken.set(key);
  }

  /** As a field shows it: nobody needs more than a tenth of a millimetre here. */
  protected readonly shortened = (value: number): number => Math.round(value * 10) / 10;

  protected typed({ key, stand }: Movable, of: keyof Stand, event: Event): void {
    const field = event.target as HTMLInputElement;
    const value = field.valueAsNumber;
    if (Number.isFinite(value)) this.put(key, { ...stand, [of]: of === 'turn' ? value % 360 : value });
    else field.value = String(this.shortened(stand[of]));
  }

  /** Why a drawing isn't at its coordinates. */
  protected elsewhereText({ name, drawing: { crs } }: StandingDrawing): string {
    return fillText(this.language.t('app.project3dElsewhere'), name, crsName(crs), crsName(this.origin()?.crs ?? '')).replaceAll('{1}', () => crsName(crs));
  }

  protected showInText({ drawing: { crs } }: StandingDrawing): string {
    return fillText(this.language.t('app.project3dShowIn'), crsName(crs));
  }

  protected showIn({ drawing: { crs } }: StandingDrawing): void {
    const origin = this.origin();
    if (origin !== null) void this.keepOrigin(originIn(crs, origin), origin.crs);
  }

  private placesOf(assembly: Assembly | undefined, stretch: number): ReadonlyMap<string, Mat4> {
    if (assembly === undefined) return new Map();
    const stands = standsOf(assembly, this.stored());
    return new Map(assembly.units.map(({ key, box }) => [key, placeOf(stands.get(key)!, box, stretch)]));
  }

  private put(key: string, stand: Stand): void {
    const stands = this.stands();
    void this.keepPlaces(stands.has(key) ? placesAfter(stands, key, stand) : [{ unit: key, ...stand }]);
  }

  private async keepPlaces(places: readonly ProjectPlace[]): Promise<void> {
    const here = new Set(places.map(({ unit }) => unit));
    this.stored.update((now) => [...now.filter(({ unit }) => !here.has(unit)), ...places]);
    try {
      await this.post('places', { places });
    } catch (error) {
      this.failed.emit(failureText(error, this.language));
    }
  }

  /** The project keeps the first one, so the answer can be another one than was sent. */
  private async keepOrigin(origin: ProjectOrigin, replaces?: string): Promise<void> {
    try {
      this.origin.set((await this.post<{ readonly origin: ProjectOrigin }>('origin', { origin, replaces })).origin);
    } catch (error) {
      if (replaces === undefined) this.origin.set(origin);
      this.failed.emit(failureText(error, this.language));
    }
  }

  private post<T>(what: string, body: unknown): Promise<T> {
    return firstValueFrom(this.http.post<T>(`/api/mercator/projects/${encodeURIComponent(this.overview().key)}/${what}`, body));
  }
}
