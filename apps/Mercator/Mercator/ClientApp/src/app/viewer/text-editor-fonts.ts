// The fonts the MTEXT editor shows its text in (annotation PRD D3, M3). The page loads the shipped fonts (/fonts: Liberation and
// Carlito, which are metric twins of Arial, Times New Roman, Courier New and Calibri) as `FontFace`s when the editor first opens,
// and a typeface of the drawing is shown in the shipped one that looks most like it. The drawing itself is drawn by the text
// library; this is only what the editor's own contenteditable shows, so the text keeps about its width while one edits it.

/** Where a font in the editor's list comes from. */
export type EditorFontGroup = 'shipped' | 'own' | 'drawing';

/** One entry of the font list, passed to the editor as an input. */
export interface EditorFontChoice {
  /** The typeface name as `\f` writes it. */
  readonly name: string;
  readonly group: EditorFontGroup;
}

/** The family names of the shipped fonts as the page knows them. */
export type ShippedFamily = 'Liberation Sans' | 'Liberation Serif' | 'Liberation Mono' | 'Carlito';

interface FaceFile {
  readonly family: ShippedFamily;
  readonly folder: string;
  readonly prefix: string;
}

const FACES: readonly FaceFile[] = [
  { family: 'Liberation Sans', folder: 'liberation', prefix: 'LiberationSans' },
  { family: 'Liberation Serif', folder: 'liberation', prefix: 'LiberationSerif' },
  { family: 'Liberation Mono', folder: 'liberation', prefix: 'LiberationMono' },
  { family: 'Carlito', folder: 'carlito', prefix: 'Carlito' },
];

const STYLES: readonly { readonly suffix: string; readonly weight: string; readonly style: string }[] = [
  { suffix: 'Regular', weight: '400', style: 'normal' },
  { suffix: 'Bold', weight: '700', style: 'normal' },
  { suffix: 'Italic', weight: '400', style: 'italic' },
  { suffix: 'BoldItalic', weight: '700', style: 'italic' },
];

/** The URL of every shipped file, below `base` (a path relative to the document's base, `fonts` by default). */
export function shippedFontFiles(base = 'fonts', baseUri = typeof document === 'undefined' ? 'http://localhost/' : document.baseURI): { family: ShippedFamily; url: string; weight: string; style: string }[] {
  const files: { family: ShippedFamily; url: string; weight: string; style: string }[] = [];
  for (const face of FACES) {
    for (const style of STYLES) {
      files.push({ family: face.family, url: new URL(`${base}/${face.folder}/${face.prefix}-${style.suffix}.ttf`, baseUri).href, weight: style.weight, style: style.style });
    }
  }
  return files;
}

let loading: Promise<void> | null = null;

/**
 * Loads the shipped fonts as `FontFace`s into the page, once. The promise never rejects: a font that does not load leaves the
 * editor in the browser's own sans-serif, which is only a look. Later calls give the same promise.
 */
export function loadShippedFonts(base = 'fonts'): Promise<void> {
  if (loading !== null) return loading;
  if (typeof FontFace === 'undefined' || typeof document === 'undefined' || document.fonts === undefined) return (loading = Promise.resolve());
  loading = Promise.all(
    shippedFontFiles(base).map(async (file) => {
      try {
        const face = new FontFace(file.family, `url(${JSON.stringify(file.url)})`, { weight: file.weight, style: file.style, display: 'swap' });
        await face.load();
        document.fonts.add(face);
      } catch {
        // Missing or blocked: the fallback of the family list is shown.
      }
    }),
  ).then(() => undefined);
  return loading;
}

/** Forgets that the fonts were loaded; for the specs. */
export function resetShippedFontsForTests(): void {
  loading = null;
}

/** The shipped family that looks most like a typeface name; null for none (the style's own font is shown). */
export function shippedFamilyFor(name: string | undefined): ShippedFamily | null {
  if (name === undefined || name === '') return null;
  const lower = name.toLowerCase().replace(/\.(ttf|otf|ttc|shx)$/, '');
  if (/calibri|carlito|candara|segoe|tahoma|verdana|trebuchet/.test(lower)) return 'Carlito';
  if (/courier|consolas|mono|lucida console|cour$/.test(lower)) return 'Liberation Mono';
  if (/times|serif|georgia|garamond|palatino|cambria|book antiqua|romans|romand|simplex/.test(lower) && !/sans/.test(lower)) return 'Liberation Serif';
  return 'Liberation Sans';
}

/** The CSS `font-family` for a typeface name: the shipped twin, then the browser's generic of the same kind. */
export function cssFontFamily(name: string | undefined): string {
  const family = shippedFamilyFor(name);
  if (family === null) return '';
  const generic = family === 'Liberation Serif' ? 'serif' : family === 'Liberation Mono' ? 'monospace' : 'sans-serif';
  return `"${family}", ${generic}`;
}
