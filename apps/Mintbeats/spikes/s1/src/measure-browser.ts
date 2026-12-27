/**
 * The measurements that need a real AudioWorklet. Every function returns a small JSON string.
 * Nothing is audible: whatever plays live goes through a gain of zero.
 */
import type { Message } from './engine/engine.worklet';
import type { Song } from './engine/sequencer';
import { testBank } from '../tools/testbank';
import { expectedSeconds, timingSong } from '../tools/songs';
import { variants } from './main';

const RATE = 48000, TRACKS = 16;
let seq = 0;

type Reply = { seq: number; error?: string; frame: number; voices: number; position: number; sounding: number };
type Send = Message extends infer M ? M extends unknown ? Omit<M, 'seq'> : never : never;

async function engine(context: BaseAudioContext, variant: keyof typeof variants = 'worker') {
  await context.audioWorklet.addModule(variants[variant]());
  const node = new AudioWorkletNode(context, 'mintbeats-engine', { numberOfInputs: 0, numberOfOutputs: TRACKS, outputChannelCount: new Array(TRACKS).fill(2) });
  const waiting = new Map<number, (reply: Reply) => void>();
  node.port.onmessage = e => waiting.get(e.data.seq)?.(e.data);
  node.onprocessorerror = () => console.error('processor error');
  const send = (message: Send, transfer: Transferable[] = []) => new Promise<Reply>((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => reject(new Error(`no reply to ${message.type}`)), 10000);
    waiting.set(id, reply => { clearTimeout(timer); waiting.delete(id); if (reply.error) reject(new Error(reply.error)); else resolve(reply); });
    node.port.postMessage({ ...message, seq: id }, transfer);
  });
  return { node, send };
}

const bankBytes = async (url?: string) => url ? await (await fetch(url)).arrayBuffer() : testBank();

/** 16 stereo outputs into 32 channels of an offline context. */
async function offline32(seconds: number, song: Song, url?: string) {
  const context = new OfflineAudioContext({ numberOfChannels: 32, length: seconds * RATE, sampleRate: RATE });
  context.destination.channelCountMode = 'explicit';
  context.destination.channelInterpretation = 'discrete';
  const e = await engine(context);
  const merger = context.createChannelMerger(32);
  for (let t = 0; t < TRACKS; t++) {
    const splitter = context.createChannelSplitter(2);
    e.node.connect(splitter, t);
    splitter.connect(merger, 0, 2 * t);
    splitter.connect(merger, 1, 2 * t + 1);
  }
  merger.connect(context.destination);
  const bank = await bankBytes(url);
  await e.send({ type: 'bank', id: 'main', buffer: bank }, [bank]);
  await e.send({ type: 'load', song });
  await e.send({ type: 'play' });
  return { context, ...e };
}

/** Onsets and ends of sound on whatever is connected, with the context frame each happened on. */
const tapSource = `
registerProcessor('tap', class extends AudioWorkletProcessor {
  silent = 1000; loud = false;
  process(inputs) {
    const c = inputs[0][0];
    for (let i = 0; i < 128; i++) {
      if (c && Math.abs(c[i]) > 1e-4) {
        if (!this.loud) { this.loud = true; this.port.postMessage({ on: currentFrame + i }); }
        this.silent = 0;
      } else if (++this.silent === 240 && this.loud) { this.loud = false; this.port.postMessage({ off: currentFrame + i - 239 }); }
    }
    return true;
  }
});`;

