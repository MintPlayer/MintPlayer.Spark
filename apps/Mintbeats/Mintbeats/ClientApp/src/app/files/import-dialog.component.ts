import { ChangeDetectionStrategy, Component, computed, effect, inject, input, model, signal, untracked } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import type { ReadResult } from '@mintplayer/music-formats';
import { tracksOf } from '@mintplayer/music-model';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { SongStore } from '../song/song-store';
import { instrumentNames } from './instrument-names';
import { DECLARATIONS, noteCount, webLink, withNames, type Declaration, type Origin } from './song-files';
import { SongFilesService } from './song-files.service';
import { SourceSearchComponent, type Found } from './source-search.component';

type Stage = 'choose' | 'reading' | 'review' | 'adding' | 'originFailed';

const NO_ORIGIN: Origin = { source: '', url: '', licence: '', composer: '', arranger: '', date: '', declaration: '' };

/** A translation key and the number behind it. */
interface Counted {
  readonly key: string;
  readonly count: number;
}

const counted = (prefix: string, counts: Readonly<Record<string, number | undefined>>): readonly Counted[] =>
  Object.entries(counts).map(([code, count]) => ({ key: prefix + code, count: count ?? 0 }));

/**
 * The Import dialog (D5, D25-D27): a MusicXML, MXL, MIDI, Guitar Pro or ABC file, pasted ABC, or music found in a source (D29). After reading it shows what is in it and what was left out
 * or changed, asks where the music comes from, and adds it to the open song. It sits in the page that provides the SongStore.
 */
