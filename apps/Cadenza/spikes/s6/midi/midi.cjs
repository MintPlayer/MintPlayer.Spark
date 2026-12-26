'use strict';
// MIDI in and out on midi-file, and the least that turning performance ticks into written notes needs.
const { parseMidi, writeMidi } = require('midi-file');
const { frac, parse, midiNumber, unroll, str } = require('../lib/music.cjs');

const PPQ = 960;
const LIMIT = 1024 * 1024;                              // midi-file makes an object per event
const PERCUSSION = 9;                                    // channel 10, counting from 0

/** midi-file accepts a cut-off file without a word, so the chunk lengths are checked first. */
function check(bytes) {
  if (bytes.length > LIMIT) throw new Error('file too large');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const id = (at) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (bytes.length < 14 || id(0) !== 'MThd') throw new Error('not a MIDI file');
  const tracks = view.getUint16(10);
  let at = 8 + view.getUint32(4);
  for (let i = 0; i < tracks; i++) {
    if (at + 8 > bytes.length) throw new Error('truncated: a track is missing');
    const length = view.getUint32(at + 4);
    if (at + 8 + length > bytes.length) throw new Error('truncated: a track is cut off');
    at += 8 + length;
  }
}

/** midi-file reads text as Latin-1; most files today hold UTF-8. */
const utf8 = (s) => new TextDecoder().decode(Uint8Array.from(s, (c) => c.charCodeAt(0)));

function read(bytes) {
  check(bytes);
  const midi = parseMidi(bytes);
  if (!midi.header.ticksPerBeat) throw new Error('SMPTE time is not supported');
  const out = { ppq: midi.header.ticksPerBeat, format: midi.header.format, tempos: [], timeSignatures: [], keys: [], tracks: [], problems: {} };
  const problem = (k) => (out.problems[k] = (out.problems[k] || 0) + 1);
  midi.tracks.forEach((events, trackIndex) => {
    let tick = 0, name = '';
    const parts = new Map();                             // channel -> part (format 0 puts all channels in one track)
    const open = new Map();                              // channel/key -> note
    const part = (channel) => {
      if (!parts.has(channel)) parts.set(channel, { track: trackIndex, channel, program: 0, percussion: channel === PERCUSSION, notes: [] });
      return parts.get(channel);
    };
    for (const e of events) {
      tick += e.deltaTime;
      if (e.type === 'trackName') name = utf8(e.text);
      else if (e.type === 'setTempo') out.tempos.push({ tick, bpm: 60e6 / e.microsecondsPerBeat });
      else if (e.type === 'timeSignature') out.timeSignatures.push({ tick, num: e.numerator, den: e.denominator });
      else if (e.type === 'keySignature') out.keys.push({ tick, fifths: e.key, minor: e.scale === 1 });
      else if (e.type === 'programChange') {
        const p = part(e.channel);
        if (p.notes.length && p.program !== e.programNumber) problem('program changes inside a track');
        p.program = e.programNumber;
      } else if (e.type === 'controller') problem(e.controllerType === 64 ? 'sustain pedal events' : 'other controller events');
      else if (e.type === 'pitchBend') problem('pitch bends');
      else if (e.type === 'noteOn' || e.type === 'noteOff') {
        const id = e.channel * 128 + e.noteNumber;
        const held = open.get(id);
        if (held) { held.dur = tick - held.tick; open.delete(id); }
        else if (e.type === 'noteOff') problem('note off without a note on');
        if (e.type === 'noteOn') {
          const note = { tick, dur: 0, key: e.noteNumber, velocity: e.velocity };
          part(e.channel).notes.push(note);
          open.set(id, note);
        }
      }
    }
    for (const note of open.values()) { note.dur = tick - note.tick; problem('notes never released'); }
    for (const p of parts.values()) out.tracks.push({ ...p, name });
  });
  for (const list of [out.tempos, out.timeSignatures, out.keys]) list.sort((a, b) => a.tick - b.tick);
  return out;
}

/** Events with absolute ticks -> a track with delta times, note-offs before note-ons at the same tick. */
function track(events) {
  const order = (e) => (e.type === 'noteOff' ? 0 : e.type === 'noteOn' ? 2 : 1);
  events.sort((a, b) => a.tick - b.tick || order(a) - order(b));
  let last = 0;
  const out = events.map(({ tick, ...e }) => { const deltaTime = tick - last; last = tick; return { deltaTime, ...e }; });
  out.push({ deltaTime: 0, meta: true, type: 'endOfTrack' });
  return out;
}

const latin1 = (s) => String.fromCharCode(...new TextEncoder().encode(s));

