'use strict';
// A small ABC 2.1 reader for the single-voice tune subset, written from the standard and without
// looking at abcjs output. It is the correctness reference, and it refuses what it does not cover.
const { frac, mul, add, STEPS, unroll } = require('../lib/music.cjs');

class Unsupported extends Error {}

const FIFTHS = { C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, F: -1, 'F#': 6, 'C#': 7, Bb: -2, Eb: -3, Ab: -4, Db: -5, Gb: -6, Cb: -7, 'G#': 8, 'D#': 9, 'A#': 10 };
const MODE = { '': 0, maj: 0, ion: 0, mix: -1, dor: -2, min: -3, m: -3, aeo: -3, phr: -4, loc: -5, lyd: 1 };
const SHARPS = 'FCGDAEB';

function keySignature(text) {
  const t = text.replace(/%.*/, '').replace(/\b(clef|octave|middle|stafflines)\s*=\s*\S+|\b(treble|bass|alto|tenor|perc)\b\S*/g, '').trim();
  if (t === '' || t === 'none') return {};
  const m = t.match(/^([A-G][#b]?)\s*([A-Za-z]*)\s*(.*)$/);
  if (!m) throw new Unsupported('key');
  let [, tonic, mode, rest] = m;
  mode = mode.toLowerCase();
  if (mode !== 'm') mode = mode.slice(0, 3);
  if (!(mode in MODE) || mode === 'exp') throw new Unsupported('key mode');
  const fifths = FIFTHS[tonic] + MODE[mode];
  const map = {};
  for (let i = 0; i < Math.abs(fifths); i++) {
    const step = fifths > 0 ? SHARPS[i % 7] : SHARPS[6 - (i % 7)];
    map[step] = (map[step] || 0) + Math.sign(fifths);
  }
  for (const word of rest.split(/\s+/).filter(Boolean)) {
    const acc = word.match(/^(\^\^|__|\^|_|=)([a-gA-G])$/);
    if (!acc) throw new Unsupported('key modifier');
    map[acc[2].toUpperCase()] = { '^': 1, '^^': 2, _: -1, __: -2, '=': 0 }[acc[1]];
  }
  return map;
}

function meterOf(text) {
  const t = text.trim();
  if (t === 'C') return { num: 4, den: 4 };
  if (t === 'C|') return { num: 2, den: 2 };
  const m = t.match(/^(\d+)\/(\d+)$/);
  if (!m) throw new Unsupported('meter');
  return { num: +m[1], den: +m[2] };
}

function read(text) {
  const state = { key: {}, meter: { num: 4, den: 4 }, unit: null };
  const items = [];
  let inBody = false;
  let accidentals = new Map();
  const tied = new Map();
  let tuplet = null;                 // {factor, left}
  let broken = null;                 // factor for the next note
  let last = null;                   // last note or rest item

  const field = (letter, value) => {
    if (letter === 'K') state.key = keySignature(value), (accidentals = new Map());
    else if (letter === 'M') state.meter = meterOf(value);
    else if (letter === 'L') { const m = value.trim().match(/^(\d+)\/(\d+)/); if (!m) throw new Unsupported('unit'); state.unit = frac(+m[1], +m[2]); }
    else if (letter === 'V' || letter === 'U' || letter === 'm') throw new Unsupported('field ' + letter);
  };
  const unit = () => state.unit || (state.meter.num / state.meter.den < 0.75 ? frac(1, 16) : frac(1, 8));

  const emit = (item) => {
    if (broken) { item.dur = mul(item.dur, broken); broken = null; }
    if (tuplet) { item.dur = mul(item.dur, tuplet.factor); if (--tuplet.left === 0) tuplet = null; }
    items.push(item);
    last = item;
  };

  const pushBar = (bar) => {
    accidentals = new Map();
    const previous = items[items.length - 1];
    // ":|" followed by "[2" (or a new line "|:") is one barline, not two.
    if (previous && previous.type === 'bar') {
      previous.repeatStart ||= bar.repeatStart;
      previous.repeatEnd ||= bar.repeatEnd;
      previous.ending ||= bar.ending;
    } else items.push({ type: 'bar', repeatStart: false, repeatEnd: false, ending: null, ...bar });
  };

  for (let line of text.replace(/\r/g, '').split('\n')) {
    if (line.startsWith('%%')) throw new Unsupported('directive');
    if (line.startsWith('%')) continue;
    line = line.replace(/(^|[^\\])%.*/, '$1');
    const header = line.match(/^([A-Za-z+]):(.*)$/);
    if (header) {
      field(header[1], header[2]);
      if (header[1] === 'K') inBody = true;
      continue;
    }
    if (!inBody) continue;
    if (line.trim() === '') break;
    let i = 0;
    const rest = () => line.slice(i);
    const match = (re) => { const m = rest().match(re); if (m) i += m[0].length; return m; };
    const length = () => {
      const m = match(/^(\d*)((?:\/\d*)*)/);
      let f = frac(m[1] ? +m[1] : 1);
      for (const part of m[2].match(/\/\d*/g) || []) f = mul(f, frac(1, part.length > 1 ? +part.slice(1) : 2));
      return f;
    };
    const pitch = () => {
      const m = match(/^(\^\^|__|\^|_|=)?([A-Ga-g])([,']*)/);
      if (!m) return null;
      const [, acc, letter, marks] = m;
      const step = letter.toUpperCase();
      let oct = letter === step ? 4 : 5;
      for (const c of marks) oct += c === "'" ? 1 : -1;
      return { step, oct, acc: acc ? { '^': 1, '^^': 2, _: -1, __: -2, '=': 0 }[acc] : null };
    };
    const resolve = (p, tie) => {
      const id = p.step + p.oct;
      let alter;
      if (p.acc !== null) { alter = p.acc; accidentals.set(id, alter); }
      else if (tied.has(id)) alter = tied.get(id);
      else alter = accidentals.get(id) ?? state.key[p.step] ?? 0;
      if (tie) tied.set(id, alter); else tied.delete(id);
      return { step: p.step, oct: p.oct, alter, tie };
    };
    const tieMark = () => !!match(/^\.?-/);

    while (i < line.length) {
      let m;
      if (match(/^[ \t`)\\y.~uvHJLMOPRSTk]/)) continue;
      if (match(/^"[^"]*"/) || match(/^![^!|]*!/) || match(/^\+[^+|]*\+/) || match(/^\{[^}]*\}/)) continue;
      if (match(/^!/)) continue;
      if ((m = match(/^\[([A-Za-z]):([^\]]*)\]/))) { field(m[1], m[2]); continue; }
      // barlines and endings
      if ((m = match(/^(:*)(\[?\|+\]?|::)(:*)\s*(\[?)(\d+(?:[,-]\d+)*)?/))) {
        const [, before, barText, after, bracket, numbers] = m;
        if (!numbers && bracket) i -= 1;           // a chord follows
        const both = barText === '::';
        pushBar({
          repeatEnd: both || before.length > 0,
          repeatStart: both || after.length > 0,
          ending: numbers ? expand(numbers) : null,
        });
        continue;
      }
      if ((m = match(/^\[(\d+(?:[,-]\d+)*)/))) { pushBar({ ending: expand(m[1]) }); continue; }
      if ((m = match(/^\((\d)(?::(\d*))?(?::(\d*))?/))) {
        const p = +m[1];
        const compound = state.meter.num % 3 === 0 && state.meter.num > 3;
        const q = m[2] ? +m[2] : { 2: 3, 3: 2, 4: 3, 6: 2, 8: 3 }[p] ?? (compound ? 3 : 2);
        tuplet = { factor: frac(q, p), left: m[3] ? +m[3] : p };
        continue;
      }
      if (match(/^\(/)) continue;
      if ((m = match(/^(>+|<+)/))) {
        if (!last) throw new Unsupported('broken rhythm without a note');
        const half = frac(1, 2 ** m[1].length);
        const long = add(frac(2), frac(-half.n, half.d));
        const first = m[1][0] === '>' ? long : half;
        last.dur = mul(last.dur, first);
        broken = m[1][0] === '>' ? half : long;
        continue;
      }
      if ((m = match(/^[zx]/))) { emit({ type: 'rest', dur: mul(unit(), length()) }); continue; }
      if (match(/^[ZX]/)) {
        const count = match(/^\d+/);
        emit({ type: 'rest', dur: frac((count ? +count[0] : 1) * state.meter.num, state.meter.den) });
        continue;
      }
      if (match(/^\[/)) {
        const raw = [];
        let first = null;
        while (i < line.length && line[i] !== ']') {
          if (match(/^([ .~uvHJLMOPRSTk()]|![^!]*!)/)) continue;
          const p = pitch();
          if (!p) throw new Unsupported('chord content');
          const len = length();
          first ||= len;
          raw.push({ p, tie: tieMark() });
        }
        i++;
        const outer = length();
        const all = tieMark();
        if (!raw.length) throw new Unsupported('empty chord');
        emit({ type: 'note', pitches: raw.map((r) => resolve(r.p, r.tie || all)), dur: mul(mul(unit(), first), outer) });
        continue;
      }
      const p = pitch();
      if (p) {
        const len = length();
        const tie = tieMark();
        emit({ type: 'note', pitches: [resolve(p, tie)], dur: mul(unit(), len) });
        continue;
      }
      throw new Unsupported(line[i] === '&' ? 'overlay' : 'character ' + JSON.stringify(line[i]));
    }
  }
  return { voices: [{ items }], warnings: [] };
}

function expand(text) {
  const out = [];
  for (const part of text.split(',')) {
    const [a, b] = part.split('-').map(Number);
    for (let n = a; n <= (b ?? a); n++) out.push(n);
  }
  return out;
}

function readNotes(text) {
  const { voices } = read(text);
  return { voices: voices.map((v) => unroll(v.items)), warnings: [] };
}

module.exports = { read, readNotes, Unsupported };
