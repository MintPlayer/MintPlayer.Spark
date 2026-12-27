import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import type { Fraction, Fragment, Meter, NewTrack, NoteEvent, Op, Pitch, Selection, Song, Sung, Track, TrackProps } from '@mintplayer/music-model';
import {
  add, addTrack, apply, barAt, barStart, changeTrack, clipToWrite, compare, contentEnd, copyNotes, deleteBars, earliest, fromMidi, insertBars, keyAt, makeUnique,
  moveSemitones, moveSteps, pasteNotes, placedAt, placedIn, removeNotes, removeTrack, setKey, setLength, setMeter, setSlur, setTempo, subtract, sungNotes, toMidi,
  toNumber, tracksOf, ZERO,
} from '@mintplayer/music-model';
import type { BankInstrument } from '@mintplayer/music-bank';
import { findInstrument } from '@mintplayer/music-bank';
import type { Ghost, Hit } from '@mintplayer/music-notation';
import { toSounding, toWritten } from '@mintplayer/music-notation';
import { SongStore } from '../song/song-store';
import type { Caret, Pen } from './note-entry';
import { altered, eventAt, gridOf, NEW_PEN, penLength, pitchOfLetter, startOf, stepCaret, write } from './note-entry';
import { PlayerService } from './player.service';

// What the user does in the editor (docs/mintbeats_PRD.md D13-D16, D18): the pen, the caret, what is selected, and the commands on them. The toolbar,
// the staff, the piano and the keyboard all come here, so that they do the same.

export type Tool = 'write' | 'select';

/** The ways to look at the same notes (docs/mintbeats_PRD.md §8.2). */
export type View = 'staff' | 'roll' | 'steps' | 'arrange';

/** What happened, for a screen reader: said by the page in the user's language. */
export type Said = { readonly key: string; readonly count?: number } | { readonly place: Caret; readonly voice: number };

const NOTHING: ReadonlySet<string> = new Set();

@Injectable()
export class EditorService {
  private readonly store = inject(SongStore);
  private readonly player = inject(PlayerService);

  readonly view = signal<View>('staff');
  readonly tool = signal<Tool>('write');
  readonly pen = signal<Pen>(NEW_PEN);
  readonly caret = signal<Caret | null>(null);
  readonly selection = signal<Selection | null>(null);
  readonly selected = computed<ReadonlySet<string>>(() => this.selection()?.events ?? NOTHING);
  readonly ghost = signal<Ghost | null>(null);
  readonly said = signal<Said | null>(null);
  /** The last thing that was copied here; the system's clipboard may not let a page read it. */
  readonly copied = signal<Fragment | null>(null);
  /** The verse whose words are written. */
  readonly verse = signal(1);
  readonly song = this.store.song;
  readonly mayWrite = computed(() => this.store.mayEdit() && this.store.active() !== null);

  /** The clip under the caret when it is played in more places: what changes in it changes there too. */
  readonly linked = computed(() => {
    const caret = this.caret();
    const track = caret === null ? undefined : (this.song().tracks[caret.track] as Track | undefined);
    const placed = caret === null || track === undefined ? null : placedAt(this.song(), track, caret.time);
    return placed === null || placed.uses < 2 ? null : { track: placed.track.id, placement: placed.placement.id, uses: placed.uses };
  });

  /** The pitch that the next letter comes near to. */
  private last: Pitch | null = null;

  constructor() {
    // Undo, and other people, take notes away and tracks too.
    effect(() => {
      const song = this.song();
      const active = this.store.active();
      untracked(() => this.tidy(song, active));
    });
  }

  private tidy(song: Song, active: string | null): void {
    const selection = this.selection();
    if (selection !== null) {
      const events = song.tracks[selection.track]?.clips[selection.clip]?.events ?? {};
      const left = new Set([...selection.events].filter((id) => Object.hasOwn(events, id)));
      if (selection.track !== active || left.size === 0) this.selection.set(null);
      else if (left.size < selection.events.size) this.selection.set({ ...selection, events: left });
    }
    const caret = this.caret();
    if (active === null) this.caret.set(null);
    else if (caret === null || caret.track !== active) this.caret.set({ track: active, staff: 0, time: caret?.time ?? ZERO });
    else if (caret.staff >= song.tracks[active].clefs.length) this.caret.set({ ...caret, staff: 0 });
    const end = barStart(song, song.bars);
    const now = this.caret();
    if (now !== null && compare(now.time, end) > 0) this.caret.set({ ...now, time: end });
  }