@Component({
  selector: 'app-import-dialog',
  imports: [
    BsAlertComponent, BsButtonTypeDirective, BsCheckboxComponent, BsFormComponent, BsFormControlDirective, BsGridColumnDirective,
    BsGridComponent, BsGridRowDirective, BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective, BsSelectComponent,
    BsSelectOption, SourceSearchComponent, TranslateKeyPipe,
  ],
  templateUrl: './import-dialog.component.html',
  styleUrl: './import-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ImportDialogComponent {
  readonly open = model(false);
  /** The id of the Song persistent object, `songs/{key}`: the origin is written there. */
  readonly songId = input.required<string>();

  protected readonly store = inject(SongStore);
  private readonly files = inject(SongFilesService);
  private readonly language = inject(SparkLanguageService);
  private readonly names = instrumentNames();

  protected readonly colors = Color;
  protected readonly declarations = DECLARATIONS;
  protected readonly originFields = ['source', 'url', 'licence', 'composer', 'arranger', 'date'] as const;
  protected readonly stage = signal<Stage>('choose');
  protected readonly result = signal<ReadResult | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly pasted = signal('');
  protected readonly grid = signal('32');
  protected readonly triplets = signal(true);
  protected readonly origin = signal<Origin>(NO_ORIGIN);
  protected readonly declaration = signal<Declaration | ''>('');
  protected readonly over = signal(false);
  private file: File | null = null;
  /** Counts what was read, so that an answer that comes late is dropped. */
  private reading = 0;

  protected readonly summary = computed(() => {
    const result = this.result();
    if (result === null) return null;
    const { song, report } = result;
    const language = this.language.language();
    return {
      tracks: tracksOf(song).map((t) => ({ id: t.id, name: t.name, instrument: this.names()(t.instrument, language) })),
      bars: song.bars,
      notes: noteCount(song),
      meter: `${song.meters[0].beats}/${song.meters[0].unit}`,
      bpm: Math.round(song.tempos[0].bpm),
      title: report.metadata.title ?? null,
      left: counted('app.files.left.', report.left),
      changed: counted('app.files.changed.', report.changed),
    };
  });
  /** Whether the open song has music of its own, which then keeps its tempo, key and time signature. */
  protected readonly adds = computed(() => noteCount(this.store.song()) > 0);

  constructor() {
    effect(() => {
      if (!this.open()) untracked(() => this.reset());
    });
  }

  private reset(): void {
    this.reading++;
    this.file = null;
    this.stage.set('choose');
    this.result.set(null);
    this.error.set(null);
    this.pasted.set('');
    this.origin.set(NO_ORIGIN);
    this.declaration.set('');
  }

  protected pick(event: Event): void {
    const field = event.target as HTMLInputElement;
    const file = field.files?.[0];
    // So that the same file can be chosen again.
    field.value = '';
    if (file !== undefined) void this.read(file);
  }

  protected drag(event: DragEvent): void {
    event.preventDefault();
    this.over.set(true);
  }

  protected drop(event: DragEvent): void {
    event.preventDefault();
    this.over.set(false);
    const file = event.dataTransfer?.files[0];
    if (file !== undefined) void this.read(file);
  }

  protected readPasted(): void {
    if (this.pasted().trim() !== '') void this.read(this.pasted());
  }

  /** What was found in a source comes with its origin. */
  protected take({ input, origin, declaration }: Found): void {
    this.declaration.set(declaration);
    void this.read(input, false, origin);
  }

  protected regrid(value: string | null, triplets = this.triplets()): void {
    if (value !== null) this.grid.set(value);
    this.triplets.set(triplets);
    // What the user typed about its origin stays.
    if (this.file !== null) void this.read(this.file, true);
  }

  private async read(input: File | string, again = false, known: Partial<Origin> = {}): Promise<void> {
    const mine = ++this.reading;
    this.file = typeof input === 'string' ? null : input;
    this.stage.set('reading');
    this.error.set(null);
    try {
      const result = await this.files.read(input, { value: Number(this.grid()), triplets: this.triplets() });
      if (mine !== this.reading) return;
      const { composer = '', arranger = '', source = '', rights = '' } = result.report.metadata;
      const link = webLink(source);
      if (!again) this.origin.set({ ...NO_ORIGIN, composer, arranger, licence: rights, source: link === null ? source : '', url: link ?? '', ...present(known) });
      this.result.set(result);
      this.stage.set('review');
    } catch (error) {
      if (mine !== this.reading) return;
      this.result.set(null);
      this.stage.set('choose');
      this.error.set(this.wordsFor(error));
    }
  }

  private wordsFor(error: unknown): string {
    const { code, limit } = (error ?? {}) as { code?: string; limit?: string };
    if (code === 'limit') return this.language.t(`app.files.limit.${limit}`, this.language.t('app.files.limit.other'));
    if (code === undefined) console.error('The file could not be read:', error);
    return this.language.t(`app.files.error.${code ?? 'invalid'}`, this.language.t('app.files.error.invalid'));
  }

  protected set(field: keyof Origin, event: Event): void {
    const { value } = event.target as HTMLInputElement;
    this.origin.update((origin) => ({ ...origin, [field]: value }));
  }

  protected declare(value: string | null): void {
    this.declaration.set(DECLARATIONS.find((d) => d === value) ?? '');
  }

  /** What is written on the song: the sentence the user chose, and what they added to it. */
  private originToSave(): Origin {
    const origin = this.origin();
    const sentence = this.language.t(`app.files.declaration.${this.declaration()}`);
    return { ...origin, declaration: [sentence, origin.declaration.trim()].filter((part) => part !== '').join(' ') };
  }

  protected async add(): Promise<void> {
    const result = this.result();
    if (result === null || this.declaration() === '' || this.stage() !== 'review') return;
    this.stage.set('adding');
    this.error.set(null);
    const language = this.language.language();
    const song = withNames(result.song, (instrument) => this.names()(instrument, language));
    const outcome = await this.files.importInto(this.store, song, this.language.t('app.files.undoImport'));
    if (outcome.state !== 'done') {
      this.stage.set('review');
      this.error.set(
        outcome.state === 'busy'
          ? this.language.t('app.files.busy')
          : this.language.t(`app.files.refusal.${outcome.code}`).replace('{0}', String(limitShown(outcome.code, outcome.limit))),
      );
      return;
    }
    await this.saveOrigin();
  }

  /** The notes are in by now; this can be tried again on its own. */
  protected async saveOrigin(): Promise<void> {
    this.stage.set('adding');
    this.error.set(null);
    try {
      // The content's save changes the Song too, so it goes first.
      await this.store.whenSaved();
      await this.files.saveOrigin(this.songId(), this.originToSave());
      this.open.set(false);
    } catch (error) {
      console.error('The origin could not be saved:', error);
      this.stage.set('originFailed');
      this.error.set(this.language.t('app.files.originFailed'));
    }
  }
}

/** What a source says goes before what the file says, but not when it says nothing. */
const present = (origin: Partial<Origin>): Partial<Origin> => Object.fromEntries(Object.entries(origin).filter(([, value]) => value !== ''));

/** A size is shown in megabytes, a count as it is. */
const limitShown = (code: string, limit: number): number => (code === 'songTooLarge' ? Math.round(limit / (1024 * 1024)) : limit);
