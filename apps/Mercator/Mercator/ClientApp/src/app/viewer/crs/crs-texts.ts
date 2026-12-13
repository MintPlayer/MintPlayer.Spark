import { crsKnown, crsName, PROJECTED_CRS } from '@mintplayer/mercator-core';
import type { SparkLanguageService } from '@mintplayer/ng-spark/services';

/** The systems Mercator knows, with the name and the code of each. */
export const KNOWN_SYSTEMS: readonly { readonly code: string; readonly name: string }[] = Object.keys(PROJECTED_CRS).map((code) => ({ code, name: `${crsName(code)} (${code})` }));

/** The system a drawing converts to: the other one Mercator knows; null when the drawing's own isn't known. */
export const otherSystem = (code: string): string | null => (crsKnown(code) ? (KNOWN_SYSTEMS.find((system) => system.code !== code)?.code ?? null) : null);

/** A text with its {0}, {1}, … filled in; numbers as the page's language writes them. */
export function fill(lang: SparkLanguageService, key: string, ...values: readonly (string | number)[]): string {
  const language = lang.language();
  return values.reduce<string>((text, value, i) => text.replace(`{${i}}`, () => (typeof value === 'number' ? value.toLocaleString(language) : value)), lang.t(key));
}
