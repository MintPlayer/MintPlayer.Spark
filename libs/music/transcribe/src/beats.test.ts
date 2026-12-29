import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { BeatRequest, BeatResponse, BeatWorker } from './beat-net';
import { beatsIn, hearBeats } from './beat-net';
import type { HeardBeats } from './beats';
import { BANDS, bandsOf, BeatHearing, SPAN, steadyBeat, stretchAt, stretchesOf } from './beats';
import { RATE } from './filters';

const network = new Uint8Array(readFileSync(new URL('../assets/beat-network.bin', import.meta.url)));

/** Beats that are not quite in time, with a bar that begins at each `inBar`th one from the `down`th on. */
function beating(bpm: number, count: number, from: number, inBar: number, down = 0): HeardBeats {
  const beats = Array.from({ length: count }, (_, i) => from + (i * 60) / bpm + Math.sin(i * 7) * 0.01);
  return { beats, downs: beats.map((_, i) => i).filter((i) => i >= down && (i - down) % inBar === 0) };
}

describe('the bands', () => {
  it('are loudest where a tone is, 50 times a second', () => {
    const tone = (hz: number) => Float32Array.from({ length: RATE }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / RATE));
    const loudest = (hz: number): number => {
      const bands = bandsOf(tone(hz)).subarray(25 * BANDS, 26 * BANDS);
      return bands.indexOf(Math.max(...bands));
    };
    expect(bandsOf(tone(440)).length / BANDS).toBe(51);
    const [low, middle, high] = [loudest(220), loudest(440), loudest(3000)];
    expect(low).toBeLessThan(middle);
    expect(middle).toBeLessThan(high);
  });

  it('are nothing for nearly no sound', () => {
    expect(bandsOf(new Float32Array(100))).toHaveLength(0);
  });
});

describe('the stretches of a recording', () => {
  it('leave no frame out, whatever its length', () => {
    for (const frames of [30, 1487, 1488, 1489, 1500, 4000]) {
      const hearing = new BeatHearing(frames);
      // A beat at each hundredth frame of the recording.
      for (const start of stretchesOf(frames)) {
        const level = Float32Array.from({ length: SPAN }, (_, i) => ((start + i) % 100 === 0 ? 5 : -5));
        hearing.add(start, level, level);
      }
      const { beats, downs } = hearing.times();
      expect(beats, `${frames} frames`).toHaveLength(Math.ceil(frames / 100));
      expect(downs).toHaveLength(beats.length);
    }
  });

  it('have silence where there is no sound', () => {
    const picture = new Float32Array(30 * BANDS).fill(1);
    const stretch = stretchAt(picture, -6);
    expect([5, 6, 35, 36].map((f) => stretch[f * BANDS])).toEqual([0, 1, 1, 0]);
  });
});

describe('a steady beat', () => {
  it('is a whole number when that is near enough, from the bar that the first note is in', () => {
    const beat = steadyBeat(beating(125, 200, 0.3, 4, 2), 5);
    expect(beat?.bpm).toBe(125);
    expect(beat?.inBar).toBe(4);
    // Bars begin at 0.3 + 2 beats, and every four beats after it.
    const bar = (4 * 60) / 125;
    const places = ((beat?.first ?? 0) - 0.3 - 0.96) / bar;
    expect(Math.abs(places - Math.round(places))).toBeLessThan(0.02);
    expect(beat?.first).toBeLessThanOrEqual(5);
    expect(beat?.first).toBeGreaterThan(5 - bar);
    expect(steadyBeat(beating(117.4, 200, 0.3, 4), 0.3)?.bpm).toBeCloseTo(117.4, 1);
  });

  it('counts a beat that was not heard', () => {
    const { beats } = beating(100, 60, 0, 4);
    const some = beats.filter((_, i) => i % 9 !== 5);
    expect(steadyBeat({ beats: some, downs: [] }, 0)?.bpm).toBe(100);
  });

  it('says how many beats a bar has only when nearly all bars agree', () => {
    const waltz = beating(150, 90, 0, 3);
    expect(steadyBeat(waltz, 0)?.inBar).toBe(3);
    const mixed = { beats: waltz.beats, downs: waltz.downs.map((d, i) => (i % 4 === 1 ? d + 1 : d)) };
    expect(steadyBeat(mixed, 0)?.inBar).toBeUndefined();
    expect(steadyBeat(beating(150, 90, 0, 5), 0)?.inBar).toBeUndefined();
    expect(steadyBeat({ beats: waltz.beats, downs: [] }, 0)?.inBar).toBeUndefined();
  });

  it('is not guessed from a few beats', () => {
    expect(steadyBeat({ beats: [], downs: [] }, 0)).toBeNull();
    expect(steadyBeat(beating(120, 7, 0, 4), 0)).toBeNull();
  });
});

describe('hearing beats', () => {
  /** Twelve seconds of a drum at 120 beats in a minute: a low blow on each beat, a noise between them, and more at the start of each bar. */
  function drums(): Float32Array {
    const sound = new Float32Array(12 * RATE);
    let state = 7;
    const noise = (): number => ((state = (state * 1103515245 + 12345) % 2147483648) / 1073741824) - 1;
    for (let half = 0; half < 48; half++) {
      const at = Math.round((half * RATE) / 4);
      const isBeat = half % 2 === 0;
      for (let i = 0; i < RATE / 5 && at + i < sound.length; i++) {
        const t = i / RATE;
        if (isBeat) sound[at + i] += (half % 8 === 0 ? 0.8 : 0.4) * Math.exp(-t * 20) * Math.sin(2 * Math.PI * 60 * t);
        sound[at + i] += 0.1 * Math.exp(-t * 60) * noise();
      }
    }
    return sound;
  }

  it('finds those of a drum', async () => {
    const beat = steadyBeat(await beatsIn({ network, sound: drums() }), 0);
    expect(beat?.bpm).toBe(120);
  });

  it('finds none in no sound', async () => {
    expect(await beatsIn({ network, sound: new Float32Array(0) })).toEqual({ beats: [], downs: [] });
  });

  it('ends its worker when it is done, broken or told to stop', async () => {
    let ended = 0;
    const worker = (answer: (worker: BeatWorker) => void) => (): BeatWorker => {
      const made: BeatWorker = {
        onmessage: null,
        onerror: null,
        postMessage: (_message: BeatRequest) => answer(made),
        terminate: () => {
          ended++;
        },
      };
      return made;
    };
    const request = { network, sound: new Float32Array(0) };
    const heard: HeardBeats = { beats: [1], downs: [0] };
    const parts: number[] = [];
    const say = (w: BeatWorker, data: BeatResponse) => w.onmessage?.({ data } as MessageEvent<BeatResponse>);
    const createWorker = worker((w) => {
      say(w, 0.5);
      say(w, heard);
    });
    expect(await hearBeats(request, { createWorker, progress: (part) => parts.push(part) })).toEqual(heard);
    expect(parts).toEqual([0.5]);
    await expect(hearBeats(request, { createWorker: worker((w) => w.onerror?.({ message: 'broken' } as ErrorEvent)) })).rejects.toThrow('broken');
    const stop = new AbortController();
    const stopped = hearBeats(request, { createWorker: worker(() => undefined), signal: stop.signal });
    stop.abort();
    await expect(stopped).rejects.toMatchObject({ name: 'AbortError' });
    expect(ended).toBe(3);
  });
});
