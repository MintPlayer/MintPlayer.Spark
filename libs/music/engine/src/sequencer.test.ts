import type { Fraction, Op, Song } from '@mintplayer/music-model';
import { addTrack, apply, emptySong, perform, secondsAt, tracksOf } from '@mintplayer/music-model';
import { C4, counter, random, withNotes } from '@mintplayer/music-model/src/testing';
import { HeadlessEngine } from './headless';
import type { PlayedNote } from './protocol';
import { CountingSource, NOTHING } from './testing';

const RATE = 48_000;

interface Voice {
  readonly track: string;
  readonly clip: string;
  readonly staff: number;
  readonly voice: number;
}

function song(tracks: number, bars: number): { song: Song; voices: Voice[] } {
  const newId = counter('t');
  let result = emptySong(bars);
  const voices: Voice[] = [];
  for (let i = 0; i < tracks; i++) {
    const ops = addTrack(
      result,
      { name: `Track ${i + 1}`, instrument: 'piano', clefs: ['treble'], transpose: 0, volume: 0.8, pan: 0, mute: false, solo: false },
      newId,
    );
    result = apply(result, ops);
    const [added, clip] = ops as readonly Extract<Op, { track: string }>[];
    voices.push({ track: added.track, clip: (clip as unknown as { id: string }).id, staff: 0, voice: 0 });
  }
  return { song: result, voices };
}

/** Quarter notes and half notes at random places and pitches. */
function scribble(base: Song, voice: Voice, bars: number, next: () => number, newId: () => string): Song {
  const notes = Array.from({ length: bars * 2 }, () => {
    const at: Fraction = [Math.floor(next() * bars * 4), 4];
    const length: Fraction = [1, next() < 0.5 ? 4 : 2];
    return [at, length, { ...C4, step: Math.floor(next() * 7) as typeof C4.step }] as const;
  });
  return withNotes(base, voice, notes, newId);
}

function engine(initial: Song, tracks = 32): { engine: HeadlessEngine; source: CountingSource } {
  const source = new CountingSource();
  const result = new HeadlessEngine({ sampleRate: RATE, sources: [source], maxTracks: tracks });
  result.load('piano', NOTHING);
  result.setSong(initial);
  return { engine: result, source };
}

/** Every start has its end, and no end comes without a start. */
function open(played: readonly PlayedNote[]): number {
  const counts = new Map<string, number>();
  for (const note of played) {
    const id = `${note.track}:${note.event}:${note.key}`;
    const count = (counts.get(id) ?? 0) + (note.on ? 1 : -1);
    expect(count).toBeGreaterThanOrEqual(0);
    counts.set(id, count);
  }
  return [...counts.values()].reduce((a, b) => a + b, 0);
}

