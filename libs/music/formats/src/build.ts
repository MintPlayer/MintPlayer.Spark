import type { BendPoint, Clip, NewId, NoteEvent, Pitch, Slur, Song, Syllable, Technique, TempoMark, Track, Tuplet } from '@mintplayer/music-model';
import { MAX_BEND_POINTS, MAX_VERSES, NO_AUTOMATION, NO_EFFECTS, SONG_MIX, toDiatonic, toMidi, withPart, withTab, ZERO } from '@mintplayer/music-model';
import type { Draft, DraftNote, DraftStaff, DraftTrack, DraftTuplet } from './draft';
import { within } from './errors';
import { LIMITS } from './limits';
import type { Tally } from './report';
import { fromTicks, WHOLE } from './ticks';
import { wordText } from './words';

// Makes a Song of a draft: ties joined, chords gathered, two voices per staff, tuplets for times that need one.

interface Chord {
  readonly at: number;
  length: number;
  /** The voice in the file. */
  readonly source: number;
  voice: number;
  velocity: number;
  readonly pitches: Pitch[];
  readonly slurStarts: string[];
  readonly slurStops: string[];
  readonly lyrics: Syllable[];
  readonly played: PlayedPitch[];
}

interface PlayedPitch extends NonNullable<DraftNote['played']> {
  readonly pitch: Pitch;
}

/** A chord is played from the middle of its starts for as long as its last key, and each other key for its own part of that. */
function playedOf({ played, pitches }: Chord): Pick<NoteEvent, 'played' | 'pitches'> {
  if (played.length === 0) return { pitches };
  const offset = played.reduce((sum, p) => sum + p.offset, 0) / played.length;
  const length = Math.max(...played.map((p) => p.length));
  const lastOf = (pitch: Pitch): number => Math.max(...played.filter((p) => pitchName(p.pitch) === pitchName(pitch)).map((p) => p.length));
  return { played: { offset: offset / WHOLE, length: length / WHOLE }, pitches: pitches.map((p) => withPart(p, lastOf(p) / length)) };
}

/** Adds words to a chord: the first ones that come for a verse count. */
function addWords(chord: Chord, lyrics: readonly Syllable[], tally: Tally): void {
  for (const syllable of lyrics) {
    const text = wordText(syllable.text);
    if (text === '' || chord.lyrics.some((s) => s.verse === syllable.verse && s.text === text)) continue;
    if (syllable.verse > MAX_VERSES || chord.lyrics.some((s) => s.verse === syllable.verse)) tally.left('lyrics');
    else chord.lyrics.push({ ...syllable, text });
  }
}

const pitchName = (pitch: Pitch): string => `${pitch.step}/${pitch.alter}/${pitch.octave}`;

/** The techniques of two pieces of one note, which are `a` and `b` long: it starts as the first and ends as the second. */
function joinTechniques(first: Technique | undefined, second: Technique | undefined, a: number, b: number): Technique | null {
  if (first === undefined && second === undefined) return null;
  const share = a / (a + b);
  let bend: readonly BendPoint[] | undefined;
  if (first?.bend !== undefined || second?.bend !== undefined) {
    const before = (first?.bend ?? [{ at: 0, semitones: 0 }]).map((p) => ({ at: p.at * share, semitones: p.semitones }));
    const held = before[before.length - 1].semitones;
    const after = (second?.bend ?? []).map((p) => ({ at: share + p.at * (1 - share), semitones: p.semitones }));
    bend = [...before, ...(after.length > 0 && before[before.length - 1].at < share ? [{ at: share, semitones: held }] : []), ...after].slice(0, MAX_BEND_POINTS);
  }
  const vibrato = first?.vibrato ?? second?.vibrato;
  const mute = first?.mute ?? second?.mute;
  return {
    ...(second?.link !== undefined && { link: second.link }),
    ...(second?.slideOut !== undefined && { slideOut: second.slideOut }),
    ...(first?.slideIn !== undefined && { slideIn: first.slideIn }),
    ...(bend !== undefined && { bend }),
    ...(vibrato !== undefined && { vibrato }),
    ...(mute !== undefined && { mute }),
  };
}

