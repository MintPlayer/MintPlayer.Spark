import type { Pitch } from '@mintplayer/music-model';

// MIDI has keys, not names: take the name that is nearest to the key signature on the line of fifths (right for 95% of notes, spike S6).

/** The steps along the line of fifths: F C G D A E B. */
const LINE = [3, 0, 4, 1, 5, 2, 6] as const;
const SEMITONES = [0, 2, 4, 5, 7, 9, 11] as const;

export function spell(key: number, fifths = 0): Pitch {
  // C = 0, G = 1, D = 2 and so on; the window holds the key's own notes and the usual accidentals around them.
  let place = ((key % 12) * 7) % 12;
  while (place < fifths - 4) place += 12;
  while (place > fifths + 7) place -= 12;
  const alter = Math.floor((place + 1) / 7);
  const step = LINE[(((place + 1) % 7) + 7) % 7];
  return { step, alter, octave: (key - SEMITONES[step] - alter) / 12 - 1 };
}
