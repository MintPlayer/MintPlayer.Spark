import { delayOf, readFourcc, readRiffChunks, riffChunk, riffFile, riffList, viewOf } from './bytes.js';

/**
 * Animated cursors (.ani): a RIFF `ACON` with an `anih` header, a `rate` chunk (per-step display time in jiffies, 1/60
 * s), an optional `seq ` chunk (the order the frames play in) and a `LIST fram` of `icon` chunks, each a complete .cur
 * file. A frame can be a multi-size CUR, so the cursor still scales with the display.
 */

/** anih flag: the frames are icon or cursor files. */
const AF_ICON = 1;
/** anih flag: a `seq ` chunk gives the play order. */
const AF_SEQUENCE = 2;

export interface AniOptions {
  /** The cursor's size in pixels (its largest image). */
  width: number;
  height: number;
  /** Display time in jiffies (1/60 s): one value for every step, or one per step. */
  jiffies: number | readonly number[];
  /** The order the frames play in, as frame indexes. Without it every frame plays once, in order. */
  sequence?: readonly number[];
  title?: string;
}

export interface DecodedAni {
  width: number;
  height: number;
  /** The `anih` default rate. */
  defaultJiffies: number;
  /** Per step, from the `rate` chunk (the default when there is none). */
  jiffies: number[];
  /** The order the frames play in; the frames in order when there is no `seq ` chunk. */
  sequence: number[];
  title?: string;
  /** Each frame's complete .cur file. */
  frames: Uint8Array[];
}

export function encodeAni(frames: readonly Uint8Array[], options: AniOptions): Uint8Array {
  if (frames.length === 0) throw new Error('No frames.');
  const steps = options.sequence?.length ?? frames.length;
  const jiffiesAt = (step: number) => Math.max(1, Math.round(delayOf(options.jiffies, step)));
  const anih = new Uint8Array(36);
  const view = new DataView(anih.buffer);
  view.setUint32(0, 36, true); // cbSize
  view.setUint32(4, frames.length, true);
  view.setUint32(8, steps, true);
  view.setUint32(12, options.width, true);
  view.setUint32(16, options.height, true);
  view.setUint32(20, 32, true); // bit count
  view.setUint32(24, 1, true); // planes
  view.setUint32(28, jiffiesAt(0), true); // the rate a step without an entry in `rate` uses
  view.setUint32(32, AF_ICON | (options.sequence ? AF_SEQUENCE : 0), true);

  const parts: Uint8Array[] = [];
  if (options.title) parts.push(riffList('INFO', [riffChunk('INAM', new TextEncoder().encode(options.title + '\0'))]));
  parts.push(riffChunk('anih', anih));
  const rate = new Uint8Array(4 * steps);
  const rateView = new DataView(rate.buffer);
  for (let i = 0; i < steps; i++) rateView.setUint32(4 * i, jiffiesAt(i), true);
  parts.push(riffChunk('rate', rate));
  if (options.sequence) {
    const seq = new Uint8Array(4 * steps);
    const seqView = new DataView(seq.buffer);
    options.sequence.forEach((frame, i) => {
      if (!Number.isInteger(frame) || frame < 0 || frame >= frames.length) throw new Error(`The sequence names frame ${frame}, which does not exist.`);
      seqView.setUint32(4 * i, frame, true);
    });
    parts.push(riffChunk('seq ', seq));
  }
  parts.push(riffList('fram', frames.map(f => riffChunk('icon', f))));
  return riffFile('ACON', parts);
}

/** Reads an .ani back (for tests and for import). */
export function decodeAni(bytes: Uint8Array): DecodedAni {
  if (readFourcc(bytes, 0) !== 'RIFF' || readFourcc(bytes, 8) !== 'ACON') throw new Error('Not an ANI file.');
  const top = readRiffChunks(bytes, 12);
  const anih = top.find(c => c.id === 'anih');
  if (!anih) throw new Error('The ANI file has no anih chunk.');
  const header = viewOf(anih.data);
  const frameCount = header.getUint32(4, true);
  const steps = header.getUint32(8, true);
  const defaultJiffies = header.getUint32(28, true);

  const readU32s = (data: Uint8Array | undefined, fallback: (i: number) => number) => {
    const view = data ? viewOf(data) : undefined;
    return Array.from({ length: steps }, (_, i) => (view && 4 * i + 4 <= data!.length ? view.getUint32(4 * i, true) : fallback(i)));
  };
  const jiffies = readU32s(top.find(c => c.id === 'rate')?.data, () => defaultJiffies);
  const sequence = readU32s(top.find(c => c.id === 'seq ')?.data, i => i);

  const fram = top.find(c => c.id === 'LIST' && readFourcc(c.data, 0) === 'fram');
  const frames = fram ? readRiffChunks(fram.data, 4).filter(c => c.id === 'icon').map(c => c.data) : [];
  if (frames.length !== frameCount) throw new Error(`The ANI file says ${frameCount} frames and holds ${frames.length}.`);

  const info = top.find(c => c.id === 'LIST' && readFourcc(c.data, 0) === 'INFO');
  const inam = info ? readRiffChunks(info.data, 4).find(c => c.id === 'INAM') : undefined;
  const title = inam ? new TextDecoder().decode(inam.data).replace(/\0+$/, '') : undefined;
  return { width: header.getUint32(12, true), height: header.getUint32(16, true), defaultJiffies, jiffies, sequence, title, frames };
}
