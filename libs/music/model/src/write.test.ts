import type { Fraction } from './fraction';
import { add, compare, equals, fraction, ZERO } from './fraction';
import type { Meter, NoteEvent, Tuplet } from './song';
import { barLength } from './song';
import { random } from './testing';
import { noteValue, writeBar } from './write';

const FOUR: Meter = { bar: 0, beats: 4, unit: 4 };
const note = (at: Fraction, length: Fraction, id = `${at}`): NoteEvent => ({
  id,
  staff: 0,
  voice: 0,
  at,
  length,
  pitches: [{ step: 0, alter: 0, octave: 4 }],
  velocity: 80,
});
/** 4 is a quarter, 4. a dotted one, r4 a rest, and ~ a tie to the next. */
const text = (events: readonly NoteEvent[], meter = FOUR, start: Fraction = ZERO, tuplets: readonly Tuplet[] = []) =>
  writeBar(events, tuplets, start, meter)
    .map((w) => `${w.event === null ? 'r' : ''}${w.wholeBar ? 'bar' : w.value}${'.'.repeat(w.dots)}${w.tieTo ? '~' : ''}`)
    .join(' ');

describe('noteValue', () => {
  it('knows plain and dotted values', () => {
    expect(noteValue([1, 4])).toEqual({ value: 4, dots: 0 });
    expect(noteValue([3, 8])).toEqual({ value: 4, dots: 1 });
    expect(noteValue([7, 16])).toEqual({ value: 4, dots: 2 });
    expect(noteValue([1, 1])).toEqual({ value: 1, dots: 0 });
  });

  it('has none for a length that needs a tie or a tuplet', () => {
    expect(noteValue([5, 8])).toBeNull();
    expect(noteValue([1, 12])).toBeNull();
    expect(noteValue([2, 1])).toBeNull();
  });
});

describe('writeBar', () => {
  it('writes an empty bar as one rest, and nothing for an empty second voice', () => {
    expect(text([])).toBe('rbar');
    expect(writeBar([], [], ZERO, FOUR, 1)).toEqual([]);
  });

  it('fills the bar with rests around a note', () => {
    expect(text([note(ZERO, [1, 4])])).toBe('4 r4 r2');
    expect(text([note([1, 4], [1, 4])])).toBe('r4 4 r2');
    expect(text([note([1, 8], [1, 8])])).toBe('r8 8 r4 r2');
  });

  it('keeps a syncopated quarter whole, but ties what would hide the middle of the bar', () => {
    expect(text([note(ZERO, [1, 8]), note([1, 8], [1, 4]), note([3, 8], [1, 8]), note([1, 2], [1, 2])])).toBe('8 4 8 2');
    expect(text([note(ZERO, [3, 8]), note([3, 8], [1, 4]), note([5, 8], [3, 8])])).toBe('4. 8~ 8 8~ 4');
  });

  it('ties a note over the bar line', () => {
    const long = note([3, 4], [1, 2]);
    expect(text([long])).toBe('r2 r4 4~');
    const [second] = writeBar([long], [], [1, 1], FOUR);
    expect(second).toMatchObject({ value: 4, tieFrom: true, tieTo: false });
  });

  it('groups by three in compound time', () => {
    const six: Meter = { bar: 0, beats: 6, unit: 8 };
    expect(text([note(ZERO, [3, 8])], six)).toBe('4. r4.');
    expect(text([note(ZERO, [1, 2])], six)).toBe('4.~ 8 r8 r8');
    expect(text([note(ZERO, [3, 4])], six)).toBe('2.');
  });

  it('writes a triplet with the values inside it', () => {
    const triplet: Tuplet = { id: 't', staff: 0, voice: 0, at: ZERO, length: [1, 4], actual: 3, normal: 2 };
    const events = [note(ZERO, [1, 12]), note([1, 12], [1, 12])];
    expect(text(events, FOUR, ZERO, [triplet])).toBe('8 8 r8 r4 r2');
    expect(writeBar(events, [triplet], ZERO, FOUR).filter((w) => w.tuplet !== null)).toHaveLength(3);
  });

  it('always fills the bar exactly, whatever is in it (PRD D14)', () => {
    const next = random(731);
    const meters: readonly Meter[] = [FOUR, { bar: 0, beats: 3, unit: 4 }, { bar: 0, beats: 6, unit: 8 }, { bar: 0, beats: 5, unit: 4 }, { bar: 0, beats: 7, unit: 8 }];
    for (let round = 0; round < 500; round++) {
      const meter = meters[round % meters.length];
      const events: NoteEvent[] = [];
      let at: Fraction = ZERO;
      while (compare(at, barLength(meter)) < 0) {
        const length = fraction(1 + Math.floor(next() * 12), 32);
        if (next() < 0.7) events.push(note(at, length));
        at = add(at, length);
      }
      let end: Fraction = ZERO;
      for (const w of writeBar(events, [], ZERO, meter)) {
        expect(equals(w.at, end)).toBe(true);
        if (!w.wholeBar) expect(noteValue(w.length)).toEqual({ value: w.value, dots: w.dots });
        end = add(w.at, w.length);
      }
      expect(end).toEqual(barLength(meter));
    }
  });
});
