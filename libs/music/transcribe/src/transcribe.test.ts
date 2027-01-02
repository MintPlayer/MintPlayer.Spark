import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { beatOf } from './beat';
import type { HearRequest, HearResponse, HearWorker } from './hear';
import { hear } from './hear';
import { keyOf } from './key';
import { kindOf } from './kinds';
import { frameAt, Hearing, timeOf, windowAt, windowsIn } from './listen';
import type { Networks } from './net';
import { FRAMES, HOP, KEYS, KINDS, PitchNet, RATE, WINDOW } from './net';
import type { HeardNote } from './notes';
import { notesOf, STRICTNESS } from './notes';
import { gainAt, toneOf } from './tone';
import { tuningOf } from './tuning';

const asset = (name: string): Uint8Array<ArrayBuffer> => new Uint8Array(readFileSync(new URL(`../assets/${name}`, import.meta.url)));
const networks: Networks = { filters: new Float32Array(asset('filters.bin').buffer), networks: asset('note-networks.bin') };

/** Notes with a few harmonics that die away, as of a plucked string: [key, from, to] in seconds. */
function plucked(seconds: number, notes: readonly (readonly [number, number, number])[]): Float32Array {
  const sound = new Float32Array(Math.round(seconds * RATE));
  for (const [key, from, to] of notes) {
    const hz = 440 * 2 ** ((key - 69) / 12);
    const end = Math.min(sound.length, Math.round(to * RATE));
    for (let i = Math.round(from * RATE); i < end; i++) {
      const t = i / RATE - from;
      const edge = Math.min(1, t / 0.005, (to - from - t) / 0.02);
      for (let h = 1; h <= 5; h++) sound[i] += (0.2 / h) * edge * Math.exp(-1.5 * h * t) * Math.sin(2 * Math.PI * hz * h * t);
    }
  }
  return sound;
}

