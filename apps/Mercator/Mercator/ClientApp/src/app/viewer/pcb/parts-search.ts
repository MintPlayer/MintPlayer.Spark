import { WordSearch, type SearchField } from '@mintplayer/word-search';
import { basicName, type BasicTile } from '../../pcb/basics';
import type { PartRow } from '../../pcb/parts-library';
import type { PcbDesignComponent } from '../annotate/annotation.protocol';
import type { TextsOf } from '../tool-search';

// The Parts window's search (docs/mercator_command_ui_PRD.md D44): one question over the Basics, the open design's parts, the user's own and
// everything Mercator ships, with the words and the tolerance for typos of the tool search. It runs in the page. The shipped parts are an
// index of their own: there are some 25,000, read when a search first needs them.

/** What can be placed, as the window lists it. */
export type PartItem =
  | { readonly kind: 'basic'; readonly tile: BasicTile }
  | { readonly kind: 'design'; readonly part: PcbDesignComponent }
  | { readonly kind: 'mine'; readonly row: PartRow }
  | { readonly kind: 'shipped'; readonly row: PartRow };

/** What a match counts for, by where it is. */
const NAME = 3;
const SYNONYM = 2.5;
const KEYWORDS = 2;
const DESCRIPTION = 1;
/** A name in English, beside the page's own language. */
const ENGLISH = 0.5;

/** The search over what is near: the Basics in the page's language and in English, the design's parts and the user's own, in that order. */
export function nearParts(tiles: readonly BasicTile[], design: readonly PcbDesignComponent[], mine: readonly PartRow[], textsOf: TextsOf, language: string): WordSearch<PartItem> {
  const named = (key: string, weight: number): SearchField[] => {
    const texts = textsOf(key);
    const english = texts?.['en'] ?? '';
    const own = texts?.[language] || english;
    return [{ text: own, weight }, ...(own === english ? [] : [{ text: english, weight: weight * ENGLISH }])];
  };
  return new WordSearch<PartItem>([
    ...tiles.map((tile) => {
      const { name, keywords, description } = tile.choice.component;
      return {
        item: { kind: 'basic' as const, tile },
        codes: [name],
        fields: [
          ...named(basicName(tile.id), NAME),
          ...named(`${basicName(tile.id)}Words`, SYNONYM),
          { text: name, weight: KEYWORDS },
          { text: keywords, weight: DESCRIPTION },
          { text: description, weight: DESCRIPTION },
        ],
      };
    }),
    ...design.map((part) => ({
      item: { kind: 'design' as const, part },
      fields: [
        { text: part.name, weight: NAME },
        { text: part.value, weight: KEYWORDS },
        { text: part.description, weight: DESCRIPTION },
      ],
    })),
    ...mine.map((row) => ({
      item: { kind: 'mine' as const, row },
      fields: [
        { text: row.name, weight: NAME },
        { text: row.library, weight: DESCRIPTION },
        { text: row.description, weight: DESCRIPTION },
      ],
    })),
  ]);
}

/** The search over the components Mercator ships, from the pack index's rows. */
export function shippedParts(rows: readonly PartRow[]): WordSearch<PartItem> {
  return new WordSearch<PartItem>(
    rows
      .filter((row) => row.kind === 'component')
      .map((row) => ({
        item: { kind: 'shipped' as const, row },
        codes: [row.name],
        fields: [
          { text: row.name, weight: NAME },
          { text: row.keywords, weight: KEYWORDS },
          { text: row.description, weight: DESCRIPTION },
          { text: row.library, weight: DESCRIPTION },
        ],
      })),
  );
}

/** What tells one item from another in a list. */
export function itemKey(item: PartItem): string {
  switch (item.kind) {
    case 'basic':
      return `basic ${item.tile.id}`;
    case 'design':
      return `design ${item.part.component}`;
    case 'mine':
      return `mine ${item.row.id}`;
    case 'shipped':
      return `${item.row.source}/${item.row.library}:${item.row.name}`;
  }
}

/** Its name, as the list shows it: a Basic's in the page's language. */
export function itemName(item: PartItem, t: (key: string) => string): string {
  switch (item.kind) {
    case 'basic':
      return t(basicName(item.tile.id));
    case 'design':
      return item.part.name;
    default:
      return item.row.name;
  }
}

/** What stands under its name: what the part is, and for a shipped one whose library it is from. */
export function itemDetail(item: PartItem): string {
  switch (item.kind) {
    case 'basic':
      return item.tile.choice.component.description;
    case 'design':
      return item.part.description;
    case 'mine':
      return item.row.description;
    case 'shipped':
      return [item.row.library, item.row.description].filter((text) => text !== '').join(' · ');
  }
}
