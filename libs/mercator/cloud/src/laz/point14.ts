import { viewOf, type PointColumns } from '../file';
import { Colors, Medians, Numbers, RangeDecoder, Symbols } from './range';

// A chunk of LAZ in the point formats 6 to 8, as COPC and newer scanners have them. Each kind of value has a layer of its own, so what we
// don't keep is passed over: the time, the angle, the scan line. Ported to TypeScript from laz-perf (Apache License 2.0, licenses/laz-perf.txt).

/** By the number of returns and which one it is, both 0 to 15: the context for the differences in x and y. */
// prettier-ignore
const CONTEXTS = Uint8Array.of(
  0, 1, 2, 3, 4, 5, 3, 4, 4, 5, 5, 5, 5, 5, 5, 5,
  1, 0, 1, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3,
  2, 1, 2, 4, 4, 4, 4, 4, 4, 4, 4, 3, 3, 3, 3, 3,
  3, 3, 4, 5, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4,
  4, 3, 4, 4, 5, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4,
  5, 3, 4, 4, 4, 5, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4,
  3, 3, 4, 4, 4, 4, 5, 4, 4, 4, 4, 4, 4, 4, 4, 4,
  4, 3, 4, 4, 4, 4, 4, 5, 4, 4, 4, 4, 4, 4, 4, 4,
  4, 3, 4, 4, 4, 4, 4, 4, 5, 4, 4, 4, 4, 4, 4, 4,
  5, 3, 4, 4, 4, 4, 4, 4, 4, 5, 4, 4, 4, 4, 4, 4,
  5, 3, 4, 4, 4, 4, 4, 4, 4, 4, 5, 4, 4, 4, 4, 4,
  5, 3, 3, 4, 4, 4, 4, 4, 4, 4, 4, 5, 5, 4, 4, 4,
  5, 3, 3, 4, 4, 4, 4, 4, 4, 4, 4, 5, 5, 5, 4, 4,
  5, 3, 3, 4, 4, 4, 4, 4, 4, 4, 4, 4, 5, 5, 5, 4,
  5, 3, 3, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 5, 5, 5,
  5, 3, 3, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 5, 5,
);

export interface Layout14 {
  readonly colors: boolean;
  /** Near infrared after the colours (format 8). */
  readonly infrared: boolean;
  readonly extra: number;
  /** The repaired way to change between scanner channels (version 4 of LASzip's items). */
  readonly repaired: boolean;
}

/** What is remembered for one of the four scanner channels. */
class Channel {
  x: number;
  y: number;
  z: number;
  kind: number;
  brightness: number;
  returns: number;
  which: number;
  timeChanged = 0;
  readonly changed: (Symbols | undefined)[] = [];
  readonly channel = new Symbols(3);
  readonly whichSameTime = new Symbols(13);
  readonly returnsAfter: (Symbols | undefined)[] = [];
  readonly whichAfter: (Symbols | undefined)[] = [];
  readonly kinds: (Symbols | undefined)[] = [];
  readonly xNumbers = new Numbers(32);
  readonly yNumbers = new Numbers(32);
  readonly zNumbers = new Numbers(32);
  readonly brightnessNumbers = new Numbers(16);
  readonly xMedians = new Medians(12);
  readonly yMedians = new Medians(12);
  readonly heights: Int32Array;
  readonly brightnesses: Uint16Array;

  constructor(first: Pick<Channel, 'x' | 'y' | 'z' | 'kind' | 'brightness' | 'returns' | 'which'>) {
    this.x = first.x;
    this.y = first.y;
    this.z = first.z;
    this.kind = first.kind;
    this.brightness = first.brightness;
    this.returns = first.returns;
    this.which = first.which;
    this.heights = new Int32Array(8).fill(first.z);
    this.brightnesses = new Uint16Array(8).fill(first.brightness);
  }
}

