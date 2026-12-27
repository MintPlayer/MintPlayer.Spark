import { MAX_SYLLABLE } from '@mintplayer/music-model';

/** The text of a syllable as a song keeps it: one form for each letter with its accent, no line ends, no more than fits. */
export const wordText = (text: string): string =>
  // eslint-disable-next-line no-control-regex -- control characters have no place in a word
  [...text.normalize('NFC').replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim()].slice(0, MAX_SYLLABLE).join('');
