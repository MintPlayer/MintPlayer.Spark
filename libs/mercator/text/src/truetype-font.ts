import { parse } from 'opentype.js';
import type { Font as OpenTypeFont } from 'opentype.js';
import { SINGLE_SPACING } from './metrics';
import type { Font, GlyphCommand, GlyphShape } from './types';

export interface TrueTypeFontOptions {
  id: string;
  name: string;
  /**
   * The height of a capital of the font that was asked for, in this file's units. A stand-in is scaled by it, so that its
   * advances equal the original's (annotation PRD F5). Unset: the file's own capital.
   */
  capHeightUnits?: number;
  /** The stand-in's widths are not the asked font's: kept for the report only. */
  oblique?: number;
}

/** The parsed file, for the one who also needs its tables (the PDF writer, the tests). */
export interface TrueTypeFont extends Font {
  readonly source: OpenTypeFont;
}

/** The height of a capital in a file's own units: OS/2 sCapHeight, or the top of an H. */
export function ownCapHeight(font: OpenTypeFont): number {
  const os2 = font.tables['os2'] as { sCapHeight?: number } | undefined;
  if (os2?.sCapHeight !== undefined && os2.sCapHeight > 0) return os2.sCapHeight;
  const top = font.charToGlyph('H').getBoundingBox().y2;
  return top > 0 ? top : font.unitsPerEm * 0.7;
}

/** A TrueType or OpenType (CFF) file as a {@link Font}, with outlines. Throws when the bytes are no font. */
export function createTrueTypeFont(bytes: Uint8Array, options: TrueTypeFontOptions): TrueTypeFont {
  const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const source = parse(copy);
  const unit = options.capHeightUnits ?? ownCapHeight(source);
  const shapes = new Map<string, GlyphShape | null>();
  const glyphIndex = (char: string): number => source.charToGlyphIndex(char);
  const descent = Math.abs(source.descender) / unit;
  return {
    id: options.id,
    kind: 'outline',
    name: options.name,
    oblique: options.oblique ?? 0,
    lineSpacing: SINGLE_SPACING,
    descent,
    source,
    has: (char) => char === ' ' || glyphIndex(char) > 0,
    advance: (char) => (source.glyphs.get(glyphIndex(char)).advanceWidth ?? 0) / unit,
    shape: (char) => {
      if (char === ' ' || char === ' ') return null;
      const cached = shapes.get(char);
      if (cached !== undefined) return cached;
      const commands: GlyphCommand[] = [];
      for (const c of source.glyphs.get(glyphIndex(char)).path.commands) {
        switch (c.type) {
          case 'M':
          case 'L':
            commands.push([c.type, c.x / unit, c.y / unit]);
            break;
          case 'Q':
            commands.push(['Q', c.x1 / unit, c.y1 / unit, c.x / unit, c.y / unit]);
            break;
          case 'C':
            commands.push(['C', c.x1 / unit, c.y1 / unit, c.x2 / unit, c.y2 / unit, c.x / unit, c.y / unit]);
            break;
          case 'Z':
            commands.push(['Z']);
            break;
        }
      }
      const shape: GlyphShape | null = commands.length === 0 ? null : { kind: 'outline', commands };
      shapes.set(char, shape);
      return shape;
    },
    file: {
      bytes,
      unitsPerHeight: unit,
      glyphId: (char) => glyphIndex(char),
    },
  };
}
