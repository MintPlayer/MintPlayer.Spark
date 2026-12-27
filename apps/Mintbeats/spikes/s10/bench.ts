import { BANK, bankLoader } from '@mintplayer/music-bank';
import type { InstrumentData } from '@mintplayer/music-engine';
import { renderSong, wavOf } from '@mintplayer/music-engine';
import type { NoteEvent, Song, TempoMark, Track } from '@mintplayer/music-model';
import { emptySong, fraction, perform, secondsAt, ZERO } from '@mintplayer/music-model';
import { testBank } from '../../../../libs/music/engine/src/testing';

// Spike S10 (docs/mintbeats_PRD.md §7): the time it takes to render a song to a file, and whether its notes are in their place. `await runS10()` on the page.

const RATE = 48_000;
const workletUrl = '/engine.worklet.js';

function track(id: number, instrument: string, events: readonly NoteEvent[], pan = 0, clefs: Track['clefs'] = ['treble']): Track {
  return {
    id: `t${id}`, order: id, name: `${id}`, instrument, clefs, transpose: 0, volume: 0.7, pan, mute: false, solo: false,
    clips: { c: { id: 'c', length: null, events: Object.fromEntries(events.map((e) => [e.id, e])), tuplets: {}, slurs: {} } },
    placements: { p: { id: 'p', clip: 'c', at: ZERO } },
  };
}

/** 3 minutes at 120: 90 bars of 4/4. Chords in quarters, runs in eighths, long notes and drums, over the instruments of a band and an orchestra. */
function bigSong(): Song {
  const drums = BANK.instruments.filter((i) => i.drums).map((i) => i.id);
  const melodic = ['gm:0', 'gm:24', 'gm:32', 'gm:40', 'gm:41', 'gm:42', 'gm:48', 'gm:56', 'gm:57', 'gm:60', 'gm:65', 'gm:71', 'gm:73', 'gm:80', 'gm:89'];
  const known = melodic.filter((id) => BANK.instruments.some((i) => i.id === id));
  const ids = [...known, drums[0]].slice(0, 16);
  const tracks = ids.map((id, n) => {
    const isDrums = drums.includes(id);
    const events: NoteEvent[] = [];
    const [per, notes, parts] = isDrums ? [16, 2, 1] : n % 3 === 0 ? [4, 4, 1] : n % 3 === 1 ? [8, 1, 1] : [2, 3, 1];
    for (let i = 0; i < 90 * per; i++) {
      const pitches = Array.from({ length: notes }, (_, k) => (isDrums
        ? [{ step: 0, alter: 0, octave: 2 }, { step: 3, alter: 1, octave: 2 }][k]
        : { step: (i * 3 + k * 2 + n) % 7, alter: 0, octave: 3 + (n % 3) }));
      events.push({ id: `e${i}`, staff: 0, voice: 0, at: fraction(i, per), length: fraction(parts, per), pitches, velocity: 60 + ((i * 7) % 60) });
    }
    return track(n, id, events, (n % 5) / 2.5 - 0.8, isDrums ? ['percussion'] : ['treble']);
  });
  return { ...emptySong(90), tempos: [{ at: ZERO, bpm: 120 }], tracks: Object.fromEntries(tracks.map((t) => [t.id, t])) };
}

/** Short notes far apart, through 20 changes of tempo, on an instrument that is loud from its first sample. */
function timingSong(): Song {
  const events: NoteEvent[] = Array.from({ length: 300 }, (_, i) => ({
    id: `e${i}`, staff: 0, voice: 0, at: fraction(i * 5 + (i % 3), 16), length: fraction(1, 32), pitches: [{ step: 5, alter: 0, octave: 4 }], velocity: 100,
  }));
  const tempos: TempoMark[] = Array.from({ length: 20 }, (_, i) => ({ at: fraction(i * 9, 4), bpm: 70 + ((i * 37) % 90) }));
  return { ...emptySong(96), tempos, tracks: { t0: track(0, 'test', events) } };
}

async function timing() {
  const song = timingSong();
  const data: InstrumentData = testBank();
  const buffer = await renderSong(song, { workletUrl, loadInstrument: async () => data, sampleRate: RATE, tail: 1 });
  const left = buffer.getChannelData(0);
  const performance_ = perform(song);
  const offsets = performance_.notes.map((note) => {
    const expected = secondsAt(performance_, note.at) * RATE;
    // There is silence between two notes, so the first sample that is not silent is this note's. How fast it grows after that differs by up to a block.
    let i = Math.max(0, Math.floor(expected) - 200);
    while (i < left.length && Math.abs(left[i]) < 1e-6) i++;
    return i - expected;
  });
  return { notes: offsets.length, earliest: +Math.min(...offsets).toFixed(3), latest: +Math.max(...offsets).toFixed(3) };
}

async function speed(variant: 'small' | 'medium') {
  const song = bigSong();
  const load = bankLoader({ variant });
  const cached = new Map<string, Promise<InstrumentData>>();
  const loadInstrument = (id: string) => cached.get(id) ?? cached.set(id, load(id)).get(id)!;
  const t0 = performance.now();
  await Promise.all(Object.values(song.tracks).map((t) => loadInstrument(t.instrument)));
  const t1 = performance.now();
  const buffer = await renderSong(song, { workletUrl, loadInstrument, sampleRate: RATE });
  const t2 = performance.now();
  const wav = wavOf(buffer);
  const t3 = performance.now();
  let peak = 0;
  for (let c = 0; c < 2; c++) for (const v of buffer.getChannelData(c)) peak = Math.max(peak, Math.abs(v));
  return {
    variant, tracks: Object.keys(song.tracks).length, notes: perform(song).notes.length, songSeconds: +buffer.duration.toFixed(1),
    loadSeconds: +((t1 - t0) / 1000).toFixed(2), renderSeconds: +((t2 - t1) / 1000).toFixed(2), wavSeconds: +((t3 - t2) / 1000).toFixed(2),
    wavMB: +(wav.length / 1e6).toFixed(1), peak: +peak.toFixed(3),
  };
}

Object.assign(globalThis, { runS10: async (what: 'timing' | 'small' | 'medium') => (what === 'timing' ? timing() : speed(what)) });
document.body.textContent = 'ready';