/** A worker that does its work at once, in the page. */
class Here implements HearWorker {
  static made = 0;
  static ended = 0;
  onmessage: ((event: MessageEvent<HearResponse>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  private net: Promise<PitchNet> | null = null;

  constructor(private readonly breaks = false) {
    Here.made++;
  }

  postMessage(message: HearRequest): void {
    if ('networks' in message) this.net = PitchNet.open(message.networks, message.tone, message.cents);
    else void this.answer(message.index, message.sound);
  }

  terminate(): void {
    Here.ended++;
  }

  private async answer(index: number, sound: Float32Array): Promise<void> {
    const heard = await (await this.net)?.run(sound);
    if (this.breaks) this.onerror?.({ message: 'broken' } as ErrorEvent);
    else if (heard !== undefined) this.onmessage?.({ data: { index, ...heard } } as MessageEvent<HearResponse>);
  }
}

const note = (key: number, from: number, to: number, level = 0.8): HeardNote => ({ key, from, to, level });

describe('the network', () => {
  it('refuses other files', async () => {
    await expect(PitchNet.open({ ...networks, filters: new Float32Array(networks.filters.length + 1) })).rejects.toThrow('filters');
    await expect(PitchNet.open({ ...networks, networks: new Uint8Array(100) })).rejects.toThrow();
  });

  it('hears nothing in silence', async () => {
    const { notes, onsets } = await (await PitchNet.open(networks)).run(new Float32Array(WINDOW));
    expect(Math.max(...notes)).toBeLessThan(0.3);
    expect(Math.max(...onsets)).toBeLessThan(0.4);
  });
});

describe('hearing a sound', () => {
  it('finds a melody and a chord, over the edge of a window too', async () => {
    const played = [[60, 0.2, 0.7], [64, 0.7, 1.2], [67, 1.2, 2.1], [57, 2.3, 3.1], [60, 2.3, 3.1], [64, 2.3, 3.1]] as const;
    const sound = plucked(3.4, played);
    const parts: number[] = [];
    [Here.made, Here.ended] = [0, 0];
    const hearing = await hear(sound, { networks, createWorker: () => new Here(), workers: 2, progress: (part) => parts.push(part) });
    const heard = notesOf(hearing, STRICTNESS[2]);

    for (const [key, from] of played) {
      const found = heard.find((n) => n.key === key && Math.abs(n.from - from) < 0.06);
      expect(found, `key ${key} at ${from}`).toBeDefined();
    }
    expect(windowsIn(sound.length)).toBe(3);
    expect(parts).toEqual([1 / 3, 2 / 3, 1]);
    expect([Here.made, Here.ended]).toEqual([2, 2]);
  });

  it('hears nothing in no sound at all', async () => {
    const hearing = await hear(new Float32Array(0), { networks, createWorker: () => new Here(), workers: 2 });
    expect(notesOf(hearing, STRICTNESS[0])).toEqual([]);
  });

  it('stops when it is told to, and when a worker breaks', async () => {
    [Here.made, Here.ended] = [0, 0];
    const stop = new AbortController();
    const stopped = hear(new Float32Array(10 * RATE), { networks, createWorker: () => new Here(), workers: 2, signal: stop.signal });
    stop.abort();
    await expect(stopped).rejects.toMatchObject({ name: 'AbortError' });
    await expect(hear(new Float32Array(RATE), { networks, createWorker: () => new Here(true), workers: 2 })).rejects.toThrow('broken');
    expect(Here.ended).toBe(Here.made);
  });
});

describe('the tone', () => {
  /** What a small loudspeaker leaves of a sound: 12 dB less for each octave below 800 Hz. */
  function small(sound: Float32Array): Float32Array {
    const share = Math.exp((-2 * Math.PI * 800) / RATE);
    let out = sound;
    for (let times = 0; times < 2; times++) {
      let low = 0;
      out = out.map((v) => {
        low = share * low + (1 - share) * v;
        return v - low;
      });
    }
    return out;
  }
  const melody = [40, 43, 47, 52, 55, 52, 47, 43].map((key, i) => [key, 0.2 + i * 0.4, 0.55 + i * 0.4] as const);
  const sound = plucked(3.6, melody);

  it('brings back the bass that a small loudspeaker leaves out', () => {
    const [good, bad] = [toneOf(sound), toneOf(small(sound))];
    if (good === null || bad === null) throw new Error('There is sound.');
    // Between 82 Hz and 830 Hz, two octaves and more below the edge of the loudspeaker.
    const more = (tone: Float32Array): number => gainAt(tone, 1.6) - gainAt(tone, 4.9);
    expect(more(bad) - more(good)).toBeGreaterThan(20);
  });

  it('does not depend on how loud it is, and is nothing for silence', () => {
    const [loud, soft] = [toneOf(sound), toneOf(sound.map((v) => v / 50))];
    loud?.forEach((gain, i) => expect(soft?.[i]).toBeCloseTo(gain, 1));
    expect(toneOf(new Float32Array(RATE))).toBeNull();
    expect(toneOf(new Float32Array(100))).toBeNull();
  });

  it('keeps the network from taking the overtones of a small loudspeaker for notes', async () => {
    const heard = async (tone: Float32Array | null) => {
      const net = await PitchNet.open(networks, tone);
      const [through, hearing] = [small(sound), new Hearing(sound.length)];
      for (let i = 0; i < windowsIn(through.length); i++) hearing.add(i, await net.run(windowAt(through, i)));
      return notesOf(hearing, STRICTNESS[2]);
    };
    const [without, put] = [await heard(null), await heard(toneOf(small(sound)))];
    for (const [key, from] of melody) expect(put.some((n) => n.key === key && Math.abs(n.from - from) < 0.06), `key ${key} at ${from}`).toBe(true);
    expect(put.length).toBeLessThan(without.length * 0.8);
  });
});

describe('the tuning', () => {
  const chords = [[45, 52, 57], [50, 57, 62], [52, 59, 64]].flatMap((keys, i) => keys.map((key) => [key, 0.2 + i * 0.6, 0.75 + i * 0.6] as const));
  const between = (cents: number) => plucked(2.1, chords.map(([key, from, to]) => [key + cents / 100, from, to] as const));

  it('says how far a recording is from concert pitch', () => {
    for (const cents of [-40, -20, 30]) expect(Math.abs(tuningOf(between(cents)) - cents), `${cents} cents`).toBeLessThan(4);
    expect(tuningOf(between(0))).toBe(0);
    expect(tuningOf(between(8)), 'close enough').toBe(0);
    expect(tuningOf(new Float32Array(RATE))).toBe(0);
  });

  it('finds the keys of a recording that lies between them', async () => {
    const heard = notesOf(await hear(between(-40), { networks, createWorker: () => new Here(), workers: 1 }), STRICTNESS[2]);
    for (const [key, from] of chords) expect(heard.some((n) => n.key === key && Math.abs(n.from - from) < 0.06), `key ${key} at ${from}`).toBe(true);
    expect(heard.length).toBeLessThanOrEqual(chords.length + 3);
  });
});

describe('the windows', () => {
  it('overlap, and begin before the sound', () => {
    const sound = Float32Array.from({ length: 3 * RATE }, (_, i) => i + 1);
    const [first, second] = [windowAt(sound, 0), windowAt(sound, 1)];
    expect(first[15 * HOP - 1]).toBe(0);
    expect(first[15 * HOP]).toBe(1);
    // The first frame that is kept of the second window is where the frames of the first one end.
    expect(second[15 * HOP]).toBe(Math.round(timeOf(142) * RATE) + 1);
    expect(second[WINDOW - 1]).toBe(0);
  });
});

describe('the notes', () => {
  /** A hearing in which these keys sound: [key, first frame, frames, how sure, whether it begins]. */
  function heard(keys: readonly (readonly [number, number, number, number, boolean])[]): Hearing {
    const hearing = new Hearing(4 * RATE);
    for (const [key, from, frames, level, begins] of keys) {
      for (let f = from; f < from + frames; f++) hearing.notes[f * KEYS + key - 21] = level;
      if (begins) hearing.onsets[from * KEYS + key - 21] = 0.9;
    }
    return hearing;
  }

  it('end where the same key begins again', () => {
    const hearing = heard([[60, 10, 60, 0.8, true]]);
    hearing.onsets[40 * KEYS + 39] = 0.9;
    const notes = notesOf(hearing, STRICTNESS[2]);
    expect(notes.map((n) => [n.key, n.from])).toEqual([[60, timeOf(10)], [60, timeOf(40)]]);
    expect(notes[0].to).toBeCloseTo(timeOf(40), 5);
    expect(notes[0].level).toBeCloseTo(0.8, 5);
  });

  it('are fewer when it must be surer', () => {
    const hearing = heard([[60, 10, 40, 0.8, true], [64, 80, 40, 0.42, false], [67, 140, 6, 0.8, true], [72, 200, 40, 0.8, true]]);
    const counts = STRICTNESS.map((options) => notesOf(hearing, options).length);
    expect(counts[0]).toBeGreaterThan(counts[4]);
    expect([...counts].sort((a, b) => b - a)).toEqual(counts);
  });
});

describe('a key that never clearly begins', () => {
  it('is a note only when it is surer than one that does', () => {
    const hearing = new Hearing(4 * RATE);
    for (let f = 10; f < 50; f++) {
      hearing.notes[f * KEYS + 60 - 21] = 0.55;
      hearing.notes[f * KEYS + 70 - 21] = 0.65;
    }
    // Something else begins clearly, or a rise of the level would count as a beginning here.
    hearing.onsets[100 * KEYS + 40 - 21] = 0.3;
    expect(notesOf(hearing, STRICTNESS[2]).map((n) => n.key)).toEqual([70]);
  });
});

describe('the key', () => {
  const chords = (...all: readonly (readonly number[])[]): HeardNote[] => all.flatMap((keys, i) => keys.map((key) => note(key, i, i + 0.9)));

  it('is the one that the chords are in, major or minor', () => {
    expect(keyOf(chords([60, 64, 67], [65, 69, 72], [67, 71, 74], [60, 64, 67]))).toEqual({ fifths: 0, mode: 'major' });
    expect(keyOf(chords([54, 58, 61], [59, 63, 66], [61, 65, 68], [54, 58, 61]))).toEqual({ fifths: -6, mode: 'major' });
    expect(keyOf(chords([52, 55, 59], [57, 60, 64], [59, 63, 66], [52, 55, 59]))).toEqual({ fifths: 1, mode: 'minor' });
  });

  it('is not guessed from a few notes, or from all keys alike', () => {
    expect(keyOf(chords([60, 64, 67]))).toBeNull();
    expect(keyOf(Array.from({ length: 12 }, (_, i) => note(60 + i, 0, 1)))).toBeNull();
  });
});

describe('the beat', () => {
  const [bpm, first] = [96, 0.4];
  const beat = 60 / bpm;

  it('is found in notes of different lengths that are not quite in time', () => {
    const notes = Array.from({ length: 64 }, (_, i) => {
      const isOn = i % 2 === 0;
      const from = first + (i * beat) / 2 + Math.sin(i * 7) * 0.012;
      return note(isOn ? 48 : 64, from, from + beat * (isOn ? 0.9 : 0.4));
    });
    const found = beatOf(notes);
    expect(found?.bpm).toBe(bpm);
    expect(found?.first).toBeCloseTo(first, 1);
  });

  it('is not guessed from a few notes', () => {
    expect(beatOf([])).toBeNull();
    expect(beatOf(Array.from({ length: 7 }, (_, i) => note(60, i, i + 1)))).toBeNull();
    expect(beatOf(Array.from({ length: 20 }, (_, i) => note(60, i / 20, i / 20 + 0.05)))).toBeNull();
  });
});

describe('the kind of instrument', () => {
  it('is what most of the notes sound like, not what one of them does', () => {
    const hearing = new Hearing(5 * RATE);
    const say = (note: HeardNote, kind: (typeof KINDS)[number], sure: number): void => {
      hearing.kinds[((frameAt(note.from) + 1) * KEYS + note.key - 21) * KINDS.length + KINDS.indexOf(kind)] = Math.round(sure * 255);
    };
    const notes = [60, 64, 67].map((key, i): HeardNote => ({ key, from: timeOf(20 + 150 * i), to: timeOf(20 + 150 * i) + 0.3, level: 0.8 }));
    say(notes[0], 'guitar', 0.5);
    say(notes[1], 'guitar', 0.5);
    say(notes[2], 'keys', 0.9);
    say(notes[0], 'bass', 1);
    say(notes[1], 'bass', 1);
    expect(kindOf(notes, hearing, ['keys', 'guitar'])).toBe('guitar');
    expect(kindOf(notes, hearing)).toBe('bass');
    expect(kindOf([], hearing)).toBeNull();
  });

  it('is kept in the frame in which it was heard, in each window', () => {
    for (const frame of [0, 77, 141, 142, 300]) expect(frameAt(timeOf(frame))).toBe(frame);
    const hearing = new Hearing(5 * RATE);
    const kinds = new Float32Array(KINDS.length * FRAMES * KEYS);
    // Frame 10 of what is kept of the second window, key 50, guitar.
    kinds[(2 * FRAMES + 15 + 10) * KEYS + 50] = 1;
    const nothing = new Float32Array(FRAMES * KEYS);
    hearing.add(1, { notes: nothing, onsets: nothing, kinds });
    expect(hearing.kinds.indexOf(255)).toBe(((142 + 10) * KEYS + 50) * KINDS.length + 2);
    expect(hearing.kinds.filter((v) => v > 0).length).toBe(1);
  });
});
