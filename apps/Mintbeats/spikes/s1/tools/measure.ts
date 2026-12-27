/**
 * Node measurements of the engine (the same code the worklet runs, on the same V8 as Chrome).
 * Run: node --expose-gc tools/measure.ts <timing|fuzz|tempo|perf|memory|identity|hotload> [bank.sf2]
 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { BasicSoundBank, SoundBankLoader } from 'spessasynth_core';
import { Engine, TRACKS } from '../src/engine/engine.ts';
import { Sequencer, TempoMap, type Command, type Note, type Song } from '../src/engine/sequencer.ts';
import { testBank } from './testbank.ts';
import { expectedSeconds, random, timingSong } from './songs.ts';

const RATE = 48000, BLOCK = 128;
const gm = () => new Uint8Array(readFileSync(process.argv[3] ?? 'bank/gu.sf2')).slice().buffer as ArrayBuffer;
const channels = () => Array.from({ length: TRACKS }, () => [new Float32Array(BLOCK), new Float32Array(BLOCK)]);
const clear = (outputs: Float32Array[][]) => outputs.forEach(o => { o[0].fill(0); o[1].fill(0); });
const db = (x: number) => x === 0 ? '-inf' : (20 * Math.log10(x)).toFixed(1);
let seq = 0;

async function engine(bank: ArrayBuffer): Promise<Engine> {
  const e = new Engine(RATE);
  await e.synth.ready;
  e.addBank('main', bank);
  return e;
}

/** A: every onset of a 10-minute song against the tempo map, per output. */
async function timing() {
  const song = timingSong(600, false);
  const e = await engine(testBank());
  e.send({ type: 'load', song: structuredClone(song) });
  e.send({ type: 'play' });
  const outputs = channels();
  const onsets: number[][] = Array.from({ length: TRACKS }, () => []);
  const silent = new Array<number>(TRACKS).fill(1000);
  const frames = 601 * RATE;
  const started = performance.now();
  for (let frame = 0; frame < frames; frame += BLOCK) {
    clear(outputs);
    e.render(outputs, BLOCK);
    for (let t = 0; t < TRACKS; t++) {
      const left = outputs[t][0];
      for (let i = 0; i < BLOCK; i++) {
        if (Math.abs(left[i]) > 1e-7) {
          if (silent[t] >= 240) onsets[t].push(frame + i);
          silent[t] = 0;
        } else silent[t]++;
      }
    }
  }
  let worst = 0, notes = 0, missing = 0;
  song.tracks.forEach((track, t) => {
    notes += track.notes.length;
    missing += Math.abs(track.notes.length - onsets[t].length);
    track.notes.forEach((n, i) => {
      const expected = expectedSeconds(song.ppq, song.tempos, n.tick) * RATE;
      worst = Math.max(worst, Math.abs((onsets[t][i] ?? 0) - expected));
    });
  });
  return { seconds: 600, tempoChanges: song.tempos.length, notes, missingOrExtraOnsets: missing, worstSamples: +worst.toFixed(2), worstMs: +(worst / RATE * 1000).toFixed(4), renderSeconds: +((performance.now() - started) / 1000).toFixed(1) };
}

/** Voices that are still held (not in release) in the synth, as "channel:key". */
function held(e: Engine): string[] {
  const voices = (e.synth as unknown as { voices: { isActive: boolean; releaseStartTime: number; channel: number; midiNote: number }[] }).voices;
  return [...new Set(voices.filter(v => v.isActive && v.releaseStartTime === Infinity).map(v => `${v.channel}:${v.midiNote}`))].sort();
}

