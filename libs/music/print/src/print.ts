import type { PdfFont, PdfPage } from '@mintplayer/mercator-pdf';
import { partsToBlob, PdfWriter } from '@mintplayer/mercator-pdf';
import type { Song } from '@mintplayer/music-model';
import { buildScore, heightOf, ScoreLayout, SPACE, vexFlowEngraver, type SystemLayout } from '@mintplayer/music-notation';
import { PageCanvas, piecesOf, type Faces } from './canvas';
import { pagesOf } from './pages';

export interface PrintFonts {
  /** assets/mintplayer-score.ttf, and three of the Liberation Serif faces beside it. */
  readonly music: Uint8Array;
  readonly regular: Uint8Array;
  readonly bold: Uint8Array;
  readonly italic: Uint8Array;
}

export interface PrintAbout {
  readonly title: string;
  readonly composer?: string;
  readonly arranger?: string;
  /** Under the music of the first page: where the notes come from and their licence. */
  readonly rights?: string;
}

export interface Printed {
  readonly blob: Blob;
  readonly pages: number;
  /** Characters in the texts that the fonts don't have; a question mark stands in their place. */
  readonly missing: number;
}

/** A4, in points. */
const PAGE = { width: 595.28, height: 841.89 };
const MARGIN = 42;
/** Points for one unit of the drawing: the staves of a part or a piano are 7 mm high, and those of a score for more players 6 mm, as in most printed music. */
const SCALE = 0.5;
const SCORE_SCALE = 0.425;
/** Between two lines of music, in the drawing's unit. */
const GAP = 1.5 * SPACE;
const STRETCH = 5 * SPACE;
/** The most that the names of the parts may take of a line, in points. */
const NAMES = 84;
const NAME_SIZE = 9;
/** The bottom of each page: the number of the page and the rights. */
const FOOT = 24;
const INK = { ink: '#000000', staffLine: '#000000' };

