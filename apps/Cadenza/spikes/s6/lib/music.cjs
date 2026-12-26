'use strict';
// Exact time, spelled pitch and repeat unrolling, shared by every reader of the spike.
// Times are fractions of a whole note, written "n/d".

const gcd = (a, b) => (b ? gcd(b, a % b) : Math.abs(a));

function frac(n, d = 1) {
  if (d < 0) { n = -n; d = -d; }
  const g = gcd(n, d) || 1;
  return { n: n / g, d: d / g };
}
const add = (a, b) => frac(a.n * b.d + b.n * a.d, a.d * b.d);
const mul = (a, b) => frac(a.n * b.n, a.d * b.d);
const str = (a) => `${a.n}/${a.d}`;
const parse = (s) => { const [n, d] = s.split('/').map(Number); return frac(n, d); };

/** A float that is a short fraction (abcjs gives durations as floats). */
function fromFloat(x) {
  for (let d = 1; d <= 6720; d++) {
    const n = Math.round(x * d);
    if (Math.abs(n / d - x) < 1e-9) return frac(n, d);
  }
  throw new Error('not a short fraction: ' + x);
}

const STEPS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const SEMITONE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const midiNumber = (p) => (p.oct + 1) * 12 + SEMITONE[p.step] + p.alter;

/**
 * items: {type:'note', pitches:[{step,oct,alter,tie}], dur} | {type:'rest', dur}
 *      | {type:'bar', repeatStart, repeatEnd, ending:[numbers]|null, double}
 * Returns the played order: {notes:[{start,dur,step,oct,alter,tie,bar,at}], length}.
 */
function unroll(items, limit = 100000) {
  const notes = [];
  const used = new Set();
  let time = frac(0), barStart = frac(0), bar = 0, start = 0, pass = 1, steps = 0;
  const newBar = () => { if (time.n * barStart.d !== barStart.n * time.d) { bar++; barStart = time; } };
  for (let i = 0; i < items.length; i++) {
    if (++steps > limit) throw new Error('too long after unrolling');
    const item = items[i];
    if (item.type === 'bar') {
      newBar();
      if (item.repeatEnd) {
        if (!used.has(i)) { used.add(i); pass++; i = start - 1; continue; }
        pass = 1; start = i + 1;
      }
      if (item.repeatStart) { start = i + 1; if (!item.repeatEnd) pass = 1; }
      if (item.ending && !item.ending.includes(pass)) {
        let j = i + 1;
        while (j < items.length && !(items[j].type === 'bar' && items[j].ending && items[j].ending.includes(pass))) j++;
        if (j < items.length) { i = j; continue; }
      }
      continue;
    }
    if (item.type === 'note') {
      const at = str(add(time, frac(-barStart.n, barStart.d)));
      for (const p of item.pitches) {
        notes.push({ start: str(time), dur: str(item.dur), step: p.step, oct: p.oct, alter: p.alter, tie: !!p.tie, bar, at });
      }
    }
    time = add(time, item.dur);
  }
  return { notes, length: str(time) };
}

module.exports = { frac, add, mul, str, parse, fromFloat, STEPS, SEMITONE, midiNumber, unroll };
