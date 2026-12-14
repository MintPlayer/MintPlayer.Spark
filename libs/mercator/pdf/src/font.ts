// TrueType fonts for the PDF (annotation PRD F5, D14). We get the file's bytes and subset it ourselves: only the glyphs that were used
// stay, with their own glyph ids (so the PDF's CIDToGIDMap is Identity), as a Type0 font with Identity-H, widths and a ToUnicode map,
// so the text can be selected and searched. This library must stand alone, so the subsetter lives here and not in another library.

import { fnv64, hex4, pdfName } from './format';

/** The font cannot be used: it is damaged, or it is not a TrueType font. */
export class PdfFontError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'PdfFontError';
  }
}

/** The font's licence forbids embedding it (OS/2 fsType). */
export class PdfFontLicenceError extends PdfFontError {
  public constructor(message: string) {
    super(message);
    this.name = 'PdfFontLicenceError';
  }
}

/** What the writer offers the fonts to write their objects. */
export interface ObjectWriter {
  alloc(): number;
  /** Writes an object whose body is a dictionary or other plain syntax. */
  object(num: number, body: string): void;
  /** Writes a stream; `compress` deflates the data and adds the filter. */
  stream(num: number, dictionary: string, data: Uint8Array, compress: boolean): Promise<void>;
}

/** One glyph of a text run: its id in the font, the text it stands for (for search and copy), and an extra advance in 1/1000 em. */
export interface GlyphRun {
  readonly gid: number;
  readonly text: string;
  /** Extra space after this glyph in thousandths of the text size (positive moves the next glyph to the right). */
  readonly adjust?: number;
}

/** A font that the page resources refer to. */
export abstract class FontResource {
  public constructor(public readonly num: number) {}

  /** The name in a page's `/Font` resources. */
  public get resourceName(): string {
    return 'F' + this.num;
  }

  /** Writes the objects. Called once, when the file is finished, because the subset depends on every use. */
  public abstract write(writer: ObjectWriter): Promise<void>;
}

// ------------------------------------------------------------------ reading a TrueType file

interface Table {
  readonly offset: number;
  readonly length: number;
}

const SFNT_TRUETYPE = 0x00010000;
const SFNT_TRUE = 0x74727565;
const SFNT_OTTO = 0x4f54544f;
const SFNT_TTCF = 0x74746366;
const SFNT_WOFF = 0x774f4646;
const SFNT_WOFF2 = 0x774f4632;

/** A parsed TrueType file (glyf outlines). Reads only what the subset and the PDF font need. */
export class TrueTypeFont {
  private readonly view: DataView;
  private readonly tables = new Map<string, Table>();
  public readonly unitsPerEm: number;
  public readonly numGlyphs: number;
  public readonly longLoca: boolean;
  public readonly numHMetrics: number;
  public readonly bbox: readonly [number, number, number, number];
  public readonly ascent: number;
  public readonly descent: number;
  public readonly capHeight: number;
  public readonly italicAngle: number;
  public readonly fsType: number;
  public readonly postScriptName: string;
  private cmapLookup: ((codePoint: number) => number) | null | undefined;