/** B: 1,000 random edits, tempo changes, loops, seeks, pauses while playing. */
async function fuzz() {
  const results = [];
  for (const seed of [1, 2, 3, 4, 5]) {
    const next = random(seed), int = (n: number) => Math.floor(next() * n), ppq = 480, length = 64 * ppq;
    let id = 0;
    const note = (): Note => ({ id: ++id, tick: int(length), dur: 1 + int(4 * ppq), key: 48 + int(24), vel: 1 + int(127) });
    const song: Song = { ppq, tempos: [{ tick: 0, bpm: 120 }], tracks: Array.from({ length: TRACKS }, () => ({ program: 0, notes: Array.from({ length: 60 }, note) })) };
    const e = await engine(testBank());
    e.send({ type: 'load', song });
    e.send({ type: 'play' });
    const outputs = channels();
    let violations = 0, maxHeld = 0;
    const counts: Record<string, number> = {};
    for (let op = 0; op < 1000; op++) {
      const s = e.sequencer, track = int(TRACKS), notes = s.song.tracks[track].notes;
      const sounding = s.sounding.length ? s.sounding[int(s.sounding.length)] : null;
      // Half of the removes and updates aim at a note that is sounding right now.
      const pickTrack = sounding && next() < .5 ? sounding.track : track;
      const pick = pickTrack !== track && sounding ? s.song.tracks[pickTrack].notes.find(n => n.id === sounding.id) : notes[int(notes.length)];
      let command: Command;
      const r = int(100);
      if (r < 25) command = { type: 'add', track, note: { ...note(), tick: Math.max(0, Math.floor(s.tick) + int(2 * ppq) - ppq / 2) } };
      else if (r < 45 && pick) command = { type: 'remove', track: pickTrack, id: pick.id };
      else if (r < 65 && pick) command = { type: 'update', track: pickTrack, note: { ...pick, tick: next() < .5 ? pick.tick : int(length), dur: 1 + int(3 * ppq), key: next() < .7 ? pick.key : 48 + int(24) } };
      else if (r < 75) command = { type: 'tempos', tempos: [{ tick: 0, bpm: 40 + int(200) }, { tick: int(length), bpm: 40 + int(200) }] };
      else if (r < 83) { const start = int(length); command = { type: 'loop', loop: next() < .3 ? null : { start, end: start + 1 + int(8 * ppq) } }; }
      else if (r < 91) command = { type: 'seek', tick: int(length) };
      else if (r < 94) command = { type: 'pause' };
      else if (r < 96) command = { type: 'stop' };
      else command = { type: 'play' };
      counts[command.type] = (counts[command.type] ?? 0) + 1;
      e.send(command);
      if (!s.playing && next() < .7) e.send({ type: 'play' });
      for (let b = int(40); b >= 0; b--) { clear(outputs); e.render(outputs, BLOCK); }
      const expected = [...new Set(s.sounding.map(x => `${x.track}:${x.key}`))].sort();
      if (held(e).join() !== expected.join()) violations++;
      for (const x of s.sounding) {
        const n = s.song.tracks[x.track].notes.find(n => n.id === x.id);
        if (!n || (s.playing && (s.tick < n.tick - 8 || s.tick > n.tick + n.dur + 8))) violations++;
      }
      maxHeld = Math.max(maxHeld, expected.length);
    }
    e.send({ type: 'stop' });
    let tail = 0;
    for (let b = 0; b < RATE * 2 / BLOCK; b++) { clear(outputs); e.render(outputs, BLOCK); }
    for (const o of outputs) for (const x of o[0]) tail = Math.max(tail, Math.abs(x));
    results.push({ seed, operations: 1000, violations, maxHeld, voicesAfterStop: e.synth.voiceCount, peakAfterStop: tail, counts });
  }
  return results;
}

/** C: tempo changes while playing neither skip nor repeat a note (counted on a fake synth, no audio). */
function tempo() {
  let failures = 0, totalNotes = 0, changes = 0;
  for (let seed = 1; seed <= 50; seed++) {
    const next = random(seed), ppq = 480;
    let ons = 0;
    const s = new Sequencer({ noteOn: () => ons++, noteOff: () => {} }, RATE);
    const notes = Array.from({ length: 200 }, (_, i) => ({ id: i + 1, tick: i * 60, dur: 30, key: 60, vel: 100 }));
    s.apply({ type: 'load', song: { ppq, tempos: [{ tick: 0, bpm: 120 }], tracks: [{ program: 0, notes }] } });
    s.apply({ type: 'play' });
    for (let b = 0; s.tick < 200 * 60 && b < 1e6; b++) {
      s.render(BLOCK, () => {});
      if (next() < .02) { s.apply({ type: 'tempos', tempos: [{ tick: 0, bpm: 30 + next() * 270 }] }); changes++; }
    }
    totalNotes += 200;
    if (ons !== 200) failures++;
  }
  return { runs: 50, totalNotes, tempoChanges: changes, runsWithSkippedOrRepeatedNotes: failures };
}

