import { parse } from 'opentype.js';

/** A TrueType font cut down to the glyphs of a document, for embedding in a PDF as a CIDFontType2 with Identity-H. */
export interface TrueTypeSubset {
  /** The font file: cmap, glyf, head, hhea, hmtx, loca, maxp and name. Glyph ids are those of the original, so the text in the PDF keeps them. */
  bytes: Uint8Array;
  /** The glyphs that are in it: those asked for, glyph 0 and the parts of composite glyphs. */
  glyphIds: number[];
  unitsPerEm: number;
  /** The advance of each kept glyph, in thousandths of an em: the PDF's /W array. */
  widths: Map<number, number>;
  /** The characters of each kept glyph, for the ToUnicode map. */
  unicodes: Map<number, number[]>;
}

const pad4 = (n: number): number => (n + 3) & ~3;

function checksum(bytes: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < bytes.length; i += 4) {
    sum = (sum + (((bytes[i] ?? 0) << 24) | ((bytes[i + 1] ?? 0) << 16) | ((bytes[i + 2] ?? 0) << 8) | (bytes[i + 3] ?? 0))) >>> 0;
  }
  return sum;
}

/**
 * Cuts a TrueType file (outlines in `glyf`) down to some glyphs and the parts of the composite ones among them. The hinting is
 * dropped, and so are `name`, `OS/2`, `post` and the layout tables, which a PDF does not read. Throws an Error for a file with CFF outlines or a collection.
 */
