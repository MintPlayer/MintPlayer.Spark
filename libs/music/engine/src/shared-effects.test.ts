import { SONG_MIX } from '@mintplayer/music-model';
import { echoSeconds, effectTail, roomOf } from './shared-effects';

const RATE = 8000;
const loudness = (sound: Float32Array, from: number, to: number): number =>
  Math.sqrt(sound.subarray(from, to).reduce((sum, v) => sum + v * v, 0) / (to - from));

describe('roomOf', () => {
  it('is the same every time, and differs left from right', () => {
    const [left, right] = roomOf(1, RATE);
    expect(roomOf(1, RATE)[0]).toEqual(left);
    expect(left).not.toEqual(right);
  });

  it('dies away to almost nothing', () => {
    const [left] = roomOf(1, RATE);
    expect(left[0]).toBe(0);
    expect(loudness(left, left.length - 400, left.length)).toBeLessThan(loudness(left, 100, 500) / 300);
  });
});

describe('the tail of a file', () => {
  const both = { reverb: true, delay: true };

  it('is as long as what is used goes on', () => {
    expect(effectTail(SONG_MIX, 100, { reverb: false, delay: false })).toBe(0);
    expect(effectTail(SONG_MIX, 100, { reverb: true, delay: false })).toBeCloseTo(2.012);
    // 0.35 has to be taken seven times to be below a thousandth, and there is the first echo.
    expect(effectTail(SONG_MIX, 100, both)).toBeCloseTo(8 * 0.45);
  });

  it('has a limit, however much an echo repeats', () => {
    expect(effectTail({ ...SONG_MIX, delay: { ...SONG_MIX.delay, quarters: 4, feedback: 0.9, volume: 1 } }, 60, both)).toBe(30);
  });

  it('keeps an echo within what the browser holds', () => {
    expect(echoSeconds(1, 120)).toBe(0.5);
    expect(echoSeconds(4, 10)).toBe(4);
  });
});
