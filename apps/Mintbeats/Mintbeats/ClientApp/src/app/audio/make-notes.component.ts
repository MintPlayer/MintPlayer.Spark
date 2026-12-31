import { afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, ElementRef, inject, Injector, input, OnInit, output, signal } from '@angular/core';
import type { Beat, HeardBeats, HeardNote, Hearing, Networks } from '@mintplayer/music-transcribe';
import { beatOf, hear, hearBeats, notesOf, RATE, steadyBeat, STRICTNESS } from '@mintplayer/music-transcribe';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsRangeComponent } from '@mintplayer/ng-bootstrap/range';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { EditorService } from '../editor/editor.service';
import { RangeValueDirective } from '../editor/range-value.directive';
import { fill } from '../editor/words';
import { limitShown, noteCount } from '../files/song-files';
import { SongStore } from '../song/song-store';
import type { HeardSound } from './heard-notes';
import { placeHeard } from './heard-notes';
import { RecordingFiles } from './recording-files';

/** A computer keeps half of its cores for everything else. */
const workers = (): number => Math.min(4, Math.max(1, navigator.hardwareConcurrency >> 1));

/** How much of the work is finding the notes; the rest is finding the beats. */
const NOTES_SHARE = 0.8;

/** What a page can be told: the names are those of the texts in `app.audio.notes`. */
type Problem = 'failed' | 'busy' | 'nothing';

/**
 * Makes notes from a sound file of the song (docs/mintbeats_PRD.md D75). It listens as soon as it is there, stops when it goes, and is inside the
 * `<bs-form>` of Own audio.
 */
@Component({
  selector: 'app-make-notes',
  imports: [BsAlertComponent, BsButtonTypeDirective, BsCheckboxComponent, BsFormControlDirective, BsRangeComponent, RangeValueDirective, TranslateKeyPipe],
  templateUrl: './make-notes.component.html',
  styleUrl: './make-notes.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MakeNotesComponent implements OnInit {
  readonly sound = input.required<HeardSound>();
  /** The notes are in the song. */
  readonly made = output();

  private readonly language = inject(SparkLanguageService);
  private readonly recordings = inject(RecordingFiles);
  private readonly editor = inject(EditorService);
  private readonly store = inject(SongStore);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly stopping = new AbortController();
  protected readonly colors = Color;

  protected readonly percent = signal(0);
  private readonly hearing = signal<Hearing | null>(null);
  protected readonly isHeard = computed(() => this.hearing() !== null);
  protected readonly problem = signal<Problem | null>(null);
  protected readonly refusal = signal<string | null>(null);
  protected readonly working = signal(false);
  protected readonly strictness = signal(STRICTNESS.length >> 1);
  protected readonly last = STRICTNESS.length - 1;
  protected readonly bpm = signal(120);
  /** The second at which a bar begins. */
  protected readonly first = signal(0);
  protected readonly together = signal(true);
  /** How many beats the bars have, when that is sure. */
  private inBar: number | undefined;
  private readonly notes = computed(() => {
    const hearing = this.hearing();
    return hearing === null ? [] : notesOf(hearing, STRICTNESS[this.strictness()]);
  });
  protected readonly found = computed(() => fill(this.language.t('app.audio.notes.found'), { count: this.notes().length }));
  protected readonly mayAdd = computed(() => this.notes().length > 0 && !this.working());

  constructor() {
    inject(DestroyRef).onDestroy(() => this.stopping.abort());
  }

  ngOnInit(): void {
    this.together.set(noteCount(this.store.song()) === 0);
    void this.listen();
  }

  private async listen(): Promise<void> {
    const { signal } = this.stopping;
    try {
      const [networks, channels] = await Promise.all([this.networks(signal), this.recordings.load(this.sound().file, RATE)]);
      const mono = channels.length === 1 ? channels[0] : channels[0].map((_, i) => channels.reduce((sum, c) => sum + c[i], 0) / channels.length);
      const done = { notes: 0, beats: 0 };
      const count = (what: keyof typeof done, part: number): void => {
        done[what] = part;
        this.percent.set(Math.floor((NOTES_SHARE * done.notes + (1 - NOTES_SHARE) * done.beats) * 100));
      };
      const beats = this.beats(mono, signal, (part) => count('beats', part));
      const hearing = await hear(mono, {
        networks,
        workers: workers(),
        signal,
        createWorker: () => new Worker(new URL('./pitch.worker', import.meta.url), { type: 'module' }),
        progress: (part) => count('notes', part),
      });
      const notes = notesOf(hearing, STRICTNESS[this.strictness()]);
      const beat = this.beatIn(notes, await beats);
      this.inBar = beat.inBar;
      this.bpm.set(beat.bpm);
      this.first.set(Math.round(beat.first * 100) / 100);
      if (notes.length === 0) this.problem.set('nothing');
      this.hearing.set(hearing);
      // The dialog is longer than most screens.
      afterNextRender(() => this.host.scrollIntoView({ block: 'nearest' }), { injector: this.injector });
    } catch (error) {
      if (signal.aborted) return;
      console.error('The notes of a recording can\'t be heard:', error);
      this.problem.set('failed');
    }
  }

  private async load(name: string, signal: AbortSignal): Promise<ArrayBuffer> {
    const response = await fetch(`/models/${name}`, { signal });
    if (!response.ok) throw new Error(`The network could not be fetched (${response.status}).`);
    return response.arrayBuffer();
  }

  private async networks(signal: AbortSignal): Promise<Networks> {
    const [filters, networks] = await Promise.all([this.load('filters.bin', signal), this.load('note-networks.bin', signal)]);
    return { filters: new Float32Array(filters), networks: new Uint8Array(networks), runtime: this.runtime() };
  }

  private readonly runtime = (): string => new URL('/models/ort-wasm-simd-threaded.wasm', document.baseURI).href;

  /** Where the beats are; null when that fails, because the notes can say it too. */
  private async beats(sound: Float32Array, signal: AbortSignal, progress: (part: number) => void): Promise<HeardBeats | null> {
    try {
      const network = new Uint8Array(await this.load('beat-network.bin', signal));
      const createWorker = (): Worker => new Worker(new URL('./beat.worker', import.meta.url), { type: 'module' });
      return await hearBeats({ network, sound, runtime: this.runtime() }, { createWorker, signal, progress });
    } catch (error) {
      if (!signal.aborted) console.error('The beats of a recording can\'t be heard:', error);
      return null;
    }
  }

  private beatIn(notes: readonly HeardNote[], beats: HeardBeats | null): Beat {
    const start = notes[0]?.from ?? 0;
    return (beats === null ? null : steadyBeat(beats, start)) ?? beatOf(notes) ?? { bpm: this.store.song().tempos[0].bpm, first: start };
  }

  protected setStrictness(event: Event): void {
    this.strictness.set(Number((event.target as HTMLInputElement).value));
    this.problem.set(this.notes().length === 0 ? 'nothing' : null);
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
    const choice = { notes: this.notes(), beat: { bpm: this.bpm(), first: this.first(), inBar: this.inBar }, bar: this.editor.bar(), together: this.together() };
    const name = fill(this.language.t('app.audio.notes.track'), { name: this.sound().name });
    let refused: string | null = null;
    let track: string | undefined;
    const done = await this.store.run(
      'makeNotes',
      (song, newId) => {
        const plan = placeHeard(song, this.sound(), choice, name, newId);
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
    this.working.set(false);
    if (done) {
      this.editor.view.set('arrange');
      this.made.emit();
    } else if (refused !== null) this.refusal.set(refused);
    else this.problem.set('busy');
  }
}
