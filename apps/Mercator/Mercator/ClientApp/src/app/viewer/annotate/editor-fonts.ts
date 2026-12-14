import type { TextStyleSpec } from '@mintplayer/mercator-snap';
import type { EditorFontChoice } from '../text-editor-fonts';

// The font list of the text editor (annotation PRD D3): the typefaces the app ships fonts for, the user's own fonts (none yet: the
// server's endpoints for them are being built), and the typefaces the drawing's text styles name, which stand in the shipped
// font that looks most like them.

/** The typefaces with a shipped font of the same widths: what `\f` writes for them. */
export const SHIPPED_TYPEFACES: readonly string[] = ['Arial', 'Times New Roman', 'Courier New', 'Calibri'];

const bare = (name: string): string => name.replace(/\.(ttf|otf|ttc)$/i, '').trim();

export function editorFontChoices(styles: readonly TextStyleSpec[], own: readonly string[] = []): EditorFontChoice[] {
  const known = new Set(SHIPPED_TYPEFACES.map((name) => name.toUpperCase()));
  const choices: EditorFontChoice[] = SHIPPED_TYPEFACES.map((name) => ({ name, group: 'shipped' }));
  for (const name of own) {
    if (known.has(name.toUpperCase())) continue;
    known.add(name.toUpperCase());
    choices.push({ name, group: 'own' });
  }
  for (const style of styles) {
    // A shape font (`txt.shx`) is no typeface a run could ask for.
    const name = style.typeface ?? (/\.shx$/i.test(style.font) || style.font === '' ? null : bare(style.font));
    if (name === null || known.has(name.toUpperCase())) continue;
    known.add(name.toUpperCase());
    choices.push({ name, group: 'drawing' });
  }
  return choices;
}
