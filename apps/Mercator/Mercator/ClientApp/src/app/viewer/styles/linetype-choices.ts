import { BUILT_IN_LINETYPES } from '@mintplayer/mercator-render';
import type { PropertyChange, StyleChanges } from '@mintplayer/mercator-snap';
import type { LibraryEntry } from './style-library.service';

// The linetype list of the properties panel (styles PRD D21, #811 D7): the drawing's own linetypes, then the
// built-in ones, then the line styles of the style drawings. A choice the drawing lacks is added in the command that
// uses it (`StyleUses`), so the list is only names: the own ones as they are, a built-in one by its record name, a
// library one by its `group$name` key, or by its id where that name is taken (library update PRD D10).

/** A library's line style or pattern in a list: what choosing it sets, and the text it shows. */
export interface LibraryOption {
  readonly value: string;
  readonly label: string;
}

/**
 * The options of these items beside the `own` names the drawing has. A library uploaded again has the names of the old one: its
 * items are offered too, with the folder they are in, since the names alone don't tell them apart.
 */
export function libraryOptions(entries: readonly Pick<LibraryEntry, 'id' | 'key' | 'drawing'>[], own: readonly string[]): LibraryOption[] {
  const taken = new Set(own.map((name) => name.toUpperCase()));
  return entries.map(({ id, key, drawing }) => {
    const shown = shownKey(key);
    const name = key.toUpperCase();
    if (!taken.has(name)) {
      taken.add(name);
      return { value: key, label: shown };
    }
    return { value: id, label: drawing.folder === null ? shown : `${shown} (${drawing.folder})` };
  });
}

/** The options where only the name is kept, as in a code library: of items with the same name the first one counts (D9 there). */
export const namedOptions = (entries: readonly Pick<LibraryEntry, 'key'>[]): LibraryOption[] => [...new Set(entries.map(({ key }) => key))].map((key) => ({ value: key, label: shownKey(key) }));

/** A `group$name` key as the lists show it. */
export const shownKey = (key: string): string => key.replace('$', ' › ');

/** The list: the names, in order, and each one's shown text where it is not the name itself. */
export interface LinetypeChoices {
  readonly names: readonly string[];
  readonly labels: ReadonlyMap<string, string>;
  /** The names that are built in, and those that come from the library: what a change needs added when the drawing lacks it. */
  readonly builtIn: ReadonlySet<string>;
  readonly library: ReadonlySet<string>;
}

/**
 * `own` are the drawing's linetypes (ByLayer and ByBlock included: the callers filter them as modes), `library` the
 * library's line styles it doesn't have, `translate` maps a translation key to the user's language.
 */
export function linetypeChoices(own: readonly string[], library: readonly LibraryOption[], translate: (key: string) => string): LinetypeChoices {
  const taken = new Set(own.map((name) => name.toUpperCase()));
  const names = [...own];
  const labels = new Map<string, string>();
  const builtIn = new Set<string>();
  for (const linetype of BUILT_IN_LINETYPES) {
    if (taken.has(linetype.name.toUpperCase())) continue;
    taken.add(linetype.name.toUpperCase());
    names.push(linetype.name);
    builtIn.add(linetype.name);
    labels.set(linetype.name, `${translate(linetype.labelKey)} (${linetype.name})`);
  }
  const fromLibrary = new Set<string>();
  for (const { value, label } of library) {
    names.push(value);
    fromLibrary.add(value);
    labels.set(value, label);
  }
  return { names, labels, builtIn, library: fromLibrary };
}

/** The linetype names a change sets, whatever its form (the panel's one row, a tab's or paste style's by kind, MATCHPROP's list). */
export function linetypesOf(change: { readonly kind: string }): string[] {
  return valuesOf(change, 'linetype');
}

/** The text values a properties or style change sets for `key`, in every list it holds (each kind's and the Border's). */
export function valuesOf(change: { readonly kind: string }, key: string): string[] {
  const own = change as { kind: string; changes?: readonly PropertyChange[] | StyleChanges };
  const lists: (readonly PropertyChange[])[] = [];
  if (own.kind === 'properties' && Array.isArray(own.changes)) lists.push(own.changes as readonly PropertyChange[]);
  if (own.kind === 'style' && own.changes !== undefined && !Array.isArray(own.changes)) {
    for (const list of Object.values(own.changes as StyleChanges)) if (list !== undefined) lists.push(list);
  }
  return lists.flatMap((list) => list.filter((c) => c.key === key && typeof c.value === 'string').map((c) => c.value as string));
}

/** The built-in names and library items a change needs the drawing to gain: those of its linetypes the choices hold and the drawing lacks. */
export function neededLinetypes(change: { readonly kind: string }, choices: LinetypeChoices): { builtIn: string[]; library: string[] } {
  const names = [...new Set(linetypesOf(change))];
  return { builtIn: names.filter((n) => choices.builtIn.has(n)), library: names.filter((n) => choices.library.has(n)) };
}