  private get track(): Track | null {
    const active = this.store.active();
    return active === null ? null : (this.song().tracks[active] ?? null);
  }

  makeUnique(): void {
    const linked = this.linked();
    if (linked !== null) void this.store.run('makeUnique', (song, newId) => makeUnique(song, linked, newId));
  }

  /** Puts the caret at a time of the track the user works in. */
  goTo(time: Fraction): void {
    const caret = this.caret();
    if (caret !== null) this.caret.set({ ...caret, time });
  }

  setPen(change: Partial<Pen>): void {
    this.pen.update((pen) => ({ ...pen, ...change }));
  }

  setTool(tool: Tool): void {
    this.tool.set(tool);
    this.ghost.set(null);
    if (tool === 'write') this.selection.set(null);
  }

  /** A length from the toolbar: for the notes that are selected, and for the next ones. */
  chooseLength(value: number): void {
    this.setPen({ value, dots: 0 });
    this.lengthOfSelection();
  }

  chooseDots(dots: Pen['dots']): void {
    this.setPen({ dots });
    this.lengthOfSelection();
  }

  private lengthOfSelection(): void {
    const selection = this.selection();
    if (selection !== null) void this.store.run('length', (song) => setLength(song, selection, penLength(this.pen())));
  }

  chooseAlter(alter: number): void {
    const selection = this.selection();
    if (selection === null) {
      this.setPen({ alter: this.pen().alter === alter ? null : alter });
      return;
    }
    void this.store.run('alter', (song) => respell(song, selection, alter, this.caret()?.time ?? null));
  }

  /** The grid and the voice that a press falls on. */
  readonly gridNow = (): { readonly grid: Fraction; readonly voice: number } => {
    const caret = this.caret();
    const song = this.song();
    const pen = this.pen();
    return { grid: gridOf(pen, song, caret === null ? 0 : Math.min(song.bars - 1, barAt(song, caret.time))), voice: pen.voice };
  };

  /** Shows where a note would come; null shows none. */
  aim(hit: Hit | null): void {
    if (hit === null || this.tool() !== 'write' || hit.track !== this.store.active()) {
      this.ghost.set(null);
      return;
    }
    const pen = this.pen();
    const pitch = altered(this.song(), hit.track, hit.bar, hit.written, hit.pitch, pen.alter);
    this.ghost.set({ track: hit.track, staff: hit.staff, bar: hit.bar, barTime: hit.barTime, pitch, value: pen.value });
  }

  /** Writes the note that was pointed at. */
  put(hit: Hit): void {
    this.ghost.set(null);
    const pitch = altered(this.song(), hit.track, hit.bar, hit.written, hit.pitch, this.pen().alter);
    this.caret.set({ track: hit.track, staff: hit.staff, time: hit.time });
    this.writeAtCaret(() => [pitch]);
  }

  /** A letter: 0 is C, 6 is B. `chord` adds it to the note before the caret. */
  letter(step: number, chord = false): void {
    this.writeAtCaret((song, caret) => [pitchOfLetter(song, caret, step, this.pen().alter, this.last)], chord);
  }

  /** A key of the piano or of a MIDI keyboard. */
  key(midi: number, chord = false): void {
    this.writeAtCaret((song, caret) => {
      const fifths = keyAt(song, Math.min(song.bars - 1, barAt(song, caret.time))).fifths;
      return [fromMidi(midi, fifths)];
    }, chord);
  }

  rest(): void {
    this.writeAtCaret(() => []);
  }