async function live() {
  const context = new AudioContext({ sampleRate: RATE });
  await context.resume();
  const e = await engine(context);
  await context.audioWorklet.addModule(URL.createObjectURL(new Blob([tapSource], { type: 'text/javascript' })));
  const tap = new AudioWorkletNode(context, 'tap');
  const events: { on?: number; off?: number }[] = [];
  tap.port.onmessage = m => events.push(m.data);
  const mute = context.createGain();
  mute.gain.value = 0;
  for (let t = 0; t < TRACKS; t++) e.node.connect(tap, t);
  tap.connect(mute).connect(context.destination);
  const bank = testBank();
  await e.send({ type: 'bank', id: 'main', buffer: bank }, [bank]);
  return { context, events, ...e };
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
let running: { context: AudioContext; events: { on?: number }[]; song: Song; visibility: string[] } | null = null;

export const measurements = {
  /** Does this variant load, and does a note come out? */
  async smoke(variant: keyof typeof variants): Promise<string> {
    const context = new OfflineAudioContext({ numberOfChannels: 2, length: RATE / 2, sampleRate: RATE });
    try {
      const e = await engine(context, variant);
      e.node.connect(context.destination, 0);
      const bank = testBank();
      await e.send({ type: 'bank', id: 'main', buffer: bank }, [bank]);
      await e.send({ type: 'note', track: 0, key: 69, vel: 100 });
      const data = (await context.startRendering()).getChannelData(0);
      let peak = 0;
      for (const x of data) peak = Math.max(peak, Math.abs(x));
      return JSON.stringify({ variant, ok: peak > 0, peak: +peak.toFixed(4), url: variants[variant]().replace(location.origin, '') });
    } catch (error) {
      return JSON.stringify({ variant, ok: false, error: String(error), url: variants[variant]().replace(location.origin, '') });
    }
  },

  /** One track plays at a time; the loudest sample on any other output. */
  async crosstalk(url?: string): Promise<string> {
    let worst = 0, quietest = Infinity;
    for (let t = 0; t < TRACKS; t++) {
      const song = timingSong(10, false);
      song.tracks.forEach((track, i) => { track.program = url ? [0, 24, 32, 40, 42, 48, 56, 65, 73, 80, 81, 89, 19, 61, 11, 46][i] : 0; if (i !== t) track.notes = []; });
      const { context } = await offline32(2, song, url);
      const buffer = await context.startRendering();
      let own = 0;
      for (let c = 0; c < 32; c++) for (const x of buffer.getChannelData(c)) {
        if (c >> 1 === t) own = Math.max(own, Math.abs(x)); else worst = Math.max(worst, Math.abs(x));
      }
      quietest = Math.min(quietest, own);
    }
    return JSON.stringify({ tracks: TRACKS, worstOtherOutput: worst, quietestOwnPeak: +quietest.toFixed(4) });
  },

  /** Two renders of the same 20 s song on 32 channels. */
  async identical(url?: string): Promise<string> {
    const hashes = [];
    for (let run = 0; run < 2; run++) {
      const song = timingSong(20, false);
      if (url) song.tracks.forEach((track, i) => track.program = [0, 24, 32, 40, 42, 48, 56, 65, 73, 80, 81, 89, 19, 61, 11, 46][i]);
      const { context } = await offline32(20, song, url);
      const buffer = await context.startRendering();
      const all = new Float32Array(32 * buffer.length);
      for (let c = 0; c < 32; c++) all.set(buffer.getChannelData(c), c * buffer.length);
      hashes.push([...new Uint8Array(await crypto.subtle.digest('SHA-256', all))].map(b => b.toString(16).padStart(2, '0')).join(''));
    }
    return JSON.stringify({ identical: hashes[0] === hashes[1], sha256: hashes[0].slice(0, 16) });
  },

  /** The whole song rendered offline through the worklet; every onset in the mix against the tempo map. */
  async timing(seconds: number): Promise<string> {
    const song = timingSong(seconds, true);
    const context = new OfflineAudioContext({ numberOfChannels: 1, length: (seconds + 1) * RATE, sampleRate: RATE });
    const e = await engine(context);
    for (let t = 0; t < TRACKS; t++) e.node.connect(context.destination, t);
    const bank = testBank();
    await e.send({ type: 'bank', id: 'main', buffer: bank }, [bank]);
    await e.send({ type: 'load', song });
    await e.send({ type: 'play' });
    const started = performance.now();
    const data = (await context.startRendering()).getChannelData(0);
    const renderSeconds = (performance.now() - started) / 1000;
    const onsets: number[] = [];
    for (let i = 0, silent = 1000; i < data.length; i++) {
      if (Math.abs(data[i]) > 1e-7) { if (silent >= 240) onsets.push(i); silent = 0; } else silent++;
    }
    const expected = song.tracks.flatMap(t => t.notes.map(n => expectedSeconds(song.ppq, song.tempos, n.tick) * RATE)).sort((a, b) => a - b);
    // The play command is applied before the first block, so no offset is taken out.
    const worst = expected.reduce((w, x, i) => Math.max(w, Math.abs((onsets[i] ?? 0) - x)), 0);
    return JSON.stringify({ seconds, notes: expected.length, onsets: onsets.length, worstMs: +(worst / RATE * 1000).toFixed(4), renderSeconds: +renderSeconds.toFixed(1) });
  },

  /** Starts a live run; `liveResult` reads it after it has played. */
  async liveStart(seconds: number): Promise<string> {
    const { context, events, send } = await live();
    const song = timingSong(seconds, true);
    await send({ type: 'load', song });
    running = { context, events, song, visibility: [document.visibilityState] };
    document.addEventListener('visibilitychange', () => running!.visibility.push(document.visibilityState));
    await send({ type: 'play' });
    return JSON.stringify({ state: context.state, baseLatency: context.baseLatency, outputLatency: context.outputLatency });
  },

  liveResult(): string {
    const { context, events, song, visibility } = running!;
    const onsets = events.filter(e => e.on !== undefined).map(e => e.on!);
    const expected = song.tracks.flatMap(t => t.notes.map(n => expectedSeconds(song.ppq, song.tempos, n.tick) * RATE)).sort((a, b) => a - b).slice(0, onsets.length);
    const offset = onsets[0] - expected[0];
    const worst = expected.reduce((w, x, i) => Math.max(w, Math.abs(onsets[i] - x - offset)), 0);
    const stats = (context as unknown as { playbackStats?: { underrunEvents: number; underrunDuration: number } }).playbackStats;
    return JSON.stringify({ playedSeconds: +(context.currentTime).toFixed(1), onsetsHeard: onsets.length, worstMsAfterFirstOnset: +(worst / RATE * 1000).toFixed(4), visibility, underruns: stats ? [stats.underrunEvents, stats.underrunDuration] : 'not offered' });
  },

  /** From posting an edit to its first sample, live: a note added at the playhead, and a held note removed. */
  async editLatency(rounds: number): Promise<string> {
    const { context, events, send } = await live();
    await send({ type: 'load', song: { ppq: 480, tempos: [{ tick: 0, bpm: 120 }], tracks: Array.from({ length: TRACKS }, () => ({ program: 0, notes: [] })) } });
    await send({ type: 'play' });
    await sleep(300);
    const add: number[] = [], remove: number[] = [];
    for (let i = 1; i <= rounds; i++) {
      await sleep(20 + Math.random() * 30);
      // 960 ticks a second at 120 bpm: a note 5 ms ahead of the playhead the worklet last reported.
      const now = await send({ type: 'ping' });
      const sinceFrame = context.currentTime * RATE - now.frame;
      const tick = Math.ceil((now.position + Math.max(0, sinceFrame) + 240) / RATE * 960);
      events.length = 0;
      let sent = context.currentTime * RATE;
      await send({ type: 'add', track: i % TRACKS, note: { id: i, tick, dur: 960 * 60, key: 69, vel: 100 } });
      await sleep(80);
      const on = events.find(e => e.on !== undefined)?.on;
      if (on !== undefined) add.push((on - sent) / RATE * 1000);
      events.length = 0;
      sent = context.currentTime * RATE;
      await send({ type: 'remove', track: i % TRACKS, id: i });
      await sleep(80);
      const off = events.find(e => e.off !== undefined)?.off;
      if (off !== undefined) remove.push((off - sent) / RATE * 1000);
    }
    const summary = (x: number[]) => { x.sort((a, b) => a - b); return { heard: x.length, median: +x[x.length >> 1]?.toFixed(1), max: +x.at(-1)!?.toFixed(1) }; };
    const result = { addedNoteMs: summary(add), removedNoteMs: summary(remove), baseLatencyMs: +(context.baseLatency * 1000).toFixed(1), outputLatencyMs: +(context.outputLatency * 1000).toFixed(1) };
    await context.close();
    return JSON.stringify(result);
  },

  /** How long the audio thread is busy parsing a bank (it renders nothing meanwhile). */
  async bankLoad(url: string): Promise<string> {
    const { context, send } = await live();
    const bytes = await bankBytes(url), size = bytes.byteLength;
    const started = performance.now(), before = context.currentTime;
    await send({ type: 'bank', id: 'big', buffer: bytes }, [bytes]);
    const ms = performance.now() - started;
    await sleep(200);
    const stats = (context as unknown as { playbackStats?: { underrunEvents: number; underrunDuration: number } }).playbackStats;
    const result = { fileMB: +(size / 1048576).toFixed(2), replyMs: +ms.toFixed(1), contextAdvancedSeconds: +(context.currentTime - before).toFixed(2), underruns: stats ? [stats.underrunEvents, stats.underrunDuration] : 'not offered' };
    await context.close();
    return JSON.stringify(result);
  },

  /** Offline render time of 16 GM instruments with the voice cap full. */
  async perf(url: string, cap: number): Promise<string> {
    const programs = [48, 49, 50, 19, 89, 61, 52, 73, 81, 71, 68, 57, 90, 95, 16, 44];
    const tracks = programs.map((program, t) => ({ program, notes: Array.from({ length: cap / 16 * 20 }, (_, i) => ({ id: t * 1000 + i + 1, tick: Math.floor(i / (cap / 16)) * 960, dur: 960, key: 48 + (t + (i % (cap / 16)) * 5 + Math.floor(i / (cap / 16))) % 30, vel: 100 })) }));
    const context = new OfflineAudioContext({ numberOfChannels: 2, length: 20 * RATE, sampleRate: RATE });
    const e = await engine(context);
    for (let t = 0; t < TRACKS; t++) e.node.connect(context.destination, t);
    const bank = await bankBytes(url);
    await e.send({ type: 'bank', id: 'main', buffer: bank }, [bank]);
    await e.send({ type: 'voiceCap', cap });
    await e.send({ type: 'load', song: { ppq: 480, tempos: [], tracks } });
    await e.send({ type: 'play' });
    let voices = 0;
    void context.suspend(10).then(async () => { voices = (await e.send({ type: 'ping' })).voices; await context.resume(); });
    const started = performance.now();
    await context.startRendering();
    return JSON.stringify({ voiceCap: cap, voicesAt10s: voices, realTimeShare: +((performance.now() - started) / 20000).toFixed(3) });
  },
};
