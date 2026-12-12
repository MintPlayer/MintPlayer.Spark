import { BUILT_IN_LINETYPES } from '@mintplayer/mercator-render';
import type { PropertyChange, StyleChanges } from '@mintplayer/mercator-snap';

// The linetype list of the properties panel (styles PRD D21, #811 D7): the drawing's own linetypes, then the
// built-in ones, then the line styles of the style drawings. A choice the drawing lacks is added in the command that
// uses it (`StyleUses`), so the list is only names: the own ones as they are, a built-in one by its record name, a
// library one by its `group$name` key.

/** The list: the names, in order, and each one's shown text where it is not the name itself. */
export interface LinetypeChoices {
  readonly names: readonly string[];
  readonly labels: ReadonlyMap<string, string>;
  /** The names that are built in, and those that come from the library: what a change needs added when the drawing lacks it. */
  readonly builtIn: ReadonlySet<string>;
  readonly library: ReadonlySet<string>;
}

/**
 * `own` are the drawing's linetypes (ByLayer and ByBlock included: the callers filter them as modes), `library` the keys
 * of the library's line styles, `translate` maps a translation key to the user's language.
 */
export function linetypeChoices(own: readonly string[], library: readonly string[], translate: (key: string) => string): LinetypeChoices {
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
  for (const key of library) {
    if (taken.has(key.toUpperCase())) continue;
    taken.add(key.toUpperCase());
    names.push(key);
    fromLibrary.add(key);
    labels.set(key, key.replace('$', ' › '));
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

/** The built-in names and library keys a change needs the drawing to gain: those of its linetypes the choices hold and the drawing lacks. */
export function neededLinetypes(change: { readonly kind: string }, choices: LinetypeChoices): { builtIn: string[]; library: string[] } {
  const names = [...new Set(linetypesOf(change))];
  return { builtIn: names.filter((n) => choices.builtIn.has(n)), library: names.filter((n) => choices.library.has(n)) };
}
