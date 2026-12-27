'use strict';
// MusicXML / MXL -> the spike's score model, on fast-xml-parser. DOM-free. Times are exact fractions
// of a whole note; `onset` counts from the start of its measure.
const { XMLParser } = require('fast-xml-parser');
const { unzipSync, strFromU8 } = require('fflate');
const { frac, add, str } = require('../lib/music.cjs');

// A 1,000-bar piano score is 1.7 MB and under 300,000 tags.
const LIMITS = { xmlBytes: 8 * 1024 * 1024, tags: 300000, zipEntries: 100, depth: 40 };

class Refused extends Error {}

/** bytes (.musicxml, .xml or .mxl) -> XML text, with the size and DTD limits applied first. */
function toText(input) {
  let bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  if (bytes.length > LIMITS.xmlBytes) throw new Refused('file too large');
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) bytes = unzip(bytes);
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  const text = new TextDecoder(encoding).decode(bytes);
  // MusicXML never needs its own entities, so a DTD that declares some is refused, not expanded.
  if (text.includes('<!ENTITY')) throw new Refused('entity declarations are not allowed');
  // The parser's memory and time go with the number of elements, not with the bytes.
  for (let at = text.indexOf('<'), n = 0; at >= 0; at = text.indexOf('<', at + 1)) if (++n > LIMITS.tags) throw new Refused('too many elements');
  return text;
}

/** Reads container.xml and the one root file only, and never more than the limit (also when the zip lies). */
function unzip(bytes) {
  const take = (wanted) => {
    let count = 0;
    return unzipSync(bytes, {
      filter: (f) => {
        if (++count > LIMITS.zipEntries) throw new Refused('too many files in the archive');
        if (f.name !== wanted) return false;
        if (f.originalSize > LIMITS.xmlBytes) throw new Refused('unpacked file too large');
        return true;
      },
    })[wanted];
  };
  const container = take('META-INF/container.xml');
  const root = container && strFromU8(container).match(/full-path="([^"]+)"/)?.[1];
  if (!root) throw new Refused('no META-INF/container.xml');
  const data = take(root);
  if (!data) throw new Refused('root file missing from the archive');
  return data;
}

// preserveOrder: backup/forward only mean something in document order.
const parser = new XMLParser({
  preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: '', parseTagValue: false,
  parseAttributeValue: false, trimValues: true, maxNestedTags: LIMITS.depth,
});

const nameOf = (node) => Object.keys(node).find((k) => k !== ':@');
const kids = (node) => node[nameOf(node)];
const attr = (node, key) => node[':@']?.[key];
const all = (node, name) => kids(node).filter((c) => name in c);
const one = (node, name) => kids(node).find((c) => name in c);
const text = (node) => (node ? (kids(node).find((c) => '#text' in c)?.['#text'] ?? '') : undefined);
const value = (node, name) => text(one(node, name));
const num = (node, name) => { const t = value(node, name); return t === undefined ? undefined : Number(t); };

/** A duration in divisions (may be decimal) as a fraction of a whole note. */
function duration(units, divisions) {
  const scale = 1000;
  return frac(Math.round(units * scale), Math.round(divisions * 4 * scale));
}

function read(input) {
  const xml = toText(input);
  const document = parser.parse(xml, true);      // true: validate first, so a truncated file fails
  const root = document.find((n) => 'score-partwise' in n || 'score-timewise' in n);
  if (!root) throw new Refused('not a MusicXML score');
  if ('score-timewise' in root) throw new Refused('score-timewise is not supported');

  const names = {};
  const list = one(root, 'part-list');
  for (const part of list ? all(list, 'score-part') : []) {
    const midi = one(part, 'midi-instrument');
    names[attr(part, 'id')] = {
      name: value(part, 'part-name') || '',
      program: midi ? num(midi, 'midi-program') : undefined,
      channel: midi ? num(midi, 'midi-channel') : undefined,
    };
  }
  const work = one(root, 'work'), identification = one(root, 'identification');
  return {
    title: (work && value(work, 'work-title')) || value(root, 'movement-title') || '',
    creators: identification ? all(identification, 'creator').map((c) => ({ type: attr(c, 'type'), name: text(c) })) : [],
    rights: identification ? all(identification, 'rights').map(text) : [],
    parts: all(root, 'part').map((part) => readPart(part, names[attr(part, 'id')] || {})),
  };
}

