import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, input, OnInit, output, signal } from '@angular/core';
import { encodeOpus, resample, SONG_BITRATE } from '@mintplayer/music-engine';
import type { Part } from '@mintplayer/music-splitter';
import { PARTS, RATE as SPLIT_RATE } from '@mintplayer/music-splitter';
import type { HeardNote, Kind } from '@mintplayer/music-transcribe';
import { kindOf, notesOf, ownNotesOf, RATE, STRICTNESS } from '@mintplayer/music-transcribe';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsSelectComponent } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { firstValueFrom } from 'rxjs';
import { EditorService } from '../editor/editor.service';
import { InstrumentNames } from '../editor/instrument-names';
import { fill } from '../editor/words';
import { limitShown, noteCount } from '../files/song-files';
import { SongStore } from '../song/song-store';
import type { HeardSound, SplitPart } from './heard-notes';
import { placeParts } from './heard-notes';
import { RecordingFiles } from './recording-files';
import { beatIn, listenApart, mono, splitSound } from './sound-listener';

/** What plays each part. It can be changed before the part goes in the song. */
const INSTRUMENT: Readonly<Record<Part, string>> = { vocals: 'gm:53', guitar: 'gm:25', piano: 'gm:0', bass: 'gm:33', drums: 'drums:0', other: 'gm:0' };
/** What plays the rest: the kind that is heard the most in its notes. */
const REST: Readonly<Partial<Record<Kind, string>>> = { keys: 'gm:0', guitar: 'gm:25', strings: 'gm:48', lead: 'gm:81' };
/** How much of the work is splitting; the rest is listening for notes. */
const SPLIT_SHARE = 0.75;
/** So much softer than the loudest part, there is only what leaked from the others: 40 dB. */
const SILENT = 0.01;
/** The names of recordings have at most so many characters. */
const LONGEST_NAME = 100;

interface Row {
  readonly part: Part;
  readonly chosen: boolean;
  readonly instrument: string;
  /** The part has sound of its own. */
  readonly isThere: boolean;
  readonly sound: Blob;
  /** To listen to it. */
  readonly address: string;
  readonly notes: readonly HeardNote[];
}

type Problem = 'failed' | 'busy';

const loudness = (channels: readonly Float32Array[]): number => {
  let sum = 0;
  for (const channel of channels) for (const v of channel) sum += v * v;
  return Math.sqrt(sum / Math.max(1, channels.length * (channels[0]?.length ?? 0)));
};

/**
 * Splits a sound file of the song into its instruments, and puts them in the song, each on a track of its own
 * (docs/mintbeats_notes_and_tracks_PRD.md, milestone 3). It begins as soon as it is there, stops when it goes, and is inside the `<bs-form>` of Own audio.
 */
