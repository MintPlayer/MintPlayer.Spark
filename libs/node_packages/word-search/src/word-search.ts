import { folded, likeness, wordsOf } from './words.js';

/** A text of an entry, and how much a match in it counts beside the entry's other texts: a name more than a description. */
export interface SearchField {
  /** A comma separates names: "erase, remove, rub out" are three, and a question that is exactly one of them counts for more. */
  readonly text: string;
  readonly weight: number;
}

/** A thing that can be found. */
export interface SearchEntry<T> {
  readonly item: T;
  readonly fields: readonly SearchField[];
  /** What a user types to mean exactly this one, such as a command's id and aliases. A question that is one comes before everything else. */
  readonly codes?: readonly string[];
}

/** A thing found. Scores compare the results of one question only. */
export interface SearchResult<T> {
  readonly item: T;
  readonly score: number;
}

export interface WordSearchOptions {
  /** Words a question is read without, unless it has no others: `STOP_WORDS` has lists for some languages. */
  readonly stopWords?: Iterable<string>;
}

/** What one word of the list says: the entries it stands in, each with the heaviest field it stands in there. */
type Postings = Map<number, number>;

/** A longer name with the same words is a slightly worse answer: "Line" before "Line from a point". */
const PER_WORD_OF_NAME = 0.02;
/** Fewer letters than this are the beginning of a word, and of too many. */
const WHOLE_WORD = 3;
/** A question that is a whole name counts this much more than its words in a longer one: "remove" is Erase before it is "Remove duplicates". */
const WHOLE_NAME = 1.5;

/**
 * Finds entries by the words a person types. Every word of the question is looked for in every entry; an entry's score is the sum of how well
 * each was found, times the weight of the field it was found in, times how rare the word is among the entries. Equals keep the list's order.
 * One or two letters at the end, beside words that were found, only rank what those found: "usb c" is about USB, not about everything with a c.
 *
 * The first field is the entry's name. Build it once for a list, and again when a text changes.
 */
export class WordSearch<T> {
  private readonly entries: readonly SearchEntry<T>[];
  private readonly words = new Map<string, Postings>();
  /** The entries that have a question's words, in their order, as a whole name. */
  private readonly names = new Map<string, Set<number>>();
  private readonly codes = new Map<string, number[]>();
  private readonly nameLengths: number[];
  private readonly stopWords: ReadonlySet<string>;

  constructor(entries: Iterable<SearchEntry<T>>, options: WordSearchOptions = {}) {
    this.entries = [...entries];
    this.stopWords = new Set([...(options.stopWords ?? [])].map(folded));
    this.nameLengths = this.entries.map((entry) => wordsOf(entry.fields[0]?.text ?? '').length);
    this.entries.forEach((entry, at) => {
      for (const code of entry.codes ?? []) {
        const same = this.codes.get(folded(code));
        if (same === undefined) this.codes.set(folded(code), [at]);
        else if (!same.includes(at)) same.push(at);
      }
      for (const { text, weight } of entry.fields) {
        for (const name of text.split(',')) {
          const key = wordsOf(name).join(' ');
          if (key === '') continue;
          const same = this.names.get(key);
          if (same === undefined) this.names.set(key, new Set([at]));
          else same.add(at);
        }
        for (const word of wordsOf(text)) {
          let postings = this.words.get(word);
          if (postings === undefined) this.words.set(word, (postings = new Map()));
          postings.set(at, Math.max(postings.get(at) ?? 0, weight));
        }
      }
    });
  }

  /** The entries that answer a question, best first; every entry, in the list's order, for an empty one. */
  search(question: string, limit = Infinity): SearchResult<T>[] {
    const asked = this.asked(question);
    if (asked.length === 0) return this.entries.slice(0, limit).map(({ item }) => ({ item, score: 0 }));

    const scores = new Map<number, number>();
    asked.forEach((typed, i) => {
      const found = this.find(typed, i === asked.length - 1);
      const rarity = Math.log(1 + this.entries.length / (1 + found.size));
      const only = typed.length < WHOLE_WORD && scores.size > 0;
      for (const [at, score] of found) if (!only || scores.has(at)) scores.set(at, (scores.get(at) ?? 0) + score * rarity);
    });
    for (const [at, score] of scores) scores.set(at, score / (1 + PER_WORD_OF_NAME * this.nameLengths[at]));
    for (const at of this.names.get(wordsOf(question).join(' ')) ?? []) scores.set(at, (scores.get(at) ?? 0) * WHOLE_NAME);
    for (const at of this.codes.get(folded(question)) ?? []) scores.set(at, Infinity);

    return [...scores]
      .sort(([a, scoreA], [b, scoreB]) => (scoreA === scoreB ? a - b : scoreB - scoreA))
      .slice(0, limit)
      .map(([at, score]) => ({ item: this.entries[at].item, score }));
  }

  /** The question's words, without the stop words when it has others. */
  private asked(question: string): string[] {
    const typed = wordsOf(question);
    const telling = typed.filter((word) => !this.stopWords.has(word));
    return telling.length > 0 ? telling : typed;
  }

  /** Where one word is found: the entries, each with its best likeness times weight. */
  private find(typed: string, last: boolean): Postings {
    const found: Postings = new Map();
    for (const [word, postings] of this.words) {
      const alike = likeness(typed, word, last);
      if (alike === 0) continue;
      for (const [at, weight] of postings) found.set(at, Math.max(found.get(at) ?? 0, alike * weight));
    }
    return found;
  }
}
