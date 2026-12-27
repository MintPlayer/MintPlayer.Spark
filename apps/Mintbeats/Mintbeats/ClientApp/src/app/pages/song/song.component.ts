import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, resource, signal, untracked, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsBadgeComponent } from '@mintplayer/ng-bootstrap/badge';
import { BsButtonGroupComponent } from '@mintplayer/ng-bootstrap/button-group';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsOffcanvasComponent, BsOffcanvasHeaderDirective } from '@mintplayer/ng-bootstrap/offcanvas';
import { BsSpinnerComponent } from '@mintplayer/ng-bootstrap/spinner';
import { findInstrument } from '@mintplayer/music-bank';
import { readFragment, writeAbc, writeFragment } from '@mintplayer/music-formats';
import type { Fragment } from '@mintplayer/music-model';
import { compare, keyAt, meterAt, toMidi, tracksOf } from '@mintplayer/music-model';
import type { WordBox } from '@mintplayer/music-notation';
import { readingOrder } from '@mintplayer/music-notation';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService, SparkService } from '@mintplayer/ng-spark/services';
import { AudioDialogComponent } from '../../audio/audio-dialog.component';
import { RecorderService } from '../../audio/recorder.service';
import { RecordingFiles } from '../../audio/recording-files';
import { ArrangeComponent } from '../../editor/arrange.component';
import { BarDialogComponent } from '../../editor/bar-dialog.component';
import type { View } from '../../editor/editor.service';
import { EditorService } from '../../editor/editor.service';
import { InstrumentNames } from '../../editor/instrument-names';
import { MidiKeyboard } from '../../editor/midi-keyboard';
import { MidiTakeService } from '../../editor/midi-take';
import { TakeBarComponent } from '../../editor/take-bar.component';
import { PianoComponent } from '../../editor/piano.component';
import { isPhone, PlayerService } from '../../editor/player.service';
import { RollComponent } from '../../editor/roll.component';
import { isElsewhere, press, pressAnywhere } from '../../editor/shortcuts';
import { StepsComponent } from '../../editor/steps.component';
import { TabBarComponent } from '../../editor/tab-bar.component';
import { ToolbarComponent } from '../../editor/toolbar.component';
import { TracksPanelComponent } from '../../editor/tracks-panel.component';
import { TransportComponent } from '../../editor/transport.component';
import { fill, inWords, pitchInWords } from '../../editor/words';
import { WordsBarComponent } from '../../editor/words-bar.component';
import { ExportDialogComponent } from '../../files/export-dialog.component';
import { ImportDialogComponent } from '../../files/import-dialog.component';
import { SongFilesService } from '../../files/song-files.service';
import { trackFragment } from '../../files/song-files';
import { GalleryApi } from '../../gallery/gallery';
import { type Frame, type Gesture, ScoreComponent, type ScoreTap } from '../../score/score.component';
import { songUrl } from '../../song/song-session';
import { SongStore } from '../../song/song-store';
import { VersionsDialogComponent } from '../../song/versions-dialog.component';

/** What a copy carries for Mintbeats itself, beside the text for other programs. */
const FRAGMENT_TYPE = 'application/x-mintbeats+json';
const ZOOMS = [0.6, 0.75, 0.9, 1, 1.15, 1.3, 1.5, 1.75, 2];
/** Steps above and below the staff that still are a note to write, and not the page to move. */
const REACH = 10;
/** The first lines of an ABC tune, so that a pasted one is told from other text. */
const LOOKS_LIKE_ABC = /^\s*(%abc|[XTMLKQ]:)/m;

