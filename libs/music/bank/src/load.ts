import type { InstrumentData, SynthData } from '@mintplayer/music-engine';
import { findInstrument, fileUrl } from './instruments';
import type { BankFile, Variant } from './manifest';

// An instrument's data for the engine: the file fetched, kept in the browser's cache and checked against the manifest's hash.

export interface BankLoaderOptions {
  /** Where the bank is served. */
  readonly base?: string;
  readonly variant: Variant;
  /** For tests. */
  readonly fetch?: (url: string) => Promise<Response>;
  /** `caches`, where there is one; `null` for none. */
  readonly cacheStorage?: CacheStorage | null;
}

const CACHE = 'mintbeats-bank';

export async function sha256Hex(data: ArrayBuffer): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The `loadInstrument` of the engine. It rejects for an id that the bank does not have and for a file that is not the one in the manifest. */
export function bankLoader(options: BankLoaderOptions): (id: string) => Promise<InstrumentData> {
  const base = options.base ?? '/bank';
  const get = options.fetch ?? ((url: string) => fetch(url));
  const storage = options.cacheStorage === undefined ? (typeof caches === 'undefined' ? null : caches) : options.cacheStorage;

  return async (id) => {
    const instrument = findInstrument(id);
    if (instrument === undefined) throw new Error(`The bank has no instrument "${id}".`);
    if (instrument.patch !== undefined) return { kind: 'synth', patch: instrument.patch as SynthData['patch'] };
    const file = instrument.variants?.[options.variant];
    if (file === undefined) throw new Error(`The bank has no file for "${id}".`);
    const bank = await checked(fileUrl(base, file), file, storage, get);
    return { kind: 'soundfont', bank, program: instrument.program, ...(instrument.drums && { drums: true }) };
  };
}

async function checked(url: string, file: BankFile, storage: CacheStorage | null, get: (url: string) => Promise<Response>): Promise<ArrayBuffer> {
  // Private windows of some browsers refuse the cache: then the file is simply fetched.
  const cache = await storage?.open(CACHE).catch(() => undefined);
  const kept = await cache?.match(url);
  if (kept !== undefined) {
    const data = await kept.arrayBuffer();
    if ((await sha256Hex(data)) === file.sha256) return data;
    await cache?.delete(url);
  }
  const response = await get(url);
  if (!response.ok) throw new Error(`${response.status} for ${url}`);
  const data = await response.arrayBuffer();
  if ((await sha256Hex(data)) !== file.sha256) throw new Error(`${url} is not the file the bank names.`);
  // A full disk is no reason to stay silent.
  await cache?.put(url, new Response(data.slice(0), { headers: { 'content-type': 'audio/x-soundfont' } })).catch(() => undefined);
  return data;
}
