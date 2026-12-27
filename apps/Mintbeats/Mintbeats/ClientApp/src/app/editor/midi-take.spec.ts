import { apply, emptySong, setTempo } from '@mintplayer/music-model';
import { describe, expect, it } from 'vitest';
import { playedKeys } from './midi-take';

/** Two quarters a second, and from the third bar on one. */
const song = (() => {
  const plain = emptySong(8);
  const fast = apply(plain, setTempo(plain, [0, 1], 120));
  return apply(fast, setTempo(fast, [2, 1], 60));
})();
const press = (from: number, to: number | null, until: number | null = to) => ({ key: 60, velocity: 80, from, to, until });

describe('what was played', () => {
  it('is told in quarter notes from where the recording began', () => {
    const [key] = playedKeys(song, [1, 1], 10, 20, [press(10.5, 11)]);
    expect(key.from).toBeCloseTo(1);
    expect(key.to).toBeCloseTo(2);
  });

  it('follows a tempo that changes on the way', () => {
    // The third bar begins after two seconds.
    const [key] = playedKeys(song, [1, 1], 10, 20, [press(12, 13)]);
    expect(key.from).toBeCloseTo(4);
    expect(key.to).toBeCloseTo(5);
  });

  it('is in front of the start in the count-in', () => {
    expect(playedKeys(song, [1, 1], 10, 20, [press(9.75, 10.5)])[0].from).toBeCloseTo(-0.5);
  });

  it('ends with the recording when a key is still down', () => {
    const [key] = playedKeys(song, [1, 1], 10, 11, [press(10.5, null), press(11.2, 11.5)]);
    expect(key.to).toBeCloseTo(2);
    expect(playedKeys(song, [1, 1], 10, 11, [press(11.2, 11.5)])).toEqual([]);
  });
});
