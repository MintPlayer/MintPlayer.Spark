import { bankLoader } from '@mintplayer/music-bank';
import { encodeWav, renderSong } from '@mintplayer/music-engine';
import type { NoteEvent, Song } from '@mintplayer/music-model';
import { emptySong, fraction, ZERO } from '@mintplayer/music-model';
import type { OpusPacket } from './ogg';
import { oggOpus } from './ogg';

// Spike S11 (docs/mintbeats_PRD.md §7): how late a recording is, whether it can be put in its place, and what a recorded minute takes to store.

const RATE = 48_000;
const CLICKS = 8;
const GAP = 0.5;
/** The longest delay looked for; Bluetooth can take 300 ms. */
const SEARCH = 0.45;

/** 10 ms rising from 1 to 6 kHz: its own shape is found in noise, and only at one place. */
const chirp = Float32Array.from({ length: RATE / 100 }, (_, i) => {
  const t = i / RATE;
  return Math.sin(2 * Math.PI * (1000 * t + 250_000 * t * t)) * Math.sin((Math.PI * i) / (RATE / 100)) ** 2;
});

/** Where the chirp starts in `sound` between two frames, and how much it stands out (1 = it is exactly the chirp). */
function find(sound: Float32Array, from: number, to: number): { at: number; match: number } {
  let best = { at: -1, match: 0 };
  const own = Math.sqrt(chirp.reduce((s, v) => s + v * v, 0));
  for (let at = Math.max(0, from); at < to && at + chirp.length <= sound.length; at++) {
    let sum = 0;
    let power = 0;
    for (let i = 0; i < chirp.length; i++) {
      const v = sound[at + i];
      sum += v * chirp[i];
      power += v * v;
    }
    const match = power === 0 ? 0 : Math.abs(sum) / Math.sqrt(power) / own;
    if (match > best.match) best = { at, match };
  }
  return best;
}

const median = (values: readonly number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const ms = (frames: number) => +((frames / RATE) * 1000).toFixed(2);

function clicks(context: BaseAudioContext, seconds: number): AudioBuffer {
  const buffer = new AudioBuffer({ length: Math.ceil(seconds * RATE), sampleRate: context.sampleRate });
  const data = buffer.getChannelData(0);
  for (let k = 0; k < CLICKS; k++) data.set(chirp.map((v) => v * 0.5), k * GAP * RATE);
  return buffer;
}

/** Plays the clicks into `out`, records `from`, and says for each click how many frames later it came back. */
async function round(context: AudioContext, out: AudioNode, from: AudioNode): Promise<{ late: number[]; match: number }> {
  const recorder = new AudioWorkletNode(context, 's11-recorder', { numberOfInputs: 1, numberOfOutputs: 0 });
  const seconds = CLICKS * GAP + SEARCH + 0.1;
  const start = Math.ceil((context.currentTime + 0.3) * RATE);
  const sound = new Float32Array(Math.ceil(seconds * RATE));
  recorder.port.onmessage = ({ data }: MessageEvent<{ frame: number; samples: Float32Array }>) => {
    const at = data.frame - start;
    if (at >= 0 && at + data.samples.length <= sound.length) sound.set(data.samples, at);
  };
  from.connect(recorder);
  const source = new AudioBufferSourceNode(context, { buffer: clicks(context, CLICKS * GAP) });
  source.connect(out);
  source.start(start / RATE);
  await new Promise((resolve) => setTimeout(resolve, (seconds + 0.6) * 1000));
  from.disconnect(recorder);
  source.disconnect();
  const found = Array.from({ length: CLICKS }, (_, k) => {
    const at = k * GAP * RATE;
    const hit = find(sound, at, at + SEARCH * RATE);
    return { late: hit.at - at, match: hit.match };
  });
  return { late: found.map((f) => f.late), match: +median(found.map((f) => f.match)).toFixed(2) };
}

/** Everything inside the browser: what goes out comes back through a MediaStream, a known delay and noise. So this measures the method, not a device. */
async function inside() {
  const known = 1234;
  const results: { late: number; spread: number }[] = [];
  for (let run = 0; run < 3; run++) {
    const context = new AudioContext({ sampleRate: RATE });
    await context.audioWorklet.addModule('/recorder.worklet.js');
    await context.resume();
    const out = new DelayNode(context, { delayTime: known / RATE });
    const stream = new MediaStreamAudioDestinationNode(context, { channelCount: 1 });
    const noise = new AudioBuffer({ length: RATE, sampleRate: RATE });
    noise.getChannelData(0).forEach((_, i, all) => { all[i] = (Math.random() - 0.5) * 0.1; });
    const hiss = new AudioBufferSourceNode(context, { buffer: noise, loop: true });
    hiss.connect(stream);
    hiss.start();
    out.connect(stream);
    const { late } = await round(context, out, new MediaStreamAudioSourceNode(context, { mediaStream: stream.stream }));
    results.push({ late: median(late) - known, spread: Math.max(...late) - Math.min(...late) });
    await context.close();
  }
  return { framesLateInsideTheBrowser: results.map((r) => r.late), framesBetweenClicksOfOneRun: results.map((r) => r.spread) };
}

/** The microphone, with what a browser does to a voice switched off: it would take the clicks away. */
const microphone = () => navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });

