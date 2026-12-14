import { HttpErrorResponse } from '@angular/common/http';
import { fillText } from '../fill-text';

/** What the page needs of its language: the text of a key, or the fallback when there is none. */
export type Say = (key: string, fallback?: string) => string;

/** What Mercator's API (and Spark.Files, which answers `error`) says about a refusal: a code, the numbers it needs, an English fallback. */
export interface Refusal {
  code?: string;
  args?: readonly unknown[];
  message?: string;
  error?: string;
}

/** The translation key of a refusal code: `quota.drawings` is `app.refusalQuotaDrawings` (the server's `MercatorRefusal.TextKey`). */
export function refusalKey(code: string): string {
  return 'app.refusal' + code.split('.').map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join('');
}

/**
 * The refusal in the user's language (docs/mercator_leftovers_PRD.md D19). The server sends a code and the numbers; the text is
 * in the translations. A code without a text, or an answer without a code, gives the server's English or the error's own message.
 */
export function refusalText(refusal: Refusal | null | undefined, say: Say, fallback = ''): string {
  const english = refusal?.message ?? refusal?.error ?? fallback;
  if (!refusal?.code) return english;
  const key = refusalKey(refusal.code);
  const text = say(key, '');
  return text === '' || text === key ? english : fillText(text, ...(refusal.args ?? []));
}

/** The code of a failed request's answer, or undefined. */
export function refusalCode(error: unknown): string | undefined {
  return error instanceof HttpErrorResponse ? (error.error as Refusal | null)?.code : undefined;
}

/** A failed request, an error or anything thrown as the text the user reads, in their language. */
export function describeRefusal(error: unknown, say: Say): string {
  if (error instanceof HttpErrorResponse) return refusalText(error.error as Refusal | null, say, error.message);
  return error instanceof Error ? error.message : String(error);
}
