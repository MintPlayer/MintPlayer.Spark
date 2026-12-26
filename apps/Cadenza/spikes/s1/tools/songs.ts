/** Test songs, and an onset calculation that does not use the engine's tempo map. */
import type { Song, Tempo } from '../src/engine/sequencer.ts';

/** Deterministic pseudo-random numbers, so a failing run can be repeated. */
export function random(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function expectedSeconds(ppq: number, tempos: Tempo[], tick: number): number {
  let seconds = 0;
  for (let i = 0; i < tempos.length && tempos[i].tick < tick; i++) {
    const end = Math.min(tick, tempos[i + 1]?.tick ?? tick);
    seconds += (end - tempos[i].tick) * 60 / (tempos[i].bpm * ppq);
  }
  return seconds;
}

/**
 * 16 tracks, a tempo change every 8 quarters (60–200 bpm), about `seconds` long. Notes are short, so every
 * onset follows silence on its track. `stagger` moves the tracks apart so their onsets stay apart in a mix.
 */
export function timingSong(seconds: number, stagger: boolean): Song {
  const next = random(7), ppq = 480;
  const tempos: Tempo[] = [];
  let tick = 0;
  while (expectedSeconds(ppq, tempos, tick) < seconds) {
    tempos.push({ tick, bpm: 60 + Math.floor(next() * 14000) / 100 });
    tick += 8 * ppq;
  }
  const end = tick - 8 * ppq;
  let id = 0;
  const tracks = Array.from({ length: 16 }, (_, t) => {
    const notes = [];
    const step = stagger ? 16 * 120 : 480;
    // Odd offsets, so onsets fall between audio blocks and ticks don't divide into samples.
    for (let at = stagger ? t * 120 : t * 7; at < end - step; at += step) {
      notes.push({ id: ++id, tick: at, dur: 40, key: 57 + (t % 12) * 2, vel: 100 });
    }
    return { program: 0, notes };
  });
  return { ppq, tempos, tracks };
}