  public constructor(public readonly bytes: Uint8Array) {
    if (bytes.length < 12) {
      throw new PdfFontError('The font file is too short to be a TrueType font.');
    }
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const version = this.view.getUint32(0);
    if (version === SFNT_OTTO) {
      throw new PdfFontError('The font has CFF outlines (OpenType .otf); only TrueType outlines (glyf) can be embedded.');
    }
    if (version === SFNT_TTCF) {
      throw new PdfFontError('The font file is a collection (.ttc); give the bytes of one font.');
    }
    if (version === SFNT_WOFF || version === SFNT_WOFF2) {
      throw new PdfFontError('The font file is a WOFF file; give the bytes of the TrueType file.');
    }
    if (version !== SFNT_TRUETYPE && version !== SFNT_TRUE) {
      throw new PdfFontError('The file is not a TrueType font (unknown sfnt version).');
    }
    const count = this.view.getUint16(4);
    for (let i = 0; i < count; i++) {
      const at = 12 + i * 16;
      if (at + 16 > bytes.length) {
        throw new PdfFontError('The font file is damaged: its table directory is cut off.');
      }
      const tag = String.fromCharCode(bytes[at] as number, bytes[at + 1] as number, bytes[at + 2] as number, bytes[at + 3] as number);
      const offset = this.view.getUint32(at + 8);
      const length = this.view.getUint32(at + 12);
      if (offset + length > bytes.length) {
        throw new PdfFontError(`The font file is damaged: table '${tag}' reaches past the end.`);
      }
      this.tables.set(tag, { offset, length });
    }
    for (const required of ['head', 'hhea', 'maxp', 'hmtx', 'loca', 'glyf']) {
      if (!this.tables.has(required)) {
        throw new PdfFontError(`The font has no '${required}' table, so it has no TrueType outlines.`);
      }
    }
    const head = this.table('head');
    const hhea = this.table('hhea');
    const maxp = this.table('maxp');
    this.unitsPerEm = this.view.getUint16(head.offset + 18) || 1000;
    this.bbox = [this.view.getInt16(head.offset + 36), this.view.getInt16(head.offset + 38), this.view.getInt16(head.offset + 40), this.view.getInt16(head.offset + 42)];
    this.longLoca = this.view.getInt16(head.offset + 50) === 1;
    this.numGlyphs = this.view.getUint16(maxp.offset + 4);
    this.ascent = this.view.getInt16(hhea.offset + 4);
    this.descent = this.view.getInt16(hhea.offset + 6);
    this.numHMetrics = this.view.getUint16(hhea.offset + 34);
    const loca = this.table('loca');
    const needed = (this.numGlyphs + 1) * (this.longLoca ? 4 : 2);
    if (loca.length < needed || this.table('hmtx').length < this.numHMetrics * 4 || this.numHMetrics === 0) {
      throw new PdfFontError('The font file is damaged: its loca or hmtx table is too short.');
    }
    const os2 = this.tables.get('OS/2');
    this.fsType = os2 && os2.length >= 10 ? this.view.getUint16(os2.offset + 8) : 0;
    this.capHeight = os2 && os2.length >= 90 && this.view.getUint16(os2.offset) >= 2 ? this.view.getInt16(os2.offset + 88) : Math.round(this.ascent * 0.7);
    const post = this.tables.get('post');
    this.italicAngle = post && post.length >= 8 ? this.view.getInt32(post.offset + 4) / 65536 : 0;
    this.postScriptName = this.readPostScriptName();
  }

  private table(tag: string): Table {
    return this.tables.get(tag) as Table;
  }

  /** Refuses a font whose licence bits forbid embedding or subsetting (OS/2 fsType; annotation PRD F5, "non-embeddable fonts"). */
  public assertEmbeddable(): void {
    const hex = '0x' + this.fsType.toString(16).padStart(4, '0');
    if ((this.fsType & 0x0002) !== 0) {
      throw new PdfFontLicenceError(`The font '${this.postScriptName}' may not be embedded: its licence is restricted (OS/2 fsType ${hex}).`);
    }
    if ((this.fsType & 0x0200) !== 0) {
      throw new PdfFontLicenceError(`The font '${this.postScriptName}' may only be embedded as bitmaps (OS/2 fsType ${hex}).`);
    }
    if ((this.fsType & 0x0100) !== 0) {
      throw new PdfFontLicenceError(`The font '${this.postScriptName}' may not be subset (OS/2 fsType ${hex}), and the file would carry the whole font.`);
    }
  }

