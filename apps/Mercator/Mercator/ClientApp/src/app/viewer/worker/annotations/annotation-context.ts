import type { AnnotContext, TextStyleSpec } from '@mintplayer/mercator-annotate';
import type { TextEngine } from '@mintplayer/mercator-text';

/** A STYLE record as the worker reads it: what `textStyleInfo` of the drawer needs (annotation PRD D2). */
export interface StyleRecord {
  readonly name: string;
  readonly filename: string;
  readonly bigFontFilename?: string;
  readonly width: number;
  readonly obliqueAngle: number;
  readonly height: number;
}

/**
 * The context the annotation builder asks (D4: the library has no store). The text is measured by the worker's own `TextEngine`
 * (`workerFonts().engine`), the same one that draws the drawing, so a dimension's text is as wide here as on screen. Styles are found
 * by name, ignoring case; a block is known when the drawing has it, otherwise the builder's result carries its definition.
 */
export function annotationContext(engine: TextEngine, styles: readonly StyleRecord[], blocks: ReadonlySet<string>, defaultTextStyle = 'Standard'): AnnotContext {
  const byName = new Map<string, TextStyleSpec>();
  for (const style of styles) {
    byName.set(style.name.toLowerCase(), {
      name: style.name,
      height: style.height,
      info: {
        font: style.bigFontFilename ? { name: style.filename, bigFont: style.bigFontFilename } : { name: style.filename },
        width: style.width || 1,
        oblique: style.obliqueAngle,
        backward: false,
        upsideDown: false,
      },
    });
  }
  const upper = new Set([...blocks].map((b) => b.toUpperCase()));
  return {
    text: engine,
    textStyle: (name) => byName.get(name.toLowerCase()),
    hasBlock: (name) => upper.has(name.toUpperCase()),
    defaultTextStyle,
  };
}
