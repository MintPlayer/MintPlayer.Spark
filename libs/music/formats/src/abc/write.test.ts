import type { Fragment, NoteEvent } from '@mintplayer/music-model';
import { writeAbc } from './write';

const note = (id: string, at: [number, number], length: [number, number], step = 0, alter = 0): NoteEvent => ({
  id,
  staff: 0,
  voice: 0,
  at,
  length,
  pitches: [{ step, alter, octave: 4 }],
  velocity: 80,
});

const fragment = (events: readonly NoteEvent[], length: [number, number] = [1, 1]): Fragment => ({ length, events, tuplets: [], slurs: [] });

describe('writing ABC', () => {
  it('writes accidentals against the key, and a tie over the bar line', () => {
    const text = writeAbc(fragment([note('a', [0, 1], [1, 4], 3, 1), note('b', [1, 4], [1, 1], 3)], [5, 4]), {
      key: { fifths: 1, mode: 'major' },
    });
    expect(text).toBe('X:1\nM:4/4\nL:1/8\nV:1 clef=treble\nK:G\nV:1\nF2 =F2- F4- | =F2 |\n');
  });

  it('gives null for what ABC cannot say', () => {
    // Two notes of one voice over each other.
    expect(writeAbc(fragment([note('a', [0, 1], [1, 2]), note('b', [1, 4], [1, 4], 1)]))).toBeNull();
    // A third of a whole note that is in no tuplet.
    expect(writeAbc(fragment([note('a', [0, 1], [1, 3])]))).toBeNull();
  });
});