  private writeAtCaret(pitches: (song: Song, caret: Caret) => readonly Pitch[], chord = false): void {
    if (!this.mayWrite()) return;
    const pen = this.pen();
    let next: Caret | null = null;
    let made: readonly Pitch[] = [];
    void this.store.run(
      pen.chord || chord ? 'chord' : 'write',
      (song, newId) => {
        const caret = this.caret();
        if (caret === null) return [];
        // To the note that was just written, which is before the caret.
        const before = chord ? eventBefore(song, caret, pen.voice) : null;
        const at = before === null ? caret : { ...caret, time: before };
        made = pitches(song, at);
        const written = write(song, at, before === null ? pen : { ...pen, chord: true, triplet: false }, made, newId);
        if (written === null) return [];
        next = before === null ? { ...caret, time: written.next } : caret;
        return written.ops;
      },
      () => {
        if (next !== null) this.caret.set(next);
        this.selection.set(null);
        // An accidental is for one note.
        if (pen.alter !== null) this.setPen({ alter: null });
        const [pitch] = made;
        if (pitch === undefined) return;
        this.last = pitch;
        this.player.preview(this.store.active() ?? '', toMidi(pitch));
      },
    );
  }

  /** Selects what was pointed at. */
  pick(hit: Hit, adds: boolean): void {
    if (hit.track !== this.store.active()) this.store.activate(hit.track);
    this.caret.set({ track: hit.track, staff: hit.staff, time: hit.time });
    const item = hit.item;
    const event = item !== null && item.kind === 'head' ? item.event : null;
    if (event === null) {
      if (!adds) this.selection.set(null);
      this.said.set({ place: { track: hit.track, staff: hit.staff, time: hit.time }, voice: hit.voice });
      return;
    }
    this.selectEvents(hit.track, [event], adds);
  }

  selectEvents(track: string, events: readonly string[], adds: boolean): void {
    const clip = Object.values(this.song().tracks[track]?.clips ?? {}).find((c) => events.some((id) => Object.hasOwn(c.events, id)));
    if (clip === undefined) {
      if (!adds) this.selection.set(null);
      return;
    }
    const inClip = events.filter((id) => Object.hasOwn(clip.events, id));
    const old = this.selection();
    const kept = adds && old !== null && old.track === track && old.clip === clip.id ? old.events : NOTHING;
    // Pointing at a selected note once more, with the same key held, takes it out.
    const next = inClip.length === 1 && kept.has(inClip[0]) ? new Set([...kept].filter((id) => id !== inClip[0])) : new Set([...kept, ...inClip]);
    this.selection.set(next.size === 0 ? null : { track, clip: clip.id, events: next });
    if (inClip.length === 1) this.hear(clip.events[inClip[0]]);
    this.said.set(next.size === 1 && inClip.length === 1 ? this.placeOf(track, clip.id, inClip[0]) : { key: 'app.editor.selected', count: next.size });
  }

  private placeOf(track: string, clip: string, id: string): Said {
    const song = this.song();
    const event = song.tracks[track].clips[clip].events[id];
    const start = startOf(song, song.tracks[track], clip, this.caret()?.time ?? null);
    return { place: { track, staff: event.staff, time: add(start, event.at) }, voice: event.voice };
  }

  private hear(event: NoteEvent): void {
    for (const pitch of event.pitches) this.player.preview(this.store.active() ?? '', toMidi(pitch), event.velocity);
  }

  selectAll(): void {
    const track = this.track;
    if (track === null) return;
    // The clip that the caret is in; elsewhere the first one.
    const caret = this.caret();
    const clip = (caret === null ? null : placedAt(this.song(), track, caret.time) ?? null)?.clip ?? placedIn(this.song(), track).at(0)?.clip;
    if (clip !== undefined) this.selectEvents(track.id, Object.keys(clip.events), false);
  }

  /** Selects a note with its place, to write the words under it. */
  goToNote(track: string, { at, clip, event }: Sung): void {
    this.caret.set({ track, staff: Math.min(event.staff, this.song().tracks[track].clefs.length - 1), time: at });
    this.selection.set({ track, clip, events: new Set([event.id]) });
    this.hear(event);
  }

