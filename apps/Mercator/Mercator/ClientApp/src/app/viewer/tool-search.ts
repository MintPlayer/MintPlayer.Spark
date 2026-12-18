import { STOP_WORDS, WordSearch, type SearchField } from '@mintplayer/word-search';
import type { ToolTree } from '../editor/tool-presets';
import { commandsIn, toolName, type Translate } from '../editor/tool-tree';
import { VIEWER_COMMANDS, type ViewerCommand } from './viewer-commands';

/*
 * Finding a tool by what a user calls it (docs/mercator_command_ui_PRD.md D16, D17): its name, its synonyms, what can be typed for it, and its
 * description, in the page's language and in English. It runs in the page, with the texts the page has.
 */

/** A text in every language there is one for. */
export type TextsOf = (key: string) => Readonly<Record<string, string | undefined>> | undefined;

/** What a match counts for, by where it is. In English beside another language it is half of that. */
const NAME = 3;
const SYNONYM = 2.5;
const TYPED = 2;
const DESCRIPTION = 1;

/** Each command's name, as a text's key. */
const NAMES: ReadonlyMap<string, string> = new Map(VIEWER_COMMANDS.map((command) => [command.id, command.name]));

/** How much less a tool counts that is of no use in this drawing: it still shows, below those that are. */
const ELSEWHERE = 0.4;

/** "pcbBoardSetup" as words: pcb board setup. */
const idWords = (id: string): string => id.replace(/([a-z0-9])([A-Z])/g, '$1 $2');

/** The search over the commands. A command's synonyms are its `…Words` text, separated by commas. */
export function toolSearch(
  commands: readonly ViewerCommand[],
  textsOf: TextsOf,
  language: string,
  aliasesOf: (command: ViewerCommand) => readonly string[] = (command) => command.aliases,
): WordSearch<ViewerCommand> {
  const fields = (key: string, weight: number): SearchField[] => {
    const texts = textsOf(key);
    const english = texts?.['en'] ?? '';
    const own = texts?.[language] || english;
    return own === english ? [{ text: own, weight }] : [{ text: own, weight }, { text: english, weight: weight / 2 }];
  };
  return new WordSearch(
    commands.map((command) => {
      const aliases = aliasesOf(command);
      return {
        item: command,
        codes: [command.id, ...aliases],
        fields: [
          ...fields(command.name, NAME),
          ...fields(`${command.name}Words`, SYNONYM),
          ...fields(`${command.name}Title`, DESCRIPTION),
          // The measuring tools are called "Point" and "Distance", as Point and Distance are: the menu's name is part of theirs.
          ...(command.group === 'measure' ? fields('app.measure', DESCRIPTION) : []),
          { text: [idWords(command.id), ...aliases].join(' '), weight: TYPED },
        ],
      };
    }),
    { stopWords: [...(STOP_WORDS[language] ?? []), ...STOP_WORDS['en']] },
  );
}

/**
 * The tools that answer a question, best first. Those `elsewhere` names are of no use in this drawing: they come lower, even when the question is what
 * can be typed for one, and not at all without a question.
 */
export function findTools(search: WordSearch<ViewerCommand>, question: string, elsewhere: (command: ViewerCommand) => boolean, limit: number): ViewerCommand[] {
  const found = search.search(question);
  if (question.trim() === '') return found.filter(({ item }) => !elsewhere(item)).slice(0, limit).map(({ item }) => item);
  const best = Math.max(1, ...found.map(({ score }) => score).filter(Number.isFinite));
  return found
    .map(({ item, score }) => ({ item, score: elsewhere(item) ? Math.min(score, best) * ELSEWHERE : score }))
    .sort((a, b) => (a.score === b.score ? 0 : b.score - a.score))
    .slice(0, limit)
    .map(({ item }) => item);
}

/**
 * Where each command's button stands, as "Tools › Edit", in the windows as the user has them. One that a flyout lists behind another
 * says whose: "Tools › Draw › Circle".
 */
export function toolPlaces(tree: ToolTree, t: Translate): ReadonlyMap<string, string> {
  const places = new Map<string, string>();
  const put = (command: string | undefined, place: string): void => {
    if (command !== undefined && !places.has(command)) places.set(command, place);
  };
  for (const window of tree) {
    const name = toolName(window.data, t);
    for (const group of window.children ?? []) {
      const groupName = toolName(group.data, t);
      const place = groupName === '' || groupName === name ? name : `${name} › ${groupName}`;
      for (const button of group.children ?? []) {
        put(button.data.command, place);
        const [first, ...others] = commandsIn(button);
        if (button.data.flyout !== true || first === undefined) continue;
        put(first, place);
        const of = NAMES.get(first);
        for (const command of others) put(command, of === undefined ? place : `${place} › ${t(of)}`);
      }
    }
  }
  return places;
}