/** The music of a song on A4 pages: vectors and fonts, so it is sharp at every size. The font of `loadMusicFont` has to be there already. */
export async function printSong(song: Song, about: PrintAbout, fonts: PrintFonts): Promise<Printed> {
  const title = about.title.trim();
  const writer = new PdfWriter({ title: title || undefined, author: about.composer?.trim() || undefined, creator: 'Mintbeats', producer: 'MintPlayer', precision: 3 });
  const faces: Faces = {
    music: writer.embedFont(fonts.music),
    regular: writer.embedFont(fonts.regular),
    bold: writer.embedFont(fonts.bold),
    italic: writer.embedFont(fonts.italic),
  };
  let missing = 0;

  const known = (text: string, font: PdfFont): string => {
    const { pieces, missing: lost } = piecesOf(text, font, faces);
    missing += lost;
    return pieces.map((piece) => piece.text).join('');
  };
  /** Text that is cut off with an ellipsis where it would be too wide. */
  const fitted = (text: string, font: PdfFont, size: number, width: number): string => {
    const all = [...known(text.replace(/\s+/g, ' ').trim(), font)];
    if (font.textWidth(all.join(''), size) <= width) return all.join('');
    while (all.length > 0 && font.textWidth(`${all.join('').trimEnd()}…`, size) > width) all.pop();
    return `${all.join('').trimEnd()}…`;
  };
  /** Writes a line of text; `align` 0 starts it at x, 0.5 has its middle there and 1 its end. */
  const write = (page: PdfPage, font: PdfFont, size: number, text: string, x: number, y: number, align: number): void =>
    page.text(font, size, text, { matrix: [1, 0, 0, 1, x - align * font.textWidth(text, size), y] });

  // The first page has a head above the music.
  const width = PAGE.width - 2 * MARGIN;
  const people = [about.composer, about.arranger].map((name) => name?.trim() ?? '').filter((name) => name !== '');
  const head = (title === '' ? 0 : 34) + people.length * 13 + (title === '' && people.length === 0 ? 0 : 8);
  const other = PAGE.height - 2 * MARGIN - FOOT;

  const parts = Object.values(song.tracks).map((track) => track.name);
  // One part needs no name.
  const names = parts.length > 1;
  const { layout, scale } = layOut(song, (at) => (names ? nameRoom(parts, faces.regular, at) : 0), width, other - head);
  const pages = pagesOf(layout.systems.map((system) => system.height), (other - head) / scale, other / scale, GAP, STRETCH);

  for (const [index, lines] of (pages.length === 0 ? [[]] : pages).entries()) {
    const page = writer.beginPage(PAGE);
    page.setFillColor(0);
    let top = PAGE.height - MARGIN;
    if (index === 0) {
      let y = top;
      if (title !== '') write(page, faces.bold, 20, fitted(title, faces.bold, 20, width), PAGE.width / 2, (y -= 20), 0.5);
      if (title !== '') y -= 14;
      for (const name of people) write(page, faces.regular, 10, fitted(name, faces.regular, 10, width), PAGE.width - MARGIN, (y -= 11) + 1, 1);
      const rights = about.rights?.trim() ?? '';
      if (rights !== '') write(page, faces.regular, 7.5, fitted(rights, faces.regular, 7.5, width), PAGE.width / 2, MARGIN + 11, 0.5);
      top -= head;
    }
    if (pages.length > 1) write(page, faces.regular, 9, `${index + 1} / ${pages.length}`, PAGE.width / 2, MARGIN, 0.5);

    for (const { line, y } of lines) {
      const system = layout.systems[line];
      const canvas = new PageCanvas(page, faces, MARGIN, top - y * scale, scale);
      vexFlowEngraver.engrave(layout.score, system, canvas as unknown as CanvasRenderingContext2D, INK);
      missing += canvas.missing;
      if (names && line === 0) {
        for (const part of partsOf(layout, system)) {
          const size = NAME_SIZE * Math.min(1, scale / SCORE_SCALE);
          // The brace of a piano takes its place before the staves.
          const end = MARGIN + (system.x - 2.2 * SPACE) * scale;
          write(page, faces.regular, size, fitted(part.name, faces.regular, size, end - MARGIN), end, top - (y + part.middle) * scale - size * 0.3, 1);
        }
      }
      // So that a long song doesn't hold up the page.
      await page.tick();
    }
    await page.end();
  }
  return { blob: partsToBlob(await writer.finish()), pages: Math.max(1, pages.length), missing };
}

/** The room for the names of the parts before the first line, in the drawing's unit. */
function nameRoom(names: readonly string[], font: PdfFont, scale: number): number {
  const size = NAME_SIZE * Math.min(1, scale / SCORE_SCALE);
  return Math.min(NAMES, Math.max(...names.map((name) => font.textWidth(name, size))) + 1) / scale;
}

/** The names of the parts, and the middle of the staves of each. */
function partsOf(layout: ScoreLayout, system: SystemLayout): readonly { readonly name: string; readonly middle: number }[] {
  return layout.score.staves.flatMap((staff, k) =>
    staff.place !== 0 || staff.name.trim() === '' ? [] : [{ name: staff.name, middle: (system.staffTops[k] + system.staffTops[k + staff.staves - 1] + heightOf(layout.score.staves[k + staff.staves - 1])) / 2 }],
  );
}

/** Lays the song out, smaller when a line of music with all its parts is higher than a page. */
function layOut(song: Song, indentAt: (scale: number) => number, width: number, room: number): { readonly layout: ScoreLayout; readonly scale: number } {
  let scale = buildScore(song).staves.length > 2 ? SCORE_SCALE : SCALE;
  for (let tries = 0; ; tries++) {
    const layout = new ScoreLayout(vexFlowEngraver, () => {
      throw new Error('A printed line is not asked about.');
    });
    layout.update(song, { width: width / scale, fill: 1, indent: indentAt(scale) });
    const highest = Math.max(0, ...layout.systems.map((system) => system.height));
    if (highest * scale <= room || tries === 5) return { layout, scale };
    // A little more than needed: with more bars on a line, it can become higher.
    scale = (room / highest) * 0.98;
  }
}
