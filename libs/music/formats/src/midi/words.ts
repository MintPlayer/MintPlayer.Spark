// The lyric events of a MIDI file. They have no rule that everybody follows: some write "Hal-" and "le ", others mark a word only by the space around it.

export interface TimedText {
  readonly tick: number;
  readonly text: string;
}

export interface TimedSyllable extends TimedText {
  /** Its word goes on. */
  readonly hyphen?: boolean;
}

/** A new line or page of words, as karaoke files mark them. */
const BREAK = /[\r\n/\\]/;

export function syllablesOfMidi(texts: readonly TimedText[]): readonly TimedSyllable[] {
  const withHyphens = texts.some(({ text }) => text.trim().length > 1 && text.trim().endsWith('-'));
  const withSpaces = texts.some(({ text }) => /^[\s/\\]|\s$/.test(text));
  const endsWord = ({ text }: TimedText) => /\s$/.test(text) || BREAK.test(text.slice(-1));
  const beginsWord = ({ text }: TimedText) => /^\s/.test(text) || BREAK.test(text.slice(0, 1));
  // "+", "_" and a hyphen alone hold the syllable before them.
  const said = texts.filter(({ text }) => !/^[\s/\\+_-]*$/.test(text));
  return said.map((word, i) => {
    const plain = word.text.replace(/[\r\n/\\]/g, ' ').trim();
    const next = said[i + 1];
    const goesOn = withHyphens ? plain.endsWith('-') : withSpaces && next !== undefined && !endsWord(word) && !beginsWord(next);
    return { tick: word.tick, text: withHyphens ? plain.replace(/-+$/, '') : plain, ...(goesOn ? { hyphen: true } : {}) };
  });
}
