import { apply, fraction, placedIn, repeatClip, tracksOf } from '@mintplayer/music-model';
import { counter } from '@mintplayer/music-model/src/testing';
import { describeHit, readingOrder } from './describe';
import { toSounding, toWritten, writtenFifths } from './pitches';
import { buildScore } from './score';
import { pitch, songOf } from './testing';

const treble = (...voices: string[]) => buildScore(songOf({ tracks: [{ staves: [{ clef: 'treble', voices }] }] }));
const signs = (score: ReturnType<typeof treble>, bar: number, voice = 0) =>
  score.bars[bar].staves[0].voices[voice].map((g) => g.heads.map((h) => h.accidental));

describe('accidentals', () => {
  it('holds for the rest of the bar, and is taken back with a natural', () => {
    expect(signs(treble('F#5:q F#5:q F5:q F5:q | F#5:w'), 0)).toEqual([[1], [null], [0], [null]]);
  });

  it('is said again in the next bar', () => {
    expect(signs(treble('F#5:w | F#5:w'), 1)).toEqual([[1]]);
  });

  it('holds for the other voice of the staff too', () => {
    const score = treble('F#5:h F#5:h', 'C5:h F#5:h');
    expect(signs(score, 0, 1)).toEqual([[null], [null]]);
  });

  it('shows none on a note tied over the bar line, and shows it on the next one', () => {
    const score = treble('F#5:w~ | F#5:h F#5:h');
    expect(signs(score, 1)).toEqual([[null], [1]]);
  });

  it('follows the key', () => {
    const score = buildScore(songOf({ keys: [2], tracks: [{ staves: [{ clef: 'treble', voices: ['F#5:h F5:h'] }] }] }));
    expect(signs(score, 0)).toEqual([[null], [0]]);
  });
});

describe('transposing', () => {
  it('writes a B flat instrument a tone higher, with two sharps more', () => {
    expect(writtenFifths(0, -2)).toBe(2);
    expect(toWritten(pitch('Bb4'), -2, 0)).toEqual(pitch('C5'));
    expect(toSounding(pitch('C5'), -2, 0)).toEqual(pitch('Bb4'));
  });

  it('writes an E flat saxophone a sixth higher', () => {
    expect(writtenFifths(0, -9)).toBe(3);
    expect(toWritten(pitch('C4'), -9, 0)).toEqual(pitch('A4'));
  });

  it('goes there and back in every key', () => {
    for (let fifths = -7; fifths <= 7; fifths++) {
      for (const transpose of [-14, -9, -7, -2, 2, 3, 12]) {
        for (const name of ['C4', 'F#4', 'Bb3', 'B4']) {
          const sounding = pitch(name);
          expect(toSounding(toWritten(sounding, transpose, fifths), transpose, fifths)).toEqual(sounding);
        }
      }
    }
  });
});

it('writes drums at their places', () => {
  const score = buildScore(songOf({ tracks: [{ staves: [{ clef: 'percussion', voices: ['k36:q k38:q k42:h'] }] }] }));
  const heads = score.bars[0].staves[0].voices[0].flatMap((g) => g.heads);
  expect(heads.map((h) => [h.written.step, h.written.octave, h.shape])).toEqual([
    [3, 4, 'normal'],
    [0, 5, 'normal'],
    [4, 5, 'x'],
  ]);
});

it('draws the slur of a repeated clip in every place, and none from one place to the next', () => {
  const song = songOf({ tracks: [{ staves: [{ clef: 'treble', voices: ['(C4:h E4:h)'] }] }] });
  const [track] = tracksOf(song);
  const [first] = placedIn(song, track);
  const score = buildScore(apply(song, repeatClip(song, { track: track.id, placement: first.placement.id }, 2, counter('x'))));
  expect(score.slurs.map((s) => [s.fromBar, s.toBar])).toEqual([[0, 0], [1, 1], [2, 2]]);
});

it('gives a slur one side for its whole length', () => {
  expect(treble('(C4:h E4:h | F4:h G4:h)').slurs[0]).toMatchObject({ side: 1, fromBar: 0, toBar: 1 });
  expect(treble('(C4:h E4:h | F5:h G5:h)').slurs[0].side).toBe(-1);
  expect(treble('(C5:h E5:h)', 'C4:w').slurs[0].side).toBe(-1);
});

it('describes what is there as data', () => {
  const score = treble('C5:q. D5:8 r:h');
  const [first, second, rest] = readingOrder(score, 0);
  expect(first.description).toMatchObject({ kind: 'note', bar: 1, beat: 1, value: 4, dots: 1 });
  expect(second.description).toMatchObject({ kind: 'note', beat: 2.5, value: 8 });
  expect(rest.description).toMatchObject({ kind: 'rest', beat: 3, value: 2 });
  const empty = describeHit(score, {
    track: 't0', staff: 0, row: 0, voice: 0, bar: 0, barTime: fraction(3, 4), time: fraction(3, 4),
    step: 2, pitch: pitch('G4'), written: pitch('G4'), tuplet: null, item: null, string: null, word: null,
  });
  expect(empty).toMatchObject({ kind: 'empty', beat: 4 });
});
