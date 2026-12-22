import { attributeOf, type PersistentObject, type TranslatedString } from '@mintplayer/ng-spark/models';
import { fillText } from './fill-text';

// What the windows that are Spark forms of types in the browser share (docs/mercator_field_scans_PRD.md D40).

/** A text in each of its languages, with `{0}`, `{1}`, … filled in: an option's label. */
export function fillTexts(texts: TranslatedString | undefined, ...values: readonly unknown[]): TranslatedString {
  return Object.fromEntries(Object.entries(texts ?? {}).map(([language, text]) => [language, fillText(text, ...values)]));
}

/** What each form suggested last, per field: a value that is still the suggestion is the user's to keep or not. */
const suggested = new WeakMap<object, Map<string, string>>();

/**
 * A field the files fill in, until the user gives it another value: the suggestion `now` takes the place of an empty value and of the
 * one suggested before; anything else is the user's. `form` is what the form is loaded from, its context.
 */
export function suggest(form: object, object: PersistentObject, field: string, now: string): void {
  const attribute = attributeOf(object, field);
  const before = suggested.get(form)?.get(field) ?? '';
  const value = typeof attribute.value === 'string' ? attribute.value : '';
  if (value.trim() === '' || value === before) attribute.value = now;
  suggested.set(form, new Map(suggested.get(form)).set(field, now));
}

/** Shows a field on the form, or hides it. */
export function show(object: PersistentObject, field: string, shown: boolean): void {
  attributeOf(object, field).showedOn = shown ? 'PersistentObject' : 'None';
}

/** The values of the form's fields, as its object holds them: what its refresh starts from. */
export function valuesOf(object: PersistentObject): Record<string, unknown> {
  return Object.fromEntries(object.attributes.map(({ name, value }) => [name, value ?? null]));
}

/** A save that wrote nothing and has nothing to say under a field: the window says why. The fields stay changed, to try again. */
export const notSaved = { validationErrors: [] };