  private readPostScriptName(): string {
    const name = this.tables.get('name');
    if (!name || name.length < 6) {
      return 'Font';
    }
    const count = this.view.getUint16(name.offset + 2);
    const stringBase = name.offset + this.view.getUint16(name.offset + 4);
    let found = '';
    for (let i = 0; i < count; i++) {
      const at = name.offset + 6 + i * 12;
      if (at + 12 > name.offset + name.length) {
        break;
      }
      if (this.view.getUint16(at + 6) !== 6) {
        continue;
      }
      const platform = this.view.getUint16(at);
      const length = this.view.getUint16(at + 8);
      const start = stringBase + this.view.getUint16(at + 10);
      if (start + length > this.bytes.length) {
        continue;
      }
      let text = '';
      if (platform === 3 || platform === 0) {
        for (let k = 0; k + 1 < length; k += 2) {
          text += String.fromCharCode(this.view.getUint16(start + k));
        }
      } else {
        for (let k = 0; k < length; k++) {
          text += String.fromCharCode(this.bytes[start + k] as number);
        }
      }
      if (text) {
        found = text;
        if (platform === 3) {
          break;
        }
      }
    }
    const cleaned = found.replace(/[^A-Za-z0-9_-]/g, '');
    return cleaned || 'Font';
  }

  /** The advance width of a glyph in font units. */
  public advanceUnits(gid: number): number {
    const hmtx = this.table('hmtx');
    return this.view.getUint16(hmtx.offset + Math.min(gid, this.numHMetrics - 1) * 4);
  }

  /** The advance width of a glyph in thousandths of an em (PDF's glyph space). */
  public advance(gid: number): number {
    return Math.round((this.advanceUnits(gid) * 1000) / this.unitsPerEm);
  }

  private leftSideBearing(gid: number): number {
    const hmtx = this.table('hmtx');
    if (gid < this.numHMetrics) {
      return this.view.getInt16(hmtx.offset + gid * 4 + 2);
    }
    const at = hmtx.offset + this.numHMetrics * 4 + (gid - this.numHMetrics) * 2;
    return at + 2 <= hmtx.offset + hmtx.length ? this.view.getInt16(at) : 0;
  }

  private locaAt(index: number): number {
    const loca = this.table('loca');
    return this.longLoca ? this.view.getUint32(loca.offset + index * 4) : this.view.getUint16(loca.offset + index * 2) * 2;
  }

  /** The bytes of one glyph's outline (empty for a glyph without contours, such as the space). */
  public glyphBytes(gid: number): Uint8Array {
    if (gid < 0 || gid >= this.numGlyphs) {
      throw new PdfFontError(`The glyph id ${gid} is not in the font (it has ${this.numGlyphs} glyphs).`);
    }
    const glyf = this.table('glyf');
    const from = this.locaAt(gid);
    const to = this.locaAt(gid + 1);
    if (to < from || glyf.offset + to > this.bytes.length || to > glyf.length) {
      throw new PdfFontError(`The font file is damaged: the outline of glyph ${gid} lies outside the glyf table.`);
    }
    return this.bytes.subarray(glyf.offset + from, glyf.offset + to);
  }

  /** The glyph id of a character, 0 when the font has none. */
  public glyphForCodePoint(codePoint: number): number {
    if (this.cmapLookup === undefined) {
      this.cmapLookup = this.buildCmap();
    }
    return this.cmapLookup ? this.cmapLookup(codePoint) : 0;
  }

