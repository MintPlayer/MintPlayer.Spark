import { addTrack, changeTrack, insertBars, setMix } from './commands';
import { COMPRESSOR, FLAT, NO_EFFECTS, SONG_MIX } from './effects';
import { apply, invert } from './ops';
import { emptySong } from './song';
import { counter } from './testing';

const TRACK = { name: 'Bass', instrument: 'gm:32', clefs: ['bass'] as const, transpose: 0, volume: 0.8, pan: 0, mute: false, solo: false };

describe('the mix of a song', () => {
  it('begins without effects, and undoing takes them away again', () => {
    const empty = emptySong(4);
    const song = apply(empty, addTrack(empty, TRACK, counter('t')));
    const [id] = Object.keys(song.tracks);
    expect(song.tracks[id].effects).toEqual(NO_EFFECTS);
    const ops = changeTrack(song, id, { effects: { ...NO_EFFECTS, equalizer: FLAT, compressor: COMPRESSOR, reverb: 0.5 } });
    const mixed = apply(song, ops);
    expect(mixed.tracks[id].effects.reverb).toBe(0.5);
    expect(apply(mixed, invert(ops))).toEqual(song);
  });

  it('is kept when bars come in, and changes one thing at a time', () => {
    const song = emptySong(4);
    const mixed = apply(song, setMix(song, { reverb: { kind: 'hall', seconds: 5, volume: 0.3 } }));
    expect(mixed.mix).toEqual({ ...SONG_MIX, reverb: { kind: 'hall', seconds: 5, volume: 0.3 } });
    expect(apply(mixed, insertBars(mixed, 1, 2, counter('b'))).mix).toEqual(mixed.mix);
  });
});
