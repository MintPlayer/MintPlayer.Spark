// Plot style tables, .ctb (colour dependent) and .stb (named) (annotation PRD D15, F7).
//
// The format: a 60-byte header (`PIAFILEVERSION_2.0,CTBVER1,compress\r\npmzlibcodec`, then three little-endian 32-bit
// numbers: the Adler-32 of the compressed text, the length of the text and the length of the compressed text), then the text
// in zlib. The text is `key=value` lines and `name{ ... }` blocks, ending in a NUL.
//
// The format is described, and implemented, by ezdxf (Manfred Moitzi, MIT licence), `ezdxf/addons/acadctb.py`:
//   Copyright (c) 2010-2023, Manfred Moitzi, MIT License. This file is written after that description, not a copy of it.

import type { Rgb } from '@mintplayer/mercator-render';

/** The numbers a style file uses for "as the object has it". */
export const PEN_OBJECT = { linetype: 31, weight: 0, end: 4, join: 5, fill: 73, color: -1, colorToo: -1006632961 } as const;

/** The end style of a line: a plotter's cap. */
export type PenEnd = 'butt' | 'square' | 'round' | 'diamond' | 'object';
export type PenJoin = 'miter' | 'bevel' | 'round' | 'diamond' | 'object';

const ENDS: readonly PenEnd[] = ['butt', 'square', 'round', 'diamond', 'object'];
const JOINS: readonly PenJoin[] = ['miter', 'bevel', 'round', 'diamond'];

/** One style of a table: what a colour (CTB) or a name (STB) turns an object into. */
export interface PenStyle {
  name: string;
  localizedName: string;
  description: string;
  /** The plot colour; null for the object's own. */
  color: Rgb | null;
  dithering: boolean;
  grayscale: boolean;
  physicalPen: number;
  virtualPen: number;
  /** 0 to 100: how much of the colour is printed (a lighter tint). */
  screening: number;
  /** An index of the plotter's 30 line patterns, 31 for the object's own. */
  linetype: number;
  /** In mm; 0 for the object's own. */
  weightMm: number;
  end: PenEnd;
  join: PenJoin;
  /** 73 is the object's own; 64 is solid. */
  fillStyle: number;
  /** The raw numbers, kept so a file is written back as it was read. */
  raw?: { color: number; modeColor: number; colorPolicy: number; lineweightIndex: number; endStyle: number; joinStyle: number };
}

export interface PenTable {
  kind: 'ctb' | 'stb';
  description: string;
  scaleFactor: number;
  applyFactor: boolean;
  /** The table's lineweights in mm, by index. */
  lineweights: number[];
  customLineweightDisplayUnits: number;
  /** A CTB: 255 styles, the colour index minus one is the position. An STB: the named ones, `Normal` first. */
  styles: PenStyle[];
}

export class PenTableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PenTableError';
  }
}

const DEFAULT_LINEWEIGHTS = [0, 0.05, 0.09, 0.1, 0.13, 0.15, 0.18, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.53, 0.6, 0.65, 0.7, 0.8, 0.9, 1, 1.06, 1.2, 1.4, 1.58, 2, 2.11];

/** A style that changes nothing: the object's own colour, weight, line type and ends. */
export function ownPenStyle(name = 'Normal'): PenStyle {
  return {
    name,
    localizedName: name,
    description: '',
    color: null,
    dithering: true,
    grayscale: false,
    physicalPen: 0,
    virtualPen: 0,
    screening: 100,
    linetype: PEN_OBJECT.linetype,
    weightMm: 0,
    end: 'object',
    join: 'object',
    fillStyle: PEN_OBJECT.fill,
  };
}

/** A new table of the kind: a CTB has its 255 styles, an STB its Normal. */
export function newPenTable(kind: 'ctb' | 'stb'): PenTable {
  return {
    kind,
    description: '',
    scaleFactor: 1,
    applyFactor: false,
    lineweights: [...DEFAULT_LINEWEIGHTS],
    customLineweightDisplayUnits: 0,
    styles: kind === 'ctb' ? Array.from({ length: 255 }, (_, i) => ownPenStyle(`Color_${i + 1}`)) : [ownPenStyle('Normal')],
  };
}

// ---------------------------------------------------------------------------------------------- reading