/** The owner's own device: clicks from the speakers into the microphone. The first run calibrates; the others say how far off that is, each with the microphone opened again. */
async function device(say: (text: string) => void) {
  const late: number[] = [];
  const spread: number[] = [];
  const match: number[] = [];
  let reported: object = {};
  for (let run = 0; run < 4; run++) {
    say(`Run ${run + 1} of 4: listen to the clicks and keep quiet…`);
    const stream = await microphone();
    const context = new AudioContext({ sampleRate: RATE, latencyHint: 'interactive' });
    await context.audioWorklet.addModule('/recorder.worklet.js');
    await context.resume();
    const result = await round(context, context.destination, new MediaStreamAudioSourceNode(context, { mediaStream: stream }));
    late.push(median(result.late));
    spread.push(Math.max(...result.late) - Math.min(...result.late));
    match.push(result.match);
    const settings = stream.getAudioTracks()[0].getSettings() as MediaTrackSettings & { latency?: number };
    reported = { baseLatencyMs: +(context.baseLatency * 1000).toFixed(1), outputLatencyMs: +((context.outputLatency ?? 0) * 1000).toFixed(1), inputLatencyMs: settings.latency === undefined ? null : +(settings.latency * 1000).toFixed(1) };
    stream.getTracks().forEach((t) => t.stop());
    await context.close();
  }
  return {
    lateMs: late.map(ms),
    offAfterCalibrationMs: late.slice(1).map((l) => ms(l - late[0])),
    betweenClicksMs: spread.map(ms),
    // Under about 0.3 the clicks were not heard, and the other figures mean nothing.
    clicksRecognized: match,
    browserSays: reported,
  };
}

async function encodeOpus(samples: Float32Array, bitrate: number): Promise<{ blob: Blob; seconds: number }> {
  const packets: OpusPacket[] = [];
  let head: Uint8Array | undefined;
  let failed: unknown;
  const encoder = new AudioEncoder({
    output: (chunk, metadata) => {
      const description = metadata?.decoderConfig?.description;
      if (description !== undefined) head = new Uint8Array(ArrayBuffer.isView(description) ? description.buffer.slice(description.byteOffset, description.byteOffset + description.byteLength) as ArrayBuffer : description.slice(0) as ArrayBuffer);
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      packets.push({ data, frames: Math.round(((chunk.duration ?? 20_000) * RATE) / 1e6) });
    },
    error: (e) => { failed = e; },
  });
  const t0 = performance.now();
  encoder.configure({ codec: 'opus', sampleRate: RATE, numberOfChannels: 1, bitrate });
  // The encoder looks ahead: silence at the end pushes the last real frames out.
  const padded = new Float32Array(samples.length + 4800);
  padded.set(samples);
  for (let at = 0; at < padded.length; at += RATE) {
    const part = padded.slice(at, at + RATE);
    encoder.encode(new AudioData({ format: 'f32-planar', sampleRate: RATE, numberOfFrames: part.length, numberOfChannels: 1, timestamp: Math.round((at / RATE) * 1e6), data: part }));
  }
  await encoder.flush();
  encoder.close();
  if (failed !== undefined) throw failed;
  if (head === undefined) throw new Error('The encoder gives no OpusHead.');
  return { blob: oggOpus(head, packets, samples.length), seconds: +((performance.now() - t0) / 1000).toFixed(2) };
}

