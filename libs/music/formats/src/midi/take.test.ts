import { describe, expect, it } from 'vitest';
import type { Song } from '@mintplayer/music-model';
import { apply, invert, perform, placedIn, toMidi, tracksOf } from '@mintplayer/music-model';
import { read } from '../read';
import type { PlayedKey } from './take';
import { placeTake } from './take';

const counter = () => {
  let n = 0;
  return () => `t${++n}`;
};
/** Two bars with a note in the first one, and four empty ones after them. */
const song = (): Song => read('X:1\nM:4/4\nL:1/4\nK:G\nG4|z4|z4|z4|z4|z4|\n').song;
const key = (midi: number, from: number, length: number, more: Partial<PlayedKey> = {}): PlayedKey => ({ key: midi, velocity: 80, from, to: from + length, until: from + length, ...more });
/** Start and length in quarters, and the keys, of what is written from a bar on. */
const written = (value: Song, track: string, from: number) =>
  placedIn(value, value.tracks[track]).flatMap(({ clip, start }) =>
    Object.values(clip.events)
      .map((e) => ({ at: (start[0] / start[1] + e.at[0] / e.at[1]) * 4 - from, length: (e.length[0] / e.length[1]) * 4, keys: e.pitches.map(toMidi) }))
      .filter((e) => e.at >= 0)
      .sort((a, b) => a.at - b.at),
  );

describe('placeTake', () => {
  it('writes what was played a little off the beat on the beat, and plays it as it was', () => {
    const before = song();
    const [{ id }] = tracksOf(before);
    const take = placeTake(before, id, [1, 1], [key(67, 0.03, 0.9), key(69, 0.96, 0.95), key(71, 2.05, 1.8)], counter())!;
    const after = apply(before, take.ops);
    expect(take).toMatchObject({ track: id, isNewTrack: false, notes: 3 });
    expect(written(after, id, 4)).toEqual([
      { at: 0, length: 1, keys: [67] },
      { at: 1, length: 1, keys: [69] },
      { at: 2, length: 2, keys: [71] },
    ]);
    const heard = perform(after).notes.slice(1);
    [4.03, 4.96, 6.05].forEach((at, i) => expect(heard[i].at).toBeCloseTo(at, 3));
    expect(heard[2].length).toBeCloseTo(1.8, 3);
    expect(apply(after, invert(take.ops))).toEqual(before);
  });

  it('makes one chord of keys that go down nearly together', () => {
    const before = song();
    const [{ id }] = tracksOf(before);
    const take = placeTake(before, id, [1, 1], [key(60, 0, 1.8), key(64, 0.03, 1.7), key(67, 0.06, 1.9)], counter())!;
    expect(written(apply(before, take.ops), id, 4)).toEqual([{ at: 0, length: 2, keys: [60, 64, 67] }]);
  });

  it('lets go of the keys of a chord one by one, as they were', () => {
    const before = song();
    const [{ id }] = tracksOf(before);
    const take = placeTake(before, id, [1, 1], [key(60, 0, 1.8), key(64, 0, 1.5), key(67, 0, 1.9)], counter())!;
    const after = apply(before, take.ops);
    expect(written(after, id, 4)).toHaveLength(1);
    const lengths = perform(after).notes.slice(1).map((n) => n.length);
    [1.8, 1.5, 1.9].forEach((length, i) => expect(lengths[i]).toBeCloseTo(length, 2));
  });

  it('leaves out no key of a chord whose keys all have another length', () => {
    const before = song();
    const [{ id }] = tracksOf(before);
    const take = placeTake(before, id, [1, 1], [key(60, 0, 0.5), key(64, 0, 1), key(67, 0, 2), key(71, 0, 4)], counter())!;
    expect(take.notes).toBe(4);
    const heard = perform(apply(before, take.ops)).notes.slice(1);
    expect(heard.map((n) => n.midi)).toEqual([60, 64, 67, 71]);
    [0.5, 1, 2, 4].forEach((length, i) => expect(heard[i].length).toBeCloseTo(length, 2));
  });

  it('sounds as long as the pedal, and is written as long as the key', () => {
    const before = song();
    const [{ id }] = tracksOf(before);
    const after = apply(before, placeTake(before, id, [1, 1], [key(67, 0, 0.95, { until: 4 })], counter())!.ops);
    expect(written(after, id, 4)[0].length).toBe(1);
    expect(perform(after).notes[1].length).toBeCloseTo(4, 3);
  });

  it('goes to a new track where there are notes already', () => {
    const before = song();
    const [{ id, instrument }] = tracksOf(before);
    const take = placeTake(before, id, [0, 1], [key(67, 0, 1)], counter())!;
    const after = apply(before, take.ops);
    expect(take.isNewTrack).toBe(true);
    expect(after.tracks[id]).toEqual(before.tracks[id]);
    expect(after.tracks[take.track].instrument).toBe(instrument);
    expect(written(after, take.track, 0)).toHaveLength(1);
  });

  it('takes a key that came just before the bar along, and none of the count-in', () => {
    const before = song();
    const [{ id }] = tracksOf(before);
    const after = apply(before, placeTake(before, id, [1, 1], [key(60, -2, 1), key(67, -0.05, 1)], counter())!.ops);
    expect(written(after, id, 4)).toEqual([{ at: 0, length: 1, keys: [67] }]);
    expect(placeTake(before, id, [1, 1], [key(60, -2, 1)], counter())).toBeNull();
  });

  it('makes the song longer when that is needed', () => {
    const before = song();
    const [{ id }] = tracksOf(before);
    const after = apply(before, placeTake(before, id, [5, 1], [key(67, 3, 3.9)], counter())!.ops);
    expect(after.bars).toBe(7);
  });
});