  private buildCmap(): ((codePoint: number) => number) | null {
    const cmap = this.tables.get('cmap');
    if (!cmap || cmap.length < 4) {
      return null;
    }
    const v = this.view;
    const count = v.getUint16(cmap.offset + 2);
    let best: { score: number; at: number; format: number } | null = null;
    for (let i = 0; i < count; i++) {
      const record = cmap.offset + 4 + i * 8;
      const platform = v.getUint16(record);
      const encoding = v.getUint16(record + 2);
      const at = cmap.offset + v.getUint32(record + 4);
      if (at + 4 > this.bytes.length) {
        continue;
      }
      const format = v.getUint16(at);
      if (format !== 4 && format !== 12 && format !== 6) {
        continue;
      }
      let score = 0;
      if (platform === 3 && encoding === 10) {
        score = 5;
      } else if (platform === 0 && format === 12) {
        score = 4;
      } else if (platform === 3 && encoding === 1) {
        score = 3;
      } else if (platform === 0) {
        score = 2;
      } else if (platform === 3 && encoding === 0) {
        score = 1;
      }
      if (score > 0 && (!best || score > best.score)) {
        best = { score, at, format };
      }
    }
    if (!best) {
      return null;
    }
    const at = best.at;
    if (best.format === 12) {
      const groups = v.getUint32(at + 12);
      return (cp) => {
        let low = 0;
        let high = groups - 1;
        while (low <= high) {
          const mid = (low + high) >> 1;
          const g = at + 16 + mid * 12;
          if (cp < v.getUint32(g)) {
            high = mid - 1;
          } else if (cp > v.getUint32(g + 4)) {
            low = mid + 1;
          } else {
            return v.getUint32(g + 8) + (cp - v.getUint32(g));
          }
        }
        return 0;
      };
    }
    if (best.format === 6) {
      const first = v.getUint16(at + 6);
      const entries = v.getUint16(at + 8);
      return (cp) => (cp >= first && cp < first + entries ? v.getUint16(at + 10 + (cp - first) * 2) : 0);
    }
    const segCount = v.getUint16(at + 6) / 2;
    const ends = at + 14;
    const starts = ends + segCount * 2 + 2;
    const deltas = starts + segCount * 2;
    const offsets = deltas + segCount * 2;
    return (cp) => {
      if (cp > 0xffff) {
        return 0;
      }
      let low = 0;
      let high = segCount - 1;
      while (low < high) {
        const mid = (low + high) >> 1;
        if (v.getUint16(ends + mid * 2) < cp) {
          low = mid + 1;
        } else {
          high = mid;
        }
      }
      const start = v.getUint16(starts + low * 2);
      if (cp < start || v.getUint16(ends + low * 2) < cp) {
        return 0;
      }
      const delta = v.getInt16(deltas + low * 2);
      const range = v.getUint16(offsets + low * 2);
      if (range === 0) {
        return (cp + delta) & 0xffff;
      }
      const p = offsets + low * 2 + range + (cp - start) * 2;
      if (p + 2 > this.bytes.length) {
        return 0;
      }
      const g = v.getUint16(p);
      return g === 0 ? 0 : (g + delta) & 0xffff;
    };
  }