/** D: render time against real time and per-block time with the voice cap full. */
async function perf() {
  const programs = [48, 49, 50, 19, 89, 61, 52, 73, 81, 71, 68, 57, 90, 95, 16, 44];
  const results = [];
  const bank = gm();
  for (const [cap, effects] of [[64, false], [128, false], [64, true], [128, true]] as const) {
    const e = await engine(bank.slice(0));
    e.synth.setSystemParameter('voiceCap', cap);
    e.synth.setSystemParameter('effectsEnabled', effects);
    e.send({ type: 'load', song: { ppq: 480, tempos: [], tracks: programs.map(program => ({ program, notes: [] })) } });
    const outputs = channels(), times: number[] = [], passes = [];
    let minVoices = Infinity, maxVoices = 0;
    const blocks = 30 * RATE / BLOCK;
    // The second pass plays the same notes again: every sample is decoded and the code is compiled by then.
    for (let pass = 0; pass < 2; pass++) {
    times.length = 0;
    for (let b = 0; b < blocks; b++) {
      clear(outputs);
      const start = performance.now();
      // A new chord note on every track twice a second, so attacks and voice stealing are in the figure.
      if (b % 188 === 0) for (let t = 0; t < TRACKS; t++) for (let k = 0; k < cap / 16; k++) e.synth.noteOn(t, 48 + (b / 188 + k * 5 + t) % 30, 100);
      e.render(outputs, BLOCK);
      times.push(performance.now() - start);
      if (b > 375) { minVoices = Math.min(minVoices, e.synth.voiceCount); maxVoices = Math.max(maxVoices, e.synth.voiceCount); }
    }
    passes.push({ over: times.slice(375).filter(t => t > BLOCK / RATE * 1000).length, max: +Math.max(...times.slice(375)).toFixed(3) });
    }
    const warm = times.slice(375).sort((a, b) => a - b), total = warm.reduce((a, b) => a + b, 0), budget = BLOCK / RATE * 1000;
    results.push({ voiceCap: cap, effects, voices: `${minVoices}-${maxVoices}`, realTimeShare: +(total / (warm.length * budget)).toFixed(3), medianMs: +warm[warm.length >> 1].toFixed(3), p999Ms: +warm[Math.floor(warm.length * .999)].toFixed(3), maxMs: +warm.at(-1)!.toFixed(3), blocksOverBudget: passes.map(p => p.over), passMaxMs: passes.map(p => p.max), budgetMs: +budget.toFixed(3) });
  }
  return results;
}

/** One preset and only its samples, as a bank of its own. */
function single(bank: BasicSoundBank, program: number): ArrayBuffer {
  const out = new BasicSoundBank('sf2');
  out.soundBankInfo = { ...bank.soundBankInfo };
  out.clonePreset(bank.presets.find(p => p.program === program && p.bankMSB === 0 && !p.isGMGSDrum)!);
  out.flush();
  return out.writeSF2();
}

async function used(): Promise<number> {
  for (let i = 0; i < 4; i++) { (globalThis as { gc?: () => void }).gc!(); await new Promise(r => setTimeout(r, 30)); }
  const m = process.memoryUsage();
  return m.heapUsed + m.arrayBuffers;
}

/** Plays every program across the keyboard, so the samples it needs are decoded. */
function playAll(e: Engine, programs: number[]) {
  e.send({ type: 'load', song: { ppq: 480, tempos: [], tracks: programs.map(program => ({ program, notes: [] })) } });
  const outputs = channels();
  for (let key = 36; key <= 84; key += 2) {
    programs.forEach((_, t) => e.synth.noteOn(t, key, 100));
    for (let b = 0; b < 20; b++) { clear(outputs); e.render(outputs, BLOCK); }
    programs.forEach((_, t) => e.synth.noteOff(t, key));
  }
}

const MB = (bytes: number) => +(bytes / 1048576).toFixed(1);

/** E: whole bank against one bank per instrument. */
async function memory() {
  const programs = [0, 24, 32, 40, 42, 48, 56, 65, 73, 80];
  const source = SoundBankLoader.fromArrayBuffer(gm());
  const parts = programs.map(p => single(source, p));
  const sizes = Array.from({ length: 128 }, (_, p) => single(source, p).byteLength);
  source.destroySoundBank();

  let before = await used();
  let full: Engine | null = await engine(gm());
  const fullLoaded = await used() - before;
  playAll(full, programs);
  const fullPlayed = await used() - before;
  full = null;

  before = await used();
  const split = new Engine(RATE);
  await split.synth.ready;
  const loadMs = parts.map((part, i) => { const s = performance.now(); split.addBank('p' + programs[i], part.slice(0)); return +(performance.now() - s).toFixed(1); });
  const splitLoaded = await used() - before;
  playAll(split, programs);
  const splitPlayed = await used() - before;

  // Does an instrument loaded on its own sound the same as out of the whole bank?
  const same = [];
  for (const [i, program] of programs.entries()) {
    const render = async (bank: ArrayBuffer) => {
      const e = await engine(bank);
      e.send({ type: 'load', song: { ppq: 480, tempos: [], tracks: [{ program, notes: [{ id: 1, tick: 0, dur: 960, key: 60, vel: 100 }] }] } });
      e.send({ type: 'play' });
      return hash(e, 2);
    };
    same.push(await render(gm()) === await render(parts[i]));
  }
  const sorted = [...sizes].sort((a, b) => a - b);
  return {
    programs,
    fullBank: { fileMB: MB(gm().byteLength), loadedMB: MB(fullLoaded), afterPlayingTenMB: MB(fullPlayed) },
    tenSingleBanks: { fileMB: MB(parts.reduce((a, p) => a + p.byteLength, 0)), loadedMB: MB(splitLoaded), afterPlayingMB: MB(splitPlayed), parseMs: loadMs },
    all128SingleBanksMB: { median: MB(sorted[64]), largest: MB(sorted[127]), total: MB(sizes.reduce((a, b) => a + b, 0)) },
    identicalToFullBank: `${same.filter(Boolean).length}/${same.length}`,
  };
}

