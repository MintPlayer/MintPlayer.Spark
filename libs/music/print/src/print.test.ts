import { readFileSync } from 'node:fs';
import { emptySong } from '@mintplayer/music-model';
import { openPdf, pageText } from '../../../mercator/pdf/src/testing/pdfjs';
import { useFakeMeasurement } from '../../notation/src/drawing.testing';
import { songOf } from '../../notation/src/testing';
import { colorOf, fontOf } from './canvas';
import { pagesOf } from './pages';
import { printSong, type PrintAbout, type PrintFonts } from './print';

const read = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(`../assets/${name}.ttf`, import.meta.url)));
const fonts: PrintFonts = {
  music: read('mintplayer-score'),
  regular: read('LiberationSerif-Regular'),
  bold: read('LiberationSerif-Bold'),
  italic: read('LiberationSerif-Italic'),
};

async function print(song: Parameters<typeof printSong>[0], about: PrintAbout) {
  const printed = await printSong(song, about, fonts);
  const doc = await openPdf(new Uint8Array(await printed.blob.arrayBuffer()));
  const pages = await Promise.all(Array.from({ length: doc.numPages }, (_, i) => pageText(doc, i + 1)));
  return { ...printed, doc, pages };
}

const melody = Array.from({ length: 120 }, () => 'C4:8 D4:8 (E4:8 F4:8) 3[G4:8 A4:8 B4:8] C5:q').join(' | ');
const duet = songOf({
  tracks: [
    { name: 'Flute', staves: [{ clef: 'treble', voices: [melody] }] },
    { name: 'Piano', staves: [{ clef: 'treble', voices: ['C4.E4.G4:w'] }, { clef: 'bass', voices: ['C3:w'] }] },
  ],
});

beforeAll(() => useFakeMeasurement());

describe('printSong', () => {
  it('writes the head on the first page, the names of the parts once and the number on every page', async () => {
    const { doc, pages, missing } = await print(duet, { title: 'Canon', composer: 'Johann Pachelbel', arranger: 'Somebody', rights: 'Public domain' });
    expect(pages.length).toBeGreaterThan(1);
    for (const text of ['Canon', 'Johann Pachelbel', 'Somebody', 'Public domain', 'Flute', 'Piano']) {
      expect(pages[0]).toContain(text);
      expect(pages.slice(1).flat()).not.toContain(text);
    }
    pages.forEach((text, i) => expect(text).toContain(`${i + 1} / ${pages.length}`));
    expect(missing).toBe(0);
    const { info } = (await doc.getMetadata()) as { info: { Title?: string; Author?: string } };
    expect([info.Title, info.Author]).toEqual(['Canon', 'Johann Pachelbel']);
  });

  it('leaves the name of the only part out', async () => {
    const { pages } = await print({ ...duet, tracks: { one: { ...Object.values(duet.tracks)[0], id: 'one' } } }, { title: 'Canon' });
    expect(pages.flat()).not.toContain('Flute');
  });

  it('prints a line with very many parts smaller, one to a page', async () => {
    const many = songOf({ tracks: Array.from({ length: 24 }, (_, i) => ({ name: `Part ${i + 1}`, staves: [{ clef: 'treble' as const, voices: ['C4:w'] }] })) });
    const { pages } = await print(many, { title: 'Tutti' });
    expect(pages).toHaveLength(1);
    expect(pages[0]).toEqual(expect.arrayContaining(['Part 1', 'Part 24']));
  });

  it('puts a question mark where a font has no character, and counts it', async () => {
    const { pages, missing } = await print(duet, { title: '春 Canon' });
    expect(pages[0]).toContain('? Canon');
    expect(missing).toBe(1);
  });

  it('cuts a title off that is wider than the page', async () => {
    const { pages } = await print(duet, { title: 'A very long title '.repeat(20) });
    expect(pages[0].some((text) => text.startsWith('A very long title') && text.endsWith('…'))).toBe(true);
  });

  it('prints a page of a song without tracks', async () => {
    expect((await print(emptySong(), { title: 'Nothing yet' })).pages).toEqual([expect.arrayContaining(['Nothing yet'])]);
  });
});

describe('pagesOf', () => {
  it('fills a page before it begins another, with less room on the first', () => {
    const pages = pagesOf([100, 100, 100, 100, 100], 250, 330, 10, 0);
    expect(pages.map((page) => page.map(({ line }) => line))).toEqual([[0, 1], [2, 3, 4]]);
    expect(pages[1].map(({ y }) => y)).toEqual([0, 110, 220]);
  });

  it('divides what is left between the lines of a full page, but not of the last', () => {
    const [full, last] = pagesOf([100, 100, 100, 100], 230, 230, 10, 50);
    expect(full.map(({ y }) => y)).toEqual([0, 130]);
    expect(last.map(({ y }) => y)).toEqual([0, 110]);
    expect(pagesOf([100, 100, 200], 299, 299, 10, 50)[0].map(({ y }) => y)).toEqual([0, 160]);
  });

  it('gives a line that is too high a page of its own', () => {
    expect(pagesOf([500, 100], 300, 300, 10, 0).map((page) => page.length)).toEqual([1, 1]);
  });
});

it('reads the colours and fonts that the engraver sets', () => {
  expect(colorOf('#112233')).toEqual([17, 34, 51]);
  expect(colorOf('#fff')).toBe(255);
  expect(colorOf('black')).toBe(0);
  expect(() => colorOf('rebeccapurple')).toThrow();
  expect(fontOf('italic 11px Georgia, serif')).toEqual({ size: 11, bold: false, italic: true });
  expect(fontOf('normal bold 30pt Bravura')).toEqual({ size: 40, bold: true, italic: false });
});
