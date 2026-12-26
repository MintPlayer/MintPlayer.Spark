import { Element, Font, VexFlow } from 'vexflow/core';

// The music font. vexflow/core carries none: the app serves assets/bravura.woff2 (SIL OFL 1.1, see assets/OFL.txt).

let chosen = false;

/** Tells VexFlow which fonts to draw with. */
export function useMusicFont(): void {
  if (chosen) return;
  chosen = true;
  VexFlow.setFonts('Bravura');
  VexFlow.setTextFonts('Georgia', 'serif');
}

let loading: Promise<void> | null = null;

/**
 * Loads the music font and waits for it. Await this before the first view is made: glyphs that are measured with another font
 * leave every note in the wrong place.
 */
export function loadMusicFont(url: string): Promise<void> {
  useMusicFont();
  loading ??= Font.load('Bravura', url).then(
    () => Element.clearTextMeasurementCache(),
    (error: unknown) => {
      // So that a failed download can be tried again.
      loading = null;
      throw error;
    },
  );
  return loading;
}
