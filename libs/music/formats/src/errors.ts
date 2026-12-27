import type { LimitName } from './limits';
import { LIMITS } from './limits';

/** Why a file cannot be read. The app has the words for it. */
export type FormatErrorCode =
  | 'unknownFormat'
  | 'invalid'
  | 'truncated'
  | 'empty'
  | 'unsupportedTimewise'
  | 'unsupportedSmpte'
  /** Version 1, 2 or 6 of Guitar Pro. */
  | 'unsupportedGuitarPro'
  | 'entityDeclaration'
  | 'limit'
  | 'timeout';

export class FormatError extends Error {
  constructor(
    readonly code: FormatErrorCode,
    /** Which limit, when the code is `limit`. */
    readonly limit?: LimitName,
  ) {
    super(limit === undefined ? code : `${code}: ${limit}`);
    this.name = 'FormatError';
  }
}

/** Throws when a count is over its limit. */
export function within(name: LimitName, count: number): void {
  if (count > LIMITS[name]) throw new FormatError('limit', name);
}
