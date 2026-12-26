// The model stores a drum hit as a pitch whose MIDI number is the General MIDI key. This says where each key is written.

export type NoteHeadShape = 'normal' | 'x' | 'circleX' | 'diamond';

export interface Drum {
  /** The General MIDI key. */
  readonly key: number;
  /** Steps above the bottom line of the staff. */
  readonly step: number;
  readonly head: NoteHeadShape;
}

const drum = (key: number, step: number, head: NoteHeadShape = 'normal'): Drum => ({ key, step, head });

/** In the order of preference: a click on a line gives the first drum written there. */
export const DRUMS: readonly Drum[] = [
  drum(36, 1),
  drum(35, 1),
  drum(38, 5),
  drum(40, 5),
  drum(37, 5, 'x'),
  drum(42, 9, 'x'),
  drum(46, 9, 'circleX'),
  drum(44, -1, 'x'),
  drum(41, 2),
  drum(43, 3),
  drum(45, 4),
  drum(47, 6),
  drum(48, 7),
  drum(50, 8),
  drum(51, 8, 'x'),
  drum(59, 8, 'x'),
  drum(53, 8, 'diamond'),
  drum(56, 7, 'diamond'),
  drum(49, 10, 'x'),
  drum(57, 10, 'x'),
  drum(55, 11, 'x'),
  drum(52, 11, 'circleX'),
];

/** A key without a place of its own is written on the middle line. */
export const drumOfKey = (key: number): Drum => DRUMS.find((d) => d.key === key) ?? drum(key, 4, 'x');

export const drumAtStep = (step: number): Drum | null => DRUMS.find((d) => d.step === step) ?? null;