  /**
   * The font cut down to `gids` (glyph 0 and the parts of composite glyphs are added). The glyph ids stay as they were: glyphs that
   * are not kept are empty, and the tables stop after the highest kept id. Hinting is dropped, which is why only glyf, loca, head,
   * hhea, hmtx and maxp remain (annotation PRD F5: 6 to 8 KB per font for the characters of a plan).
   */
  public subset(gids: Iterable<number>): Uint8Array {
    const keep = new Set<number>([0]);
    const pending: number[] = [];
    for (const gid of gids) {
      if (!keep.has(gid)) {
        if (gid < 0 || gid >= this.numGlyphs) {
          throw new PdfFontError(`The glyph id ${gid} is not in the font (it has ${this.numGlyphs} glyphs).`);
        }
        keep.add(gid);
        pending.push(gid);
      }
    }
    while (pending.length > 0) {
      const gid = pending.pop() as number;
      for (const part of compositeParts(this.glyphBytes(gid))) {
        if (part >= this.numGlyphs) {
          throw new PdfFontError(`The font file is damaged: glyph ${gid} uses glyph ${part}, which does not exist.`);
        }
        if (!keep.has(part)) {
          keep.add(part);
          pending.push(part);
        }
      }
    }
    let highest = 0;
    for (const gid of keep) {
      highest = Math.max(highest, gid);
    }
    const count = highest + 1;
    const outlines: Uint8Array[] = new Array<Uint8Array>(count);
    let glyfLength = 0;
    for (let gid = 0; gid < count; gid++) {
      const outline = keep.has(gid) ? stripInstructions(this.glyphBytes(gid)) : new Uint8Array(0);
      outlines[gid] = outline;
      glyfLength += (outline.length + 3) & ~3;
    }
    const shortLoca = glyfLength <= 0x1fffe;
    const loca = new Uint8Array((count + 1) * (shortLoca ? 2 : 4));
    const locaView = new DataView(loca.buffer);
    const glyf = new Uint8Array(Math.max(glyfLength, 4));
    let at = 0;
    for (let gid = 0; gid < count; gid++) {
      if (shortLoca) {
        locaView.setUint16(gid * 2, at / 2);
      } else {
        locaView.setUint32(gid * 4, at);
      }
      glyf.set(outlines[gid] as Uint8Array, at);
      at += ((outlines[gid] as Uint8Array).length + 3) & ~3;
    }
    if (shortLoca) {
      locaView.setUint16(count * 2, at / 2);
    } else {
      locaView.setUint32(count * 4, at);
    }
    const hmtx = new Uint8Array(count * 4);
    const hmtxView = new DataView(hmtx.buffer);
    for (const gid of keep) {
      hmtxView.setUint16(gid * 4, this.advanceUnits(gid));
      hmtxView.setInt16(gid * 4 + 2, this.leftSideBearing(gid));
    }
    const head = Uint8Array.from(this.bytes.subarray(this.table('head').offset, this.table('head').offset + 54));
    const headView = new DataView(head.buffer);
    headView.setUint32(8, 0);
    headView.setInt16(50, shortLoca ? 0 : 1);
    const hhea = Uint8Array.from(this.bytes.subarray(this.table('hhea').offset, this.table('hhea').offset + 36));
    new DataView(hhea.buffer).setUint16(34, count);
    const maxpTable = this.table('maxp');
    const maxp = Uint8Array.from(this.bytes.subarray(maxpTable.offset, maxpTable.offset + Math.min(32, maxpTable.length)));
    new DataView(maxp.buffer).setUint16(4, count);
    return buildSfnt([
      ['glyf', glyf],
      ['head', head],
      ['hhea', hhea],
      ['hmtx', hmtx],
      ['loca', loca],
      ['maxp', maxp],
    ]);
  }
}

const ARG_WORDS = 0x0001;
const HAVE_SCALE = 0x0008;
const MORE_COMPONENTS = 0x0020;
const HAVE_XY_SCALE = 0x0040;
const HAVE_2X2 = 0x0080;
const HAVE_INSTRUCTIONS = 0x0100;

/** The glyph ids a composite glyph is built from (none for a simple glyph). */
function compositeParts(outline: Uint8Array): number[] {
  const parts: number[] = [];
  if (outline.length < 10) {
    return parts;
  }
  const view = new DataView(outline.buffer, outline.byteOffset, outline.byteLength);
  if (view.getInt16(0) >= 0) {
    return parts;
  }
  let at = 10;
  for (;;) {
    if (at + 4 > outline.length) {
      throw new PdfFontError('The font file is damaged: a composite glyph is cut off.');
    }
    const flags = view.getUint16(at);
    parts.push(view.getUint16(at + 2));
    at += 4 + (flags & ARG_WORDS ? 4 : 2);
    if (flags & HAVE_SCALE) {
      at += 2;
    } else if (flags & HAVE_XY_SCALE) {
      at += 4;
    } else if (flags & HAVE_2X2) {
      at += 8;
    }
    if (!(flags & MORE_COMPONENTS)) {
      break;
    }
  }
  return parts;
}