/** The editor of a song (docs/mintbeats_PRD.md §4.3): the staff with its tools, the tracks, and who is at work where. */
@Component({
  selector: 'app-song',
  imports: [
    ArrangeComponent, AudioDialogComponent, BarDialogComponent, BsAlertComponent, BsBadgeComponent, BsButtonGroupComponent, BsButtonTypeDirective, BsOffcanvasComponent,
    BsOffcanvasHeaderDirective, BsSpinnerComponent, ExportDialogComponent, ImportDialogComponent, PianoComponent, RollComponent, RouterLink, ScoreComponent,
    SparkIconComponent, StepsComponent, ToolbarComponent, TracksPanelComponent, TransportComponent, TranslateKeyPipe, VersionsDialogComponent,
    TabBarComponent, TakeBarComponent, WordsBarComponent,
  ],
  providers: [SongStore, RecordingFiles, PlayerService, EditorService, MidiTakeService, MidiKeyboard, RecorderService],
  templateUrl: './song.component.html',
  styleUrl: './song.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(document:keydown)': 'keydown($event)',
    '(document:keyup)': 'takes.release($event)',
    '(window:blur)': 'takes.letGo()',
    '(document:copy)': 'copy($event)',
    '(document:cut)': 'copy($event, true)',
    '(document:paste)': 'paste($event)',
  },
})
export default class SongComponent {
  protected readonly colors = Color;
  protected readonly store = inject(SongStore);
  protected readonly editor = inject(EditorService);
  protected readonly player = inject(PlayerService);
  protected readonly midi = inject(MidiKeyboard);
  protected readonly takes = inject(MidiTakeService);
  protected readonly recorder = inject(RecorderService);
  private readonly names = inject(InstrumentNames);
  private readonly files = inject(SongFilesService);
  private readonly language = inject(SparkLanguageService);
  private readonly spark = inject(SparkService);
  private readonly gallery = inject(GalleryApi);
  private readonly params = toSignal(inject(ActivatedRoute).paramMap, { requireSync: true });
  private readonly score = viewChild(ScoreComponent);

  protected readonly views: readonly View[] = ['staff', 'roll', 'steps', 'arrange'];
  protected readonly linked = computed(() => {
    const linked = this.editor.linked();
    return linked === null ? null : fill(this.language.t('app.arrange.linked'), { count: linked.uses });
  });

