// Shared by the tests: the shipped fonts, read from disk.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createFontSet } from './font-set';
import { createTextEngine } from './text-engine';
import type { FontSet, TextEngine, TextStyleInfo } from './types';

const FONTS = fileURLToPath(new URL('../../../../apps/Mercator/Mercator/ClientApp/public/fonts/', import.meta.url));

/** A loader that reads the files that the app serves from `public/fonts`. */
export const diskLoader = async (id: string): Promise<Uint8Array> => new Uint8Array(readFileSync(FONTS + id));

export const readFont = (id: string): Uint8Array => new Uint8Array(readFileSync(FONTS + id));

export async function loadedFonts(names: string[]): Promise<{ fonts: FontSet; engine: TextEngine }> {
  const fonts = createFontSet(diskLoader);
  await fonts.ready(names.map((name) => ({ name })));
  return { fonts, engine: createTextEngine(fonts) };
}

export const style = (name: string, extra: Partial<TextStyleInfo> = {}): TextStyleInfo => ({
  font: { name },
  width: 1,
  oblique: 0,
  backward: false,
  upsideDown: false,
  ...extra,
});
