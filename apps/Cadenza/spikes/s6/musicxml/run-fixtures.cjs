'use strict';
// node run-fixtures.cjs  — the hand-written D16 score against hand-written expectations.
const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const own = require('./own-reader.cjs');
const { write } = require('./writer.cjs');

const score = own.read(new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures', 'd16.musicxml'))));
const [piano, clarinet, drums] = score.parts;
const notes = (measure) => measure.events.filter((e) => !e.rest)
  .map((e) => `${e.staff}/${e.voice} @${e.onset} ${e.dur} ${e.step}${e.alter || ''}${e.oct}${e.tieStart ? ' tie>' : ''}${e.tieStop ? ' >tie' : ''}`);

const checks = {
  parts: () => assert.deepEqual(score.parts.map((p) => [p.name, p.program, p.channel]), [['Piano', 1, 1], ['Clarinet in B flat', 72, 2], ['Drums', 1, 10]]),
  'voices, grand staff, chord, triplet': () => assert.deepEqual(notes(piano.measures[0]), [
    '1/1 @0/1 1/12 G4', '1/1 @1/12 1/12 A4', '1/1 @1/6 1/12 B4', '1/1 @1/4 1/4 C5', '1/1 @1/4 1/4 E5', '1/1 @1/2 1/2 F15 tie>',
    '1/2 @1/4 3/4 D4', '2/5 @0/1 1/1 G2']),
  tuplet: () => assert.equal(piano.measures[0].events[0].tuplet, '3:2'),
  'slur and tie': () => {
    assert.equal(piano.measures[0].events.reduce((n, e) => n + e.slurStart, 0), 1);
    assert.equal(piano.measures[0].events.reduce((n, e) => n + e.slurStop, 0), 1);
    assert.deepEqual(notes(piano.measures[1]), ['1/1 @0/1 1/1 F15 >tie']);
  },
  'key, time, tempo changes': () => {
    assert.equal(piano.measures[2].attributes[0].key.fifths, -2);
    assert.equal(piano.measures[2].attributes[0].time.beats, '3');
    assert.deepEqual([piano.measures[0], piano.measures[2]].map((m) => m.tempos[0].quarterBpm), [96, 72]);
  },
  'repeat and endings': () => {
    assert.equal(piano.measures[0].barlines[0].repeat.direction, 'forward');
    assert.deepEqual(piano.measures[1].barlines.map((b) => [b.ending.number, b.ending.type, b.repeat?.direction]), [['1', 'start', undefined], ['1', 'stop', 'backward']]);
    assert.equal(piano.measures[2].barlines[0].ending.number, '2');
  },
  transposition: () => assert.deepEqual(clarinet.measures[0].attributes[0].transpose, { diatonic: -1, chromatic: -2, octave: 0 }),
  percussion: () => {
    assert.equal(drums.measures[0].attributes[0].clefs[0].sign, 'percussion');
    assert.deepEqual(drums.measures[0].events.map((e) => [e.unpitched, e.step, e.oct]), [[true, 'F', 4], [true, 'C', 5]]);
  },
  'export reads back equal': () => assert.deepEqual(own.read(write(score)), score),
};

let failed = 0;
for (const [name, check] of Object.entries(checks)) {
  try { check(); } catch (e) { failed++; console.log('FAIL', name, '\n', e.message.slice(0, 600)); }
}
console.log(`${Object.keys(checks).length - failed}/${Object.keys(checks).length} MusicXML checks`);
if (process.argv[2]) fs.writeFileSync(path.join(process.argv[2], 'd16.musicxml'), write(score));
