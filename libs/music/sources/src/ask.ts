/** Why a source gave nothing. */
export type SourceErrorCode = 'offline' | 'refused' | 'notFound' | 'tooLarge' | 'unreadable';

export class SourceError extends Error {
  constructor(readonly code: SourceErrorCode, detail = '') {
    super(`The source: ${code}${detail === '' ? '' : `, ${detail}`}`);
  }
}

const WAIT = 20_000;

/**
 * Asks a source for a file. The browser does it: no cookies go along, and not the address of the page either. `fetcher` is for the tests.
 */
export async function ask(url: string, most: number, fetcher: typeof fetch = fetch): Promise<Uint8Array<ArrayBuffer>> {
  let response: Response;
  let bytes: ArrayBuffer;
  try {
    response = await fetcher(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(WAIT) });
    if (response.ok && Number(response.headers.get('content-length') ?? 0) > most) throw new SourceError('tooLarge');
    bytes = response.ok ? await response.arrayBuffer() : new ArrayBuffer(0);
  } catch (error) {
    throw error instanceof SourceError ? error : new SourceError('offline', String(error));
  }
  // 410: the source took it away.
  if (response.status === 404 || response.status === 410) throw new SourceError('notFound');
  if (!response.ok) throw new SourceError('refused', String(response.status));
  if (bytes.byteLength > most) throw new SourceError('tooLarge');
  return new Uint8Array(bytes);
}