describe('the sequencer', () => {
  it('starts and ends every note on its frame over ten minutes of tempo changes', () => {
    const next = random(1);
    const newId = counter();
    let { song: result, voices } = song(20, 300);
    result = { ...result, tempos: Array.from({ length: 150 }, (_, i) => ({ at: [i * 2, 1] as Fraction, bpm: 80 + Math.floor(next() * 60) })) };
    for (const voice of voices) result = scribble(result, voice, 300, next, newId);
    const performance = perform(result);
    const { engine: player, source } = engine(result);
    player.send({ type: 'play' });
    const seconds = secondsAt(performance, performance.length);
    expect(seconds).toBeGreaterThan(600);
    player.render(Math.ceil(seconds * RATE) + 128);

    const starts = player.played.filter((n) => n.on);
    expect(starts).toHaveLength(performance.notes.length);
    const expected = performance.notes.map((n) => `${n.track}:${n.midi}:${Math.round(secondsAt(performance, n.at) * RATE)}`).sort();
    const actual = starts.map((n) => `${n.track}:${n.key}:${n.frame}`).sort();
    expect(actual).toEqual(expected);
    const written = new Map(performance.notes.map((n) => [`${n.event}:${n.midi}`, n]));
    for (const end of player.played.filter((n) => !n.on)) {
      const note = written.get(`${end.event}:${end.key}`)!;
      expect(Math.abs(end.frame - secondsAt(performance, note.at + note.length) * RATE)).toBeLessThanOrEqual(1);
    }
    expect(open(player.played)).toBe(0);
    expect(source.voiceCount).toBe(0);
    expect(player.core.sequencer.state).toBe('stopped');
  }, 120_000);

  it.each([1, 2, 3, 4, 5])('leaves no note hanging after random edits, jumps, loops and tempo changes (seed %i)', (seed) => {
    const next = random(seed);
    const newId = counter();
    let { song: current, voices } = song(18, 8);
    for (const voice of voices) current = scribble(current, voice, 8, next, newId);
    const { engine: player, source } = engine(current);
    player.send({ type: 'play' });

    for (let i = 0; i < 400; i++) {
      const choice = Math.floor(next() * 9);
      const voice = voices[Math.floor(next() * voices.length)];
      if (choice === 0 && current.tracks[voice.track] !== undefined) current = scribble(current, voice, 8, next, newId);
      else if (choice === 1) current = { ...current, tempos: [{ at: [0, 1], bpm: 40 + Math.floor(next() * 260) }] };
      else if (choice === 2) current = { ...current, repeats: next() < 0.5 ? [] : [{ from: 1, to: 3, times: 2, endings: [] }] };
      else if (choice === 3) player.send({ type: 'seek', quarter: next() * 32 });
      else if (choice === 4) player.send({ type: 'loop', loop: next() < 0.3 ? null : { start: 4, end: 4 + next() * 8 } });
      else if (choice === 5) player.send({ type: next() < 0.5 ? 'pause' : 'play' });
      else if (choice === 6 && next() < 0.2) {
        const tracks = { ...current.tracks };
        delete tracks[voice.track];
        current = { ...current, tracks };
      } else player.send({ type: 'play' });
      player.setSong(current);
      player.render(1 + Math.floor(next() * 6000));
      // What the instruments hold is what the sequencer holds, never more.
      expect(source.voiceCount).toBeLessThanOrEqual(player.core.sequencer.held);
      expect(open(player.played)).toBe(player.core.sequencer.held);
    }
    player.send({ type: 'stop' });
    expect(source.voiceCount).toBe(0);
    expect(open(player.played)).toBe(0);
  }, 60_000);

  it('plays a loop again from its start, without a gap or a doubled note', () => {
    let { song: result, voices } = song(1, 2);
    result = { ...result, tempos: [{ at: [0, 1], bpm: 120 }] };
    result = withNotes(result, voices[0], [0, 1, 2, 3].map((i) => [[i, 4], [1, 4]] as const), counter());
    const { engine: player } = engine(result);
    player.send({ type: 'loop', loop: { start: 0, end: 4 } });
    player.send({ type: 'play' });
    // Just short of the third round's end.
    player.render(RATE * 6 - 128);
    const starts = player.played.filter((n) => n.on).map((n) => n.frame);
    expect(starts).toEqual(Array.from({ length: 12 }, (_, i) => (i * RATE) / 2));
    expect(player.core.sequencer.held).toBe(1);
  });

  it('starts a held note again after a jump into it', () => {
    let { song: result, voices } = song(1, 2);
    result = withNotes(result, voices[0], [[[0, 1], [1, 1]]], counter());
    const { engine: player } = engine(result);
    player.send({ type: 'seek', quarter: 2 });
    player.send({ type: 'play' });
    player.render(128);
    expect(player.played.filter((n) => n.on)).toHaveLength(1);
    expect(player.core.sequencer.held).toBe(1);
  });

  it('goes on at the same place in the score when a repeat is added before it', () => {
    let { song: result } = song(1, 8);
    const { engine: player } = engine(result);
    player.send({ type: 'seek', quarter: 18 });
    result = { ...result, repeats: [{ from: 0, to: 2, times: 2, endings: [] }] };
    player.setSong(result);
    expect(player.core.sequencer.quarter).toBeCloseTo(26, 3);
  });

  it('counts in before the song starts', () => {
    let { song: result, voices } = song(1, 1);
    result = withNotes(result, voices[0], [[[0, 1], [1, 4]]], counter());
    const { engine: player } = engine(result);
    player.send({ type: 'play', countIn: { beats: 4, beatsPerBar: 4, beatQuarters: 1 } });
    player.render(RATE * 4);
    // Four beats at 100 quarter notes per minute.
    expect(player.played.find((n) => n.on)!.frame).toBe(Math.round(4 * 0.6 * RATE));
  });

  it('plays more than sixteen tracks, each on an output of its own', () => {
    const { song: result } = song(20, 1);
    const { engine: player } = engine(result);
    expect(new Set(player.outputs.values()).size).toBe(tracksOf(result).length);
  });
});

describe('a key that is played along', () => {
  it('sounds until it is let go, also while the song stands still', () => {
    const { song: empty, voices } = song(1, 4);
    const { engine: played, source } = engine(empty);
    const press = (isDown: boolean) => played.send({ type: 'key', track: voices[0].track, key: 60, velocity: 90, isDown });
    press(true);
    played.render(RATE);
    expect(source.voiceCount).toBe(1);
    // Pressed again without being let go: the first one ends.
    press(true);
    expect(source.voiceCount).toBe(1);
    press(false);
    press(false);
    expect(source.voiceCount).toBe(0);
  });

  it('is silent on a track that is not there', () => {
    const { engine: played, source } = engine(song(1, 4).song);
    played.send({ type: 'key', track: 'gone', key: 60, velocity: 90, isDown: true });
    expect(source.voiceCount).toBe(0);
  });
});
