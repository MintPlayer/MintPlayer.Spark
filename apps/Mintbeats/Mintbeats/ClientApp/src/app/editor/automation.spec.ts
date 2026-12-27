import { emptySong } from '@mintplayer/music-model';
import { placeOf, valueText } from './automation';

describe('how a line is said', () => {
  it('says the pan with its side, and the others as a percentage', () => {
    expect(valueText('volume', 0.8)).toBe('80%');
    expect(valueText('pan', 0)).toBe('0');
    expect(valueText('pan', -0.25)).toBe('◀ 25');
    expect(valueText('pan', 1)).toBe('▶ 100');
  });

  it('counts bars and beats from one, in the meter of the bar', () => {
    const song = { ...emptySong(4), meters: [{ bar: 0, beats: 4, unit: 4 }, { bar: 2, beats: 6, unit: 8 }] };
    expect(placeOf(song, [0, 1])).toEqual({ bar: 1, beat: 1 });
    expect(placeOf(song, [7, 4])).toEqual({ bar: 2, beat: 4 });
    expect(placeOf(song, [19, 8])).toEqual({ bar: 3, beat: 2 });
    expect(placeOf(song, [1, 16])).toEqual({ bar: 1, beat: 1.25 });
  });
});