/** A note that is tied to the next one of its pitch is stored once, at its full length. */
function joinTies(notes: readonly DraftNote[], tally: Tally): readonly DraftNote[] {
  const joined: DraftNote[] = [];
  /** Tied notes that wait, by pitch and by where they end. */
  const open = new Map<string, DraftNote[]>();
  const waitingFor = (note: DraftNote) => open.get(`${pitchName(note.pitch)}@${note.at}`) ?? [];
  const take = (note: DraftNote, from: DraftNote | undefined) => {
    let whole = from;
    if (whole === undefined) {
      whole = { ...note, slurStarts: [...note.slurStarts], slurStops: [...note.slurStops] };
      joined.push(whole);
    } else {
      const technique = joinTechniques(whole.pitch.technique, note.pitch.technique, whole.length, note.length);
      if (technique !== null) whole.pitch = withTab(whole.pitch, { technique });
      whole.length += note.length;
      whole.tie = note.tie;
      // Words that stand under a later piece of a tied note are sung on the note.
      if (whole.lyrics === undefined) whole.lyrics = note.lyrics;
      else tally.left('lyrics', note.lyrics?.length ?? 0);
      whole.slurStarts.push(...note.slurStarts);
      whole.slurStops.push(...note.slurStops);
    }
    if (whole.tie) {
      const next = `${pitchName(whole.pitch)}@${whole.at + whole.length}`;
      const list = open.get(next);
      if (list === undefined) open.set(next, [whole]);
      else list.push(whole);
    }
  };

  const sorted = [...notes].sort((a, b) => a.at - b.at);
  for (let first = 0, past = 0; first < sorted.length; first = past) {
    while (past < sorted.length && sorted[past].at === sorted[first].at) past++;
    // First the notes that go on in their own voice; a tie that goes to another voice gets what is left.
    const others: DraftNote[] = [];
    for (const note of sorted.slice(first, past)) {
      const waiting = waitingFor(note);
      const own = waiting.findIndex((n) => n.voice === note.voice);
      if (own >= 0) take(note, waiting.splice(own, 1)[0]);
      else others.push(note);
    }
    for (const note of others) take(note, waitingFor(note).shift());
  }
  return joined;
}

/** Notes of one voice that start and end together are a chord. */
function chordsOf(notes: readonly DraftNote[], tally: Tally): readonly Chord[] {
  const chords = new Map<string, Chord>();
  for (const note of notes) {
    const name = `${note.voice}:${note.at}:${note.length}`;
    let chord = chords.get(name);
    if (chord === undefined) {
      chord = { at: note.at, length: note.length, source: note.voice, voice: 0, velocity: note.velocity, pitches: [], slurStarts: [], slurStops: [], lyrics: [], played: [] };
      chords.set(name, chord);
    }
    if (!chord.pitches.some((p) => pitchName(p) === pitchName(note.pitch))) chord.pitches.push(note.pitch);
    chord.velocity = Math.max(chord.velocity, note.velocity);
    chord.slurStarts.push(...note.slurStarts);
    chord.slurStops.push(...note.slurStops);
    addWords(chord, note.lyrics ?? [], tally);
    if (note.played !== undefined) chord.played.push({ ...note.played, pitch: note.pitch });
  }
  const top = (chord: Chord) => Math.max(...chord.pitches.map(toMidi));
  return [...chords.values()].sort((a, b) => a.at - b.at || a.source - b.source || top(b) - top(a));
}

/** What was played keeps how long it sounds, whatever it is written as: so it can join the chord that begins with it and is most like it. */
function joinPlayed(chord: Chord, there: readonly (Chord | undefined)[]): boolean {
  if (chord.played.length === 0) return false;
  const [nearest] = there
    .filter((c): c is Chord => c !== undefined && c.at === chord.at && c.played.length > 0)
    .sort((a, b) => Math.abs(a.length - chord.length) - Math.abs(b.length - chord.length));
  if (nearest === undefined) return false;
  const added = chord.pitches.filter((p) => !nearest.pitches.some((q) => pitchName(p) === pitchName(q)));
  if (nearest.pitches.length + added.length > LIMITS.pitches) return false;
  nearest.pitches.push(...added);
  nearest.velocity = Math.max(nearest.velocity, chord.velocity);
  nearest.played.push(...chord.played);
  return true;
}