/** Reads a .ctb or .stb file. `kind` comes from the header when absent. */
export async function readPenTable(bytes: Uint8Array): Promise<PenTable> {
  if (bytes.length < 61) throw new PenTableError('A plot style file is at least 61 bytes.');
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 40));
  if (!head.startsWith('PIAFILEVERSION')) throw new PenTableError('Not a plot style file: the header is missing.');
  const kind: 'ctb' | 'stb' = head.includes('STBVER') ? 'stb' : 'ctb';
  const text = new TextDecoder('latin1').decode(await inflate(bytes.subarray(60)));
  const tree = parseTree(text.replace(/\0+$/, ''));
  const table = newPenTable(kind);
  table.description = stringOf(tree['description'], '');
  table.scaleFactor = numberOf(tree['scale_factor'], 1);
  table.applyFactor = boolOf(tree['apply_factor'], true);
  table.customLineweightDisplayUnits = numberOf(tree['custom_lineweight_display_units'], 0);
  const weights = tree['custom_lineweight_table'];
  if (typeof weights === 'object') {
    const list: number[] = [];
    for (const [key, value] of Object.entries(weights)) list[Number(key)] = numberOf(value, 0);
    table.lineweights = Array.from(list, (w) => w ?? 0);
  }
  const styles = tree['plot_style'];
  if (typeof styles === 'object') {
    if (kind === 'ctb') {
      for (const [key, value] of Object.entries(styles)) {
        const index = Number(key);
        if (index >= 0 && index < 255 && typeof value === 'object') table.styles[index] = styleOf(value, table.lineweights, `Color_${index + 1}`);
      }
    } else {
      const named: PenStyle[] = [];
      for (const value of Object.values(styles)) if (typeof value === 'object') named.push(styleOf(value, table.lineweights, 'Normal'));
      if (named.length > 0) table.styles = named;
    }
  }
  return table;
}

type Tree = { [key: string]: string | Tree };

/** The first-level elements of the text: `name=value` lines and `name{` blocks, which nest. */
function parseTree(text: string): Tree {
  const lines = text.split('\n').map((line) => line.replace(/\r$/, ''));
  let at = 0;
  const nameOf = (line: string): string => (line.endsWith('{') ? line.slice(0, -1) : line.split('=', 1)[0]).trim();
  const valueOf = (): string | Tree => {
    const line = lines[at];
    if (line.endsWith('{')) {
      at++;
      const block: Tree = {};
      while (at < lines.length && !lines[at].endsWith('}')) {
        const name = nameOf(lines[at]);
        block[name] = valueOf();
      }
      at++;
      return block;
    }
    at++;
    return cleanValue(line.slice(line.indexOf('=') + 1));
  };
  const root: Tree = {};
  while (at < lines.length) {
    if (lines[at].length === 0) {
      at++;
      continue;
    }
    const name = nameOf(lines[at]);
    root[name] = valueOf();
  }
  return root;
}

/** A string starts with a quote that is never closed; a number may be followed by "(" and junk (ezdxf issue 1069). */
function cleanValue(value: string): string {
  const v = value.trim();
  if (v.startsWith('"')) return v.slice(1);
  return v.endsWith(')') ? v.split(' ')[0] : v;
}

const stringOf = (value: string | Tree | undefined, fallback: string): string => (typeof value === 'string' ? value : fallback);
const numberOf = (value: string | Tree | undefined, fallback: number): number => {
  const n = typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(n) ? n : fallback;
};
const boolOf = (value: string | Tree | undefined, fallback: boolean): boolean => (typeof value === 'string' ? value.toUpperCase() === 'TRUE' : fallback);

function styleOf(block: Tree, weights: readonly number[], fallbackName: string): PenStyle {
  const color = numberOf(block['color'], PEN_OBJECT.color);
  const modeColor = numberOf(block['mode_color'], color);
  const policy = numberOf(block['color_policy'], 1);
  const weightIndex = numberOf(block['lineweight'], 0);
  const endStyle = numberOf(block['end_style'], PEN_OBJECT.end);
  const joinStyle = numberOf(block['join_style'], PEN_OBJECT.join);
  const own = color === PEN_OBJECT.color || color === PEN_OBJECT.colorToo;
  const bits = modeColor >>> 0;
  return {
    name: stringOf(block['name'], fallbackName),
    localizedName: stringOf(block['localized_name'], stringOf(block['name'], fallbackName)),
    description: stringOf(block['description'], ''),
    color: own ? null : [(bits >> 16) & 255, (bits >> 8) & 255, bits & 255],
    dithering: (policy & 1) !== 0,
    grayscale: (policy & 2) !== 0,
    physicalPen: numberOf(block['physical_pen_number'], 0),
    virtualPen: numberOf(block['virtual_pen_number'], 0),
    screening: numberOf(block['screen'], 100),
    linetype: numberOf(block['linetype'], PEN_OBJECT.linetype),
    weightMm: weights[weightIndex] ?? 0,
    end: ENDS[endStyle] ?? 'object',
    join: endStyle === 5 || joinStyle === 5 ? 'object' : (JOINS[joinStyle] ?? 'object'),
    fillStyle: numberOf(block['fill_style'], PEN_OBJECT.fill),
    raw: { color, modeColor, colorPolicy: policy, lineweightIndex: weightIndex, endStyle, joinStyle },
  };
}

