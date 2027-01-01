import {
  afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, effect, ElementRef, inject, input, signal, untracked, viewChild,
} from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonGroupComponent } from '@mintplayer/ng-bootstrap/button-group';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsSelectComponent } from '@mintplayer/ng-bootstrap/select';
import type { Fraction, NewId, PitchRef, RollEdit, RollNote, Song, Track } from '@mintplayer/music-model';
import {
  add, addRollNote, apply, barAt, barLength, barStart, beatLength, compare, fraction, handRollNotes, keyAt, meterAt, moveRollNotes, nearest, playAsWritten, playRollNotes,
  removeRollNotes, resizeRollNotes, rollNotes, strikeRollNotes, toMidi, toNumber, tracksOf, ZERO,
} from '@mintplayer/music-model';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { SongStore } from '../song/song-store';
import { EditorService } from './editor.service';
import { NoteNames } from './note-names';
import { PlayerService } from './player.service';
import { UndoButtonsComponent } from './undo-buttons.component';
import { fill } from './words';

const BLACK: ReadonlySet<number> = new Set([1, 3, 6, 8, 10]);
const KEYS = 128;
/** The keys at the side. */
const SIDE = 56;
/** The lane with the velocities. */
const LANE = 64;
/** A whole note at zoom 1. */
const WHOLE = 192;
/** A pointer that moved less than this was put down, not dragged. */
const STILL = 4;
/** What is written when there is no grid. */
const FINE: Fraction = [1, 16];
const NEW_VELOCITY = 90;

interface Drawn extends RollNote {
  readonly key: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly isChosen: boolean;
  readonly isSounding: boolean;
}

interface Drag {
  readonly kind: 'move' | 'size' | 'frame' | 'new' | 'tap';
  readonly pointer: number;
  readonly note: RollNote | null;
  readonly wasChosen: boolean;
  readonly adds: boolean;
  /** In the sheet. */
  readonly x: number;
  readonly y: number;
  readonly toX: number;
  readonly toY: number;
  readonly moved: boolean;
}

/** A track with nothing but recordings. */
function isSound(track: Track): boolean {
  const clips = Object.values(track.clips);
  return clips.length > 0 && clips.every((clip) => clip.audio !== undefined);
}

const keyOf = (ref: PitchRef): string => `${ref.clip}/${ref.event}/${ref.midi}`;

