import { toMidi, tracksOf } from '@mintplayer/music-model';
import type { MidiEvent } from 'midi-file';
import { writeMidi } from 'midi-file';
import { read } from '../read';
import { quantise } from './quantise';
import { QUARTER } from '../ticks';
import { spell } from './spell';

interface Note {
  readonly at: number;
  readonly length: number;
  readonly key: number;
  readonly channel?: number;
}

const PPQ = 480;

/** A file of one track with these notes, times in ticks. */
function file(notes: readonly Note[], name = 'Lead'): Uint8Array {
  const timed = notes
    .flatMap((n) => [
      { tick: n.at, on: true, note: n },
      { tick: n.at + n.length, on: false, note: n },
    ])
    .sort((a, b) => a.tick - b.tick || Number(a.on) - Number(b.on));
  let last = 0;
  const events: MidiEvent[] = [{ deltaTime: 0, meta: true, type: 'trackName', text: name }];
  for (const { tick, on, note } of timed) {
    const channel = note.channel ?? 0;
    events.push({ deltaTime: tick - last, type: on ? 'noteOn' : 'noteOff', channel, noteNumber: note.key, velocity: on ? 90 : 0 });
    last = tick;
  }
  events.push({ deltaTime: 0, meta: true, type: 'endOfTrack' });
  return Uint8Array.from(writeMidi({ header: { format: 1, numTracks: 1, ticksPerBeat: PPQ }, tracks: [events] }));
}

const eventsOf = (bytes: Uint8Array) =>
  Object.values(tracksOf(read(bytes).song)[0].clips)
    .flatMap((c) => Object.values(c.events))
    .sort((a, b) => a.at[0] / a.at[1] - b.at[0] / b.at[1]);

describe('reading MIDI', () => {
  it('lengthens notes that were released early, to the note that follows', () => {
    const notes = [
      { tick: 3, duration: 430 },
      { tick: 478, duration: 215 },
      { tick: 723, duration: 221 },
      { tick: 958, duration: 900 },
    ];
    expect(quantise(notes, PPQ).notes.map((n) => [n.at, n.length])).toEqual([
      [0, 10080],
      [10080, 5040],
      [15120, 5040],
      [20160, 20160],
    ]);
  });

  it('leaves a file with exact times as it is, rests between its notes too', () => {
    const notes = [
      { tick: 0, duration: 240 },
      { tick: 480, duration: 160 },
      { tick: 640, duration: 160 },
    ];
    expect(quantise(notes, PPQ).notes.map((n) => [n.at, n.length])).toEqual([
      [0, 5040],
      [10080, 3360],
      [13440, 3360],
    ]);
  });

  it('takes a file whose notes all end one tick early as written, not as played', () => {
    // An eighth, a quarter, a rest, and two dotted eighths.
    const written = [[0, 240], [240, 480], [1200, 360], [1560, 360]] as const;
    const result = quantise(written.map(([tick, length]) => ({ tick, duration: length - 1 })), PPQ);
    expect(result.moved).toBe(0);
    expect(result.notes.map((n) => [n.at, n.length])).toEqual(written.map(([tick, length]) => [(tick * QUARTER) / PPQ, (length * QUARTER) / PPQ]));
  });

  it('separates notes that sound over each other into two voices', () => {
    const events = eventsOf(
      file([
        { at: 0, length: 960, key: 60 },
        { at: 0, length: 480, key: 76 },
        { at: 480, length: 480, key: 77 },
      ]),
    );
    expect(events.map((e) => `${e.voice} ${toMidi(e.pitches[0])}`).sort()).toEqual(['0 76', '0 77', '1 60']);
  });

  it('splits a piano over two staves', () => {
    const notes = [0, 1, 2, 3].flatMap((i) => [
      { at: i * PPQ, length: PPQ, key: 72 },
      { at: i * PPQ, length: PPQ, key: 48 },
    ]);
    const [track] = tracksOf(read(file(notes)).song);
    expect(track.clefs).toEqual(['treble', 'bass']);
  });

  it('plays a file without a tempo at 120, as the standard says', () => {
    expect(read(file([{ at: 0, length: PPQ, key: 60 }])).song.tempos.map((t) => t.bpm)).toEqual([120]);
  });

  it('knows the drum channel', () => {
    const [track] = tracksOf(read(file([{ at: 0, length: 240, key: 38, channel: 9 }])).song);
    expect(track.instrument).toBe('drums:0');
    expect(track.clefs).toEqual(['percussion']);
  });

  it('reads names in UTF-8 and in the old western European set', () => {
    const bytes = (text: string) => Array.from(new TextEncoder().encode(text), (b) => String.fromCharCode(b)).join('');
    const one = [{ at: 0, length: PPQ, key: 60 }];
    expect(tracksOf(read(file(one, bytes('Flöte 笛'))).song)[0].name).toBe('Flöte 笛');
    expect(tracksOf(read(file(one, 'Fl\u00f6te')).song)[0].name).toBe('Flöte');
  });

  it('spells a key by the key signature', () => {
    expect(spell(66, 2)).toEqual({ step: 3, alter: 1, octave: 4 });
    expect(spell(70, -2)).toEqual({ step: 6, alter: -1, octave: 4 });
    expect(spell(60, 7)).toEqual({ step: 6, alter: 1, octave: 3 });
  });
});