/** Writes the points of a chunk into the lists; the colours as the file has them, in 16 bits. */
export function readChunk14(bytes: Uint8Array, count: number, layout: Layout14, out: PointColumns, colors: Uint16Array | null): boolean {
  const view = viewOf(bytes);
  const first = 30 + (layout.colors ? 6 : 0) + (layout.infrared ? 2 : 0) + layout.extra;
  // After the first point: the number of points, then the length of each layer, then the layers.
  const layers = 9 + (layout.colors ? 1 : 0) + (layout.infrared ? 1 : 0) + layout.extra;
  let at = first + 4 + 4 * layers;
  const layer = (which: number, used: boolean): RangeDecoder | null => {
    const length = view.getUint32(first + 4 + 4 * which, true);
    const start = at;
    at += length;
    return used && length > 0 ? new RangeDecoder(bytes.subarray(start, at), 0) : null;
  };
  const places = layer(0, true);
  const heights = layer(1, true);
  const kinds = layer(2, out.kind !== null);
  layer(3, false);
  const brightnesses = layer(4, out.brightness !== null);
  for (let i = 5; i < 9; i++) layer(i, false);
  const colorLayer = layer(9, layout.colors && colors !== null);

  const now = (bytes[15] >> 4) & 3;
  const channels: (Channel | undefined)[] = [];
  let channel = (channels[now] = new Channel({
    x: view.getInt32(0, true),
    y: view.getInt32(4, true),
    z: view.getInt32(8, true),
    brightness: view.getUint16(12, true),
    which: bytes[14] & 15,
    returns: bytes[14] >> 4,
    kind: bytes[16],
  }));
  const lastColors: (Uint16Array | undefined)[] = [];
  const colorCoders: (Colors | undefined)[] = [];
  if (layout.colors) lastColors[now] = Uint16Array.of(view.getUint16(30, true), view.getUint16(32, true), view.getUint16(34, true));
  let current = now;

  const keep = (i: number, color: Uint16Array | undefined): void => {
    out.x[i] = channel.x;
    out.y[i] = channel.y;
    out.z[i] = channel.z;
    if (out.brightness !== null) out.brightness[i] = channel.brightness;
    if (out.kind !== null) out.kind[i] = channel.kind;
    if (color !== undefined) colors?.set(color, 3 * i);
  };
  if (count > 0) keep(0, lastColors[now]);
  if (count > 1 && places === null) return false;
  for (let i = 1; i < count; i++) {
    const from = places!;
    const stream = (channel.which === 1 ? 1 : 0) | (channel.which >= channel.returns ? 2 : 0) | (channel.timeChanged << 2);
    const changed = from.symbol((channel.changed[stream] ??= new Symbols(128)));
    const timeChanged = (changed >> 4) & 1;
    const before = current;
    if ((changed & 64) !== 0) {
      current = (current + from.symbol(channel.channel) + 1) & 3;
      channel = channels[current] ??= new Channel(channel);
    }
    const c = channel;

    let { returns, which } = c;
    if ((changed & 4) !== 0) returns = from.symbol((c.returnsAfter[returns] ??= new Symbols(16)));
    const how = changed & 3;
    if (how === 1) which = (which + 1) & 15;
    else if (how === 2) which = (which + 15) & 15;
    else if (how === 3) which = timeChanged !== 0 ? from.symbol((c.whichAfter[which] ??= new Symbols(16))) : (which + from.symbol(c.whichSameTime) + 2) & 15;
    c.returns = returns;
    c.which = which;

    const only = returns === 1 ? 1 : 0;
    const context = (CONTEXTS[16 * returns + which] << 1) | timeChanged;
    const dx = c.xNumbers.read(from, c.xMedians.get(context), only);
    c.x = (c.x + dx) | 0;
    c.xMedians.add(context, dx);
    const dy = c.yNumbers.read(from, c.yMedians.get(context), only | (Math.min(c.xNumbers.size, 20) & ~1));
    c.y = (c.y + dy) | 0;
    c.yMedians.add(context, dy);
    if (heights !== null) {
      const level = Math.min(Math.abs(returns - which), 7);
      c.z = c.zNumbers.read(heights, c.heights[level], only | (Math.min((c.xNumbers.size + c.yNumbers.size) >> 1, 18) & ~1));
      c.heights[level] = c.z;
    }
    if (kinds !== null) c.kind = kinds.symbol((c.kinds[(which === 1 && which >= returns ? 1 : 0) | ((c.kind & 31) << 1)] ??= new Symbols(256)));
    if (brightnesses !== null) {
      const of = (which >= returns ? 1 : 0) | (which === 1 ? 2 : 0);
      c.brightness = c.brightnessNumbers.read(brightnesses, c.brightnesses[(of << 1) | timeChanged], of);
      c.brightnesses[(of << 1) | timeChanged] = c.brightness;
    }
    c.timeChanged = timeChanged;

    let color = lastColors[before];
    if (color !== undefined && colorLayer !== null) {
      if (current !== before) {
        const own = lastColors[current];
        lastColors[current] ??= color.slice();
        // Before version 4 a channel that was seen before went on from the other channel's colour, and changed that.
        if (own === undefined || layout.repaired) color = lastColors[current]!;
      }
      (colorCoders[current] ??= new Colors()).read(colorLayer, color);
    } else if (color !== undefined && current !== before) lastColors[current] ??= color.slice();
    keep(i, color);
  }
  return [places, heights, kinds, brightnesses, colorLayer].every((one) => one === null || !one.ranOut);
}
