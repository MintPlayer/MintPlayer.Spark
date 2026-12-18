# @mintplayer/word-search

Finds things in a list by the words a person types: a command palette, a settings page, a help index. It runs where it is loaded, so it works
offline and sends nothing anywhere. It has no dependencies and no trained model. Not published yet.

```ts
import { STOP_WORDS, WordSearch } from '@mintplayer/word-search';

const search = new WordSearch(
  commands.map((command) => ({
    item: command,
    codes: [command.id, ...command.aliases], // "L" is Line, whatever else begins with an L
    fields: [
      { text: command.name, weight: 3 },
      { text: command.synonyms, weight: 2.5 }, // "erase, remove, rub out": each is a name
      { text: command.description, weight: 1 },
    ],
  })),
  { stopWords: STOP_WORDS['en'] },
);

search.search('edge of the board', 8); // best first
```

## How it ranks

- A question that is one of an entry's **codes** puts that entry first.
- Otherwise every **word** of the question is looked for in every field. A whole word counts most, then a word's beginning, then its end or
  a part of it (Dutch and German compounds), then a typing error: one in a word of four letters or more, two from eight.
- A match counts as much as its field's **weight**, and more when the word is **rare** in the list.
- A question that is a **whole name** counts half as much again. A comma in a field separates names, as in a list of synonyms.
- Case, accents and stop words are ignored. Equal results keep the list's order.

The meaning of a word is not known: "duplicate" finds Copy only when a field says so. Keep the synonyms in your texts, as a field of their own,
and keep the questions people ask as a test.