/** Puts chords into the two voices a staff has. What needs a third one is merged, shortens what came before, or is left out. */
function intoVoices(chords: readonly Chord[], tally: Tally): readonly Chord[] {
  const voices: Chord[][] = [[], []];
  const endOf = (voice: number) => {
    const last = voices[voice].at(-1);
    return last === undefined ? 0 : last.at + last.length;
  };
  for (const chord of chords) {
    const order = chord.source === 0 ? [0, 1] : [1, 0];
    const free = order.find((v) => endOf(v) <= chord.at);
    if (free !== undefined) {
      chord.voice = free;
      voices[free].push(chord);
      if (chord.source > 1) tally.changed('voicesMerged');
      continue;
    }
    const same = order.map((v) => voices[v].at(-1)).find((c) => c !== undefined && c.at === chord.at && c.length === chord.length);
    if (same !== undefined) {
      same.pitches.push(...chord.pitches.filter((p) => !same.pitches.some((q) => pitchName(p) === pitchName(q))));
      same.slurStarts.push(...chord.slurStarts);
      same.slurStops.push(...chord.slurStops);
      addWords(same, chord.lyrics, tally);
      same.played.push(...chord.played);
      tally.changed('voicesMerged');
      continue;
    }
    const earlier = order.find((v) => (voices[v].at(-1)?.at ?? chord.at) < chord.at);
    if (earlier === undefined) {
      if (joinPlayed(chord, voices.map((v) => v.at(-1)))) {
        tally.changed('voicesMerged');
        continue;
      }
      tally.left('thirdVoiceNotes', chord.pitches.length);
      tally.left('lyrics', chord.lyrics.length);
      continue;
    }
    const last = voices[earlier][voices[earlier].length - 1];
    last.length = chord.at - last.at;
    chord.voice = earlier;
    voices[earlier].push(chord);
    tally.changed('shortened');
  }
  return [...voices[0], ...voices[1]];
}

/** What keeps a time from being made of halves alone: a twelfth has 3 left over and 4 halves. */
function oddPart(ticks: number): { readonly odd: number; readonly halves: number } {
  let [a, b] = [ticks, WHOLE];
  while (b !== 0) [a, b] = [b, a % b];
  let odd = WHOLE / Math.abs(a);
  let halves = 1;
  while (odd % 2 === 0) {
    odd /= 2;
    halves *= 2;
  }
  return { odd, halves };
}

/** Tuplets for the notes that start or end where no plain note can, and have none from the file. */
function inferTuplets(chords: readonly Chord[], given: readonly DraftTuplet[], voice: number): readonly DraftTuplet[] {
  const edges = [...new Set(chords.flatMap((c) => [c.at, c.at + c.length]))].sort((a, b) => a - b);
  const tuplets = given.filter((t) => t.voice === voice);
  for (const edge of edges) {
    const { odd, halves } = oddPart(edge);
    // No tuplet of a song has more than 64 parts.
    if (odd === 1 || odd > 64 || tuplets.some((t) => edge >= t.at && edge <= t.at + t.length)) continue;
    // The longest aligned stretch in which every start and end is one of its equal parts.
    for (let length = WHOLE / halves; length >= WHOLE / 32; length /= 2) {
      const at = Math.floor(edge / length) * length;
      const fits = edges.every((e) => e <= at || e >= at + length || ((e - at) * odd) % length === 0);
      if (!fits || tuplets.some((t) => t.at < at + length && at < t.at + t.length)) continue;
      let normal = 1;
      while (normal * 2 < odd) normal *= 2;
      tuplets.push({ voice, at, length, actual: odd, normal });
      break;
    }
  }
  return tuplets;
}

interface StaffRecords {
  readonly events: readonly NoteEvent[];
  readonly tuplets: readonly Tuplet[];
  readonly slurs: readonly Slur[];
}

