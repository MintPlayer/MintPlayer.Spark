import type { Pitch } from '@mintplayer/music-model';
import type { Description, SpokenPitch } from '@mintplayer/music-notation';

// What is on the staff in words, for a screen reader (docs/mintbeats_PRD.md D18). `t` gives the text of a key in the user's language.

export type Translate = (key: string) => string;

export const fill = (text: string, values: Readonly<Record<string, string | number>>): string =>
  text.replace(/\{(\w+)\}/g, (whole, name: string) => (Object.hasOwn(values, name) ? String(values[name]) : whole));

const ALTERS: Readonly<Record<string, string>> = { '-2': 'doubleFlat', '-1': 'flat', '1': 'sharp', '2': 'doubleSharp' };

export function pitchInWords({ step, alter, octave }: Pitch, t: Translate): string {
  const name = t(`app.pitch.${step}`);
  return alter === 0 ? `${name} ${octave}` : `${name} ${t(`app.alter.${ALTERS[alter]}`)} ${octave}`;
}

const spoken = ({ written, fretted }: SpokenPitch, t: Translate): string =>
  fretted === undefined ? pitchInWords(written, t) : `${pitchInWords(written, t)} (${fill(t('app.say.fret'), { fret: fretted.fret, string: fretted.string })})`;

export function inWords(description: Description, t: Translate): string {
  const staff = description.staves > 1 ? `, ${fill(t('app.say.staff'), { staff: description.staff + 1 })}` : '';
  const place = (beat: number): string => fill(t('app.say.place'), { bar: description.bar, beat: Math.round(beat * 100) / 100 }) + staff;
  switch (description.kind) {
    case 'note':
    case 'chord':
    case 'rest': {
      const pitches = description.pitches.map((p) => spoken(p, t)).join(', ');
      const parts = [
        description.kind === 'rest' ? t('app.say.rest') : pitches,
        description.wholeBar ? t('app.say.wholeBar') : t(`app.value.${description.value}`) + (description.dots > 0 ? ` ${t('app.say.dotted')}` : ''),
        ...(description.tuplet === null ? [] : [t('app.editor.triplet')]),
        ...(description.tied.to ? [t('app.say.tied')] : []),
        place(description.beat),
      ];
      return parts.join(', ');
    }
    case 'empty':
      return place(description.beat);
    case 'meter':
      return `${t('app.bars.meter')} ${description.beats}/${description.unit}, ${fill(t('app.say.bar'), { bar: description.bar })}`;
    default:
      return fill(t('app.say.bar'), { bar: description.bar }) + staff;
  }
}