/** The outline without its hinting program. */
function stripInstructions(outline: Uint8Array): Uint8Array {
  if (outline.length < 10) {
    return outline;
  }
  const view = new DataView(outline.buffer, outline.byteOffset, outline.byteLength);
  const contours = view.getInt16(0);
  if (contours === 0) {
    return outline.subarray(0, 10);
  }
  if (contours > 0) {
    const instructionsAt = 10 + contours * 2;
    if (instructionsAt + 2 > outline.length) {
      throw new PdfFontError('The font file is damaged: a glyph is cut off.');
    }
    const length = view.getUint16(instructionsAt);
    const out = new Uint8Array(outline.length - length);
    out.set(outline.subarray(0, instructionsAt), 0);
    out.set(outline.subarray(instructionsAt + 2 + length), instructionsAt + 2);
    return out;
  }
  const out = Uint8Array.from(outline);
  const outView = new DataView(out.buffer);
  let at = 10;
  for (;;) {
    const flags = outView.getUint16(at);
    if (flags & HAVE_INSTRUCTIONS) {
      outView.setUint16(at, flags & ~HAVE_INSTRUCTIONS);
    }
    at += 4 + (flags & ARG_WORDS ? 4 : 2);
    if (flags & HAVE_SCALE) {
      at += 2;
    } else if (flags & HAVE_XY_SCALE) {
      at += 4;
    } else if (flags & HAVE_2X2) {
      at += 8;
    }
    if (!(flags & MORE_COMPONENTS)) {
      break;
    }
  }
  return out.subarray(0, at);
}

function tableChecksum(data: Uint8Array): number {
  let sum = 0;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const whole = data.length & ~3;
  for (let i = 0; i < whole; i += 4) {
    sum = (sum + view.getUint32(i)) >>> 0;
  }
  if (whole < data.length) {
    let last = 0;
    for (let i = whole; i < data.length; i++) {
      last |= (data[i] as number) << (24 - 8 * (i - whole));
    }
    sum = (sum + (last >>> 0)) >>> 0;
  }
  return sum;
}

/** Assembles an sfnt file from tables (sorted by tag), with checksums and the head table's adjustment. */
export function buildSfnt(input: readonly (readonly [string, Uint8Array])[]): Uint8Array {
  const tables = [...input].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const directory = 12 + tables.length * 16;
  let total = directory;
  for (const [, data] of tables) {
    total += (data.length + 3) & ~3;
  }
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, SFNT_TRUETYPE);
  view.setUint16(4, tables.length);
  let power = 1;
  let log = 0;
  while (power * 2 <= tables.length) {
    power *= 2;
    log++;
  }
  view.setUint16(6, power * 16);
  view.setUint16(8, log);
  view.setUint16(10, tables.length * 16 - power * 16);
  let at = directory;
  let headAt = -1;
  tables.forEach(([tag, data], i) => {
    const entry = 12 + i * 16;
    for (let k = 0; k < 4; k++) {
      out[entry + k] = tag.charCodeAt(k);
    }
    view.setUint32(entry + 4, tableChecksum(data));
    view.setUint32(entry + 8, at);
    view.setUint32(entry + 12, data.length);
    out.set(data, at);
    if (tag === 'head') {
      headAt = at;
    }
    at += (data.length + 3) & ~3;
  });
  if (headAt >= 0) {
    view.setUint32(headAt + 8, 0);
    view.setUint32(headAt + 8, (0xb1b0afba - tableChecksum(out)) >>> 0);
  }
  return out;
}

// ------------------------------------------------------------------ PDF objects of a font

/** The ToUnicode CMap: glyph id to the text it stands for (UTF-16BE). */
export function toUnicodeCMap(pairs: readonly (readonly [number, string])[]): string {
  const utf16 = (text: string): string => {
    let hex = '';
    for (let i = 0; i < text.length; i++) {
      hex += hex4(text.charCodeAt(i));
    }
    return hex;
  };
  let out =
    '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n' +
    '/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n';
  for (let i = 0; i < pairs.length; i += 100) {
    const chunk = pairs.slice(i, i + 100);
    out += `${chunk.length} beginbfchar\n`;
    for (const [gid, text] of chunk) {
      out += `<${hex4(gid)}> <${utf16(text)}>\n`;
    }
    out += 'endbfchar\n';
  }
  return out + 'endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend';
}

