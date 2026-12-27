'use strict';
// abcjs's parser only (no engraver, no synth entry point) turned into written items with exact time.
const Parse = require('abcjs/src/parse/abc_parse');
const bookParser = require('abcjs/src/parse/abc_parse_book');
const { frac, mul, fromFloat, STEPS, unroll } = require('../lib/music.cjs');

const ACCIDENTAL = { sharp: 1, flat: -1, natural: 0, dblsharp: 2, dblflat: -2 };

function keyMap(key) {
  const map = {};
  for (const a of (key && key.accidentals) || []) map[a.note.toUpperCase()] = ACCIDENTAL[a.acc] ?? 0;
  return map;
}

function ending(text) {
  const out = [];
  for (const part of String(text).split(',')) {
    const m = part.trim().match(/^(\d+)(?:-(\d+))?/);
    if (!m) continue;
    for (let n = +m[1]; n <= +(m[2] ?? m[1]); n++) out.push(n);
  }
  return out.length ? out : null;
}

/** One voice of the tune (all staves/lines concatenated) to items. */
function voiceItems(lines, staffIndex, voiceIndex, meterLength, source) {
  const items = [];
  let key = {}, measure = meterLength;
  let meterTop = 4;                     // unreduced numerator: 6/8 is compound, 3/4 is not
  let accidentals = new Map();          // "step/oct" -> alter, until the next bar
  const tied = new Map();               // "step/oct" -> alter carried by an open tie
  let multiplier = frac(1);
  for (const line of lines) {
    const staff = line.staff && line.staff[staffIndex];
    if (!staff || !staff.voices[voiceIndex]) continue;
    key = keyMap(staff.key);
    if (staff.meter && staff.meter.value) meterTop = +staff.meter.value[0].num, measure = frac(+staff.meter.value[0].num, +(staff.meter.value[0].den || 1));
    for (const el of staff.voices[voiceIndex]) {
      if (el.el_type === 'key') { key = keyMap(el); accidentals = new Map(); continue; }
      if (el.el_type === 'meter') { if (el.value) meterTop = +el.value[0].num, measure = frac(+el.value[0].num, +(el.value[0].den || 1)); continue; }
      if (el.el_type === 'bar') {
        accidentals = new Map();
        items.push({
          type: 'bar',
          repeatStart: el.type === 'bar_left_repeat' || el.type === 'bar_dbl_repeat',
          repeatEnd: el.type === 'bar_right_repeat' || el.type === 'bar_dbl_repeat',
          ending: el.startEnding ? ending(el.startEnding) : null,
          barType: el.type,
        });
        continue;
      }
      if (el.el_type !== 'note') continue;
      if (el.rest && el.rest.type === 'spacer') continue;
      if (el.startTriplet) {
        multiplier = frac(Math.round(el.tripletMultiplier * el.startTriplet), el.startTriplet);
        // abcjs 6.7.3 takes q=2 for (5 (7 (9 without an explicit q; ABC 2.1 says 3 in compound time.
        const compound = meterTop % 3 === 0 && meterTop > 3;
        const written = source.slice(el.startChar, el.endChar);
        if (compound && [5, 7, 9].includes(el.startTriplet) && !/\(\d:\d/.test(written)) multiplier = frac(3, el.startTriplet);
      }
      let dur;
      if (el.rest && /multimeasure/.test(el.rest.type)) dur = mul(measure, frac(+el.rest.text));
      else dur = mul(fromFloat(el.duration), multiplier);
      if (el.pitches) {
        const pitches = el.pitches.map((p) => {
          const step = STEPS[((p.pitch % 7) + 7) % 7];
          const oct = 4 + Math.floor(p.pitch / 7);
          const id = step + oct;
          let alter;
          if (p.accidental) { alter = ACCIDENTAL[p.accidental] ?? 0; accidentals.set(id, alter); }
          else if (p.endTie && tied.has(id)) alter = tied.get(id);
          else alter = accidentals.get(id) ?? key[step] ?? 0;
          if (p.startTie) tied.set(id, alter); else tied.delete(id);
          return { step, oct, alter, tie: !!p.startTie };
        });
        items.push({ type: 'note', pitches, dur });
      } else {
        items.push({ type: 'rest', dur });
      }
      if (el.endTriplet) multiplier = frac(1);
    }
  }
  return items;
}

// abcjs is quadratic in open slurs and needs ~70 bytes of heap per byte of ABC; folk tunes are under 4 KB.
const LIMIT = 32 * 1024;

/** ABC text (first tune) -> { voices: [{items}], warnings } */
function read(text) {
  if (text.length > LIMIT) throw new Error('file too large');
  const book = bookParser(text);
  const parser = new Parse();
  parser.parse(book.tunes[0].abc, {}, 0);
  const tune = parser.getTune();
  const meter = tune.getMeterFraction ? tune.getMeterFraction() : null;
  const meterLength = meter && meter.num ? frac(meter.num, meter.den || 1) : frac(1);
  const shape = [];
  for (const line of tune.lines) {
    (line.staff || []).forEach((staff, s) => staff.voices.forEach((_, v) => { shape[s] = Math.max(shape[s] || 0, v + 1); }));
  }
  const voices = [];
  shape.forEach((count, s) => { for (let v = 0; v < count; v++) voices.push({ items: voiceItems(tune.lines, s, v, meterLength, book.tunes[0].abc) }); });
  return { voices, warnings: parser.getWarnings() || [] };
}

/** ABC text -> played notes of every voice. */
function readNotes(text) {
  const { voices, warnings } = read(text);
  const played = voices.map((v) => unroll(v.items));
  return { voices: played, warnings };
}

module.exports = { read, readNotes };