// ---------------------------------------------------------------------------------------------- writing

/** Writes a table as a .ctb or .stb file. */
export async function writePenTable(table: PenTable): Promise<Uint8Array> {
  const lines: string[] = [];
  lines.push(`description="${table.description}`);
  lines.push(`aci_table_available=${table.kind === 'ctb' ? 'TRUE' : 'FALSE'}`);
  lines.push(`scale_factor=${table.scaleFactor.toFixed(1)}`);
  lines.push(`apply_factor=${table.applyFactor ? 'TRUE' : 'FALSE'}`);
  lines.push(`custom_lineweight_display_units=${table.customLineweightDisplayUnits}`);
  if (table.kind === 'ctb') {
    lines.push('aci_table{');
    table.styles.forEach((_, i) => lines.push(` ${i}="Color_${i + 1}`));
    lines.push('}');
  }
  lines.push('plot_style{');
  table.styles.forEach((style, i) => {
    const weights = table.lineweights;
    let weightIndex = weights.findIndex((w) => Math.abs(w - style.weightMm) < 1e-6);
    if (weightIndex < 0) {
      weights.push(style.weightMm);
      weightIndex = weights.length - 1;
    }
    const color = style.color === null ? PEN_OBJECT.color : colorInt(style.color);
    lines.push(` ${i}{`);
    lines.push(`  name="${style.name}`);
    lines.push(`  localized_name="${style.localizedName}`);
    lines.push(`  description="${style.description}`);
    lines.push(`  color=${color}`);
    if (style.color !== null) lines.push(`  mode_color=${color}`);
    lines.push(`  color_policy=${(style.dithering ? 1 : 0) | (style.grayscale ? 2 : 0) | (table.kind === 'stb' ? 4 : 0)}`);
    lines.push(`  physical_pen_number=${style.physicalPen}`);
    lines.push(`  virtual_pen_number=${style.virtualPen}`);
    lines.push(`  screen=${style.screening}`);
    lines.push('  linepattern_size=0.5');
    lines.push(`  linetype=${style.linetype}`);
    lines.push('  adaptive_linetype=TRUE');
    lines.push(`  lineweight=${weightIndex}`);
    lines.push(`  fill_style=${style.fillStyle}`);
    lines.push(`  end_style=${ENDS.indexOf(style.end)}`);
    lines.push(`  join_style=${style.join === 'object' ? 5 : JOINS.indexOf(style.join)}`);
    lines.push(' }');
  });
  lines.push('}');
  lines.push('custom_lineweight_table{');
  table.lineweights.forEach((w, i) => lines.push(` ${i}=${w.toFixed(2)}`));
  lines.push('}');
  const body = new TextEncoder().encode(lines.join('\n') + '\n\0');
  const packed = await deflate(body);
  const header = new TextEncoder().encode(`PIAFILEVERSION_2.0,${table.kind === 'ctb' ? 'CTBVER1' : 'STBVER1'},compress\r\npmzlibcodec`);
  const out = new Uint8Array(60 + packed.length);
  out.set(header, 0);
  const view = new DataView(out.buffer);
  view.setUint32(header.length, adler32(packed), true);
  view.setUint32(header.length + 4, body.length, true);
  view.setUint32(header.length + 8, packed.length, true);
  out.set(packed, 60);
  return out;
}

/** The signed 32-bit number a colour is written as: the type byte 0xC2 (RGB) over the three bytes. */
function colorInt(rgb: Rgb): number {
  return ((0xc2 << 24) | (rgb[0] << 16) | (rgb[1] << 8) | rgb[2]) | 0;
}

function adler32(data: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < data.length; i++) {
    a = (a + data[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

async function pipe(data: Uint8Array, stream: { readable: ReadableStream<Uint8Array>; writable: WritableStream<BufferSource> }): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  void writer.write(data as Uint8Array<ArrayBuffer>).then(() => writer.close());
  const parts: Uint8Array[] = [];
  const reader = stream.readable.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const deflate = (data: Uint8Array): Promise<Uint8Array> => pipe(data, new CompressionStream('deflate'));
const inflate = (data: Uint8Array): Promise<Uint8Array> => pipe(data, new DecompressionStream('deflate'));

// ---------------------------------------------------------------------------------------------- the ready-made ones

/** Colours as they are: nothing is changed (the PRD's first ready-made table, D15). */
export function colorsAsTheyArePen(): PenTable {
  return newPenTable('ctb');
}

/** Everything in black. */
export function allBlackPen(): PenTable {
  const table = newPenTable('ctb');
  for (const style of table.styles) style.color = [0, 0, 0];
  return table;
}

/** Colours as greys: the object's own colour, printed in grey. */
export function greyscalePen(): PenTable {
  const table = newPenTable('ctb');
  for (const style of table.styles) style.grayscale = true;
  return table;
}