/** The /W array for the given glyphs: runs of consecutive ids share one entry. */
function widthsArray(entries: readonly (readonly [number, number])[]): string {
  const sorted = [...entries].sort((a, b) => a[0] - b[0]);
  let out = '';
  let i = 0;
  while (i < sorted.length) {
    let j = i;
    while (j + 1 < sorted.length && (sorted[j + 1] as [number, number])[0] === (sorted[j] as [number, number])[0] + 1) {
      j++;
    }
    out += `${(sorted[i] as [number, number])[0]} [${sorted.slice(i, j + 1).map((e) => e[1]).join(' ')}] `;
    i = j + 1;
  }
  return out.trim();
}

function subsetTag(seed: string): string {
  const hash = fnv64(new TextEncoder().encode(seed));
  let tag = '';
  for (let i = 0; i < 6; i++) {
    tag += String.fromCharCode(65 + (parseInt(hash.substring(i * 2, i * 2 + 2), 16) % 26));
  }
  return tag;
}

function type0Objects(args: {
  writer: ObjectWriter;
  num: number;
  baseFont: string;
  descriptor: string;
  widths: string;
  toUnicode: string;
  fontFile: Uint8Array;
}): Promise<void> {
  const { writer, num, baseFont, descriptor, widths, toUnicode, fontFile } = args;
  const fontFileNum = writer.alloc();
  const descriptorNum = writer.alloc();
  const cidNum = writer.alloc();
  const toUnicodeNum = writer.alloc();
  writer.object(descriptorNum, `<< /Type /FontDescriptor /FontName ${pdfName(baseFont)} ${descriptor} /FontFile2 ${fontFileNum} 0 R >>`);
  writer.object(
    cidNum,
    `<< /Type /Font /Subtype /CIDFontType2 /BaseFont ${pdfName(baseFont)} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> ` +
      `/FontDescriptor ${descriptorNum} 0 R /DW 1000 /W [${widths}] /CIDToGIDMap /Identity >>`,
  );
  writer.object(num, `<< /Type /Font /Subtype /Type0 /BaseFont ${pdfName(baseFont)} /Encoding /Identity-H /DescendantFonts [${cidNum} 0 R] /ToUnicode ${toUnicodeNum} 0 R >>`);
  return writer
    .stream(fontFileNum, `/Length1 ${fontFile.length}`, fontFile, true)
    .then(() => writer.stream(toUnicodeNum, '', new TextEncoder().encode(toUnicode), true));
}

/** An embedded TrueType font. Use it with `Canvas.text`; the subset is written when the file is finished. */
export class PdfFont extends FontResource {
  private readonly used = new Map<number, string>();

  public constructor(num: number, public readonly font: TrueTypeFont) {
    super(num);
  }

  /** The glyph id of a character in this font (0 when it has none). */
  public glyphForCodePoint(codePoint: number): number {
    return this.font.glyphForCodePoint(codePoint);
  }

  /** The advance of a glyph in thousandths of an em. */
  public advance(gid: number): number {
    return this.font.advance(gid);
  }

  /** The glyphs of a string through the font's own character map. */
  public glyphsFor(text: string): GlyphRun[] {
    const runs: GlyphRun[] = [];
    for (const character of text) {
      runs.push({ gid: this.font.glyphForCodePoint(character.codePointAt(0) as number), text: character });
    }
    return runs;
  }

  /** The width of a string at `size`, from the font's advances. */
  public textWidth(text: string, size: number): number {
    let total = 0;
    for (const run of this.glyphsFor(text)) {
      total += this.font.advance(run.gid);
    }
    return (total * size) / 1000;
  }

  /** Remembers that a glyph is used, and what text it stands for. Called by `Canvas.text`. */
  public use(gid: number, text: string): void {
    if (gid < 0 || gid >= this.font.numGlyphs) {
      throw new PdfFontError(`The glyph id ${gid} is not in the font '${this.font.postScriptName}' (it has ${this.font.numGlyphs} glyphs).`);
    }
    if (!this.used.has(gid)) {
      this.used.set(gid, text);
    }
  }