/** The score model -> {tempos, timeSignatures, keys, tracks:[{name,program,channel,notes}]} in PPQ ticks. */
function performance(score) {
  const ticks = (s) => { const f = parse(s); return Math.round((f.n * PPQ * 4) / f.d); };
  const out = { tempos: [], timeSignatures: [], keys: [], tracks: [] };
  score.parts.forEach((part, index) => {
    // Unroll whole measures: each is one item whose "step" is its index.
    const items = [];
    part.measures.forEach((m, n) => {
      const bar = (location) => m.barlines.filter((b) => b.location === location);
      const left = bar('left'), right = bar('right');
      const ending = left.find((b) => b.ending?.type === 'start')?.ending.number.split(/[, ]+/).map(Number);
      items.push({ type: 'bar', repeatStart: left.some((b) => b.repeat?.direction === 'forward'), repeatEnd: false, ending: ending || null });
      items.push({ type: 'note', pitches: [{ step: n }], dur: parse(m.length) });
      items.push({ type: 'bar', repeatStart: false, repeatEnd: right.some((b) => b.repeat?.direction === 'backward'), ending: null });
    });
    // Attributes hold until the next one, so resolve them per measure in written order first.
    let transposition = 0;
    const offsets = part.measures.map((m) => {
      for (const a of m.attributes) if (a.transpose) transposition = a.transpose.chromatic + 12 * a.transpose.octave;
      return transposition;
    });
    const channel = part.channel ? part.channel - 1 : index < PERCUSSION ? index : index + 1;
    const notes = [];
    const tied = new Map();
    for (const played of unroll(items).notes) {
      const m = part.measures[played.step], start = ticks(played.start);
      if (index === 0) {
        for (const t of m.tempos) out.tempos.push({ tick: start + ticks(t.at), bpm: t.quarterBpm });
        for (const a of m.attributes) {
          if (a.time?.beats) out.timeSignatures.push({ tick: start + ticks(a.at), num: Number(a.time.beats), den: Number(a.time.beatType) });
          if (a.key?.fifths !== null && a.key) out.keys.push({ tick: start + ticks(a.at), fifths: a.key.fifths, minor: a.key.mode === 'minor' });
        }
      }
      for (const e of m.events) {
        if (e.rest || e.grace) continue;
        const key = e.unpitched ? midiNumber({ ...e, alter: 0 }) : midiNumber(e) + offsets[played.step];
        const note = { tick: start + ticks(e.onset), dur: ticks(e.dur), key, velocity: 80 };
        const held = tied.get(key);
        if (e.tieStop && held && held.tick + held.dur === note.tick) held.dur += note.dur;
        else notes.push(note);
        if (e.tieStart) tied.set(key, e.tieStop && held ? held : note);
        else tied.delete(key);
      }
    }
    out.tracks.push({ name: part.name, program: (part.program || 1) - 1, channel: channel % 16, notes });
  });
  return out;
}

function write(song) {
  const conductor = [
    ...song.tempos.map((t) => ({ tick: t.tick, meta: true, type: 'setTempo', microsecondsPerBeat: Math.round(60e6 / t.bpm) })),
    ...song.timeSignatures.map((t) => ({ tick: t.tick, meta: true, type: 'timeSignature', numerator: t.num, denominator: t.den, metronome: 24, thirtyseconds: 8 })),
    ...song.keys.map((k) => ({ tick: k.tick, meta: true, type: 'keySignature', key: k.fifths, scale: k.minor ? 1 : 0 })),
  ];
  const tracks = [track(conductor)];
  for (const t of song.tracks) {
    const events = [{ tick: 0, meta: true, type: 'trackName', text: latin1(t.name || '') }, { tick: 0, type: 'programChange', channel: t.channel, programNumber: t.program }];
    // The same key sounding twice at once cannot be written on one channel: cut the earlier one.
    const sorted = [...t.notes].sort((a, b) => a.tick - b.tick);
    const last = new Map();
    const cut = sorted.map((n) => ({ ...n }));
    for (const n of cut) {
      const before = last.get(n.key);
      if (before && before.tick + before.dur > n.tick) before.dur = n.tick - before.tick;
      last.set(n.key, n);
    }
    for (const n of cut) {
      if (n.dur <= 0) continue;
      events.push({ tick: n.tick, type: 'noteOn', channel: t.channel, noteNumber: n.key, velocity: n.velocity });
      events.push({ tick: n.tick + n.dur, type: 'noteOff', channel: t.channel, noteNumber: n.key, velocity: 0 });
    }
    tracks.push(track(events));
  }
  return Uint8Array.from(writeMidi({ header: { format: 1, numTracks: tracks.length, ticksPerBeat: PPQ }, tracks }));
}

/**
 * Snaps played notes to written time. Each quarter picks one grid, straight (32nds) or triplet (16th
 * triplets), whichever fits all its note starts and ends better. Returns fractions of a whole note.
 */
function quantise(notes, ppq) {
  const grids = [ppq / 8, ppq / 6];
  const points = new Map();
  for (const n of notes) for (const t of [n.tick, n.tick + n.dur]) {
    const beat = Math.floor((t + ppq / 16) / ppq);
    if (!points.has(beat)) points.set(beat, []);
    points.get(beat).push(t);
  }
  const chosen = new Map();
  for (const [beat, list] of points) {
    const error = grids.map((g) => list.reduce((sum, t) => sum + Math.abs(t - Math.round(t / g) * g), 0));
    chosen.set(beat, error[1] < error[0] * 0.8 ? grids[1] : grids[0]);
  }
  const snap = (t) => { const g = chosen.get(Math.floor((t + ppq / 16) / ppq)); return Math.round(t / g) * g; };
  return notes.map((n) => {
    const start = snap(n.tick);
    const end = Math.max(snap(n.tick + n.dur), start + ppq / 8);
    return { key: n.key, start: str(frac(Math.round(start), ppq * 4)), dur: str(frac(Math.round(end - start), ppq * 4)) };
  });
}

/** MIDI has no spelling: take the name nearest the key on the line of fifths. */
function spell(key, fifths = 0) {
  const names = 'FCGDAEB';
  let line = ((key % 12) * 7) % 12;                       // C=0, G=1, D=2 … on the line of fifths
  while (line < fifths - 4) line += 12;
  while (line > fifths + 7) line -= 12;
  const alter = Math.floor((line + 1) / 7);
  const step = names[(((line + 1) % 7) + 7) % 7];
  const natural = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[step];
  return { step, alter, oct: (key - natural - alter) / 12 - 1 };
}

module.exports = { PPQ, read, write, performance, quantise, spell, check };