  /** The note where writing words begins: at the caret or after it, and else the last one before it. */
  toSungNote(): void {
    this.setTool('select');
    const caret = this.caret();
    if (caret === null) return;
    const notes = [this.pen().voice, 0, 1].map((voice) => sungNotes(this.song(), caret.track, caret.staff, voice)).find((list) => list.length > 0) ?? [];
    const next = notes.find((n) => compare(n.at, caret.time) >= 0) ?? notes.at(-1);
    if (next !== undefined) this.goToNote(caret.track, next);
  }

  /** Left and right: to the next place, and with `extend` along with the notes on the way. */
  walk(direction: 1 | -1, extend = false): void {
    const caret = this.caret();
    if (caret === null) return;
    const { voice } = this.pen();
    const time = stepCaret(this.song(), caret, voice, direction);
    const next = { ...caret, time };
    this.caret.set(next);
    const there = eventAt(this.song(), next, voice);
    if (there !== null) {
      const has = this.selected().has(there.event);
      if (!extend || !has) this.selectEvents(caret.track, [there.event], extend);
      return;
    }
    if (!extend) this.selection.set(null);
    this.said.set({ place: next, voice });
  }

  toStart(): void {
    const caret = this.caret();
    if (caret !== null) this.caret.set({ ...caret, time: ZERO });
  }

  /** A bar further or back. */
  walkBar(direction: 1 | -1): void {
    const caret = this.caret();
    const song = this.song();
    if (caret === null) return;
    const bar = Math.min(song.bars - 1, barAt(song, caret.time));
    const isAtStart = compare(barStart(song, bar), caret.time) === 0;
    const to = direction === 1 ? bar + 1 : isAtStart ? bar - 1 : bar;
    const next = { ...caret, time: barStart(song, Math.max(0, Math.min(song.bars - 1, to))) };
    this.caret.set(next);
    this.selection.set(null);
    this.said.set({ place: next, voice: this.pen().voice });
  }

  /** To the staff above or below, also of another track. */
  walkStaff(direction: 1 | -1): void {
    const caret = this.caret();
    const song = this.song();
    const staves = tracksOf(song).flatMap((track) => track.clefs.map((_, staff) => ({ track: track.id, staff })));
    const at = staves.findIndex((s) => s.track === caret?.track && s.staff === caret.staff);
    const to = staves[at + direction];
    if (caret === null || to === undefined) return;
    this.selection.set(null);
    const next = { ...to, time: caret.time };
    this.caret.set(next);
    this.store.activate(to.track);
    this.said.set({ place: next, voice: this.pen().voice });
  }

  /** Up and down: steps of the key, or semitones. */
  raise(amount: number, by: 'step' | 'semitone'): void {
    const selection = this.selection() ?? this.beforeCaret();
    if (selection === null) return;
    const move = by === 'step' ? moveSteps : moveSemitones;
    void this.store.run('move', (song) => move(song, selection, amount), () => {
      const { events } = this.song().tracks[selection.track].clips[selection.clip];
      const [id] = selection.events;
      if (selection.events.size !== 1 || !Object.hasOwn(events, id)) return;
      this.last = events[id].pitches[0];
      this.hear(events[id]);
      this.said.set(this.placeOf(selection.track, selection.clip, id));
    });
  }

  /** The note that was just written, so that it can be corrected without selecting it. */
  private beforeCaret(): Selection | null {
    const caret = this.caret();
    if (caret === null) return null;
    const time = eventBefore(this.song(), caret, this.pen().voice);
    if (time === null) return null;
    const found = eventAt(this.song(), { ...caret, time }, this.pen().voice);
    return found === null ? null : { track: caret.track, clip: found.clip, events: new Set([found.event]) };
  }

  /** Delete takes what is selected; without a selection, `back` takes the note before the caret. */
  remove(back = false): void {
    const selection = this.selection() ?? (back ? this.beforeCaret() : null);
    if (selection === null) return;
    const count = selection.events.size;
    const caret = this.caret();
    // Going back, the caret goes to where the note began.
    const from = back && this.selection() === null && caret !== null ? eventBefore(this.song(), caret, this.pen().voice) : null;
    void this.store.run('remove', (song) => removeNotes(song, selection), () => {
      if (from !== null && caret !== null) this.caret.set({ ...caret, time: from });
      this.selection.set(null);
      this.said.set({ key: 'app.editor.removed', count });
    });
  }