  public override async write(writer: ObjectWriter): Promise<void> {
    const font = this.font;
    const gids = [...this.used.keys()].sort((a, b) => a - b);
    const scale = 1000 / font.unitsPerEm;
    const tag = subsetTag(font.postScriptName + gids.join(','));
    const flags = 4 + (font.italicAngle !== 0 ? 64 : 0);
    const descriptor =
      `/Flags ${flags} /FontBBox [${font.bbox.map((v) => Math.round(v * scale)).join(' ')}] /ItalicAngle ${Math.round(font.italicAngle * 100) / 100} ` +
      `/Ascent ${Math.round(font.ascent * scale)} /Descent ${Math.round(font.descent * scale)} /CapHeight ${Math.round(font.capHeight * scale)} /StemV 80`;
    await type0Objects({
      writer,
      num: this.num,
      baseFont: `${tag}+${font.postScriptName}`,
      descriptor,
      widths: widthsArray(gids.map((gid) => [gid, font.advance(gid)] as const)),
      toUnicode: toUnicodeCMap(gids.map((gid) => [gid, this.used.get(gid) as string] as const)),
      fontFile: font.subset(gids),
    });
  }
}

/**
 * The font of text that is never drawn (`Canvas.invisibleText`). It has one empty glyph per character used, each 1000 units wide,
 * so a text of n characters is n ems long and is stretched by the text matrix. Any character works, in or out of WinAnsi.
 */
export class InvisibleFont extends FontResource {
  private readonly glyphOf = new Map<string, number>();
  private readonly characters: string[] = [''];

  /** The glyph ids of the characters of a text (a new glyph for a character not seen before). */
  public glyphsFor(text: string): number[] {
    const gids: number[] = [];
    for (const character of text) {
      let gid = this.glyphOf.get(character);
      if (gid === undefined) {
        gid = this.characters.length;
        this.glyphOf.set(character, gid);
        this.characters.push(character);
      }
      gids.push(gid);
    }
    return gids;
  }

  public override async write(writer: ObjectWriter): Promise<void> {
    const count = this.characters.length;
    const head = new Uint8Array(54);
    const headView = new DataView(head.buffer);
    headView.setUint32(0, 0x00010000);
    headView.setUint32(12, 0x5f0f3cf5);
    headView.setUint16(18, 1000);
    headView.setUint16(52, 0);
    const hhea = new Uint8Array(36);
    const hheaView = new DataView(hhea.buffer);
    hheaView.setUint32(0, 0x00010000);
    hheaView.setInt16(4, 800);
    hheaView.setInt16(6, -200);
    hheaView.setUint16(10, 1000);
    hheaView.setUint16(34, count);
    const maxp = new Uint8Array(32);
    const maxpView = new DataView(maxp.buffer);
    maxpView.setUint32(0, 0x00010000);
    maxpView.setUint16(4, count);
    const hmtx = new Uint8Array(count * 4);
    const hmtxView = new DataView(hmtx.buffer);
    for (let gid = 0; gid < count; gid++) {
      hmtxView.setUint16(gid * 4, 1000);
    }
    const file = buildSfnt([
      ['glyf', new Uint8Array(4)],
      ['head', head],
      ['hhea', hhea],
      ['hmtx', hmtx],
      ['loca', new Uint8Array((count + 1) * 2)],
      ['maxp', maxp],
    ]);
    const pairs: (readonly [number, string])[] = [];
    const widths: (readonly [number, number])[] = [];
    for (let gid = 1; gid < count; gid++) {
      pairs.push([gid, this.characters[gid] as string]);
      widths.push([gid, 1000]);
    }
    await type0Objects({
      writer,
      num: this.num,
      baseFont: 'MercatorInvisible',
      descriptor: '/Flags 4 /FontBBox [0 -200 1000 800] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80',
      widths: widthsArray(widths),
      toUnicode: toUnicodeCMap(pairs),
      fontFile: file,
    });
  }
}