/** sha256 over all 32 output channels of `seconds` of rendering. */
function hash(e: Engine, seconds: number): string {
  const sha = createHash('sha256'), outputs = channels();
  for (let b = 0; b < seconds * RATE / BLOCK; b++) {
    clear(outputs);
    e.render(outputs, BLOCK);
    for (const o of outputs) for (const c of o) sha.update(new Uint8Array(c.buffer));
  }
  return sha.digest('hex');
}

/** F: two fresh engines, same song, GM instruments; and crosstalk between outputs. */
async function identity() {
  const song = timingSong(30, false);
  song.tracks.forEach((t, i) => t.program = [0, 24, 32, 40, 42, 48, 56, 65, 73, 80, 81, 89, 19, 61, 11, 46][i]);
  const bank = gm();
  const render = async (effects: boolean) => {
    const e = await engine(bank.slice(0));
    e.synth.setSystemParameter('effectsEnabled', effects);
    e.send({ type: 'load', song: structuredClone(song) });
    e.send({ type: 'play' });
    return hash(e, 30);
  };
  const dry = [await render(false), await render(false)], wet = [await render(true), await render(true)];

  let worstOther = 0, quietestPlayed = Infinity;
  for (let t = 0; t < TRACKS; t++) {
    const e = await engine(bank.slice(0));
    const only = structuredClone(song);
    only.tracks.forEach((track, i) => { if (i !== t) track.notes = []; });
    e.send({ type: 'load', song: only });
    e.send({ type: 'play' });
    const outputs = channels();
    let own = 0;
    for (let b = 0; b < 3 * RATE / BLOCK; b++) {
      clear(outputs);
      e.render(outputs, BLOCK);
      for (let o = 0; o < TRACKS; o++) for (const c of outputs[o]) for (const x of c) {
        if (o === t) own = Math.max(own, Math.abs(x)); else worstOther = Math.max(worstOther, Math.abs(x));
      }
    }
    quietestPlayed = Math.min(quietestPlayed, own);
  }
  return { dryIdentical: dry[0] === dry[1], effectsIdentical: wet[0] === wet[1], crosstalkPeakDbfs: db(worstOther), quietestPlayingTrackPeakDbfs: db(quietestPlayed) };
}

/** G: adding an instrument while another holds a note leaves that note sample for sample the same. */
async function hotload() {
  const source = SoundBankLoader.fromArrayBuffer(gm());
  const strings = single(source, 48), flute = single(source, 73);
  const run = async (add: boolean) => {
    const e = new Engine(RATE);
    await e.synth.ready;
    // The song is loaded before its banks arrive: the channels must pick the presets up afterwards.
    e.send({ type: 'load', song: { ppq: 480, tempos: [], tracks: [{ program: 48, notes: [{ id: 1, tick: 0, dur: 4000, key: 60, vel: 100 }] }, { program: 73, notes: [{ id: 2, tick: 1920, dur: 960, key: 72, vel: 100 }] }] } });
    e.addBank('strings', strings.slice(0));
    e.send({ type: 'play' });
    const outputs = channels(), first: number[] = [];
    let secondPeak = 0;
    for (let b = 0; b < 3 * RATE / BLOCK; b++) {
      if (b === 100 && add) e.addBank('flute', flute.slice(0));
      clear(outputs);
      e.render(outputs, BLOCK);
      first.push(...outputs[0][0]);
      for (const x of outputs[1][0]) secondPeak = Math.max(secondPeak, Math.abs(x));
    }
    return { first, secondPeak, preset: e.synth.midiChannels[1].preset?.name };
  };
  const without = await run(false), added = await run(true);
  return {
    heldNotePeak: db(Math.max(...without.first.slice(0, RATE).map(Math.abs))),
    heldNoteUnchanged: without.first.every((x, i) => x === added.first[i]),
    track2Preset: { bankMissing: without.preset, bankAdded: added.preset },
    track2Peak: { bankMissing: db(without.secondPeak), bankAdded: db(added.secondPeak) },
  };
}

const commands: Record<string, () => unknown> = { timing, fuzz, tempo, perf, memory, identity, hotload };
console.log(JSON.stringify(await commands[process.argv[2]](), null, 1));
