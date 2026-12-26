import { songKey } from './play.component';

describe('songKey', () => {
  it('takes the key out of the id a link carries', () => {
    expect(songKey('songs/abc-1')).toBe('abc-1');
    expect(songKey('Songs/abc-1')).toBe('abc-1');
    expect(songKey('abc-1')).toBe('abc-1');
    expect(songKey(null)).toBeNull();
  });
});
