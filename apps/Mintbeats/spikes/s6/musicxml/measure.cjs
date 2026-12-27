'use strict';
// node measure.cjs <dir with lieder/*.mxl and suite/*>
// Three readers, one yardstick: the elements of D16's set counted in the input XML (by regex, no parser)
// against the same count after that reader has read the file and written it again.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const vm = require('vm');
const esbuild = require('esbuild');
const own = require('./own-reader.cjs');
const { write } = require('./writer.cjs');
const { frac, add, str } = require('../lib/music.cjs');

const corpus = process.argv[2];
const nodePaths = (process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean);

const FEATURES = {
  // D16
  parts: /<part id=/g, pitched: /<pitch[ >]/g, rests: /<rest\b/g, chords: /<chord\s*\/>/g, unpitched: /<unpitched\b/g,
  ties: /<tie [^>]*type="start"/g, slurs: /<slur [^>]*type="start"/g, tuplets: /<time-modification>/g,
  keys: /<key[ >]/g, times: /<time[ >](?!-)/g, clefs: /<clef[ >](?!-)/g, transpose: /<transpose[ >]/g,
  notesOnStaff2: /<staff>\s*2\s*<\/staff>/g, notesInVoice2: /<voice>\s*2\s*<\/voice>/g, tempo: /<sound [^>]*tempo=|<metronome/g,
  repeats: /<repeat [^>]*direction=/g, endings: /<ending [^>]*type="start"/g,
  // beyond D16: shows what a reader drops
  grace: /<grace\b/g, lyrics: /<lyric[ >]/g, dynamics: /<dynamics[ >]/g, articulations: /<articulations/g,
  fermatas: /<fermata\b/g, words: /<words[ >]/g, wedges: /<wedge /g, beams: /<beam[ >]/g, harmony: /<harmony[ >]/g,
};
const D16 = Object.keys(FEATURES).slice(0, Object.keys(FEATURES).indexOf('grace'));
// Staff and voice also appear on directions and <forward>; D16 is about the notes, so count those inside <note>.
const count = (xml) => {
  const notes = (xml.match(/<note\b[\s\S]*?<\/note>/g) || []).join('');
  return Object.fromEntries(Object.entries(FEATURES).map(([k, re]) => [k, ((k.startsWith('notesO') || k.startsWith('notesI') ? notes : xml).match(re) || []).length]));
};
// A tempo may legitimately be written twice (metronome + sound): compare presence in pairs.
const same = (feature, a, b) => (feature === 'tempo' ? a > 0 === b > 0 : feature === 'clefs' || feature === 'keys' || feature === 'times' ? b >= a : a === b);

const libraries = {
  'own (fast-xml-parser)': {
    entry: `const own = require(${JSON.stringify(path.join(__dirname, 'own-reader.cjs'))}); const { write } = require(${JSON.stringify(path.join(__dirname, 'writer.cjs'))});
      module.exports = { read: (b) => own.read(b), write };`,
  },
  'musicxml-io 0.15.0': { entry: `const m = require('musicxml-io'); module.exports = { read: (b) => m.parseAuto(b), write: (s) => m.serialize(s) };` },
  '@stringsync/musicxml 0.4.0': {
    entry: `const { MusicXML } = require('@stringsync/musicxml'); module.exports = { read: (t) => MusicXML.parse(t), write: (s) => s.serialize(), textOnly: true };`,
  },
};

/** Bundle for the browser and load in a context with no DOM, no require and no Buffer. */
function load(entry) {
  const code = esbuild.buildSync({ stdin: { contents: entry, resolveDir: __dirname }, bundle: true, platform: 'browser', format: 'iife', globalName: 'L', write: false, nodePaths }).outputFiles[0].text;
  const context = vm.createContext({ TextDecoder, TextEncoder, crypto: globalThis.crypto });
  vm.runInContext(code, context);
  const minified = esbuild.transformSync(code, { minify: true }).code;
  return { api: context.L, context, kb: Math.round(minified.length / 1024), gzipKb: Math.round(zlib.gzipSync(minified).length / 1024) };
}

