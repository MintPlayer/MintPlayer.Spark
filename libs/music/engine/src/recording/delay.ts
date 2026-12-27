import { Recorder } from './recorder';

// How late a recording is: from the moment a sound leaves the context, through the speakers, the air and the microphone, until it is back. The browser's
// own figures miss more than half of it (docs/mintbeats_PRD.md §7.1 S11), so it is measured: clicks out of the speakers, into the microphone.

const CLICKS = 8;
/** Seconds between two clicks. */
const GAP = 0.5;
/** The longest delay that is looked for; Bluetooth can take 300 ms. */
const SEARCH = 0.45;
/** Below this the clicks were not heard, and what was found means nothing. */
const HEARD = 0.3;
/** The clicks that were found lie at most this far apart, in seconds. */
const SPREAD = 0.005;

/** 10 ms rising from 1 to 6 kHz: its shape is recognized in noise, and at one place only. */
export function chirp(sampleRate: number): Float32Array {
  const length = Math.round(sampleRate / 100);
  return Float32Array.from({ length }, (_, i) => {
    const t = i / sampleRate;
    return 0.5 * Math.sin(2 * Math.PI * (1000 * t + 250_000 * t * t)) * Math.sin((Math.PI * i) / length) ** 2;
  });
}

/** Where `shape` begins in `sound`, between two frames, and how much it is that shape: 1 is exactly. */
export function findShape(sound: Float32Array, shape: Float32Array, from: number, to: number): { readonly at: number; readonly match: number } {
  const own = Math.sqrt(shape.reduce((sum, v) => sum + v * v, 0));
  let best = { at: -1, match: 0 };
  for (let at = Math.max(0, from); at < to && at + shape.length <= sound.length; at++) {
    let [sum, power] = [0, 0];
    for (let i = 0; i < shape.length; i++) {
      const v = sound[at + i];
      sum += v * shape[i];
      power += v * v;
    }
    const match = power === 0 ? 0 : Math.abs(sum) / Math.sqrt(power) / own;
    if (match > best.match) best = { at, match };
  }
  return best;
}

/** The delay in frames, out of what was recorded from the first click on; null when the clicks can't be made out. */
export function delayIn(sound: Float32Array, sampleRate: number): number | null {
  const shape = chirp(sampleRate);
  const found = Array.from({ length: CLICKS }, (_, k) => {
    const at = Math.round(k * GAP * sampleRate);
    const hit = findShape(sound, shape, at, at + Math.round(SEARCH * sampleRate));
    return { late: hit.at - at, match: hit.match };
  })
    .filter((f) => f.match >= HEARD)
    .sort((a, b) => a.late - b.late);
  if (found.length <= CLICKS / 2) return null;
  const middle = found[Math.floor(found.length / 2)].late;
  // A noise is found anywhere, a click always at the same place.
  return found.filter((f) => Math.abs(f.late - middle) <= SPREAD * sampleRate).length > CLICKS / 2 ? middle : null;
}

/** Plays the clicks and listens to them, about five seconds. In seconds; null when they were not heard. */
export async function measureDelay(context: AudioContext, stream: MediaStream): Promise<number | null> {
  const rate = context.sampleRate;
  const buffer = new AudioBuffer({ length: Math.ceil(CLICKS * GAP * rate), sampleRate: rate });
  const shape = chirp(rate) as Float32Array<ArrayBuffer>;
  for (let k = 0; k < CLICKS; k++) buffer.copyToChannel(shape, 0, Math.round(k * GAP * rate));
  const recorder = new Recorder(context, stream);
  const start = Math.ceil((context.currentTime + 0.3) * rate);
  const source = new AudioBufferSourceNode(context, { buffer });
  source.connect(context.destination);
  source.start(start / rate);
  await new Promise((resolve) => setTimeout(resolve, (0.3 + CLICKS * GAP + SEARCH + 0.3) * 1000));
  source.disconnect();
  const delay = delayIn(recorder.stop(start), rate);
  return delay === null ? null : delay / rate;
}

/** What the browser says of the delay, until it is measured. */
export function reportedDelay(context: AudioContext, stream: MediaStream): number {
  const settings = stream.getAudioTracks()[0]?.getSettings() as (MediaTrackSettings & { readonly latency?: number }) | undefined;
  return context.baseLatency + (context.outputLatency || 0) + (settings?.latency ?? 0);
}