export function buildStaff(staff: DraftStaff, index: number, newId: NewId, tally: Tally): StaffRecords {
  const chords = intoVoices(chordsOf(joinTies(staff.notes, tally), tally), tally);

  // A tuplet of the file goes to the voice that its notes went to.
  const given = new Map<string, DraftTuplet>();
  for (const tuplet of staff.tuplets) {
    const inside = chords.find((c) => c.source === tuplet.voice && c.at >= tuplet.at && c.at < tuplet.at + tuplet.length);
    const voice = inside?.voice ?? Math.min(tuplet.voice, 1);
    given.set(`${voice}:${tuplet.at}`, { ...tuplet, voice });
  }
  const tuplets = [0, 1].flatMap((voice) =>
    inferTuplets(
      chords.filter((c) => c.voice === voice),
      [...given.values()],
      voice,
    ),
  );

  const starts = new Map<string, string>();
  const stops = new Map<string, string>();
  const events = chords.map((chord): NoteEvent => {
    const id = newId();
    for (const slur of chord.slurStarts) starts.set(slur, id);
    for (const slur of chord.slurStops) stops.set(slur, id);
    const { pitches, ...played } = playedOf(chord);
    return {
      id,
      staff: index,
      voice: chord.voice,
      at: fromTicks(chord.at),
      length: fromTicks(chord.length),
      pitches: [...pitches].sort((a, b) => toDiatonic(a) - toDiatonic(b) || toMidi(a) - toMidi(b)).slice(0, LIMITS.pitches),
      velocity: Math.min(127, Math.max(1, Math.round(chord.velocity))),
      ...(chord.lyrics.length === 0 ? {} : { lyrics: [...chord.lyrics].sort((a, b) => a.verse - b.verse) }),
      ...played,
    };
  });
  const slurs: Slur[] = [];
  for (const [slur, from] of starts) {
    const to = stops.get(slur);
    if (to === undefined || to === from) tally.left('slurs');
    else slurs.push({ id: newId(), from, to });
  }
  return {
    events,
    tuplets: tuplets.map((t) => ({
      id: newId(),
      staff: index,
      voice: t.voice,
      at: fromTicks(t.at),
      length: fromTicks(t.length),
      actual: t.actual,
      normal: t.normal,
    })),
    slurs,
  };
}

const byId = <T extends { readonly id: string }>(records: readonly T[]): Record<string, T> => Object.fromEntries(records.map((r) => [r.id, r]));

const clamp = (value: number, low: number, high: number): number => (Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : low);

function buildTrack(draft: DraftTrack, order: number, newId: NewId, tally: Tally): Track {
  const staves = draft.staves.map((staff, index) => buildStaff(staff, index, newId, tally));
  const clip: Clip = {
    id: newId(),
    length: null,
    events: byId(staves.flatMap((s) => s.events)),
    tuplets: byId(staves.flatMap((s) => s.tuplets)),
    slurs: byId(staves.flatMap((s) => s.slurs)),
  };
  const placement = { id: newId(), clip: clip.id, at: ZERO };
  return {
    id: newId(),
    order,
    name: draft.name.trim().slice(0, LIMITS.nameLength),
    instrument: draft.instrument,
    clefs: draft.staves.map((s) => s.clef),
    transpose: clamp(Math.round(draft.transpose), -48, 48),
    volume: clamp(draft.volume, 0, 1),
    pan: clamp(draft.pan, -1, 1),
    mute: false,
    solo: false,
    effects: NO_EFFECTS,
    automation: NO_AUTOMATION,
    synth: null,
    tab: draft.tab ?? null,
    clips: { [clip.id]: clip },
    placements: { [placement.id]: placement },
  };
}

/** Tempo marks in order, from the start on, each saying something new. */
function tempoMarks(draft: Draft): readonly TempoMark[] {
  const marks: { at: number; bpm: number }[] = [];
  for (const mark of [...draft.tempos].sort((a, b) => a.at - b.at)) {
    if (!Number.isFinite(mark.bpm) || mark.bpm <= 0) continue;
    // Of two at the same time the first counts: the parts of a score each say the tempo.
    if (marks.at(-1)?.at !== mark.at) marks.push({ at: mark.at, bpm: clamp(Math.round(mark.bpm * 1000) / 1000, 10, 400) });
  }
  if (marks.length === 0 || marks[0].at > 0) marks.unshift({ at: 0, bpm: 100 });
  return marks.filter((m, i) => i === 0 || m.bpm !== marks[i - 1].bpm).map((m) => ({ at: fromTicks(m.at), bpm: m.bpm }));
}

export function build(draft: Draft, newId: NewId, tally: Tally): Song {
  within('bars', draft.bars);
  within('tracks', draft.tracks.length);
  within('notes', draft.tracks.reduce((sum, t) => sum + t.staves.reduce((n, s) => n + s.notes.length, 0), 0));
  const tempos = tempoMarks(draft);
  within('marks', Math.max(tempos.length, draft.meters.length, draft.keys.length));
  within('repeats', draft.repeats.length);
  return {
    bars: Math.max(1, draft.bars),
    tempos,
    meters: draft.meters,
    keys: draft.keys,
    repeats: draft.repeats,
    mix: SONG_MIX,
    tracks: byId(draft.tracks.map((t, i) => buildTrack(t, i, newId, tally))),
  };
}