function files(dir) {
  return fs.readdirSync(path.join(corpus, dir)).map((f) => path.join(corpus, dir, f));
}

/** 1,000 bars of piano on two staves: 8 eighths over 2 half-note chords. */
function thousandBars() {
  const measures = [];
  for (let n = 0; n < 1000; n++) {
    const events = [];
    const base = { grace: false, chord: false, cue: false, rest: false, unpitched: false, alter: 0, tieStart: false, tieStop: false, slurStart: 0, slurStop: 0, tuplet: null, dots: 0 };
    for (let i = 0; i < 8; i++) events.push({ ...base, onset: str(frac(i, 8)), dur: '1/8', voice: '1', staff: 1, step: 'CDEFGABC'[(i + n) % 8], oct: 5, type: 'eighth' });
    for (let i = 0; i < 4; i++) events.push({ ...base, onset: str(frac(Math.floor(i / 2), 2)), chord: i % 2 === 1, dur: '1/2', voice: '2', staff: 2, step: i % 2 ? 'G' : 'C', oct: 3, type: 'half' });
    measures.push({ number: String(n + 1), events, tempos: [], barlines: [], length: '1/1', attributes: n ? [] : [{ at: '0/1', key: { fifths: 0 }, time: { beats: '4', beatType: '4' }, staves: 2, clefs: [{ staff: 1, sign: 'G', line: 2 }, { staff: 2, sign: 'F', line: 4 }] }] });
  }
  return write({ title: 'thousand bars', creators: [], rights: [], parts: [{ name: 'Piano', program: 1, channel: 1, measures }] });
}

/** Sounding notes of a score, from the own model. */
const ownNotes = (score) => score.parts.flatMap((p, i) => p.measures.flatMap((m, n) => m.events.filter((e) => !e.rest && !e.grace)
  .map((e) => `${i} ${n} ${e.staff} ${e.voice} ${e.onset} ${e.dur} ${e.step}${e.alter}${e.oct}`)));

/** The same, from musicxml-io's model (its divisions, backup and forward). */
function ioNotes(score) {
  const out = [];
  score.parts.forEach((part, i) => {
    let divisions = 1;
    part.measures.forEach((m, n) => {
      divisions = m.attributes?.divisions ?? divisions;
      let at = 0, previous = 0;
      for (const e of m.entries) {
        if (e.type === 'attributes') divisions = e.attributes.divisions ?? divisions;
        else if (e.type === 'backup') at -= e.duration;
        else if (e.type === 'forward') at += e.duration;
        else if (e.type === 'note') {
          const onset = e.chord ? previous : at;
          if (!e.chord && !e.grace) { previous = at; at += e.duration; }
          if (e.rest || e.grace) continue;
          const time = (units) => str(frac(Math.round(units * 1000), Math.round(divisions * 4000)));
          const pitch = e.pitch ? `${e.pitch.step}${e.pitch.alter || 0}${e.pitch.octave}` : `${e.unpitched?.displayStep}0${e.unpitched?.displayOctave}`;
          out.push(`${i} ${n} ${e.staff || 1} ${e.voice || '1'} ${time(onset)} ${time(e.duration)} ${pitch}`);
        }
      }
    });
  });
  return out;
}

const all = [...files('lieder'), ...files('suite')];
const inputs = all.map((file) => {
  const bytes = new Uint8Array(fs.readFileSync(file));
  let text = null, refused = null;
  try { text = own.toText(bytes); } catch (e) { refused = e.message; }
  return { file, lieder: file.includes('lieder'), bytes, text, refused, truth: text && count(text) };
});
const big = thousandBars();