/** The notes of a track as bars of sound (docs/mintbeats_PRD.md D50): the same notes as on the staff, by key and time, with how hard they are struck. */
@Component({
  selector: 'app-roll',
  imports: [BsButtonGroupComponent, BsButtonTypeDirective, BsFormComponent, BsSelectComponent, SparkIconComponent, TranslateKeyPipe, UndoButtonsComponent],
  templateUrl: './roll.component.html',
  styleUrl: './roll.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RollComponent {
  readonly zoom = input(1);
  readonly isNarrow = input(false);

  protected readonly colors = Color;
  protected readonly side = SIDE;
  protected readonly lane = LANE;
  protected readonly store = inject(SongStore);
  protected readonly editor = inject(EditorService);
  private readonly player = inject(PlayerService);
  private readonly names = inject(NoteNames);
  private readonly language = inject(SparkLanguageService);
  private readonly scroller = viewChild.required<ElementRef<HTMLElement>>('scroller');
  private readonly sheet = viewChild.required<ElementRef<SVGSVGElement>>('sheet');

  protected readonly grid = signal('1/16');
  /** Null: notes go where they are put, and only how they are played changes. */
  private readonly step = computed<Fraction | null>(() => {
    const [n, d] = this.grid().split('/').map(Number);
    return d === undefined ? null : [n, d];
  });
  protected readonly grids = computed(() => [
    ...['1/4', '1/8', '1/16', '1/32'].map((value) => ({ value, label: value })),
    { value: 'off', label: this.language.t('app.roll.noGrid') },
  ]);
  /** As long as the last note that was written, made longer or pointed at. */
  private readonly length = signal<Fraction>([1, 4]);
  private readonly picked = signal<readonly PitchRef[]>([]);
  /** Where a note comes from the keyboard. */
  protected readonly cell = signal<{ readonly at: Fraction; readonly midi: number }>({ at: ZERO, midi: 60 });
  protected readonly drag = signal<Drag | null>(null);
  private readonly striking = signal<{ readonly refs: readonly PitchRef[]; readonly velocity: number } | null>(null);
  protected readonly spoken = signal('');
  private readonly view = signal({ x: 0, y: 0, w: 1200, h: 600 });

  private readonly track = computed(() => {
    const active = this.store.active();
    return active === null ? null : (this.store.song().tracks[active] ?? null);
  });
  private readonly isDrums = computed(() => this.track()?.clefs.includes('percussion') ?? false);
  private readonly notes = computed(() => {
    const track = this.track();
    return track === null ? [] : rollNotes(this.store.song(), track);
  });
  private readonly pickedKeys = computed(() => new Set(this.picked().map(keyOf)));
  /** What is picked and still there. A linked clip has a note in every place; here it counts once. */
  private readonly chosen = computed(() => {
    const keys = this.pickedKeys();
    const found = new Map<string, RollNote>();
    for (const note of this.notes()) if (keys.has(keyOf(note)) && !found.has(keyOf(note))) found.set(keyOf(note), note);
    return [...found.values()];
  });
  protected readonly hasChosen = computed(() => this.chosen().length > 0);
  protected readonly isPlayed = computed(() => this.chosen().some((n) => n.isPlayed));

  protected readonly scale = computed(() => WHOLE * this.zoom());
  protected readonly row = computed(() => Math.round((this.isNarrow() ? 20 : 15) * Math.sqrt(this.zoom())));
  protected readonly end = computed(() => toNumber(barStart(this.store.song(), this.store.song().bars)));
  protected readonly width = computed(() => Math.ceil(this.end() * this.scale()));
  protected readonly height = computed(() => KEYS * this.row());

  protected readonly rows = computed(() => {
    const { y, h } = this.view();
    const row = this.row();
    const [first, last] = [Math.max(0, Math.floor(y / row) - 4), Math.min(KEYS - 1, Math.ceil((y + h) / row) + 4)];
    const isDrums = this.isDrums();
    return Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => {
      const midi = KEYS - 1 - first - i;
      const step = midi % 12;
      return { midi, y: (first + i) * row, isBlack: BLACK.has(step), isC: step === 0, label: isDrums ? this.names.drum(midi) : step === 0 ? this.names.short(midi) : '' };
    });
  });

  protected readonly lines = computed(() => {
    const song = this.store.song();
    const { x, w } = this.view();
    const scale = this.scale();
    const [from, to] = [(x - 200) / scale, (x + w + 200) / scale];
    const step = this.step();
    const lines: { readonly x: number; readonly kind: 'bar' | 'beat' | 'grid'; readonly bar: number }[] = [];
    let start = ZERO;
    for (let bar = 0; bar < song.bars && toNumber(start) <= to; bar++) {
      const meter = meterAt(song, bar);
      const next = add(start, barLength(meter));
      if (toNumber(next) >= from) {
        lines.push({ x: toNumber(start) * scale, kind: 'bar', bar });
        const beat = beatLength(meter);
        for (let t = add(start, beat); compare(t, next) < 0; t = add(t, beat)) lines.push({ x: toNumber(t) * scale, kind: 'beat', bar });
        if (step !== null && toNumber(step) * scale >= 6) {
          for (let t = add(start, step); compare(t, next) < 0; t = add(t, step)) lines.push({ x: toNumber(t) * scale, kind: 'grid', bar });
        }
      }
      start = next;
    }
    return lines;
  });
  protected readonly bars = computed(() => this.lines().filter((l) => l.kind === 'bar'));

  protected readonly playhead = computed(() => this.player.playhead());
  protected readonly caretX = computed(() => toNumber(this.editor.caret()?.time ?? ZERO) * this.scale());

  protected readonly drawn = computed<readonly Drawn[]>(() => {
    const { x, w } = this.view();
    const [scale, row, keys, playhead, sounding] = [this.scale(), this.row(), this.pickedKeys(), this.playhead(), this.player.sounding()];
    const drag = this.drag();
    const by = drag === null || !drag.moved ? null : this.distance(drag);
    return this.notes().flatMap((note): Drawn[] => {
      const key = keyOf(note);
      const isChosen = keys.has(key);
      let { at, length, midi } = note;
      if (isChosen && by !== null && drag?.kind === 'move') [at, midi] = [at + by.time, midi + by.keys];
      if (isChosen && by !== null && drag?.kind === 'size') length = Math.max(1 / 64, length + by.time);
      const box = { x: at * scale, y: (KEYS - 1 - midi) * row, w: Math.max(3, length * scale - 1) };
      // What lies above or below what is in view is in the lane all the same.
      if (box.x > x + w + 100 || box.x + box.w < x - 100) return [];
      const isSounding = playhead !== null && sounding.has(note.event) && playhead >= note.at - 0.01 && playhead < note.at + note.length;
      return [{ ...note, ...box, key, isChosen, isSounding }];
    });
  });

  protected readonly strikes = computed(() => {
    const striking = this.striking();
    const struck = new Set(striking?.refs.map((r) => r.event));
    const seen = new Map<string, { readonly key: string; readonly note: Drawn; readonly h: number; readonly isChosen: boolean }>();
    for (const note of this.drawn()) {
      const key = `${note.placement}/${note.event}`;
      const velocity = striking !== null && struck.has(note.event) ? striking.velocity : note.velocity;
      seen.set(key, { key, note, h: (velocity / 127) * (LANE - 6), isChosen: note.isChosen || (seen.get(key)?.isChosen ?? false) });
    }
    return [...seen.values()];
  });

  /** What a drag that is no move shows: a frame around notes, or the note that is being drawn. */
  protected readonly box = computed(() => {
    const drag = this.drag();
    if (drag === null || !drag.moved) return null;
    if (drag.kind === 'frame') {
      return { kind: 'frame', x: Math.min(drag.x, drag.toX), y: Math.min(drag.y, drag.toY), w: Math.abs(drag.toX - drag.x), h: Math.abs(drag.toY - drag.y) };
    }
    if (drag.kind !== 'new') return null;
    const at = toNumber(this.timeAt(drag.x));
    return { kind: 'new', x: at * this.scale(), y: Math.floor(drag.y / this.row()) * this.row(), w: toNumber(this.drawnLength(drag)) * this.scale(), h: this.row() };
  });

  constructor() {
    const selection = this.editor.selection();
    if (selection !== null) {
      const events = this.store.song().tracks[selection.track]?.clips[selection.clip]?.events ?? {};
      this.picked.set([...selection.events].flatMap((event) => (events[event]?.pitches ?? []).map((p) => ({ clip: selection.clip, event, midi: toMidi(p) }))));
    }
    afterNextRender(() => {
      const host = this.scroller().nativeElement;
      const observer = new ResizeObserver(() => this.look());
      observer.observe(host);
      destroy.onDestroy(() => observer.disconnect());
    });
    const destroy = inject(DestroyRef);
    let shown: string | null = null;
    effect(() => {
      const active = this.store.active();
      this.scroller();
      untracked(() => {
        if (active === shown) return;
        if (shown !== null) this.picked.set([]);
        shown = active;
        setTimeout(() => this.centre());
      });
    });
    effect(() => {
      const playhead = this.playhead();
      if (playhead !== null && this.player.isPlaying()) untracked(() => this.follow(playhead * this.scale()));
    });
  }

  protected look(): void {
    const host = this.scroller().nativeElement;
    this.view.set({ x: host.scrollLeft, y: host.scrollTop, w: host.clientWidth, h: host.clientHeight });
  }

  /** Brings the notes of the track into view, and where the caret is. */
  private centre(): void {
    const host = this.scroller().nativeElement;
    const notes = this.notes();
    const middle = notes.length === 0 ? (this.isDrums() ? 45 : 64) : notes.reduce((sum, n) => sum + n.midi, 0) / notes.length;
    host.scrollTop = (KEYS - middle) * this.row() - (host.clientHeight - LANE) / 2;
    // From the start as long as the caret is in view there.
    const x = this.caretX();
    host.scrollLeft = x < host.clientWidth - SIDE - 40 ? 0 : x - 40;
    this.cell.set({ at: this.floor(toNumber(this.editor.caret()?.time ?? ZERO)), midi: Math.round(middle) });
    this.look();
  }

  private follow(x: number): void {
    const host = this.scroller().nativeElement;
    const room = host.clientWidth - SIDE;
    if (x < host.scrollLeft || x > host.scrollLeft + room - 40) host.scrollLeft = Math.max(0, x - 40);
  }

  private reveal(at: number, midi: number): void {
    const host = this.scroller().nativeElement;
    this.follow(at * this.scale());
    const y = (KEYS - 1 - midi) * this.row();
    if (y < host.scrollTop) host.scrollTop = y - this.row();
    else if (y + this.row() > host.scrollTop + host.clientHeight - LANE - 24) host.scrollTop = y + 3 * this.row() - host.clientHeight + LANE + 24;
  }

  private floor(time: number): Fraction {
    const [n, d] = this.step() ?? FINE;
    return fraction(Math.floor((Math.max(0, time) * d) / n + 1e-9) * n, d);
  }

  /** Where a new note begins that is put at `x`. */
  private timeAt(x: number): Fraction {
    const time = Math.min(x / this.scale(), this.end() - 1e-6);
    return this.step() === null ? nearest(Math.max(0, time), FINE) : this.floor(time);
  }

  private keyAt(y: number): number {
    return Math.min(KEYS - 1, Math.max(0, KEYS - 1 - Math.floor(y / this.row())));
  }

  private drawnLength(drag: Drag): Fraction {
    const step = this.step() ?? FINE;
    const length = nearest(drag.toX / this.scale() - toNumber(this.timeAt(drag.x)), step);
    return drag.moved && compare(length, step) > 0 ? length : drag.moved ? step : this.length();
  }

  private distance({ x, y, toX, toY }: Drag): { readonly time: number; readonly keys: number } {
    const time = (toX - x) / this.scale();
    const step = this.step();
    return { time: step === null ? time : toNumber(nearest(time, step)), keys: Math.round((y - toY) / this.row()) };
  }

  /** Makes an edit, and picks what it was about. */
  private edit(label: string, make: (song: Song, newId: NewId) => RollEdit): void {
    let notes: readonly PitchRef[] = [];
    void this.store.run(
      label,
      (song, newId) => {
        const edit = make(song, newId);
        notes = edit.notes;
        return edit.ops;
      },
      () => this.pick(notes),
    );
  }

  /** The staff has the same notes selected, whole chords of them, so that copying works from here too. */
  private pick(refs: readonly PitchRef[]): void {
    this.picked.set(refs);
    const active = this.store.active();
    const clips = new Set(refs.map((r) => r.clip));
    const [clip] = clips;
    this.editor.selection.set(active === null || clips.size !== 1 ? null : { track: active, clip, events: new Set(refs.map((r) => r.event)) });
  }

  private hear(midi: number, velocity = NEW_VELOCITY): void {
    this.player.preview(this.store.active() ?? '', midi, velocity);
  }

  private say(note: { readonly at: number | Fraction; readonly midi: number }): void {
    const song = this.store.song();
    const at = typeof note.at === 'number' ? nearest(note.at, [1, 64]) : note.at;
    const bar = Math.min(song.bars - 1, barAt(song, at));
    const beat = (toNumber(at) - toNumber(barStart(song, bar))) / toNumber(beatLength(meterAt(song, bar))) + 1;
    const place = fill(this.language.t('app.say.place'), { bar: bar + 1, beat: Math.round(beat * 100) / 100 });
    this.spoken.set(`${this.names.of(note.midi, this.isDrums(), keyAt(song, bar).fifths)}, ${place}`);
  }

  private write(at: Fraction, midi: number, length: Fraction, offset = 0): void {
    const track = this.store.active();
    if (track === null) return;
    this.length.set(length);
    this.edit('write', (song, newId) => {
      const made = addRollNote(song, track, at, length, midi, NEW_VELOCITY, newId);
      if (offset === 0) return made;
      return { ...made, ops: [...made.ops, ...playRollNotes(apply(song, made.ops), track, made.notes, offset, 0)] };
    });
    this.hear(midi);
    this.say({ at, midi });
  }

  private move(time: number, keys: number): void {
    const track = this.store.active();
    const refs = this.chosen();
    if (track === null || refs.length === 0 || (time === 0 && keys === 0)) return;
    const step = this.step();
    this.edit('move', (song, newId) => {
      const moved = moveRollNotes(song, track, refs, step === null ? ZERO : nearest(time, step), keys, newId);
      if (step !== null || time === 0) return moved;
      const notes = moved.ops.length === 0 ? refs : moved.notes;
      return { notes, ops: [...moved.ops, ...playRollNotes(apply(song, moved.ops), track, notes, time, 0)] };
    });
    if (keys !== 0) this.hear(Math.min(127, Math.max(0, refs[0].midi + keys)), refs[0].velocity);
    this.say({ at: refs[0].at + time, midi: refs[0].midi + keys });
  }

  private resize(time: number): void {
    const track = this.store.active();
    const refs = this.chosen();
    if (track === null || refs.length === 0 || time === 0) return;
    const step = this.step();
    if (step === null) this.edit('length', (song) => ({ ops: playRollNotes(song, track, refs, 0, time), notes: refs }));
    else {
      this.edit('length', (song, newId) => resizeRollNotes(song, track, refs, nearest(time, step), step, newId));
      this.length.set(nearest(Math.max(toNumber(step), refs[0].length + time), step));
    }
  }

  protected remove(): void {
    const track = this.store.active();
    const refs = this.chosen();
    if (track === null || refs.length === 0) return;
    this.edit('remove', (song) => ({ ops: removeRollNotes(song, track, refs), notes: [] }));
    this.spoken.set(fill(this.language.t('app.editor.removed'), { count: refs.length }));
  }

  /** The tracks that the chosen notes can go to: not one that only has recordings. A key means something else on drums, so those are apart. */
  protected readonly others = computed(() => {
    const [active, isDrums] = [this.store.active(), this.isDrums()];
    return [
      { value: '', label: this.language.t('app.roll.toTrack') },
      ...tracksOf(this.store.song())
        .filter((t) => t.id !== active && t.clefs.includes('percussion') === isDrums && !isSound(t))
        .map((t) => ({ value: t.id, label: t.name })),
    ];
  });

  /** Gives the chosen notes to another track. This one stays in view, to choose the next ones. */
  protected hand(to: string | null): void {
    const from = this.store.active();
    const refs = this.chosen();
    if (from === null || to === null || to === '' || refs.length === 0) return;
    const { name } = this.store.song().tracks[to];
    let count = 0;
    void this.store.run(
      'handOver',
      (song, newId) => {
        const edit = handRollNotes(song, from, to, refs, newId);
        count = edit.notes.length;
        return edit.ops;
      },
      () => {
        // What found no room is still here, and stays chosen.
        this.pick(refs);
        this.spoken.set(fill(this.language.t('app.roll.toTrackDone'), { count, name }));
      },
    );
  }

  /** Plays what is chosen as it is written. */
  protected straighten(): void {
    const track = this.store.active();
    const refs = this.chosen();
    if (track !== null) this.edit('quantise', (song) => ({ ops: playAsWritten(song, track, refs), notes: refs }));
  }

  private strike(refs: readonly PitchRef[], velocity: number): void {
    const track = this.store.active();
    const picked = this.picked();
    if (track !== null) this.edit('velocity', (song) => ({ ops: strikeRollNotes(song, track, refs, velocity), notes: picked }));
  }

  // The pointer.

  private inSheet(event: PointerEvent): { readonly x: number; readonly y: number } {
    const box = this.sheet().nativeElement.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }

  /** A finger drags a note; next to one it scrolls. `touch-action` does not work on a part of an SVG. */
  protected hold(event: TouchEvent): void {
    if (this.store.mayEdit() && (event.target as Element).closest('[data-note]') !== null) event.preventDefault();
  }

  protected down(event: PointerEvent): void {
    if (this.drag() !== null || (event.pointerType === 'mouse' && event.button !== 0)) return;
    const { x, y } = this.inSheet(event);
    const target = event.target as Element;
    const key = target.closest('[data-note]')?.getAttribute('data-note') ?? null;
    const note = key === null ? null : (this.drawn().find((n) => n.key === key && x >= n.x - 1 && x <= n.x + n.w + 12) ?? null);
    const adds = event.shiftKey || event.ctrlKey || event.metaKey;
    const wasChosen = key !== null && this.pickedKeys().has(key);
    const mayEdit = this.store.mayEdit();
    let kind: Drag['kind'] = 'tap';
    if (note !== null) {
      if (!wasChosen) this.pick(adds ? [...this.chosen(), note] : [note]);
      if (mayEdit) kind = target.closest('[data-size]') === null ? 'move' : 'size';
      if (!wasChosen) this.hear(note.midi, note.velocity);
    } else if (event.pointerType === 'mouse') kind = mayEdit && this.editor.tool() === 'write' && !adds ? 'new' : 'frame';
    // A finger on an empty place scrolls, by the browser itself, unless it is lifted at once.
    if (kind !== 'tap') this.sheet().nativeElement.setPointerCapture(event.pointerId);
    this.drag.set({ kind, pointer: event.pointerId, note, wasChosen, adds, x, y, toX: x, toY: y, moved: false });
  }

  protected dragged(event: PointerEvent): void {
    const drag = this.drag();
    if (drag === null || drag.pointer !== event.pointerId) return;
    const { x, y } = this.inSheet(event);
    this.drag.set({ ...drag, toX: x, toY: y, moved: drag.moved || Math.hypot(x - drag.x, y - drag.y) > STILL });
  }

  protected up(event: PointerEvent): void {
    const drag = this.drag();
    if (drag === null || drag.pointer !== event.pointerId) return;
    this.drag.set(null);
    const { note, moved, adds } = drag;
    if (moved && (drag.kind === 'move' || drag.kind === 'size')) {
      const { time, keys } = this.distance(drag);
      if (drag.kind === 'move') this.move(time, keys);
      else this.resize(time);
      return;
    }
    if (note !== null) {
      if (drag.wasChosen) this.pick(adds ? this.chosen().filter((n) => keyOf(n) !== keyOf(note)) : [note]);
      const step = this.step() ?? FINE;
      this.length.set(nearest(Math.max(toNumber(step), note.length), step));
      this.editor.goTo(note.written);
      this.cell.set({ at: note.written, midi: note.midi });
      this.say(note);
      return;
    }
    if (drag.kind === 'frame' && moved) return this.frame(drag);
    if (drag.kind === 'tap' && moved) return;
    const [at, midi] = [this.timeAt(drag.x), this.keyAt(drag.y)];
    this.cell.set({ at, midi });
    this.editor.goTo(at);
    if (this.store.mayEdit() && this.editor.tool() === 'write' && !adds) {
      this.write(at, midi, this.drawnLength(drag), this.step() === null ? drag.x / this.scale() - toNumber(at) : 0);
    } else if (!adds) this.pick([]);
  }

  private frame({ x, y, toX, toY, adds }: Drag): void {
    const row = this.row();
    const [left, right, top, bottom] = [Math.min(x, toX), Math.max(x, toX), Math.min(y, toY), Math.max(y, toY)];
    const inside = this.drawn().filter((n) => n.x < right && n.x + n.w > left && n.y < bottom && n.y + row > top);
    this.pick([...new Map([...(adds ? this.chosen() : []), ...inside].map((n) => [keyOf(n), n])).values()]);
    this.spoken.set(fill(this.language.t('app.editor.selected'), { count: this.picked().length }));
  }

  protected cancel(): void {
    this.drag.set(null);
    this.striking.set(null);
  }

  /** In the lane: how hard the note there is struck, and with it all that are chosen. */
  protected press(event: PointerEvent, isDown: boolean): void {
    if (!this.store.mayEdit() || (event.pointerType === 'mouse' && event.buttons === 0)) return;
    const lane = event.currentTarget as Element;
    const box = lane.getBoundingClientRect();
    const velocity = Math.min(127, Math.max(1, Math.round(((box.bottom - event.clientY) / (LANE - 6)) * 127)));
    if (!isDown) {
      const striking = this.striking();
      if (striking !== null) this.striking.set({ ...striking, velocity });
      return;
    }
    const x = event.clientX - box.left;
    const near = this.strikes()
      .filter((s) => Math.abs(s.note.x + 3 - x) < 12)
      .sort((a, b) => Math.abs(a.note.x + 3 - x) - Math.abs(b.note.x + 3 - x) || Number(b.isChosen) - Number(a.isChosen))
      .at(0);
    if (near === undefined) return;
    lane.setPointerCapture(event.pointerId);
    this.striking.set({ refs: near.isChosen ? this.chosen() : this.notes().filter((n) => n.event === near.note.event), velocity });
  }

  protected release(): void {
    const striking = this.striking();
    this.striking.set(null);
    if (striking !== null) this.strike(striking.refs, striking.velocity);
  }

  protected toBar(event: MouseEvent): void {
    const box = (event.currentTarget as Element).getBoundingClientRect();
    const at = this.timeAt(event.clientX - box.left);
    this.editor.goTo(at);
    if (this.player.isPlaying()) this.player.seek(toNumber(at));
  }

  // The keyboard. The page has keys of its own for the staff, so what is done here is not passed on.

  protected keydown(event: KeyboardEvent): void {
    const ctrl = event.ctrlKey || event.metaKey;
    const step = toNumber(this.step() ?? [1, 64]);
    const done = (): void => event.preventDefault();
    const sideways = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    const upwards = event.key === 'ArrowDown' ? -1 : event.key === 'ArrowUp' ? 1 : 0;
    if (ctrl && event.key.toLowerCase() === 'a') {
      done();
      this.pick(this.notes());
      this.spoken.set(fill(this.language.t('app.editor.selected'), { count: this.chosen().length }));
    } else if (ctrl && sideways !== 0) {
      done();
      this.next(sideways as 1 | -1);
    } else if (sideways !== 0 || upwards !== 0) {
      done();
      if (!this.hasChosen()) this.walk(sideways, ctrl ? upwards * 12 : upwards);
      else if (!this.store.mayEdit()) return;
      else if (event.altKey && upwards !== 0) this.strike(this.chosen(), this.chosen()[0].velocity + upwards * 8);
      else if (event.shiftKey && sideways !== 0) this.resize(sideways * step);
      else this.move(sideways * step, ctrl || event.shiftKey ? upwards * 12 : upwards);
    } else if (event.key === 'Enter') {
      done();
      const { at, midi } = this.cell();
      const there = this.notes().find((n) => n.midi === midi && n.at <= toNumber(at) + 1e-9 && n.at + n.length > toNumber(at) + 1e-9);
      if (there !== undefined) {
        this.pick([there]);
        this.say(there);
      } else if (this.store.mayEdit()) this.write(at, midi, this.length());
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      done();
      if (this.store.mayEdit()) this.remove();
    } else if (event.key === 'Escape') {
      done();
      const [first] = this.chosen();
      if (first !== undefined) this.cell.set({ at: this.floor(first.at), midi: first.midi });
      this.pick([]);
    }
  }

  private walk(sideways: number, upwards: number): void {
    const { at, midi } = this.cell();
    const step = this.step() ?? FINE;
    const last = this.floor(this.end() - 1e-6);
    let next = sideways === 0 ? at : add(at, sideways > 0 ? step : [-step[0], step[1]]);
    if (compare(next, ZERO) < 0) next = ZERO;
    if (compare(next, last) > 0) next = last;
    const cell = { at: next, midi: Math.min(KEYS - 1, Math.max(0, midi + upwards)) };
    this.cell.set(cell);
    this.editor.goTo(next);
    this.reveal(toNumber(next), cell.midi);
    this.say(cell);
  }

  /** The note after the one that is chosen, or before it. */
  private next(direction: 1 | -1): void {
    const notes = [...this.notes()].sort((a, b) => a.at - b.at || a.midi - b.midi);
    const chosen = this.chosen();
    const at = chosen.length === 0 ? -1 : notes.findIndex((n) => keyOf(n) === keyOf(direction === 1 ? chosen[chosen.length - 1] : chosen[0]));
    const from = toNumber(this.cell().at);
    const to = at >= 0 ? notes[at + direction] : direction === 1 ? notes.find((n) => n.at >= from) : notes.findLast((n) => n.at < from);
    if (to === undefined) return;
    this.pick([to]);
    this.hear(to.midi, to.velocity);
    this.reveal(to.at, to.midi);
    this.say(to);
  }

  protected key(midi: number): void {
    this.hear(midi);
  }

  protected on(active: boolean): Color {
    return active ? Color.primary : Color.secondary;
  }
}