@Component({
  selector: 'app-split-audio',
  imports: [BsAlertComponent, BsButtonTypeDirective, BsCheckboxComponent, BsFormControlDirective, BsSelectComponent, TranslateKeyPipe],
  templateUrl: './split-audio.component.html',
  styleUrl: './split-audio.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SplitAudioComponent implements OnInit {
  readonly sound = input.required<HeardSound & { readonly rights: string }>();
  /** The address of the song's content; its recordings are under it. */
  readonly address = input.required<string>();
  /** The parts are in the song. */
  readonly made = output();

  private readonly http = inject(HttpClient);
  private readonly language = inject(SparkLanguageService);
  private readonly recordings = inject(RecordingFiles);
  private readonly editor = inject(EditorService);
  private readonly store = inject(SongStore);
  private readonly instruments = inject(InstrumentNames);
  private readonly stopping = new AbortController();
  protected readonly colors = Color;

  protected readonly percent = signal(0);
  protected readonly rows = signal<readonly Row[]>([]);
  /** Guitar and piano are parts of their own. */
  protected readonly isFine = computed(() => this.rows().some((row) => row.part === 'piano'));
  protected readonly problem = signal<Problem | null>(null);
  protected readonly refusal = signal<string | null>(null);
  protected readonly working = signal(false);
  protected readonly bpm = signal(120);
  /** The second at which a bar begins. */
  protected readonly first = signal(0);
  protected readonly together = signal(true);
  private inBar: number | undefined;
  protected readonly choices = computed(() => this.instruments.choices());
  protected readonly mayAdd = computed(() => this.rows().some((row) => row.chosen) && !this.working());

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.stopping.abort();
      for (const row of this.rows()) URL.revokeObjectURL(row.address);
    });
  }

  ngOnInit(): void {
    this.together.set(noteCount(this.store.song()) === 0);
    void this.split();
  }

  protected nameOf(part: Part): string {
    return this.language.t(`app.audio.split.parts.${part}`);
  }

  private async split(): Promise<void> {
    const { signal } = this.stopping;
    const say = (part: number): void => this.percent.set(Math.floor(part * 100));
    try {
      const song = await splitSound(await this.recordings.load(this.sound().file, SPLIT_RATE), { signal, progress: (part) => say(SPLIT_SHARE * part) });
      const parts = PARTS.flatMap((part) => {
        const sound = song[part];
        return sound === undefined ? [] : [{ part, sound, level: loudness(sound) }];
      });
      const loudest = Math.max(...parts.map(({ level }) => level));
      const isThere = (level: number): boolean => loudest > 0 && level > SILENT * loudest;
      // Notes can't be written for drums.
      const written = parts.filter(({ part, level }) => part !== 'drums' && isThere(level));
      const sounds = await Promise.all(written.map(async ({ sound }) => (await resample([mono(sound)], SPLIT_RATE, RATE))[0]));
      // One after the other: together they would take all cores, and the memory of both.
      const whole = mono(await this.recordings.load(this.sound().file, RATE));
      const { hearings, beats } = await listenApart(whole, sounds, { signal, progress: (part) => say(SPLIT_SHARE + (1 - SPLIT_SHARE) * part) });
      const notes = ownNotesOf(hearings.map((hearing) => notesOf(hearing, STRICTNESS[STRICTNESS.length >> 1])), sounds);
      const rows: Row[] = [];
      for (const { part, sound: channels, level } of parts) {
        const sound = await encodeOpus(channels, SPLIT_RATE, SONG_BITRATE);
        if (signal.aborted) break;
        const heard = written.findIndex((w) => w.part === part);
        const own = notes[heard] ?? [];
        const kind = part === 'other' && heard >= 0 ? kindOf(own, hearings[heard], Object.keys(REST) as Kind[]) : null;
        const instrument = (kind === null ? undefined : REST[kind]) ?? INSTRUMENT[part];
        rows.push({ part, isThere: isThere(level), sound, chosen: isThere(level), instrument, address: URL.createObjectURL(sound), notes: own });
      }
      const beat = beatIn(notes.flat().sort((a, b) => a.from - b.from), beats, this.store.song().tempos[0].bpm);
      this.inBar = beat.inBar;
      this.bpm.set(beat.bpm);
      this.first.set(Math.round(beat.first * 100) / 100);
      // Only now, so that leaving in the meantime leaves nothing behind.
      if (signal.aborted) for (const row of rows) URL.revokeObjectURL(row.address);
      else this.rows.set(rows);
    } catch (error) {
      if (signal.aborted) return;
      console.error('A recording can\'t be split:', error);
      this.problem.set('failed');
    }
  }

  protected change(part: Part, change: Partial<Pick<Row, 'chosen' | 'instrument'>>): void {
    this.rows.update((rows) => rows.map((row) => (row.part === part ? { ...row, ...change } : row)));
  }

  /** A number within the bounds of its field; anything else leaves what was there. */
  protected set(field: 'bpm' | 'first', event: Event): void {
    const box = event.target as HTMLInputElement;
    const value = Number(box.value);
    if (box.value !== '' && box.validity.valid) this[field].set(value);
    else box.value = String(this[field]());
  }

  protected async add(): Promise<void> {
    if (!this.mayAdd()) return;
    this.working.set(true);
    this.problem.set(null);
    this.refusal.set(null);
    try {
      const parts: SplitPart[] = [];
      // Storing the same file again changes nothing, so this may be tried again.
      for (const row of this.rows().filter((r) => r.chosen)) parts.push(await this.keep(row));
      await this.place(parts);
    } catch (error) {
      console.error('The parts of a recording can\'t be stored:', error);
      const { code, limit } = (error instanceof HttpErrorResponse ? ((error.error as { code?: unknown; limit?: unknown } | null) ?? {}) : {}) as { code?: unknown; limit?: unknown };
      if (typeof code === 'string') this.refusal.set(this.language.t(`songs.errors.${code}`, this.language.t('app.audio.failed')).replace('{0}', String(limit ?? '')));
      else this.problem.set('failed');
    } finally {
      this.working.set(false);
    }
  }

  /** Stores the sound of a part as a recording of the song, with the rights of the whole. */
  private async keep(row: Row): Promise<SplitPart> {
    const { name: whole, rights } = this.sound();
    const part = this.nameOf(row.part);
    const name = `${part}: ${whole}`.slice(0, LONGEST_NAME).trim();
    const stored = await firstValueFrom(
      this.http.post<HeardSound>(`${this.address()}/audio`, row.sound, { params: { name, rights, source: 'file' }, headers: { 'Content-Type': 'audio/ogg' } }),
    );
    await this.recordings.add(stored.file, row.sound);
    return {
      audio: { file: stored.file, name: part, seconds: stored.seconds },
      instrument: row.instrument,
      notesName: fill(this.language.t('app.audio.notes.track'), { name: part }),
      notes: row.notes,
    };
  }

  private async place(parts: readonly SplitPart[]): Promise<void> {
    const choice = { beat: { bpm: this.bpm(), first: this.first(), inBar: this.inBar }, bar: this.editor.bar(), together: this.together() };
    let refused: string | null = null;
    let track: string | undefined;
    const done = await this.store.run(
      'splitAudio',
      (song, newId) => {
        const plan = placeParts(song, this.sound(), parts, choice, newId);
        refused = null;
        if (plan === null) return [];
        if ('refusal' in plan) {
          const { code, limit } = plan.refusal;
          refused = this.language.t(`app.files.refusal.${code}`).replace('{0}', String(limitShown(code, limit)));
          return [];
        }
        track = plan.track;
        return plan.ops;
      },
      () => {
        if (track !== undefined) this.store.activate(track);
      },
    );
    if (done) {
      this.editor.view.set('arrange');
      this.made.emit();
    } else if (refused !== null) this.refusal.set(refused);
    else this.problem.set('busy');
  }
}