function readPart(part, info) {
  let divisions = 1;
  const measures = all(part, 'measure').map((measure) => {
    const out = { number: attr(measure, 'number'), implicit: attr(measure, 'implicit') === 'yes', events: [], attributes: [], tempos: [], barlines: [] };
    let at = frac(0), previous = frac(0), length = frac(0);
    const reach = () => { if (at.n * length.d > length.n * at.d) length = at; };
    for (const node of kids(measure)) {
      const kind = nameOf(node);
      if (kind === 'attributes') {
        divisions = num(node, 'divisions') ?? divisions;
        const a = { at: str(at) };
        const key = one(node, 'key'), time = one(node, 'time'), transpose = one(node, 'transpose');
        if (key) a.key = { fifths: num(key, 'fifths') ?? null, mode: value(key, 'mode') };
        if (time) a.time = { beats: value(time, 'beats'), beatType: value(time, 'beat-type') };
        if (transpose) a.transpose = { diatonic: num(transpose, 'diatonic') ?? 0, chromatic: num(transpose, 'chromatic') ?? 0, octave: num(transpose, 'octave-change') ?? 0 };
        const clefs = all(node, 'clef').map((c) => ({ staff: Number(attr(c, 'number') ?? 1), sign: value(c, 'sign'), line: num(c, 'line'), octave: num(c, 'clef-octave-change') ?? 0 }));
        if (clefs.length) a.clefs = clefs;
        const staves = num(node, 'staves');
        if (staves) a.staves = staves;
        out.attributes.push(a);
      } else if (kind === 'backup') {
        const d = duration(num(node, 'duration'), divisions);
        at = add(at, frac(-d.n, d.d));
      } else if (kind === 'forward') {
        at = add(at, duration(num(node, 'duration'), divisions));
        reach();
      } else if (kind === 'note') {
        const grace = !!one(node, 'grace'), chord = !!one(node, 'chord');
        const dur = grace ? frac(0) : duration(num(node, 'duration') ?? 0, divisions);
        const onset = chord ? previous : at;
        const pitch = one(node, 'pitch'), unpitched = one(node, 'unpitched');
        const ties = all(node, 'tie').map((t) => attr(t, 'type'));
        const notations = all(node, 'notations');
        const slurs = notations.flatMap((n) => all(n, 'slur')).map((s) => attr(s, 'type'));
        const time = one(node, 'time-modification');
        out.events.push({
          rest: !!one(node, 'rest'), grace, chord, cue: !!one(node, 'cue'),
          onset: str(onset), dur: str(dur),
          voice: value(node, 'voice') || '1', staff: num(node, 'staff') || 1,
          step: pitch ? value(pitch, 'step') : unpitched ? value(unpitched, 'display-step') : undefined,
          oct: pitch ? num(pitch, 'octave') : unpitched ? num(unpitched, 'display-octave') : undefined,
          alter: pitch ? num(pitch, 'alter') || 0 : 0,
          unpitched: !!unpitched,
          tieStart: ties.includes('start'), tieStop: ties.includes('stop'),
          slurStart: slurs.filter((s) => s === 'start').length, slurStop: slurs.filter((s) => s === 'stop').length,
          tuplet: time ? `${num(time, 'actual-notes')}:${num(time, 'normal-notes')}` : null,
          type: value(node, 'type'), dots: all(node, 'dot').length,
        });
        if (!chord && !grace) { previous = at; at = add(at, dur); reach(); }
      } else if (kind === 'direction' || kind === 'sound') {
        const sound = kind === 'sound' ? node : one(node, 'sound');
        let bpm = sound && attr(sound, 'tempo') !== undefined ? Number(attr(sound, 'tempo')) : undefined;
        if (bpm === undefined && kind === 'direction') {
          const metronome = all(node, 'direction-type').map((d) => one(d, 'metronome')).find(Boolean);
          if (metronome && num(metronome, 'per-minute')) {
            const unit = { whole: 4, half: 2, quarter: 1, eighth: 0.5, '16th': 0.25 }[value(metronome, 'beat-unit')] ?? 1;
            bpm = num(metronome, 'per-minute') * unit * (one(metronome, 'beat-unit-dot') ? 1.5 : 1);
          }
        }
        if (bpm) out.tempos.push({ at: str(at), quarterBpm: bpm });
      } else if (kind === 'barline') {
        const repeat = one(node, 'repeat'), ending = one(node, 'ending');
        if (repeat || ending) {
          out.barlines.push({
            location: attr(node, 'location') || 'right',
            repeat: repeat ? { direction: attr(repeat, 'direction'), times: Number(attr(repeat, 'times') ?? 2) } : undefined,
            ending: ending ? { number: attr(ending, 'number'), type: attr(ending, 'type') } : undefined,
          });
        }
      }
    }
    out.length = str(length);
    return out;
  });
  return { ...info, measures };
}

module.exports = { read, toText, Refused, LIMITS };
