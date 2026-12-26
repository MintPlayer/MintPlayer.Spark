// Placeholders in a part's texts and value (docs/mercator_pcb_followups_PRD.md D13, #887): `{MPN}` or `{MPN or DEVICE}`.
// A field without a value prints nothing; a list of names takes the first one with a value.

import { PcbParameter, type Insert, type PcbPart } from '@mintplayer/mercator-cad';

export interface FieldLike {
  readonly name: string;
  readonly value: string;
}

/** The names a placeholder lists, `{MPN or DEVICE}` as ['MPN', 'DEVICE']. */
export const placeholderNames = (inner: string): string[] => inner.split(/\s+or\s+|\|/).map((name) => name.trim()).filter((name) => name !== '');

/** Every `{names}` of `text` with the first listed name `lookup` gives a value for; nothing when none has one. */
export function fillPlaceholders(text: string, lookup: (name: string) => string): string {
  return text.replace(/\{([^{}]*)\}/g, (_, inner: string) => {
    for (const name of placeholderNames(inner)) {
      const value = lookup(name);
      if (value !== '') return value;
    }
    return '';
  });
}

/** A lookup over parameter lists, the first list that has the name (case ignored) with a value winning. */
export const parameterLookup =
  (...lists: readonly (readonly FieldLike[])[]) =>
  (name: string): string => {
    const wanted = name.toLowerCase();
    for (const list of lists) {
      const value = list.find((parameter) => parameter.name.toLowerCase() === wanted)?.value ?? '';
      if (value !== '') return value;
    }
    return '';
  };

/** The fields of a part as it goes out to a maker: its own, and its component's where it has no value of its own. */
export function partParameters(own: readonly FieldLike[], component: { readonly parameters: readonly FieldLike[] } | undefined): FieldLike[] {
  const lists = [own, component?.parameters ?? []] as const;
  const lookup = parameterLookup(...lists);
  const names = new Map<string, string>();
  for (const { name } of lists.flat()) if (!names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
  return [...names.values()].map((name) => ({ name, value: lookup(name) }));
}

/**
 * A part's value as the BOM's Comment, the sheet and the exports show it (D13): the Value parameter (the part's own, else the
 * component's) with its placeholders filled, else the MPN, else the component's name. DEVICE is the component's name.
 */
export function partValue(own: readonly FieldLike[], component: { readonly name: string; readonly parameters: readonly FieldLike[] } | undefined): string {
  const fields = parameterLookup(own, component?.parameters ?? []);
  const lookup = (name: string): string => fields(name) || (name.toLowerCase() === 'device' ? (component?.name ?? '') : '');
  const filled = fillPlaceholders(fields('Value'), lookup).trim();
  if (filled !== '') return filled;
  return fields('MPN') || (component?.name ?? '');
}

const isValue = (name: string): boolean => name.toLowerCase() === 'value';

/** A part's own value, the one it has instead of its component's; null when it has none. */
export const ownValue = (part: PcbPart): string | null => part.parameters.find(({ name }) => isValue(name))?.value ?? null;

/** Gives a part a value of its own, which the parts list and the fab files read (#944); an empty one leaves it its component's. */
export function setOwnValue(part: PcbPart, value: string): void {
  const own = value.trim();
  const at = part.parameters.findIndex(({ name }) => isValue(name));
  if (own === '') {
    if (at >= 0) part.parameters.splice(at, 1);
  } else if (at >= 0) part.parameters[at].value = own;
  else part.parameters.push(Object.assign(new PcbParameter(), { name: 'Value', value: own }));
}

/** Makes the VALUE text of a placed gate or footprint say `text`. */
export function showValue(insert: Insert, text: string): void {
  for (const attribute of insert.attributes) {
    if (attribute.tagName.toUpperCase() !== 'VALUE') continue;
    attribute.value = text;
    if (attribute.mText !== null) attribute.mText.value = text;
  }
}
