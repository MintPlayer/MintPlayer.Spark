'use strict';
// node measure.cjs <tunes.json of TheSession-data> <work dir outside the repo> [abc2midi as a WSL path]
//
// DATA TERMS: TheSession's data may not be processed by language models. This script therefore prints
// counts and error categories only, never a tune, a title, a name or a line of ABC.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const vm = require('vm');
const { execFileSync } = require('child_process');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');

if (!isMainThread) {
  // The worker holds the parser in an empty JavaScript context: no window, no document, no require.
  const context = vm.createContext({});
  vm.runInContext(workerData.bundle, context);
  parentPort.on('message', ({ id, abc }) => {
    try {
      context.abc = abc;
      const result = vm.runInContext('JSON.stringify(S6.readNotes(abc))', context, { timeout: 2000 });
      parentPort.postMessage({ id, result: JSON.parse(result), dom: vm.runInContext('typeof document', context) });
    } catch (e) {
      parentPort.postMessage({ id, error: category(e.message) });
    }
  });
  return;
}

/** A message reduced to its kind, so that no tune text can leak through it. */
function category(message) {
  return String(message).replace(/^Music Line:\d+:\d+:\s*/, '').split(/[:"'<]/)[0].trim().slice(0, 40);
}

const [dataFile, workDir, abc2midi] = process.argv.slice(2);
const own = require('./own-reader.cjs');
const { parse, midiNumber } = require('../lib/music.cjs');

function sample(count) {
  const all = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
  const stride = Math.floor(all.length / count);
  const seen = new Set();
  const out = [];
  for (let i = 0; i < all.length && out.length < count; i += stride) {
    if (seen.has(all[i].tune_id)) continue;
    seen.add(all[i].tune_id);
    const s = all[i];
    const key = s.mode.replace(/^([A-G][#b]?)/, '$1 ').replace(/major$/, 'maj').replace(/minor$/, 'min')
      .replace(/mixolydian$/, 'mix').replace(/dorian$/, 'dor').replace(/aeolian$/, 'aeo').replace(/phrygian$/, 'phr')
      .replace(/lydian$/, 'lyd').replace(/locrian$/, 'loc');
    const body = s.abc.replace(/\r/g, '').split('\n').filter((l) => l.trim() !== '').join('\n');
    out.push({ id: out.length, abc: `X:1\nT:t\nM:${s.meter}\nL:1/8\nK:${key}\n${body}\n` });
  }
  return { tunes: out, total: all.length };
}

const tally = (map, key, by = 1) => (map[key] = (map[key] || 0) + by);

/** Longest common subsequence length of two string arrays. */
function lcs(a, b, equal = (x, y) => x === y) {
  let previous = new Uint16Array(b.length + 1), row = new Uint16Array(b.length + 1);
  for (const x of a) {
    for (let j = 0; j < b.length; j++) row[j + 1] = equal(x, b[j]) ? previous[j] + 1 : Math.max(previous[j + 1], row[j]);
    [previous, row] = [row, previous];
  }
  return previous[b.length];
}

function features(abc) {
  const body = abc.split('\n').slice(5).join('\n').replace(/"[^"]*"/g, '');
  return Object.entries({
    tuplet: /\(\d/, 'ending': /(\[|\|)\s?\d/, repeat: /:\||\|:|::/, chord: /\[[\^_=]?[A-Ga-g]/, broken: /[<>]/,
    accidental: /[\^_=][A-Ga-g]/, tie: /-/, grace: /\{/, inlineField: /\[[A-Za-z]:|\n[A-Za-z]:/, decoration: /~|![^!|]+!/,
  }).filter(([, re]) => re.test(body)).map(([k]) => k);
}

/** Ties merged into one sounding note, as MIDI has them: "tick:midi:ticks" at 1920 ticks per whole note. */
function sounding(notes) {
  const open = new Map();
  const out = [];
  for (const n of notes) {
    const at = parse(n.start), len = parse(n.dur);
    const tick = (at.n * 1920) / at.d, ticks = (len.n * 1920) / len.d, key = midiNumber(n);
    const held = open.get(key);
    let note;
    if (held && Math.abs(held.tick + held.ticks - tick) < 2) { held.ticks += ticks; note = held; open.delete(key); }
    else out.push((note = { tick, key, ticks }));
    if (n.tie) open.set(key, note);
  }
  return out;
}

function midiNotes(file) {
  const { parseMidi } = require('midi-file');
  const midi = parseMidi(fs.readFileSync(file));
  const scale = 1920 / (midi.header.ticksPerBeat * 4);
  const out = [];
  for (const track of midi.tracks) {
    let time = 0;
    const open = new Map();
    for (const e of track) {
      time += e.deltaTime;
      if (e.type === 'noteOn' && e.velocity > 0) open.set(e.noteNumber, time);
      else if ((e.type === 'noteOff' || e.type === 'noteOn') && open.has(e.noteNumber)) {
        out.push({ tick: open.get(e.noteNumber) * scale, key: e.noteNumber, ticks: (time - open.get(e.noteNumber)) * scale });
        open.delete(e.noteNumber);
      }
    }
  }
  return out.sort((a, b) => a.tick - b.tick || a.key - b.key);
}

/** abc2midi as an external referee (GPL: run as a program, never linked or shipped). */
function referee(tunes, ours) {
  fs.mkdirSync(path.join(workDir, 'midi'), { recursive: true });
  for (const t of tunes) {
    // Ornaments and accompaniment change what abc2midi plays, not what is written: take them out.
    const plain = t.abc.replace(/"[^"]*"/g, '').replace(/\{[^}]*\}/g, '').replace(/![^!|\n]*!|[~.]/g, '')
      .replace('K:', '%%MIDI gchordoff\nK:');
    fs.writeFileSync(path.join(workDir, 'midi', `${t.id}.abc`), plain);
    fs.rmSync(path.join(workDir, 'midi', `${t.id}.mid`), { force: true });
  }
  fs.writeFileSync(path.join(workDir, 'midi', 'run.sh'),
    'cd "$(dirname "$(readlink -f "$0")")"\ncp "$1" /tmp/mintbeats-s6-abc2midi && chmod +x /tmp/mintbeats-s6-abc2midi\n'
    + 'for f in *.abc; do timeout 2 /tmp/mintbeats-s6-abc2midi "$f" -o "${f%.abc}.mid" -silent -quiet >/dev/null 2>&1; done\n');
  execFileSync('wsl.exe', ['-d', 'Ubuntu', '--cd', path.join(workDir, 'midi'), '--', 'sh', './run.sh', abc2midi], { stdio: 'ignore', timeout: 60000 });
  const result = { tunes: 0, referenceNotes: 0, matched: 0, ourNotes: 0, missing: 0, exactTunes: 0, mismatchByKind: {}, mismatchByFeature: {} };
  for (const t of tunes) {
    const file = path.join(workDir, 'midi', `${t.id}.mid`);
    if (!ours.has(t.id) || !fs.existsSync(file)) { result.missing++; continue; }
    const theirs = midiNotes(file);
    // abc2midi puts one empty bar or lead-in nowhere: both start at the first note.
    const zero = theirs.length ? theirs[0].tick : 0;
    const mine = sounding(ours.get(t.id));
    // abc2midi rounds tuplets to whole ticks and may delay a note-off by a few: allow 8 ticks of 1920.
    const key = (n, base) => `${n.tick - base}:${n.key}:${n.ticks}`;
    const near = (x, y) => {
      const p = x.split(':'), q = y.split(':');
      return p[1] === q[1] && Math.abs(p[0] - q[0]) <= 8 && Math.abs(p[2] - q[2]) <= 8;
    };
    const a = theirs.map((n) => key(n, zero)), b = mine.map((n) => key(n, mine[0]?.tick ?? 0));
    const same = lcs(a, b, near);
    result.tunes++;
    result.referenceNotes += a.length;
    result.ourNotes += b.length;
    result.matched += same;
    if (same === a.length && a.length === b.length) result.exactTunes++;
    else {
      for (const f of features(t.abc)) tally(result.mismatchByFeature, f);
      const column = (list, i) => list.map((x) => x.split(':')[i]).sort().join();
      tally(result.mismatchByKind, a.length !== b.length ? 'number of notes (repeats, endings)'
        : column(a, 1) !== column(b, 1) ? 'pitch' : a.some((x, i) => Math.abs(x.split(':')[2] - b[i].split(':')[2]) > 8) ? 'length' : 'position');
    }
  }
  return result;
}

async function main() {
  const esbuild = require('esbuild');
  const built = esbuild.buildSync({
    entryPoints: [path.join(__dirname, 'abcjs-reader.cjs')], bundle: true, platform: 'browser', format: 'iife',
    globalName: 'S6', write: false, nodePaths: (process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean),
  });
  const bundle = built.outputFiles[0].text;
  const minified = esbuild.transformSync(bundle, { minify: true }).code;
  const { tunes, total } = sample(200);

  const worker = new Worker(__filename, { workerData: { bundle }, resourceLimits: { maxOldGenerationSizeMb: 256 } });
  worker.on('error', (e) => { console.log('worker died:', category(e.message)); process.exit(1); });
  const ask = (tune) => new Promise((resolve) => {
    worker.once('message', resolve);
    worker.postMessage(tune);
  });

  const parsed = new Map();
  const failures = {}, warnings = {}, refused = {}, mismatchByFeature = {}, kinds = {};
  let clean = 0, reference = 0, strict = 0, inBar = 0, ordered = 0, extra = 0, compared = 0, exactTunes = 0;
  let slowest = 0, dom = null;
  const started = Date.now();
  for (const tune of tunes) {
    const t0 = performance.now();
    const answer = await ask(tune);
    slowest = Math.max(slowest, performance.now() - t0);
    dom = answer.dom ?? dom;
    const notes = answer.result && answer.result.voices.flatMap((v) => v.notes);
    if (!notes || !notes.length) { tally(failures, answer.error || 'no notes'); continue; }
    parsed.set(tune.id, notes);
    if (!answer.result.warnings.length) clean++;
    for (const w of answer.result.warnings) tally(warnings, category(w));

    let mine;
    try { mine = own.readNotes(tune.abc).voices[0].notes; } catch (e) { tally(refused, e.message); continue; }
    compared++;
    reference += mine.length;
    const exact = (n) => `${n.start} ${n.dur} ${n.step}${n.alter}${n.oct} ${n.tie}`;
    const barred = (n) => `${n.bar} ${n.at} ${n.dur} ${n.step}${n.alter}${n.oct} ${n.tie}`;
    const plain = (n) => `${n.dur} ${n.step}${n.alter}${n.oct}`;
    const count = (key) => {
      const pool = {};
      for (const n of notes) tally(pool, key(n));
      return mine.filter((n) => pool[key(n)] > 0 && pool[key(n)]--).length;
    };
    const s = count(exact);
    strict += s;
    inBar += count(barred);
    ordered += lcs(mine.map(plain), notes.map(plain));
    extra += Math.max(0, notes.length - mine.length);
    if (s === mine.length && notes.length === mine.length) exactTunes++;
    else {
      for (const f of features(tune.abc)) tally(mismatchByFeature, f);
      const spelled = (n) => `${n.step}${n.alter}${n.oct}`;
      tally(kinds, mine.length !== notes.length ? 'different number of notes'
        : mine.some((n, i) => spelled(n) !== spelled(notes[i])) ? 'pitch'
        : mine.some((n, i) => n.dur !== notes[i].dur) ? 'length'
        : mine.some((n, i) => n.tie !== notes[i].tie) ? 'tie' : 'position');
    }
  }
  await worker.terminate();

  const pct = (a, b) => (b ? ((100 * a) / b).toFixed(2) + '%' : '-');
  console.log(JSON.stringify({
    settingsInFile: total, sampled: tunes.length,
    worker: { documentIs: dom, seconds: +((Date.now() - started) / 1000).toFixed(2), slowestTuneMs: Math.round(slowest) },
    bundle: { minifiedKB: Math.round(minified.length / 1024), gzipKB: Math.round(zlib.gzipSync(minified).length / 1024) },
    parsed: { count: parsed.size, rate: pct(parsed.size, tunes.length), withoutWarnings: clean, failures, warnings },
    againstOwnReader: {
      tunesCompared: compared, refusedByOwnReader: refused, referenceNotes: reference,
      samePlaceInPiece: pct(strict, reference), samePlaceInBar: pct(inBar, reference), sameSequence: pct(ordered, reference),
      extraNotes: extra, identicalTunes: exactTunes, differingTunesByKind: kinds, differingTunesByFeature: mismatchByFeature,
    },
  }, null, 1));
  if (abc2midi) {
    const r = referee(tunes, parsed);
    console.log(JSON.stringify({ againstAbc2midi: { ...r, matchedRate: pct(r.matched, r.referenceNotes) } }, null, 1));
  }
}
main();
