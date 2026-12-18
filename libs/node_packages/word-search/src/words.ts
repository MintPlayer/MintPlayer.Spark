/** Lower case, without accents: how two texts are compared ("Décaler" is "decaler"). */
export const folded = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '')
    .toLowerCase()
    .trim();

/** A text's words, folded: letters and digits together, anything else between them. "Cut-out (3D)" is cut, out, 3d. */
export const wordsOf = (text: string): string[] => folded(text).split(/[^\p{L}\p{N}]+/u).filter((word) => word !== '');

/** Words that say nothing about what is looked for, by language. They count only when there is nothing else in the question. */
export const STOP_WORDS: Readonly<Record<string, readonly string[]>> = {
  en: ['a', 'an', 'and', 'at', 'by', 'for', 'from', 'how', 'i', 'in', 'is', 'it', 'my', 'of', 'on', 'or', 'the', 'to', 'with'],
  fr: ['a', 'au', 'aux', 'avec', 'd', 'dans', 'de', 'des', 'du', 'en', 'et', 'l', 'la', 'le', 'les', 'ou', 'par', 'pour', 'sur', 'un', 'une'],
  nl: ['aan', 'bij', 'de', 'een', 'en', 'het', 'hoe', 'ik', 'in', 'is', 'met', 'mijn', 'naar', 'of', 'om', 'op', 'te', 'tot', 'van', 'voor'],
};

/** The typing errors forgiven in a word of this length: none in a short one, where one letter makes another word. */
const typosIn = (length: number): number => (length >= 8 ? 2 : length >= 4 ? 1 : 0);

/**
 * The edits between two words (a letter more, less, other, or two swapped), counted up to `max`; `max + 1` for more.
 * It keeps three rows: the one being filled, and the two before it, which a swap looks back over.
 */
export function editsBetween(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let least = i;
    for (let j = 1; j <= b.length; j++) {
      let cost = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cost = Math.min(cost, before[j - 2] + 1);
      row.push(cost);
      least = Math.min(least, cost);
    }
    if (least > max) return max + 1;
    before = last;
    last = row;
  }
  return Math.min(last[b.length], max + 1);
}

/**
 * How well a typed word matches a word of the list, from 0 (not at all) to 1 (the same):
 * - the list's word begins with it ("outl" for outline). One or two letters count only while they are being typed, as `last` says;
 * - the list's word ends with it, as a Dutch or German compound does ("omtrek" for printplaatomtrek), or has it inside;
 * - it begins with the list's word ("measuring" for measure, "lijnen" for lijn);
 * - it is the same but for a typing error.
 */
export function likeness(typed: string, word: string, last: boolean): number {
  if (typed === word) return 1;
  if (word.startsWith(typed)) return typed.length >= 3 ? 0.85 : last ? 0.6 : 0;
  if (word.length >= 4 && typed.startsWith(word)) return 0.7;
  if (typed.length >= 4 && word.endsWith(typed)) return 0.7;
  if (typed.length >= 5 && word.includes(typed)) return 0.6;
  const max = typosIn(typed.length);
  return max > 0 && editsBetween(typed, word, max) <= max ? 0.5 : 0;
}