const decode = async (blob: Blob) => new OfflineAudioContext(1, 1, RATE).decodeAudioData(await blob.arrayBuffer());

/** A melody on one instrument for a minute, as somebody would record it, with the hiss of a room (-60 dB). */
async function minute(instrument: string): Promise<Float32Array> {
  const events: NoteEvent[] = Array.from({ length: 200 }, (_, i) => ({
    id: `e${i}`, staff: 0, voice: 0, at: fraction(i, 8), length: fraction(1, 8), pitches: [{ step: [0, 2, 4, 1, 3, 5, 4, 2][i % 8], alter: 0, octave: 4 }], velocity: 70 + ((i * 11) % 40),
  }));
  const song: Song = {
    ...emptySong(26), tempos: [{ at: ZERO, bpm: 100 }],
    tracks: { t: { id: 't', order: 0, name: 't', instrument, clefs: ['treble'], transpose: 0, volume: 0.8, pan: 0, mute: false, solo: false, clips: { c: { id: 'c', length: null, events: Object.fromEntries(events.map((e) => [e.id, e])), tuplets: {}, slurs: {} } }, placements: { p: { id: 'p', clip: 'c', at: ZERO } } } },
  };
  const sound = await renderSong(song, { workletUrl: '/engine.worklet.js', loadInstrument: bankLoader({ variant: 'small' }), sampleRate: RATE });
  const left = sound.getChannelData(0);
  let peak = 0;
  for (const v of left) peak = Math.max(peak, Math.abs(v));
  return Float32Array.from({ length: 60 * RATE }, (_, i) => (left[i] ?? 0) * (0.5 / peak) + (Math.random() - 0.5) * 0.0035);
}

const megabytes = (bytes: number) => +(bytes / 1024 / 1024).toFixed(2);

async function storage() {
  const formats = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4;codecs=opus'];
  const opus = typeof AudioEncoder === 'undefined' ? null : (await AudioEncoder.isConfigSupported({ codec: 'opus', sampleRate: RATE, numberOfChannels: 1, bitrate: 96_000 })).supported;
  const out: Record<string, unknown> = { mediaRecorder: formats.filter((f) => MediaRecorder.isTypeSupported(f)), audioEncoderOpus: opus };
  const sizes: Record<string, unknown> = {};
  for (const instrument of ['gm:40', 'gm:0']) {
    const samples = await minute(instrument);
    const wav = encodeWav([samples], RATE);
    const flac = await (await fetch('/flac', { method: 'POST', body: wav })).arrayBuffer();
    const row: Record<string, unknown> = { wavMB: megabytes(wav.length), flacMB: megabytes(flac.byteLength), flacFramesBack: (await decode(new Blob([flac]))).length - samples.length };
    if (opus) {
      for (const kbit of [64, 96, 128]) {
        const { blob, seconds } = await encodeOpus(samples, kbit * 1000);
        row[`opus${kbit}`] = { MB: megabytes(blob.size), secondsToEncode: seconds };
      }
    }
    sizes[instrument] = row;
  }
  out['oneMinuteMono'] = sizes;

  if (opus) {
    // Clicks in, through a file, and out: are they where they were?
    const clean = clicks(new OfflineAudioContext(1, 1, RATE), CLICKS * GAP).getChannelData(0);
    const back = await decode((await encodeOpus(clean, 96_000)).blob);
    const moved = Array.from({ length: CLICKS }, (_, k) => find(back.getChannelData(0), k * GAP * RATE - 2000, k * GAP * RATE + 4000).at - k * GAP * RATE);
    out['opusFile'] = { framesMoved: moved, framesLongerThanBefore: back.length - clean.length };
  }
  return out;
}

const log = document.querySelector('pre')!;
const results: Record<string, unknown> = { browser: navigator.userAgent };
(window as unknown as { s11: unknown }).s11 = results;

function button(id: string, run: () => Promise<unknown>) {
  document.getElementById(id)!.addEventListener('click', async () => {
    log.textContent = 'Measuring…';
    try { results[id] = await run(); } catch (x) { results[id] = { failed: String(x) }; }
    log.textContent = JSON.stringify(results, null, 2);
  });
}
button('inside', inside);
button('storage', storage);
button('device', () => device((text) => { log.textContent = text; }));
