'use strict';
// node measure.cjs <dir with lieder/*.mxl>
// Round trip score -> MIDI -> read, then what getting written notes back out of MIDI costs.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const esbuild = require('esbuild');
const xml = require('../musicxml/own-reader.cjs');
const midi = require('./midi.cjs');
const { parse, frac, str } = require('../lib/music.cjs');

const dir = path.join(process.argv[2], 'lieder');
let seed = 1;
const random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);   // same numbers every run

const totals = { files: 0, failed: 0, tracks: 0, notes: 0, identical: 0, bytes: 0 };
const problems = {};
const quantised = { exact: { starts: 0, lengths: 0 }, played: { starts: 0, lengths: 0 }, notes: 0 };
const spelling = { notes: 0, right: 0 };
let overlapping = 0;

for (const file of fs.readdirSync(dir)) {
  let score;
  try { score = xml.read(new Uint8Array(fs.readFileSync(path.join(dir, file)))); } catch { totals.failed++; continue; }
  totals.files++;
  const song = midi.performance(score);
  const bytes = midi.write(song);
  totals.bytes += bytes.length;
  const back = midi.read(bytes);
  Object.entries(back.problems).forEach(([k, v]) => (problems[k] = (problems[k] || 0) + v));

  const flat = (tracks) => tracks.flatMap((t, i) => t.notes.map((n) => `${i} ${n.tick} ${n.dur} ${n.key}`)).sort();
  // The writer cuts a unison on one channel; apply the same rule to the expectation.
  const expected = song.tracks.map((t) => {
    const last = new Map();
    const notes = [...t.notes].sort((a, b) => a.tick - b.tick).map((n) => ({ ...n }));
    for (const n of notes) {
      const before = last.get(n.key);
      if (before && before.tick + before.dur > n.tick) before.dur = n.tick - before.tick;
      last.set(n.key, n);
    }
    return { notes: notes.filter((n) => n.dur > 0) };
  }).filter((t) => t.notes.length);
  const a = flat(expected), b = flat(back.tracks);
  totals.notes += a.length;
  totals.tracks += back.tracks.length;
  if (JSON.stringify(a) === JSON.stringify(b)) totals.identical++;

  const tempo = back.tempos[0]?.bpm || 120;
  const jitter = (midi.PPQ * tempo * 0.015) / 60;          // ticks in 15 ms
  for (const t of back.tracks) {
    const notes = [...t.notes].sort((x, y) => x.tick - y.tick || x.key - y.key);
    const truth = notes.map((n) => ({ start: str(frac(n.tick, midi.PPQ * 4)), dur: str(frac(n.dur, midi.PPQ * 4)) }));
    const played = notes.map((n) => ({
      ...n,
      tick: Math.max(0, Math.round(n.tick + (random() * 2 - 1) * jitter)),
      dur: Math.max(1, Math.round(n.dur * (0.85 + random() * 0.13))),
    }));
    for (const [label, input] of [['exact', notes], ['played', played]]) {
      midi.quantise(input, midi.PPQ).forEach((q, i) => {
        if (q.start === truth[i].start) { quantised[label].starts++; if (q.dur === truth[i].dur) quantised[label].lengths++; }
      });
    }
    quantised.notes += notes.length;
    // Notes starting while an earlier one still sounds, not as a chord: they need a second voice.
    let end = 0, start = -1;
    for (const n of notes) {
      if (n.tick < end && n.tick !== start) overlapping++;
      if (n.tick + n.dur > end) { end = n.tick + n.dur; start = n.tick; }
    }
  }

  // Spelling: how often does "nearest to the key" give the composer's spelling?
  for (const part of score.parts) {
    let fifths = 0;
    for (const m of part.measures) {
      for (const at of m.attributes) if (at.key?.fifths !== undefined && at.key.fifths !== null) fifths = at.key.fifths;
      for (const e of m.events) {
        if (e.rest || e.grace || e.unpitched) continue;
        const guess = midi.spell((e.oct + 1) * 12 + { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[e.step] + e.alter, fifths);
        spelling.notes++;
        if (guess.step === e.step && guess.alter === e.alter && guess.oct === e.oct) spelling.right++;
      }
    }
  }
}

const code = esbuild.buildSync({ entryPoints: [path.join(__dirname, 'midi.cjs')], bundle: true, platform: 'browser', format: 'iife', globalName: 'M', write: false, nodePaths: (process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean) }).outputFiles[0].text;
const minified = esbuild.transformSync(code, { minify: true }).code;
const pct = (a, b) => ((100 * a) / b).toFixed(2) + '%';
console.log(JSON.stringify({
  bundleKB: Math.round(minified.length / 1024), gzipKB: Math.round(zlib.gzipSync(minified).length / 1024),
  roundTrip: { ...totals, problems },
  quantise: Object.fromEntries(['exact', 'played'].map((k) => [k, { startRight: pct(quantised[k].starts, quantised.notes), startAndLengthRight: pct(quantised[k].lengths, quantised.notes) }])),
  notesNeedingASecondVoice: pct(overlapping, quantised.notes),
  spellingFromKeyAlone: { ...spelling, rate: pct(spelling.right, spelling.notes) },
}, null, 1));
