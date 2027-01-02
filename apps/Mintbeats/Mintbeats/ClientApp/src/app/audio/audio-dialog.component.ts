import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, input, model, signal, untracked } from '@angular/core';
import { findInstrument } from '@mintplayer/music-bank';
import { canEncodeOpus, encodeOpus, encodeWav, PEAKS, peaksOf, SONG_BITRATE, wavePath } from '@mintplayer/music-engine';
import type { ClipAudio, NewId, Op, Song } from '@mintplayer/music-model';
import { addTrack, apply, audioFiles, barAt, barStart, placeAudio, sampleInstrument, tracksOf } from '@mintplayer/music-model';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent } from '@mintplayer/ng-bootstrap/select';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { firstValueFrom } from 'rxjs';
import { EditorService, newTrack } from '../editor/editor.service';
import { NoteNames } from '../editor/note-names';
import { fill } from '../editor/words';
import { SongStore } from '../song/song-store';
import { MakeNotesComponent } from './make-notes.component';
import { RecorderService } from './recorder.service';
import { RecordingFiles } from './recording-files';
import { SplitAudioComponent } from './split-audio.component';

interface StoredFile {
  readonly file: string;
  readonly name: string;
  readonly seconds: number;
  readonly bytes: number;
  /** Why it may be used: one of RIGHTS. */
  readonly rights: string;
  readonly isUsed: boolean;
  /** It was a sound file; false for what the microphone recorded. */
  readonly isFromFile: boolean;
}

interface Stored {
  /** The server keeps recordings. */
  readonly isOn: boolean;
  readonly files: readonly StoredFile[];
  readonly usedBytes: number;
  readonly maxBytes: number;
}

const RIGHTS = ['Own', 'Permission', 'FreeLicence'] as const;
/** In the choice of a track: one of its own. */
const NEW_TRACK = '';

/** The edits that put a recording in the song, in a track that is there or in one made for it. */
export function placeIn(song: Song, track: string, audio: ClipAudio, bar: number, newId: NewId): readonly Op[] {
  const at = barStart(song, Math.min(bar, song.bars - 1));
  if (track !== NEW_TRACK) return placeAudio(song, track, at, audio, newId);
  const piano = findInstrument('gm:0');
  if (piano === undefined) return [];
  // Only the track itself, without the empty clip that notes are written in.
  const made = addTrack(song, newTrack(piano, audio.name), newId).slice(0, 1);
  const id = made[0].type === 'track' ? made[0].track : '';
  return [...made, ...placeAudio(apply(song, made), id, at, audio, newId)];
}

/**
 * Own audio (docs/mintbeats_PRD.md D55-D59): record the microphone with the song or choose a file, say why it may be used, put it in the song, and
 * see what the song's recordings take. It sits in the page that provides the SongStore; it opens by itself when a recording is done.
 */