  slur(): void {
    const selection = this.selection();
    if (selection !== null) void this.store.run('slur', (song, newId) => setSlur(song, selection, newId));
  }

  /** What is selected, on its own; null when nothing is. */
  copy(): Fragment | null {
    const selection = this.selection();
    const fragment = selection === null ? null : copyNotes(this.song(), selection);
    if (fragment === null) return null;
    this.copied.set(fragment);
    this.said.set({ key: 'app.editor.copied', count: fragment.events.length });
    return fragment;
  }

  cut(): Fragment | null {
    const fragment = this.copy();
    if (fragment !== null) this.remove();
    return fragment;
  }

  paste(fragment: Fragment | null = this.copied()): void {
    if (fragment === null) return;
    let next: Caret | null = null;
    void this.store.run(
      'paste',
      (song, newId) => {
        const caret = this.caret();
        const place = caret === null ? null : clipToWrite(song, caret.track, caret.time, newId);
        if (caret === null || place === null) return [];
        next = { ...caret, time: add(caret.time, fragment.length) };
        return [...place.ops, ...pasteNotes(apply(song, place.ops), caret.track, place.clip, subtract(caret.time, place.start), fragment, newId)];
      },
      () => {
        if (next !== null) this.caret.set(next);
        this.selection.set(null);
        this.said.set({ key: 'app.editor.pasted', count: fragment.events.length });
      },
    );
  }

  undo(): void {
    void this.store.undo();
  }

  redo(): void {
    void this.store.redo();
  }

  /** The bar that the caret is in. */
  readonly bar = computed(() => {
    const caret = this.caret();
    const song = this.song();
    return caret === null ? 0 : Math.min(song.bars - 1, barAt(song, caret.time));
  });

  insertBars(count: number, bar = this.bar()): void {
    void this.store.run('insertBars', (song, newId) => insertBars(song, Math.min(bar, song.bars), count, newId));
  }

  deleteBars(count: number, bar = this.bar()): void {
    void this.store.run('deleteBars', (song, newId) => deleteBars(song, bar, count, newId));
  }

  setTempo(bpm: number, bar: number): void {
    void this.store.run('tempo', (song) => setTempo(song, barStart(song, bar), bpm));
  }

  setMeter(meter: Meter): void {
    void this.store.run('meter', (song) => setMeter(song, meter));
  }

  setKey(bar: number, fifths: number, mode: 'major' | 'minor'): void {
    void this.store.run('key', (song) => setKey(song, { bar, fifths, mode }));
  }

  /** Repeats these bars; one that is there from the same bar is changed, and `times` 1 takes it away. */
  setRepeat(from: number, to: number, times: number): void {
    void this.store.run('repeat', (song) => {
      const others = song.repeats.filter((r) => r.to <= from || r.from >= to);
      const repeats = times < 2 ? others : [...others, { from, to, times, endings: [] }].sort((a, b) => a.from - b.from);
      return [{ type: 'song', before: { repeats: song.repeats }, after: { repeats } }];
    });
  }

  addTrack(instrument: BankInstrument, name: string): Promise<boolean> {
    let made: string | null = null;
    return this.store.run(
      'addTrack',
      (song, newId) => {
        const ops = addTrack(song, newTrack(instrument, name), newId);
        made = ops[0].type === 'track' ? ops[0].track : null;
        return ops;
      },
      () => {
        if (made !== null) this.store.activate(made);
      },
    );
  }

  /** The track that a new song begins with. Another tab may have made it already. */
  addFirstTrack(instrument: BankInstrument, name: string): void {
    void this.store.run('addTrack', (song, newId) => (tracksOf(song).length > 0 ? [] : addTrack(song, newTrack(instrument, name), newId)));
  }

  removeTrack(track: string): void {
    void this.store.run('removeTrack', (song) => removeTrack(song, track));
  }

  changeTrack(track: string, change: Partial<Omit<TrackProps, 'id'>>): void {
    void this.store.run('changeTrack', (song) => changeTrack(song, track, change));
  }