export function subsetTrueType(file: Uint8Array, glyphIds: Iterable<number>): TrueTypeSubset {
  const buf = new Uint8Array(file);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (buf.length < 12 || dv.getUint32(0) !== 0x00010000) throw new Error('not a TrueType file with glyf outlines');
  const tables: Record<string, { off: number; len: number }> = {};
  for (let i = 0, n = dv.getUint16(4); i < n; i++) {
    const o = 12 + i * 16;
    tables[String.fromCharCode(buf[o], buf[o + 1], buf[o + 2], buf[o + 3])] = { off: dv.getUint32(o + 8), len: dv.getUint32(o + 12) };
  }
  for (const tag of ['glyf', 'loca', 'head', 'hhea', 'hmtx', 'maxp']) if (tables[tag] === undefined) throw new Error(`the font has no ${tag} table`);
  const t = tables as Record<string, { off: number; len: number }>;
  const longLoca = dv.getInt16(t['head'].off + 50) === 1;
  const numGlyphs = dv.getUint16(t['maxp'].off + 4);
  const metrics = dv.getUint16(t['hhea'].off + 34);
  const unitsPerEm = dv.getUint16(t['head'].off + 18);
  const loca = (i: number): number => (longLoca ? dv.getUint32(t['loca'].off + i * 4) : dv.getUint16(t['loca'].off + i * 2) * 2);
  const glyphBytes = (g: number): Uint8Array => (g < numGlyphs ? buf.subarray(t['glyf'].off + loca(g), t['glyf'].off + loca(g + 1)) : new Uint8Array(0));

  // The glyphs, and the parts of the composite ones, whatever depth.
  const keep = new Set<number>([0]);
  for (const g of glyphIds) if (Number.isInteger(g) && g >= 0 && g < numGlyphs) keep.add(g);
  const pending = [...keep];
  while (pending.length > 0) {
    const g = pending.pop() as number;
    const b = glyphBytes(g);
    if (b.length < 10) continue;
    const d = new DataView(b.buffer, b.byteOffset, b.byteLength);
    if (d.getInt16(0) >= 0) continue;
    let p = 10;
    for (;;) {
      const flags = d.getUint16(p);
      const part = d.getUint16(p + 2);
      if (!keep.has(part)) {
        keep.add(part);
        pending.push(part);
      }
      p += 4 + (flags & 1 ? 4 : 2);
      if (flags & 0x8) p += 2;
      else if (flags & 0x40) p += 4;
      else if (flags & 0x80) p += 8;
      if (!(flags & 0x20)) break;
    }
  }
  const kept = [...keep].sort((a, b) => a - b);
  const count = kept[kept.length - 1] + 1;

  // Each kept glyph without its instructions.
  const stripped = new Map<number, Uint8Array>();
  for (const g of kept) {
    const b = glyphBytes(g);
    if (b.length === 0) {
      stripped.set(g, b);
      continue;
    }
    const d = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const contours = d.getInt16(0);
    if (contours >= 0) {
      const at = 10 + contours * 2;
      const length = d.getUint16(at);
      const out = new Uint8Array(b.length - length);
      out.set(b.subarray(0, at + 2));
      out[at] = 0;
      out[at + 1] = 0;
      out.set(b.subarray(at + 2 + length), at + 2);
      stripped.set(g, out);
    } else {
      const out = Uint8Array.from(b);
      const o = new DataView(out.buffer);
      let p = 10;
      for (;;) {
        const flags = o.getUint16(p);
        if (flags & 0x100) o.setUint16(p, flags & ~0x100);
        p += 4 + (flags & 1 ? 4 : 2);
        if (flags & 0x8) p += 2;
        else if (flags & 0x40) p += 4;
        else if (flags & 0x80) p += 8;
        if (!(flags & 0x20)) break;
      }
      stripped.set(g, out.subarray(0, p));
    }
  }
  const offsets = new Array<number>(count + 1);
  let total = 0;
  for (let g = 0; g < count; g++) {
    offsets[g] = total;
    total += pad4(stripped.get(g)?.length ?? 0);
  }
  offsets[count] = total;
  const glyf = new Uint8Array(total);
  for (const [g, b] of stripped) glyf.set(b, offsets[g]);
  const shortLoca = total < 0x20000;
  const locaTable = new Uint8Array((count + 1) * (shortLoca ? 2 : 4));
  const lv = new DataView(locaTable.buffer);
  offsets.forEach((o, i) => (shortLoca ? lv.setUint16(i * 2, o / 2) : lv.setUint32(i * 4, o)));

  const hmtx = new Uint8Array(count * 4);
  const hv = new DataView(hmtx.buffer);
  const widths = new Map<number, number>();
  for (const g of kept) {
    const advance = dv.getUint16(t['hmtx'].off + Math.min(g, metrics - 1) * 4);
    const lsb = g < metrics ? dv.getInt16(t['hmtx'].off + g * 4 + 2) : dv.getInt16(t['hmtx'].off + metrics * 4 + (g - metrics) * 2);
    hv.setUint16(g * 4, advance);
    hv.setInt16(g * 4 + 2, lsb);
    widths.set(g, Math.round((advance * 1000) / unitsPerEm));
  }
  const head = Uint8Array.from(buf.subarray(t['head'].off, t['head'].off + t['head'].len));
  const hd = new DataView(head.buffer);
  hd.setUint32(8, 0);
  hd.setInt16(50, shortLoca ? 0 : 1);
  const hhea = Uint8Array.from(buf.subarray(t['hhea'].off, t['hhea'].off + t['hhea'].len));
  new DataView(hhea.buffer).setUint16(34, count);
  const maxp = Uint8Array.from(buf.subarray(t['maxp'].off, t['maxp'].off + Math.min(32, t['maxp'].len)));
  new DataView(maxp.buffer).setUint16(4, count);

  // A cmap with one empty segment: a PDF does not look at it (it reaches the glyphs by id), but readers that insist on one are content.
  const cmap = Uint8Array.of(0, 0, 0, 1, 0, 3, 0, 1, 0, 0, 0, 12, 0, 4, 0, 24, 0, 0, 0, 2, 0, 2, 0, 0, 0, 0, 255, 255, 0, 0, 255, 255, 0, 1, 0, 0);
  // A name table without records and a post table without glyph names (version 3), for the same readers.
  const name = Uint8Array.of(0, 0, 0, 0, 0, 6);
  const post = new Uint8Array(32);
  post[1] = 3;
  const parts: [string, Uint8Array][] = [['cmap', cmap], ['glyf', glyf], ['head', head], ['hhea', hhea], ['hmtx', hmtx], ['loca', locaTable], ['maxp', maxp], ['name', name], ['post', post]];
  const directory = 12 + parts.length * 16;
  let size = directory;
  for (const [, d] of parts) size += pad4(d.length);
  const out = new Uint8Array(size);
  const ov = new DataView(out.buffer);
  ov.setUint32(0, 0x00010000);
  ov.setUint16(4, parts.length);
  ov.setUint16(6, 64);
  ov.setUint16(8, 2);
  ov.setUint16(10, parts.length * 16 - 64);
  let at = directory;
  let headAt = 0;
  parts.forEach(([tag, d], i) => {
    const o = 12 + i * 16;
    if (tag === 'head') headAt = at;
    for (let k = 0; k < 4; k++) out[o + k] = tag.charCodeAt(k);
    ov.setUint32(o + 4, checksum(d));
    ov.setUint32(o + 8, at);
    ov.setUint32(o + 12, d.length);
    out.set(d, at);
    at += pad4(d.length);
  });
  // The whole file's checksum goes into head, which was summed with a zero there.
  ov.setUint32(headAt + 8, (0xb1b0afba - checksum(out)) >>> 0);

  // The characters, from the original's cmap, for the ToUnicode map.
  const unicodes = new Map<number, number[]>();
  try {
    const font = parse(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);
    for (const g of kept) {
      const u = font.glyphs.get(g).unicodes;
      if (u.length > 0) unicodes.set(g, [...u]);
    }
  } catch {
    // A font whose tables cannot be read gives no text to search.
  }
  return { bytes: out, glyphIds: kept, unitsPerEm, widths, unicodes };
}

const hex4 = (n: number): string => n.toString(16).toUpperCase().padStart(4, '0');

/** A character as UTF-16BE hex, for a bfchar line. */
function utf16(code: number): string {
  if (code < 0x10000) return hex4(code);
  const c = code - 0x10000;
  return hex4(0xd800 + (c >> 10)) + hex4(0xdc00 + (c & 0x3ff));
}

/** The /ToUnicode CMap of a subset, so that the text of a PDF can be searched and selected. One character per glyph: the first. */
export function toUnicodeCMap(subset: Pick<TrueTypeSubset, 'unicodes'>): string {
  const entries = [...subset.unicodes].filter(([, u]) => u.length > 0).sort((a, b) => a[0] - b[0]);
  let text = '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n';
  text += '/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n';
  for (let i = 0; i < entries.length; i += 100) {
    const block = entries.slice(i, i + 100);
    text += `${block.length} beginbfchar\n${block.map(([g, u]) => `<${hex4(g)}> <${utf16(u[0])}>`).join('\n')}\nendbfchar\n`;
  }
  return text + 'endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n';
}
