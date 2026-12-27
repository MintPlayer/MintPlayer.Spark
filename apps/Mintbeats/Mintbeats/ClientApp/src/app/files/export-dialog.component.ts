import { ChangeDetectionStrategy, Component, computed, effect, inject, input, model, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsRadioComponent } from '@mintplayer/ng-bootstrap/radio';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import type { SampleSet } from '@mintplayer/music-bank';
import { canEncodeOpus } from '@mintplayer/music-engine';
import { sampleOf, tracksOf } from '@mintplayer/music-model';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { RecordingFiles } from '../audio/recording-files';
import { SongStore } from '../song/song-store';
import { instrumentNames } from './instrument-names';
import { abcObstacle, type ExportFormat, isSound, type Origin } from './song-files';
import { SongFilesService } from './song-files.service';

const NO_ORIGIN: Origin = { source: '', url: '', licence: '', composer: '', arranger: '', date: '', declaration: '' };

/**
 * The Export dialog (D5, D21, D24): the song as a PDF of the score, MusicXML, MIDI, ABC (one track), WAV, MP3 or Opus, with the credits of its sounds and what the chosen format
 * can't hold. It sits in the page that provides the SongStore.
 */
@Component({
  selector: 'app-export-dialog',
  imports: [
    BsAlertComponent, BsButtonTypeDirective, BsFormComponent, BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective,
    BsRadioComponent, BsSelectComponent, BsSelectOption, RouterLink, TranslateKeyPipe,
  ],
  templateUrl: './export-dialog.component.html',
  styleUrl: './export-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExportDialogComponent {
  readonly open = model(false);
  /** The id of the Song persistent object, `songs/{key}`: composer and licence are read there. */
  readonly songId = input.required<string>();

  private readonly store = inject(SongStore);
  private readonly files = inject(SongFilesService);
  private readonly recordings = inject(RecordingFiles);
  private readonly language = inject(SparkLanguageService);
  private readonly names = instrumentNames();

  protected readonly colors = Color;
  /** Not every browser can make an Opus file. */
  private readonly canOpus = signal(false);
  protected readonly formats = computed((): readonly ExportFormat[] => ['pdf', 'musicxml', 'midi', 'abc', 'wav', 'mp3', ...(this.canOpus() ? (['opus'] as const) : [])]);
  protected readonly isSound = computed(() => isSound(this.format()));
  protected readonly format = signal<ExportFormat>('musicxml');
  protected readonly chosenTrack = signal<string | null>(null);
  protected readonly running = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly lost = signal<readonly { readonly key: string; readonly count: number }[]>([]);
  protected readonly credits = signal<readonly SampleSet[]>([]);
  private readonly origin = signal<Origin>(NO_ORIGIN);

  protected readonly tracks = computed(() => {
    const language = this.language.language();
    return tracksOf(this.store.song()).map((t) => ({ id: t.id, label: t.name || (sampleOf(t.instrument) === null ? this.names()(t.instrument, language) : this.language.t('app.audio.instrument')) }));
  });
  protected readonly track = computed(() => {
    const chosen = this.chosenTrack() ?? this.store.active();
    return this.tracks().find((t) => t.id === chosen)?.id ?? this.tracks()[0]?.id ?? '';
  });
  /** The part that is printed; empty for the whole score. */
  protected readonly part = signal('');
  protected readonly obstacle = computed(() => (this.format() === 'abc' ? abcObstacle(this.store.song()) : null));

  constructor() {
    void canEncodeOpus().then((can) => this.canOpus.set(can));
    effect(() => {
      const open = this.open();
      untracked(() => {
        this.part.set('');
        this.error.set(null);
        this.lost.set([]);
        if (open) void this.load();
      });
    });
  }

  private async load(): Promise<void> {
    try {
      this.credits.set(await this.files.creditSets(this.store.song()));
      this.origin.set(await this.files.loadOrigin(this.songId()));
    } catch (error) {
      // The file is then written without what the song's page says.
      console.error('The credits of the song could not be read:', error);
    }
  }

  protected choose(format: ExportFormat): void {
    this.format.set(format);
    this.error.set(null);
    this.lost.set([]);
  }

  protected async go(): Promise<void> {
    if (this.running()) return;
    this.running.set(true);
    this.error.set(null);
    this.lost.set([]);
    const format = this.format();
    try {
      const song = this.store.song();
      const about = { title: this.store.title(), origin: this.origin(), credits: await this.files.creditLines(song), loadRecording: this.recordings.load };
      const file = await this.files.export(song, format, about, format === 'pdf' ? this.part() : this.track());
      if (file === null) {
        this.error.set(this.language.t('app.files.abcImpossible'));
        return;
      }
      this.files.download(file);
      this.lost.set(Object.entries(file.report?.left ?? {}).map(([code, count]) => ({ key: `app.files.left.${code}`, count: count ?? 0 })));
    } catch (error) {
      console.error('The song could not be exported:', error);
      this.error.set(this.language.t(isSound(format) ? 'app.files.soundFailed' : 'app.files.exportFailed'));
    } finally {
      this.running.set(false);
    }
  }
}
