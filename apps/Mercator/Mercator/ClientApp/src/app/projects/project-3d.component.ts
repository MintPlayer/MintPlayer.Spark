import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, input, linkedSignal, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService, SparkLiveService } from '@mintplayer/ng-spark/services';
import { firstValueFrom } from 'rxjs';
import { failureText } from '../pcb/pcb-parts';
import { AssemblyModel, readerOf } from '../viewer/assembly/assembly-model';
import { Assembly3dComponent } from '../viewer/assembly/assembly3d.component';
import { AssemblyTreePanelComponent } from '../viewer/assembly/assembly-tree-panel.component';
import type { AssemblyLine } from '../viewer/assembly/assembly-tree';
import { linkIdOf } from '../viewer/links/document-links';
import { DrawingFilesService } from '../viewer/files/drawing-files.service';
import { ImageExportDialogComponent } from '../viewer/images/image-export-dialog.component';
import { ImageSetupStore } from '../viewer/images/image-setup.store';
import { choicesOf, movesOf, placesAfter, wishOf } from './project-3d';
import { ProjectImages } from './project-images';
import type { ProjectOverview, ProjectPlace } from './project-page';

/**
 * The whole project in 3D (docs/mercator_multi_board_PRD.md D36): every enclosure with its boards, the boards that stand in none, and the cables between them, one
 * implementation of each design. A button shows and hides the enclosures. With "Move" on, a press takes hold of an enclosure and moves it; the project
 * remembers where. Its cameras and the images made of them are the project's own (docs/mercator_3d_views_PRD.md D9).
 */
@Component({
  selector: 'app-project-3d',
  imports: [Assembly3dComponent, AssemblyTreePanelComponent, BsButtonTypeDirective, BsFormComponent, BsSelectComponent, BsSelectOption, FormsModule, ImageExportDialogComponent, SparkIconComponent, TranslateKeyPipe],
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
  protected readonly moves = computed(() => {
    const assembly = this.model.assembly();
    return assembly === undefined ? new Map<string, readonly [number, number]>() : movesOf(assembly, this.stored());
  });

  protected readonly images = new ProjectImages({
    store: this.setup,
    reader: this.reader,
    source: { wish: () => this.wish(), drawingKey: () => null, places: (assembly) => movesOf(assembly, this.stored()) },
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

  protected async moved({ unit, by }: { readonly unit: string; readonly by: readonly [number, number] }): Promise<void> {
    const assembly = this.model.assembly();
    if (assembly === undefined) return;
    const places = placesAfter(assembly, this.moves(), unit, by);
    const here = new Set(places.map((place) => place.unit));
    this.stored.update((now) => [...now.filter((place) => !here.has(place.unit)), ...places]);
    try {
      await firstValueFrom(this.http.post(`/api/mercator/projects/${encodeURIComponent(this.overview().key)}/places`, { places }));
    } catch (error) {
      this.failed.emit(failureText(error, this.language));
    }
  }
}
