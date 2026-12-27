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
  const first = Math.max(0, from);
  const last = Math.min(to, sound.length - shape.length + 1);
  const own = Math.sqrt(shape.reduce((sum, v) => sum + v * v, 0));
  let best = { at: -1, match: 0 };
  if (first >= last) return best;
  // The power up to each frame, so that the power under the shape is one subtraction.
  const power = new Float64Array(last - first + shape.length);
  for (let i = 1; i < power.length; i++) power[i] = power[i - 1] + sound[first + i - 1] ** 2;
  for (let at = first; at < last; at++) {
    const under = power[at - first + shape.length] - power[at - first];
    if (under <= 1e-9) continue;
    let sum = 0;
    for (let i = 0; i < shape.length; i++) sum += sound[at + i] * shape[i];
    const match = Math.abs(sum) / Math.sqrt(under) / own;
    if (match > best.match) best = { at, match };
  }
  return best;
}

/** The delay in frames, out of what was recorded from the first click on; null when the clicks can't be made out. */
export function delayIn(sound: Float32Array, sampleRate: number): number | null {
  const shape = chirp(sampleRate);
  const spread = Math.round(SPREAD * sampleRate);
  const late = (k: number, from: number, to: number): number | null => {
    const click = Math.round(k * GAP * sampleRate);
    const hit = findShape(sound, shape, click + from, click + to);
    return hit.match >= HEARD ? hit.at - click : null;
  };
  // More than half of the clicks have to agree, so one of the first half is among them: only those are looked for everywhere,
  // which is the slow part. A noise is found anywhere, a click always at the same place.
  for (let k = 0; k < CLICKS / 2; k++) {
    const place = late(k, 0, Math.round(SEARCH * sampleRate));
    if (place === null) continue;
    const found = Array.from({ length: CLICKS }, (_, other) => late(other, place - spread, place + spread + 1))
      .filter((f) => f !== null)
      .sort((a, b) => a - b);
    if (found.length > CLICKS / 2) return found[Math.floor(found.length / 2)];
  }
  return null;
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