  protected readonly key = computed(() => (this.params().get('id') ?? '').replace(/^songs\//i, ''));
  protected readonly songId = computed(() => `songs/${this.key()}`);
  protected readonly address = computed(() => songUrl(this.key()));
  protected readonly recorded = computed(() => {
    const whole = Math.floor(this.recorder.seconds());
    return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
  });

  private readonly width = signal(innerWidth);
  protected readonly isNarrow = computed(() => this.width() < 768);
  /** A phone has one or two bars on a line, large enough for a finger (D15). */
  protected readonly barsPerLine = computed(() => (this.width() < 500 ? 1 : this.isNarrow() ? 2 : null));
  protected readonly zoom = signal(isPhone() ? 1.3 : 1);
  protected readonly bars = signal(false);
  protected readonly tracksOpen = signal(false);
  protected readonly piano = signal(false);
  /** The words under the notes are being written. */
  protected readonly words = signal(false);
  protected readonly importing = signal(false);
  protected readonly exporting = signal(false);
  protected readonly audio = signal(false);
  protected readonly versions = signal(false);
  protected readonly publishing = signal(false);
  protected readonly publishFailed = signal(false);
  /** The server offers the action only while the gallery is open (D43). */
  private readonly actions = resource({ loader: () => this.spark.getCustomActions('Song') });
  protected readonly mayPublish = computed(() => this.store.isOwner() && this.actions.hasValue() && this.actions.value().some((a) => a.name === 'PublishSong'));
  /** The pitch under the finger, which hides it. */
  protected readonly aim = signal<string | null>(null);
  protected readonly spoken = signal('');
  private readonly now = signal(Date.now());

  protected readonly dimmed = computed<ReadonlySet<string>>(() => new Set(this.store.elsewhere().keys()));
  protected readonly gesture = computed(() => (this.store.mayEdit() && this.editor.tool() === 'write' ? this.gestureOf : null));
  /** Where the next note comes, on the staff. */
  protected readonly cursors = computed(() => {
    const caret = this.editor.caret();
    if (caret === null || !this.store.mayEdit() || this.player.isPlaying()) return [];
    return [{ id: 'caret', name: '', color: 'var(--bs-primary)', track: caret.track, staff: caret.staff, string: caret.string, time: caret.time[0] / caret.time[1] }];
  });
  protected readonly activeName = computed(() => this.trackName(this.store.active()));
  protected readonly saveText = computed(() => `app.save.${this.store.save()}`);
  protected readonly handOver = computed(() => {
    const request = this.store.handOverRequest();
    if (request === null) return null;
    const seconds = request.until === undefined ? 0 : Math.max(0, Math.ceil((request.until - this.now()) / 1000));
    return fill(this.language.t('app.together.asks'), { name: request.name ?? this.language.t('app.track.somebody'), track: this.trackName(request.part), seconds });
  });
  protected readonly refused = computed(() => {
    const refusal = this.store.refusal();
    if (refusal === null) return null;
    const name = refusal.name ?? this.language.t('app.track.somebody');
    return refusal.part === 'song' ? this.language.t('app.together.busy') : fill(this.language.t('app.together.holds'), { name, track: this.trackName(refusal.part) });
  });
  /** Only the track that the user works in can be asked for. */
  protected readonly mayAsk = computed(() => this.store.refusal()?.part === this.store.active() && this.store.lease() !== 'editing');

  constructor() {
    // Before the song: its recordings are fetched from there.
    const recordings = inject(RecordingFiles);
    effect(() => recordings.setAddress(this.address()));
    effect(() => {
      const key = this.key();
      untracked(() => void this.open(key));
    });
    effect(() => this.player.setSong(this.store.song()));
    // The score is laid out by an effect of its own, so what is said of it waits for that.
    effect(() => {
      const said = this.editor.said();
      if (said !== null) setTimeout(() => this.say());
    });
    effect((clean) => {
      if (this.store.handOverRequest() === null) return;
      const timer = setInterval(() => this.now.set(Date.now()), 500);
      clean(() => clearInterval(timer));
    });
    effect(() => {
      const caret = this.editor.caret();
      const bar = this.editor.bar();
      const score = this.score();
      if (caret !== null && !this.player.isPlaying()) setTimeout(() => score?.reveal(bar, caret));
    });
    const resized = (): void => this.width.set(innerWidth);
    addEventListener('resize', resized);
    inject(DestroyRef).onDestroy(() => removeEventListener('resize', resized));
  }

  protected async open(key: string): Promise<void> {
    await this.store.open(key);
    // A new song starts with a piano, so that one can write at once.
    const piano = findInstrument('gm:0');
    if (this.store.isNew() && this.store.isOwner() && piano !== undefined) this.editor.addFirstTrack(piano, this.names.of(piano));
  }

  /** What is published is what the server has, so what is written goes there first. */
  protected async publish(): Promise<void> {
    this.publishing.set(true);
    this.publishFailed.set(false);
    try {
      if (await this.store.whenSaved()) await this.gallery.publish(this.songId());
      else this.publishFailed.set(true);
    } catch (error) {
      console.error('The song could not be published:', error);
      this.publishFailed.set(true);
    } finally {
      this.publishing.set(false);
    }
  }

  private trackName(track: string | null): string {
    return track === null ? '' : (this.store.song().tracks[track]?.name ?? '');
  }

  /** Under the staff: only there a note is seen with its words. */
  protected toggleWords(): void {
    const isOpen = this.words() && this.editor.view() === 'staff';
    this.editor.view.set('staff');
    this.words.set(!isOpen);
  }

  /** The song was saved by a newer page than this one, which only a page that is loaded anew can follow. */
  protected reloadPage(): void {
    location.reload();
  }

  private readonly gestureOf = ({ hit, event }: ScoreTap): Gesture => {
    // A tab reaches further down than a staff.
    const isNear = hit.step >= (hit.string === null ? -REACH : -2 * REACH) && hit.step <= 8 + REACH;
    return hit.word === null && hit.track === this.store.active() && isNear ? 'press' : event.pointerType === 'mouse' ? 'frame' : 'pan';
  };

  /** The pointer is down, or a mouse moves over the staff. */
  protected aimAt(tap: ScoreTap | null, isDown: boolean): void {
    const before = this.editor.ghost();
    this.editor.aim(tap === null || tap.hit.word !== null ? null : tap.hit);
    const ghost = this.editor.ghost();
    if (!isDown || ghost === null) {
      this.aim.set(null);
      return;
    }
    if (ghost.string != null) {
      this.aim.set(fill(this.language.t('app.say.string'), { string: ghost.string }));
      return;
    }
    this.aim.set(pitchInWords(tap?.hit.written ?? ghost.pitch, (key) => this.language.t(key)));
    // What the finger hides can be heard.
    if (before === null || toMidi(before.pitch) !== toMidi(ghost.pitch)) this.player.preview(ghost.track, toMidi(ghost.pitch));
  }

  protected put({ hit }: ScoreTap): void {
    this.aim.set(null);
    this.editor.put(hit);
  }

  protected tapped({ hit, event }: ScoreTap): void {
    if (this.player.isPlaying()) return this.player.seek(hit.time[0] / hit.time[1]);
    if (hit.word !== null) return this.toWord(hit.track, hit.word);
    this.editor.pick(hit, event.shiftKey || event.ctrlKey || event.metaKey);
  }

  /** A syllable was pointed at: its note, with the words open to change it. */
  private toWord(track: string, { event, verse }: WordBox): void {
    if (track !== this.store.active()) this.store.activate(track);
    if (verse !== null) this.editor.verse.set(verse);
    this.editor.selectEvents(track, [event], false);
    if (this.store.mayEdit()) this.words.set(true);
  }

  protected framed({ notes, adds }: Frame): void {
    // A frame over several tracks takes those of the track the user works in, or else of the first one.
    const active = this.store.active();
    const track = notes.some((n) => n.track === active) ? active : (notes[0]?.track ?? null);
    if (track === null) return this.editor.selection.set(null);
    if (track !== active) this.store.activate(track);
    this.editor.selectEvents(track, [...(notes.find((n) => n.track === track)?.events ?? [])], adds);
  }

  protected zoomBy(by: 1 | -1): void {
    const at = ZOOMS.findIndex((z) => z >= this.zoom() - 1e-6);
    this.zoom.set(ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, at + by))]);
  }

  protected keydown(event: KeyboardEvent): void {
    if (this.store.status() !== 'ready' || event.defaultPrevented || isElsewhere(event)) return;
    if (this.takes.press(event)) return event.preventDefault();
    const does = this.editor.view() === 'staff' ? press : pressAnywhere;
    if (does(event, this.editor, this.player)) event.preventDefault();
  }

  protected toggleTakes(): void {
    if (this.takes.isOpen()) this.takes.close();
    else void this.takes.open();
  }

  private isOurs(event: ClipboardEvent): boolean {
    const target = event.target instanceof Element ? event.target : null;
    return this.store.status() === 'ready' && target?.closest('input, textarea, [contenteditable="true"], [role="dialog"], dialog') == null;
  }

  protected copy(event: ClipboardEvent, cuts = false): void {
    // Text that is selected on the page is copied as always.
    if (!this.isOurs(event) || event.clipboardData === null || !(getSelection()?.isCollapsed ?? true)) return;
    const fragment = cuts ? this.editor.cut() : this.editor.copy();
    if (fragment === null) return;
    event.clipboardData.setData(FRAGMENT_TYPE, writeFragment(fragment));
    const song = this.store.song();
    const bar = this.editor.bar();
    event.clipboardData.setData('text/plain', writeAbc(fragment, { meter: meterAt(song, bar), key: keyAt(song, bar) }) ?? '');
    event.preventDefault();
  }

  protected paste(event: ClipboardEvent): void {
    if (!this.isOurs(event) || event.clipboardData === null || !this.store.mayEdit()) return;
    const own = event.clipboardData.getData(FRAGMENT_TYPE);
    const text = event.clipboardData.getData('text/plain');
    const fragment = own === '' ? null : readFragment(own);
    if (fragment !== null) this.editor.paste(fragment);
    else if (LOOKS_LIKE_ABC.test(text)) void this.pasteAbc(text);
    else if (text === '' && this.editor.copied() !== null) this.editor.paste();
    else return;
    event.preventDefault();
  }

  private async pasteAbc(text: string): Promise<void> {
    let fragment: Fragment | null = null;
    try {
      const { song } = await this.files.read(text);
      fragment = tracksOf(song).map(trackFragment).find((f) => f !== null) ?? null;
    } catch {
      // Said below.
    }
    if (fragment === null) this.spoken.set(this.language.t('app.editor.notMusic'));
    else this.editor.paste(fragment);
  }

  /** For phones, which have no Ctrl+C. */
  protected copySelection(): void {
    const fragment = this.editor.copy();
    if (fragment !== null) void navigator.clipboard?.writeText(writeAbc(fragment) ?? '').catch(() => undefined);
  }

  private say(): void {
    const said = this.editor.said();
    if (said === null) return;
    const t = (key: string): string => this.language.t(key);
    if ('key' in said) {
      this.spoken.set(fill(t(said.key), { count: said.count ?? 0 }));
      return;
    }
    const score = this.score()?.score;
    if (score == null) return;
    const { track, staff, string = null } = said.place;
    const own = score.staves.findIndex((s) => s.track === track && s.staff === staff && (s.tab === null) === (string === null));
    const row = own < 0 ? score.staves.findIndex((s) => s.track === track && s.staff === staff) : own;
    if (row < 0) return;
    const on = string === null || own < 0 ? '' : `${fill(t('app.say.string'), { string })}, `;
    const step = readingOrder(score, row, said.voice).findLast((s) => compare(s.time, said.place.time) <= 0);
    if (step !== undefined) this.spoken.set(on + inWords(step.description, t));
    else this.spoken.set(fill(t('app.say.bar'), { bar: 1 }));
  }
}
