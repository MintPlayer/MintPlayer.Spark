import type { FormatErrorCode } from './errors';
import { FormatError } from './errors';
import type { LimitName } from './limits';
import type { ReadOptions, ReadResult } from './read';
import { read } from './read';

// What the import worker is asked and what it answers. Messages are copies, so there is no function in them: ids are made in the worker.

export interface ImportRequest {
  readonly input: Uint8Array | string;
  readonly options?: Omit<ReadOptions, 'newId'>;
}

export type ImportResponse =
  | { readonly ok: true; readonly result: ReadResult }
  | { readonly ok: false; readonly error: { readonly code: FormatErrorCode; readonly limit?: LimitName } };

export function handle(request: ImportRequest): ImportResponse {
  try {
    return { ok: true, result: read(request.input, request.options) };
  } catch (error) {
    const known = error instanceof FormatError ? error : new FormatError('invalid');
    return { ok: false, error: { code: known.code, limit: known.limit } };
  }
}
