// The shipped fonts for the tests, read from disk. Apart from `invented.ts`, which the app's specs import too: their build is for the browser,
// where the disk loader's `node:fs` does not resolve (found by CI on PR #852, 2026-12-15).

import { createFontSet, createTextEngine } from '@mintplayer/mercator-text';
import { diskLoader } from '../../../text/src/test-support';
import type { PlotOptions } from '../types';

/** Plot options with the shipped fonts. */
export async function plotOptionsWithFonts(extra: PlotOptions = {}): Promise<PlotOptions> {
  const fonts = createFontSet(diskLoader);
  return { fonts, draw: { text: createTextEngine(fonts) }, creationDate: new Date(Date.UTC(2026, 11, 14)), ...extra };
}