@Component({
  selector: 'app-audio-dialog',
  imports: [
    BsAlertComponent, BsButtonTypeDirective, BsCheckboxComponent, BsFormComponent, BsFormControlDirective, BsModalComponent, BsModalFooterDirective,
    BsModalHeaderDirective, BsSelectComponent, MakeNotesComponent, SparkIconComponent, SplitAudioComponent, TranslateKeyPipe,
  ],
  templateUrl: './audio-dialog.component.html',
  styleUrl: './audio-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AudioDialogComponent {
  readonly open = model(false);
  /** The address of the song's content; its recordings are under it. */
  readonly address = input.required<string>();

  private readonly http = inject(HttpClient);
  private readonly language = inject(SparkLanguageService);
  private readonly editor = inject(EditorService);
  private readonly recordings = inject(RecordingFiles);
  private readonly notes = inject(NoteNames);
  protected readonly recorder = inject(RecorderService);
  protected readonly store = inject(SongStore);
  protected readonly colors = Color;

  /** Null while it is asked. */
  protected readonly canRecord = signal<boolean | null>(null);
  protected readonly stored = signal<Stored | null>(null);
  protected readonly countIn = signal(true);
  protected readonly name = signal('');
  protected readonly rights = signal('');
  protected readonly track = signal(NEW_TRACK);
  protected readonly working = signal(false);
  protected readonly message = signal<string | null>(null);
  /** To listen to what was recorded before it goes in the song. */
  protected readonly preview = signal<string | null>(null);

  protected readonly bar = computed(() => this.editor.bar() + 1);
  protected readonly wave = computed(() => {
    const take = this.recorder.take();
    if (take === null) return '';
    const peaks = peaksOf(take.channels, take.sampleRate);
    return wavePath(peaks, 0, peaks.length / PEAKS, 460, 30, 56);
  });
  protected readonly length = computed(() => {
    const take = this.recorder.take();
    return take === null ? '' : this.time(take.channels[0].length / take.sampleRate);
  });
  protected readonly rightsChoices = computed(() => [
    { value: '', label: this.language.t('app.audio.rights.choose') },
    ...RIGHTS.map((value) => ({ value, label: this.language.t(`app.audio.rights.${value}`) })),
  ]);
  protected readonly trackChoices = computed(() => [
    { value: NEW_TRACK, label: this.language.t('app.audio.newTrack') },
    ...tracksOf(this.store.song()).map((t) => ({ value: t.id, label: t.name })),
  ]);
  /** The recording that is about to be an instrument, and the note it is said to be (D60). */
  protected readonly playing = signal<string | null>(null);
  protected readonly key = signal('60');
  /** The recording that notes are made from (D75). */
  protected readonly hearing = signal<string | null>(null);
  /** The recording that is being split into its parts. */
  protected readonly splitting = signal<string | null>(null);
  protected readonly keyChoices = computed(() => Array.from({ length: 61 }, (_, i) => ({ value: String(36 + i), label: this.notes.of(36 + i, false) })));
  /** What the open song plays, which may not be saved yet. */
  protected readonly inUse = computed(() => audioFiles(this.store.song()));
  protected readonly room = computed(() => {
    const stored = this.stored();
    return stored === null ? '' : fill(this.language.t('app.audio.room'), { used: this.megabytes(stored.usedBytes), max: this.megabytes(stored.maxBytes) });
  });

  constructor() {
    void canEncodeOpus().then((can) => this.canRecord.set(can));
    effect(() => {
      const isOpen = this.open();
      this.address();
      untracked(() => {
        this.message.set(null);
        this.playing.set(null);
        this.hearing.set(null);
        this.splitting.set(null);
        if (isOpen) void this.load();
      });
    });
    effect(() => {
      const take = this.recorder.take();
      untracked(() => {
        this.setPreview(null);
        if (take === null) return;
        this.setPreview(new Blob([encodeWav(take.channels, take.sampleRate)], { type: 'audio/wav' }));
        this.name.set(take.name);
        this.rights.set(take.source === 'microphone' ? 'Own' : '');
        // In a track with notes it would take their place, so only one with nothing but recordings is proposed.
        const active = this.store.active();
        const clips = active === null ? [] : Object.values(this.store.song().tracks[active]?.clips ?? {});
        this.track.set(active !== null && clips.length > 0 && clips.every((c) => c.audio !== undefined) ? active : NEW_TRACK);
        this.open.set(true);
      });
    });
    // What went wrong is said here too when it happened while the dialog was closed.
    effect(() => {
      if (this.recorder.problem() !== null) untracked(() => this.open.set(true));
    });
    inject(DestroyRef).onDestroy(() => this.setPreview(null));
  }

  private setPreview(sound: Blob | null): void {
    const before = this.preview();
    if (before !== null) URL.revokeObjectURL(before);
    this.preview.set(sound === null ? null : URL.createObjectURL(sound));
  }

  protected time(seconds: number): string {
    const whole = Math.round(seconds);
    return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
  }

  protected megabytes(bytes: number): string {
    return new Intl.NumberFormat(this.language.language(), { maximumFractionDigits: 1 }).format(bytes / 1024 / 1024);
  }

  private async load(): Promise<void> {
    try {
      this.stored.set(await firstValueFrom(this.http.get<Stored>(`${this.address()}/audio`)));
    } catch (error) {
      this.say(error);
    }
  }

  private say(error: unknown): void {
    console.error('Something went wrong with a recording:', error);
    const { code, limit } = (error instanceof HttpErrorResponse ? ((error.error as { code?: unknown; limit?: unknown } | null) ?? {}) : {}) as { code?: unknown; limit?: unknown };
    const other = this.language.t('app.audio.failed');
    const text = typeof code === 'string' ? this.language.t(`songs.errors.${code}`, other) : other;
    this.message.set(text.replace('{0}', String(limit ?? '')));
  }

  private async act(action: () => Promise<void>): Promise<void> {
    if (this.working()) return;
    this.working.set(true);
    this.message.set(null);
    try {
      await action();
    } catch (error) {
      this.say(error);
    } finally {
      this.working.set(false);
    }
  }

  protected record(): void {
    const bar = this.editor.bar();
    this.open.set(false);
    void this.recorder.start(barStart(this.store.song(), bar), this.language.t('app.audio.recording'), this.countIn());
  }

  protected pick(event: Event): void {
    const chooser = event.target as HTMLInputElement;
    const file = chooser.files?.[0];
    // So that the same file can be chosen again.
    chooser.value = '';
    if (file !== undefined) void this.recorder.choose(file, barStart(this.store.song(), this.editor.bar()));
  }

  protected setDelay(event: Event): void {
    const { value } = event.target as HTMLInputElement;
    if (value !== '') this.recorder.setDelay(Number(value));
  }

  /** Makes the file, stores it and puts it in the song. */
  protected keep(): Promise<void> {
    return this.act(async () => {
      const take = this.recorder.take();
      if (take === null) return;
      const name = this.name().trim();
      // Other sounds are made out of a file when it is split, so it keeps more.
      const sound = await encodeOpus(take.channels, take.sampleRate, take.source === 'file' ? SONG_BITRATE : undefined);
      const query = { name, rights: this.rights(), source: take.source };
      const added = await firstValueFrom(this.http.post<StoredFile>(`${this.address()}/audio`, sound, { params: query, headers: { 'Content-Type': 'audio/ogg' } }));
      await this.recordings.add(added.file, sound);
      this.recorder.take.set(null);
      // From here on it is in the list, so when the song is busy it can be put in it from there.
      const done = await this.place(added, this.track(), barAt(this.store.song(), take.at));
      if (done) this.open.set(false);
      else await this.load();
    });
  }

  private async place({ file, name, seconds }: StoredFile, track: string, bar: number): Promise<boolean> {
    let placed: string | null = null;
    const done = await this.store.run(
      'placeAudio',
      (song, newId) => {
        const ops = placeIn(song, track, { file, name, seconds, start: 0, volume: 1 }, bar, newId);
        placed = ops.find((op) => op.type === 'record')?.track ?? null;
        return ops;
      },
      () => {
        if (placed !== null) this.store.activate(placed);
      },
    );
    if (done) this.editor.view.set('arrange');
    else this.message.set(this.language.t('app.audio.busy'));
    return done;
  }

  /** Puts a stored recording in the bar of the cursor. */
  protected placeAgain(file: StoredFile): Promise<void> {
    return this.act(async () => {
      if (await this.place(file, NEW_TRACK, this.editor.bar())) this.open.set(false);
    });
  }

  /** A track that plays the recording on every key. */
  protected addInstrument(file: StoredFile): Promise<void> {
    return this.act(async () => {
      const piano = findInstrument('gm:0');
      if (piano === undefined) return;
      const made = await this.editor.addTrack({ ...piano, id: sampleInstrument(file.file, Number(this.key())), clefs: ['treble'] }, file.name);
      if (made) this.open.set(false);
      else this.message.set(this.language.t('app.audio.busy'));
    });
  }

  /** Opens or closes what listens to a recording; one at a time, because each takes half of the cores. */
  protected toggle(what: 'hearing' | 'splitting', file: string): void {
    const isOpen = this[what]() === file;
    this.hearing.set(null);
    this.splitting.set(null);
    if (!isOpen) this[what].set(file);
  }

  protected remove(file: StoredFile): Promise<void> {
    return this.act(async () => {
      await firstValueFrom(this.http.delete(`${this.address()}/audio/${file.file}`));
      await this.load();
    });
  }
}
