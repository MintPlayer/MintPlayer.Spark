import type { ReplacedFont } from '@mintplayer/mercator-text';

// The message about replaced fonts (annotation PRD D2): once per drawing, with a place to read it again. The drawing keeps the
// names it had; this only says what is drawn with instead, and whether the letters keep their widths.

/** The message's lines for the replaced fonts: `key` is the translation key, `values` fill `{0}`, `{1}`. */
export interface ReplacedLine {
  readonly key: 'app.fontsReplacedSame' | 'app.fontsReplacedOther';
  readonly values: readonly string[];
}

/** The font names without a folder or an extension, as a surveyor knows them. */
export const fontLabel = (name: string): string => (name.replace(/\\/g, '/').split('/').pop() ?? name).replace(/\.(ttf|otf|shx)$/i, '');

export function replacedLines(replaced: readonly ReplacedFont[]): ReplacedLine[] {
  return replaced.map((font) => ({ key: font.sameWidths ? 'app.fontsReplacedSame' : 'app.fontsReplacedOther', values: [fontLabel(font.asked), fontLabel(font.used)] }));
}

/**
 * What the page keeps: the list as the worker last said it, and whether the first notice was given. `heard` returns true when the
 * list is the first one that has something in it, which is when the message goes to the command line.
 */
export class ReplacedFontsNotice {
  private list: readonly ReplacedFont[] = [];
  private told = false;

  /** A new drawing: the notice is due again. */
  reset(): void {
    this.list = [];
    this.told = false;
  }

  heard(replaced: readonly ReplacedFont[]): boolean {
    this.list = replaced;
    if (this.told || replaced.length === 0) return false;
    this.told = true;
    return true;
  }

  get lines(): ReplacedLine[] {
    return replacedLines(this.list);
  }

  get count(): number {
    return this.list.length;
  }
}