  /** Another instrument: its clefs come along when the track has no notes on a staff it would lose. */
  setInstrument(track: string, id: string, name: string, oldName: string): void {
    const instrument = findInstrument(id);
    if (instrument === undefined) return;
    void this.store.run('changeTrack', (song) => {
      const owner = song.tracks[track];
      if (owner === undefined) return [];
      const staves = Math.max(1, ...Object.values(owner.clips).flatMap((c) => Object.values(c.events).map((e) => e.staff + 1)));
      const fits = instrument.clefs.length >= staves;
      return changeTrack(song, track, {
        instrument: id,
        // The sound of its own was made out of the one before.
        synth: null,
        transpose: instrument.transpose,
        ...(fits ? { clefs: instrument.clefs } : {}),
        // A name that the user gave stays.
        ...(owner.name === oldName ? { name } : {}),
      });
    });
  }

  /** The bars of what is selected, or else the one that the caret is in; and where they are, in whole notes. */
  stretch(): { readonly firstBar: number; readonly endBar: number; readonly from: number; readonly to: number } {
    const song = this.song();
    const selection = this.selection();
    let [firstBar, endBar] = [this.bar(), this.bar() + 1];
    if (selection !== null) {
      const track = song.tracks[selection.track];
      const start = startOf(song, track, selection.clip, this.caret()?.time ?? null);
      const bars = [...selection.events].map((id) => Math.min(song.bars - 1, barAt(song, add(start, track.clips[selection.clip].events[id].at))));
      [firstBar, endBar] = [Math.min(...bars), Math.max(...bars) + 1];
    }
    return { firstBar, endBar, from: toNumber(barStart(song, firstBar)), to: toNumber(barStart(song, endBar)) };
  }

  /** Plays from the caret, or from the start when nothing comes after it. */
  playFromCaret(countIn = false): void {
    const caret = this.caret();
    const from = caret === null ? 0 : toNumber(caret.time);
    // After writing, the caret stands behind the last note.
    void this.player.play({ from: from >= contentEnd(this.song()) ? 0 : from, countIn });
  }
}

export const newTrack = (instrument: BankInstrument, name: string): NewTrack => ({
  name,
  instrument: instrument.id,
  clefs: instrument.clefs,
  transpose: instrument.transpose,
  volume: 0.8,
  pan: 0,
  mute: false,
  solo: false,
});

/** Where the note begins that ends at the caret or sounds into it. */
function eventBefore(song: Song, caret: Caret, voice: number): Fraction | null {
  // The caret may stand behind the end of the clip that the note is in.
  const placed = placedIn(song, song.tracks[caret.track]).findLast((p) => compare(p.start, caret.time) < 0);
  if (placed === undefined) return null;
  const here = subtract(caret.time, placed.start);
  const limit = placed.clip.length === null ? here : earliest(here, placed.clip.length);
  const before = Object.values(placed.clip.events)
    .filter((e) => e.staff === caret.staff && e.voice === voice && compare(e.at, limit) < 0)
    .sort((a, b) => compare(a.at, b.at))
    .at(-1);
  return before === undefined ? null : add(placed.start, before.at);
}

/** Gives the notes this accidental, at the same place on the staff. */
function respell(song: Song, selection: Selection, alter: number, near: Fraction | null): readonly Op[] {
  const track = song.tracks[selection.track] as Track | undefined;
  const clip = track?.clips[selection.clip];
  if (track === undefined || clip === undefined || track.clefs.includes('percussion')) return [];
  const start = startOf(song, track, clip.id, near);
  return [...selection.events].flatMap((id): readonly Op[] => {
    const before = clip.events[id];
    if (before === undefined) return [];
    // What is on the page gets the accidental, which for a transposing instrument is not what sounds.
    const { fifths } = keyAt(song, Math.min(song.bars - 1, barAt(song, add(start, before.at))));
    const pitches = before.pitches.map((p) => toSounding({ ...toWritten(p, track.transpose, fifths), alter }, track.transpose, fifths));
    return [{ type: 'record', kind: 'event', track: track.id, clip: clip.id, id, before, after: { ...before, pitches } }];
  });
}
