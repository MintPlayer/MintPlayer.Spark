import { lineAt } from './automation';
import type { StringNote } from './bending';
import { soundsOf } from './bending';
import { fromMidi } from './pitch';
import { perform } from './playback';
import type { Technique } from './tab';
import { withTab } from './tab';
import { guitarSong } from './testing';

/** Quarter notes one after another on a string, each [key, technique], at 60 a minute. */
const line = (...notes: (readonly [number, Technique?])[]): readonly StringNote[] =>
  notes.map(([midi, technique], i) => ({ midi, at: i, length: 1, written: i, writtenEnd: i + 1, string: 1, technique }));
const heard = (...notes: (readonly [number, Technique?])[]) => soundsOf(line(...notes), () => 1);

describe('how techniques sound', () => {
  it('leaves a plain note as it is', () => {
    expect(heard([64])).toEqual([{ length: 1, bend: [], force: 1 }]);
  });

  it('hears a hammer-on and a pull-off in the note that was struck', () => {
    const [first, second, third] = heard([64, { link: 'hammer' }], [67, { link: 'hammer' }], [65]);
    expect([second, third]).toEqual([null, null]);
    expect(first?.length).toBe(3);
    expect([0.9, 1.1, 1.9, 2.1].map((at) => lineAt(first?.bend ?? [], at))).toEqual([0, 3, 3, 1]);
  });

  it('glides in a slide, and strikes again in a shift', () => {
    const [slid, inside] = heard([64, { link: 'slide' }], [66]);
    expect(inside).toBeNull();
    expect(lineAt(slid?.bend ?? [], 0.94)).toBeCloseTo(1, 5);
    const [shifted, struck] = heard([64, { link: 'shift' }], [66]);
    expect(shifted?.length).toBe(1);
    expect(struck).toEqual({ length: 1, bend: [], force: 1 });
  });

  it('links only what follows at once on the same string', () => {
    const [a, b] = line([64, { link: 'hammer' }], [67]);
    expect(soundsOf([a, { ...b, string: 2 }], () => 1)[1]).not.toBeNull();
    expect(soundsOf([a, { ...b, written: 1.5, writtenEnd: 2.5 }], () => 1)[1]).not.toBeNull();
  });

  it('bends as far as it says', () => {
    const [bent] = heard([64, { bend: [{ at: 0, semitones: 0 }, { at: 0.5, semitones: 2 }] }]);
    expect([0, 0.25, 0.5, 1].map((at) => lineAt(bent?.bend ?? [], at))).toEqual([0, 1, 2, 2]);
  });

  it('comes in and goes out sliding', () => {
    const [note] = heard([64, { slideIn: 'below', slideOut: 'up' }]);
    expect(lineAt(note?.bend ?? [], 0)).toBe(-3);
    expect(lineAt(note?.bend ?? [], 0.5)).toBe(0);
    expect(lineAt(note?.bend ?? [], 1)).toBe(7);
  });

  it('swings around the key with vibrato, a wide one further', () => {
    const swing = (vibrato: 'slight' | 'wide') => Math.max(...(heard([64, { vibrato }])[0]?.bend ?? []).map((p) => Math.abs(p.value)));
    expect(swing('slight')).toBeCloseTo(0.25, 5);
    expect(swing('wide')).toBeCloseTo(0.7, 5);
  });

  it('is short and softer under the palm', () => {
    expect(heard([64, { mute: true }])).toEqual([{ length: 0.16, bend: [], force: 0.8 }]);
  });
});

describe('a song with techniques', () => {
  it('is played with them on a track with strings, and plainly without', () => {
    const chords = [[withTab(fromMidi(64), { string: 1, technique: { link: 'hammer' } })], [withTab(fromMidi(67), { string: 1 })]];
    const { song, ref } = guitarSong(chords);
    const [first, second] = perform(song).notes;
    expect(first.heard?.length).toBeCloseTo(first.length + second.length, 9);
    expect(second.heard).toBeNull();
    const plain = { ...song, tracks: { [ref.track]: { ...song.tracks[ref.track], tab: null } } };
    expect(perform(plain).notes.map((n) => n.heard)).toEqual([undefined, undefined]);
  });
});
