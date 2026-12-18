import { describe, expect, it } from 'vitest';
import { editsBetween, folded, likeness, STOP_WORDS, WordSearch, wordsOf, type SearchEntry } from './index.js';

const entry = (item: string, name: string, title: string, codes: readonly string[] = []): SearchEntry<string> => ({
  item,
  codes: [item, ...codes],
  fields: [
    { text: name, weight: 3 },
    { text: title, weight: 1 },
  ],
});

const tools = [
  entry('line', 'Line', 'Draw a line between two points', ['L']),
  entry('polyline', 'Polyline', 'Draw connected lines and arcs as one shape', ['PL']),
  entry('lineFrom', 'Line from a point', 'Draw a line at a distance and a bearing'),
  entry('outline', 'Board outline', "Draw the board's edge: an outline inside another is a cut-out"),
  entry('distance', 'Distance', 'Measure the distance between two points', ['DI']),
  entry('omtrek', 'Printplaatomtrek', 'De rand van de printplaat tekenen'),
  entry('offset', 'Décaler', 'Copier un objet à une distance', ['O']),
];
const search = new WordSearch(tools, { stopWords: [...STOP_WORDS['en'], ...STOP_WORDS['nl']] });
const found = (question: string): string[] => search.search(question).map(({ item }) => item);

describe('the words of a text', () => {
  it('folds case and accents, and splits at anything that is no letter or digit', () => {
    expect(folded('  Décaler ')).toBe('decaler');
    expect(wordsOf('Cut-out (3D), straße/été')).toEqual(['cut', 'out', '3d', 'straße', 'ete']);
    expect(wordsOf(' … ')).toEqual([]);
  });

  it('counts the edits between two words, a swap as one, up to a most', () => {
    expect(editsBetween('outline', 'outline', 2)).toBe(0);
    expect(editsBetween('outlnie', 'outline', 2)).toBe(1);
    expect(editsBetween('mesure', 'measure', 2)).toBe(1);
    expect(editsBetween('circle', 'cycle', 2)).toBe(2);
    expect(editsBetween('outline', 'hole', 2)).toBe(3);
    expect(editsBetween('line', 'outline', 2)).toBe(3);
    expect(editsBetween('', 'ab', 2)).toBe(2);
  });

  it('ranks a match: the same, a beginning, an ending or a longer form, a part, a typing error', () => {
    expect(likeness('line', 'line', true)).toBe(1);
    expect(likeness('outl', 'outline', false)).toBe(0.85);
    expect(likeness('omtrek', 'printplaatomtrek', false)).toBe(0.7);
    expect(likeness('lijnen', 'lijn', false)).toBe(0.7);
    expect(likeness('plaat', 'printplaatomtrek', false)).toBe(0.6);
    expect(likeness('outlnie', 'outline', false)).toBe(0.5);
    // A short word is another word with a letter changed.
    expect(likeness('arc', 'art', true)).toBe(0);
    // Two letters begin too many words, except while they are being typed.
    expect(likeness('ou', 'outline', true)).toBe(0.6);
    expect(likeness('ou', 'outline', false)).toBe(0);
  });
});

describe('the search', () => {
  it('puts a code first, whatever its letters begin elsewhere', () => {
    expect(found('l')[0]).toBe('line');
    expect(found('PL')[0]).toBe('polyline');
    expect(found('di')[0]).toBe('distance');
  });

  it('finds by the words of a description, and prefers the name', () => {
    expect(found('edge of the board')[0]).toBe('outline');
    // Both descriptions have both words: the list's order decides. "Line from a point" has only the one.
    expect(found('between points')).toEqual(['line', 'distance', 'lineFrom']);
    expect(found('distance')[0]).toBe('distance');
  });

  it('prefers the shorter of two names with the word', () => {
    expect(found('line').slice(0, 2)).toEqual(['line', 'lineFrom']);
  });

  it('prefers a whole name, a synonym too, over a longer name with the word', () => {
    const things = new WordSearch<string>([
      { item: 'overkill', fields: [{ text: 'Remove duplicates', weight: 3 }] },
      { item: 'erase', fields: [{ text: 'Erase', weight: 3 }, { text: 'delete, remove, rub out', weight: 2.5 }] },
    ]);
    const first = (question: string): string | undefined => things.search(question)[0]?.item;
    expect(first('remove')).toBe('erase');
    expect(first('rub out')).toBe('erase');
    expect(first('remove duplicates')).toBe('overkill');
  });

  it('forgives a typing error and a missing accent, and looks inside a compound word', () => {
    expect(found('board outlnie')[0]).toBe('outline');
    expect(found('decaler')[0]).toBe('offset');
    expect(found('omtrek van de plaat')[0]).toBe('omtrek');
  });

  it('lets one or two letters beside a found word rank what it found, and add nothing', () => {
    const parts = new WordSearch([
      { item: 'capacitor', fields: [{ text: 'Capacitor', weight: 3 }] },
      { item: 'usb a', fields: [{ text: 'USB-A socket', weight: 3 }] },
      { item: 'usb c', fields: [{ text: 'USB-C socket', weight: 3 }] },
    ]);
    const items = (question: string) => parts.search(question).map(({ item }) => item);
    expect(items('usb c')).toEqual(['usb c', 'usb a']);
    expect(items('c')).toEqual(['usb c', 'capacitor']);
    expect(items('nothing c')).toEqual(['usb c', 'capacitor']);
  });

  it('lets a rare word decide over a common one', () => {
    // "draw" stands in four descriptions, "bearing" in one.
    expect(found('draw bearing')[0]).toBe('lineFrom');
  });

  it('reads a question of only stop words as it is', () => {
    expect(found('from')).toContain('lineFrom');
  });

  it('lists everything in order for an empty question, nothing for an unknown word, and no more than asked', () => {
    expect(found('  ')).toEqual(tools.map(({ item }) => item));
    expect(found('zzzz')).toEqual([]);
    expect(search.search('', 2)).toHaveLength(2);
    expect(search.search('draw', 2)).toHaveLength(2);
  });

  it('gives every entry that answers to one code', () => {
    const twice = new WordSearch([entry('a', 'First', '', ['X']), entry('b', 'Second', '', ['x'])]);
    expect(twice.search('X').map(({ item }) => item)).toEqual(['a', 'b']);
  });
});
