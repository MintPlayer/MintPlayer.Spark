import { ChangeDetectionStrategy, Component, inject, output, signal } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsListGroupComponent, BsListGroupItemComponent } from '@mintplayer/ng-bootstrap/list-group';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import type { Catalogue, FoundScore, FoundTune, Tune } from '@mintplayer/music-sources';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import type { Declaration, Origin } from './song-files';

/** The sites we checked (docs/mintbeats_PRD.md D29, D69). */
const SOURCES = ['openscore', 'thesession'] as const;
type Source = (typeof SOURCES)[number];

/** Music that was found, with what its source says about it. */
export interface Found {
  readonly input: File | string;
  readonly origin: Partial<Origin>;
  readonly declaration: Declaration | '';
}

/**
 * Search in the sources (D29, D69). The browser asks the source itself, and only when the user presses Search; our server has no part in it. What is
 * chosen goes the same way as a file that the user opens.
 */
@Component({
  selector: 'app-source-search',
  imports: [BsAlertComponent, BsButtonTypeDirective, BsFormComponent, BsFormControlDirective, BsListGroupComponent, BsListGroupItemComponent, BsSelectComponent, BsSelectOption, TranslateKeyPipe],
  templateUrl: './source-search.component.html',
  styleUrl: './source-search.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SourceSearchComponent {
  readonly found = output<Found>();

  private readonly language = inject(SparkLanguageService);
  protected readonly colors = Color;
  protected readonly sources = SOURCES;
  protected readonly source = signal<Source>('openscore');
  protected readonly words = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly scores = signal<readonly FoundScore[]>([]);
  protected readonly tunes = signal<readonly FoundTune[]>([]);
  /** How many there are in all; null before a search. */
  protected readonly total = signal<number | null>(null);
  /** The next page of tunes, when there is one. */
  protected readonly next = signal<number | null>(null);
  protected readonly tune = signal<Tune | null>(null);
  protected readonly setting = signal(0);
  private catalogue: Promise<Catalogue> | null = null;
  /** The words that were searched for: more of the same, also when the field has changed. */
  private searched = '';

  protected choose(value: string | null): void {
    this.source.set(SOURCES.find((source) => source === value) ?? 'openscore');
    this.clear();
  }

  private clear(): void {
    this.scores.set([]);
    this.tunes.set([]);
    this.total.set(null);
    this.next.set(null);
    this.tune.set(null);
    this.error.set(null);
  }

  protected search(event?: Event): void {
    event?.preventDefault();
    const words = this.words().trim();
    if (words === '') return;
    this.searched = words;
    this.clear();
    void this.run(async (sources) => {
      if (this.source() === 'thesession') return this.addTunes(1);
      const { scores, total } = sources.searchScores(await this.loadCatalogue(), words);
      this.scores.set(scores);
      this.total.set(total);
    });
  }

  protected more(): void {
    const page = this.next();
    if (page !== null) void this.run(() => this.addTunes(page));
  }

  private async addTunes(page: number): Promise<void> {
    const { searchTunes } = await import('@mintplayer/music-sources');
    const answer = await searchTunes(this.searched, page);
    this.tunes.update((tunes) => [...tunes, ...answer.tunes]);
    this.total.set(answer.total);
    this.next.set(answer.page < answer.pages ? answer.page + 1 : null);
  }

  private loadCatalogue(): Promise<Catalogue> {
    this.catalogue ??= fetch(new URL('sources/openscore.json', document.baseURI)).then(
      (response) => {
        if (!response.ok) throw new Error(`The catalogue could not be read: ${response.status}.`);
        return response.json() as Promise<Catalogue>;
      },
    ).catch((error: unknown) => {
      // So that it can be tried again.
      this.catalogue = null;
      throw error;
    });
    return this.catalogue;
  }

  protected takeScore(score: FoundScore): void {
    void this.run(async ({ OPENSCORE_LICENCE, readScore }) => {
      const input = new File([await readScore(score)], `${score.title}.mxl`);
      const source = score.collection === 'Lieder' ? 'OpenScore Lieder Corpus' : 'OpenScore String Quartets';
      this.found.emit({ input, origin: { source, url: score.page, licence: OPENSCORE_LICENCE, composer: score.composer }, declaration: 'licensed' });
    });
  }

  protected openTune(found: FoundTune): void {
    void this.run(async ({ readTune }) => {
      this.setting.set(0);
      this.tune.set(await readTune(found.id));
    });
  }

  protected chooseSetting(value: string | null): void {
    this.setting.set(Number(value));
  }

  protected takeTune(): void {
    const tune = this.tune();
    const setting = tune?.settings[this.setting()];
    if (tune === null || setting === undefined) return;
    void this.run(async ({ abcOf }) => {
      const source = setting.by === '' ? 'The Session' : `The Session (${setting.by})`;
      this.found.emit({ input: abcOf(tune, setting), origin: { source, url: setting.url, composer: tune.composer }, declaration: '' });
    });
  }

  private async run(task: (sources: typeof import('@mintplayer/music-sources')) => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await task(await import('@mintplayer/music-sources'));
    } catch (error) {
      console.error('The source could not be read:', error);
      const code = (error as { code?: unknown }).code;
      this.error.set(this.language.t(`app.sources.error.${typeof code === 'string' ? code : 'offline'}`, this.language.t('app.sources.error.offline')));
    } finally {
      this.busy.set(false);
    }
  }
}
