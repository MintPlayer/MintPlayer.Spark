// How survey points are numbered (docs/mercator_surveying_PRD.md D5): the last run of digits counts on, and what stands around
// it stays. Numbers are texts: `0012` and `P09` keep their zeros, and a number may be longer than a double holds.

const LAST_DIGITS = /^(.*?)(\d+)(\D*)$/su;

/** The number with its last run of digits `by` further: `12` → `13`, `P09` → `P10`, `99` → `100`. Null when it has none, or falls below 0. */
export function stepNumber(number: string, by = 1): string | null {
  const match = LAST_DIGITS.exec(number);
  if (match === null) return null;
  const [, before, digits, after] = match;
  const stepped = BigInt(digits) + BigInt(by);
  // `0099` goes on as `0100`, but 100 counts down to 99: only a number that is written with zeros keeps its width.
  return stepped < 0n ? null : `${before}${stepped.toString().padStart(digits.startsWith('0') ? digits.length : 0, '0')}${after}`;
}

/** What sorts numbers as people count them, whatever their case: `P2` before `P10`. */
export const numberSortKey = (number: string): string => number.toLowerCase().replace(/\d+/gu, (digits) => digits.padStart(24, '0'));

/**
 * The number a new point gets after `last`: the next one that `taken` doesn't hold. A last number without digits starts
 * counting behind it (`P` → `P1`), and a drawing without numbers starts at 1.
 */
export function nextNumber(last: string, taken: (number: string) => boolean): string {
  let number = stepNumber(last) ?? `${last}1`;
  while (taken(number)) number = stepNumber(number)!;
  return number;
}
