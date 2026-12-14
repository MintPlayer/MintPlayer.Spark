import { buildEditorMText, parseEditorMText, type EditorParagraph } from '@mintplayer/mercator-text';
import { plainParagraphs, plainText, readEditor } from './text-editor-model';

// What the MTEXT editor takes from the clipboard (annotation PRD D3, M3). A page or Word gives HTML, of which only what MTEXT can
// hold is kept: the text, paragraphs, bold, italic, underline and strikethrough. Never a script, a style, a picture, a link, a
// colour or a font of the page. The HTML is parsed by `DOMParser` into an inert document (no script runs and no picture loads there),
// read as text and formats, and what the editor then shows is built from nodes: the pasted markup itself never enters the page.

/** A copy made inside the editor carries its MTEXT codes too, so that a stacked fraction or a column break survives a paste. */
export const MTEXT_MIME = 'application/x-mercator-mtext';

/** The part of a DataTransfer that is read. */
export interface PasteSource {
  getData(type: string): string;
}

const hasText = (paragraphs: readonly EditorParagraph[]): boolean => paragraphs.some((p) => p.pieces.length > 0) || paragraphs.length > 1;

/** The paragraphs that a paste holds, in the order of what is the richest: the editor's own codes, then HTML, then plain text. */
export function pastedParagraphs(source: PasteSource, parser: DOMParser = new DOMParser()): EditorParagraph[] {
  const own = source.getData(MTEXT_MIME);
  if (own !== '') return parseEditorMText(own);
  const html = source.getData('text/html');
  if (html !== '') {
    const read = readEditor(parser.parseFromString(html, 'text/html').body, false);
    if (hasText(read)) return read;
  }
  return plainParagraphs(source.getData('text/plain'));
}

/** What a copy or cut puts on the clipboard. */
export function copiedData(paragraphs: readonly EditorParagraph[], font: string): { codes: string; plain: string } {
  return { codes: buildEditorMText(paragraphs, font), plain: plainText(paragraphs) };
}
