import type { Beat, HeardBeats, HeardNote, Hearing, Networks } from '@mintplayer/music-transcribe';
import { beatOf, hear, hearBeats, steadyBeat } from '@mintplayer/music-transcribe';
import type { SplitSong } from '@mintplayer/music-splitter';
import { canSplitFinely, split } from '@mintplayer/music-splitter';

// The networks that listen to a recording, each in workers of its own.

/** A computer keeps half of its cores for everything else. */
export const listeners = (): number => Math.min(4, Math.max(1, navigator.hardwareConcurrency >> 1));

/** How much of the work is finding the notes; the rest is finding the beats. */
const NOTES_SHARE = 0.8;

export interface Listening {
  readonly signal: AbortSignal;
  /** Called with what is done, from 0 to 1. */
  readonly progress: (part: number) => void;
}

const runtime = (kind = ''): string => new URL(`/models/ort-wasm-simd-threaded${kind}.wasm`, document.baseURI).href;

async function load(name: string, signal: AbortSignal): Promise<ArrayBuffer> {
  const response = await fetch(`/models/${name}`, { signal });
  if (!response.ok) throw new Error(`The network could not be fetched (${response.status}).`);
  return response.arrayBuffer();
}

async function networks(signal: AbortSignal): Promise<Networks> {
  const [filters, notes] = await Promise.all([load('filters.bin', signal), load('note-networks.bin', signal)]);
  return { filters: new Float32Array(filters), networks: new Uint8Array(notes), runtime: runtime() };
}

/** Where the beats are; null when that fails, because the notes can say it too. */
async function beatsOf(sound: Float32Array, { signal, progress }: Listening): Promise<HeardBeats | null> {
  try {
    const network = new Uint8Array(await load('beat-network.bin', signal));
    const createWorker = (): Worker => new Worker(new URL('./beat.worker', import.meta.url), { type: 'module' });
    return await hearBeats({ network, sound, runtime: runtime() }, { createWorker, signal, progress });
  } catch (error) {
    if (!signal.aborted) console.error('The beats of a recording can\'t be heard:', error);
    return null;
  }
}

export const mono = (channels: readonly Float32Array[]): Float32Array =>
  channels.length === 1 ? channels[0] : channels[0].map((_, i) => channels.reduce((sum, c) => sum + c[i], 0) / channels.length);

/** The notes and the beats of a sound with one channel at the RATE of music-transcribe. */
export async function listen(sound: Float32Array, listening: Listening): Promise<{ readonly hearing: Hearing; readonly beats: HeardBeats | null }> {
  const { hearings: [hearing], beats } = await listenApart(sound, [sound], listening);
  return { hearing, beats };
}

/** The beats of a whole sound, and the notes of each of its parts. */
export async function listenApart(
  whole: Float32Array,
  parts: readonly Float32Array[],
  { signal, progress }: Listening,
): Promise<{ readonly hearings: readonly Hearing[]; readonly beats: HeardBeats | null }> {
  const done = { notes: 0, beats: 0 };
  const count = (what: keyof typeof done, part: number): void => {
    done[what] = part;
    progress(NOTES_SHARE * done.notes + (1 - NOTES_SHARE) * done.beats);
  };
  const beats = beatsOf(whole, { signal, progress: (part) => count('beats', part) });
  const own = await networks(signal);
  const hearings: Hearing[] = [];
  for (const [i, sound] of parts.entries()) {
    hearings.push(await hear(sound, {
      networks: own,
      workers: listeners(),
      signal,
      createWorker: () => new Worker(new URL('./pitch.worker', import.meta.url), { type: 'module' }),
      progress: (part) => count('notes', (i + part) / parts.length),
    }));
  }
  return { hearings, beats: await beats };
}

/** The tempo, and where a bar begins; `usual` is the tempo when nothing says it. */
export function beatIn(notes: readonly HeardNote[], beats: HeardBeats | null, usual: number): Beat {
  const start = notes[0]?.from ?? 0;
  return (beats === null ? null : steadyBeat(beats, start)) ?? beatOf(notes) ?? { bpm: usual, first: start };
}

/** The parts of a sound with one or two channels at the RATE of music-splitter. */
export async function splitSound(channels: readonly Float32Array[], { signal, progress }: Listening): Promise<SplitSong> {
  const bytes = async (name: string): Promise<Uint8Array> => new Uint8Array(await load(name, signal));
  const mayBeFine = await canSplitFinely();
  const [simple, fine] = await Promise.all([bytes('splitter-simple.bin'), mayBeFine ? bytes('splitter-fine.bin') : null]);
  return split(channels, {
    simple: {
      network: simple,
      runtime: runtime(),
      workers: listeners(),
      createWorker: () => new Worker(new URL('./split-simple.worker', import.meta.url), { type: 'module' }),
    },
    fine: fine === null ? undefined : {
      network: fine,
      runtime: runtime('.asyncify'),
      workers: 1,
      createWorker: () => new Worker(new URL('./split-fine.worker', import.meta.url), { type: 'module' }),
    },
    signal,
    progress,
    gaveUp: (error) => console.warn('The graphics chip can\'t split this recording, so it is split in fewer parts:', error),
  });
}