for (const [label, lib] of Object.entries(libraries)) {
  const { api, kb, gzipKb } = load(lib.entry);
  const sets = { lieder: { files: 0, read: 0, keepsD16: 0 }, suite: { files: 0, read: 0, keepsD16: 0 } };
  const lost = {}, errors = {};
  let slowest = 0;
  for (const input of inputs) {
    const set = sets[input.lieder ? 'lieder' : 'suite'];
    set.files++;
    let out;
    const t0 = performance.now();
    try {
      if (input.text === null) throw new Error(input.refused);
      out = api.write(api.read(api.textOnly ? input.text : input.bytes));
    } catch (e) {
      const kind = String(e.message).split(/[:\n\[{]/)[0].slice(0, 60);
      errors[kind] = (errors[kind] || 0) + 1;
      continue;
    }
    slowest = Math.max(slowest, performance.now() - t0);
    set.read++;
    const after = count(out);
    let whole = true;
    for (const [feature, n] of Object.entries(input.truth)) {
      if (n === 0 || same(feature, n, after[feature])) continue;
      lost[feature] = (lost[feature] || 0) + 1;
      if (D16.includes(feature)) whole = false;
    }
    if (whole) set.keepsD16++;
  }
  let t0 = performance.now(), thousand;
  try { api.read(big); thousand = Math.round(performance.now() - t0) + ' ms'; } catch (e) { thousand = 'failed: ' + e.message.slice(0, 60); }
  console.log(label, JSON.stringify({ bundleKB: kb, gzipKB: gzipKb, sets, readAndWriteSlowestMs: Math.round(slowest), read1000Bars: thousand, errors, filesLosingFeature: lost }));
}
console.log('features present in files:', JSON.stringify(Object.fromEntries(Object.keys(FEATURES).map((f) => [f, inputs.filter((i) => i.truth?.[f]).length]))));
console.log('1000-bar file KB:', Math.round(big.length / 1024));

// Model round trip of the own reader + writer, and note-for-note agreement with musicxml-io.
const io = require('musicxml-io');
const roundtrip = { files: 0, identical: 0, differingFields: {} };
const agreement = { files: 0, identical: 0, ownNotes: 0, shared: 0, lieder: { files: 0, identical: 0 } };
for (const input of inputs) {
  let model;
  try { model = own.read(input.bytes); } catch { continue; }
  roundtrip.files++;
  try {
    const exported = write(model);
    if (process.argv[3]) fs.writeFileSync(path.join(process.argv[3], path.basename(input.file).replace(/\.\w+$/, '.musicxml')), exported);
    const again = own.read(exported);
    // A part without <attributes> gets one on export (MusicXML needs divisions): not a difference.
    const stated = (score) => JSON.stringify(score.parts.map((p) => p.measures.map((m) => m.attributes.filter((a) => Object.keys(a).length > 1))));
    const rest = (score) => JSON.stringify(score.parts.map((p) => p.measures.map((m) => [m.tempos.length > 0, m.barlines, m.length, m.events])));
    if (stated(again) === stated(model) && rest(again) === rest(model)) roundtrip.identical++;
    else {
      const kind = stated(again) === stated(model) ? 'content' : 'attributes';
      roundtrip.differingFields[kind] = (roundtrip.differingFields[kind] || 0) + 1;
    }
  } catch (e) { roundtrip.differingFields.error = (roundtrip.differingFields.error || 0) + 1; }
  try {
    const mine = ownNotes(model), theirs = ioNotes(io.parseAuto(input.bytes));
    const pool = new Map();
    for (const n of theirs) pool.set(n, (pool.get(n) || 0) + 1);
    const shared = mine.filter((n) => pool.get(n) > 0 && pool.set(n, pool.get(n) - 1)).length;
    agreement.files++;
    agreement.ownNotes += mine.length;
    agreement.shared += shared;
    const identical = shared === mine.length && theirs.length === mine.length;
    if (identical) agreement.identical++;
    if (input.lieder) { agreement.lieder.files++; if (identical) agreement.lieder.identical++; }
  } catch {}
}
console.log('own write+read round trip:', JSON.stringify(roundtrip));
console.log('own vs musicxml-io, onset/length/pitch:', JSON.stringify(agreement));
