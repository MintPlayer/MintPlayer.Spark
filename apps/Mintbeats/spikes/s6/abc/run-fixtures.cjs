'use strict';
// node run-fixtures.cjs  — both readers against the hand-written expectations.
const fixtures = require('./fixtures.cjs');
const own = require('./own-reader.cjs');
const viaAbcjs = require('./abcjs-reader.cjs');
const { str } = require('../lib/music.cjs');

const name = (p) => p.step + (p.alter > 0 ? '#'.repeat(p.alter) : 'b'.repeat(-p.alter)) + p.oct;

// Played order, written the way the fixtures write it (rests included, so work from items).
function text(reader, abc) {
  const items = reader.read(abc).voices[0].items;
  const { unroll } = require('../lib/music.cjs');
  // unroll() drops rests, so give each rest a marker pitch first.
  const marked = items.map((i) => (i.type === 'rest' ? { type: 'note', pitches: [{ step: 'r', oct: '', alter: 0 }], dur: i.dur } : i));
  const notes = unroll(marked).notes;
  const out = [];
  let previous = null;
  for (const n of notes) {
    const p = (n.step === 'r' ? 'r' : name(n)) + (n.tie ? '~' : '');
    if (previous && previous.start === n.start) previous.pitches.push(p);
    else out.push((previous = { start: n.start, pitches: [p], dur: n.dur }));
  }
  return out.map((o) => `${o.pitches.join('+')}:${o.dur}`).join(' ');
}

for (const [label, reader] of [['own', own], ['abcjs', viaAbcjs]]) {
  let passed = 0;
  for (const f of fixtures) {
    let got;
    try { got = text(reader, f.abc); } catch (e) { got = 'ERROR ' + e.message; }
    if (got === f.expect) passed++;
    else console.log(`${label} FAIL ${f.name}\n   expected ${f.expect}\n   got      ${got}`);
  }
  console.log(`${label}: ${passed}/${fixtures.length} fixtures`);
}
