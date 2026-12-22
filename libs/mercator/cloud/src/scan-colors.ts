import { photographAxis, photographProjector, type ScanPhotograph } from '@mintplayer/mercator-formats';
import { bytesOf, viewOf, type ByteFile, type CloudPart } from './file';
import { coloredScan, type RwcxPart } from './rwcx';

// A scan's colours from its photographs (docs/mercator_field_scans_PRD.md D31, F18, M11). A photograph is 20 MB once it is opened, so they are opened
// one at a time: first every point is given the photograph whose axis is nearest its direction, and its pixel there; then each photograph is opened
// once, and gives its points their colours. That holds 7 bytes a point, and one photograph. A point that no photograph shows keeps the grey of its
// brightness, and so do the points of a photograph that can't be opened: one of the archive's 4,817 is broken, and it costs a patch of grey, not
// the cloud.

/** A photograph's pixels, row after row, four bytes each: red, green, blue and alpha, as a canvas gives them. */
export interface PhotoPixels {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

export interface ColorPhotograph {
  readonly photograph: ScanPhotograph;
  open(): Promise<PhotoPixels>;
}

/** What `colorScan` reports while it works: the pieces of the scan read, then the photographs opened. */
export type ColorProgress = (done: number, of: number) => void;

const POINT = 20;
/** A point and its photograph in 32 bits: the pixel below, the photograph above. The overview camera has 5 million pixels. */
const PIXEL_BITS = 23;
const PIXEL = (1 << PIXEL_BITS) - 1;
/** All bits set: no photograph shows the point. So one number fewer is left for the photographs. */
const NONE = 0xffffffff;
const MOST_PHOTOGRAPHS = (1 << (32 - PIXEL_BITS)) - 1;

/** The scan's colours: red, green and blue for each point, in the order of its file. */
export async function colorScan(file: ByteFile, part: RwcxPart, photographs: readonly ColorPhotograph[], progress?: ColorProgress): Promise<Uint8Array> {
  const { runs } = part.how;
  const count = runs.reduce((sum, [, points]) => sum + points, 0);
  const usable = photographs.filter(({ photograph: { width, height } }) => width * height <= PIXEL + 1).slice(0, MOST_PHOTOGRAPHS);
  const projectors = usable.map(({ photograph }) => photographProjector(photograph));
  const axes = Float64Array.from(usable.flatMap(({ photograph }) => photographAxis(photograph)));
  const widths = usable.map(({ photograph }) => photograph.width);
  const taken = new Uint32Array(usable.length);
  const colors = new Uint8Array(3 * count);
  const where = new Uint32Array(count);
  const steps = runs.length + usable.length;

  let i = 0;
  for (const [step, [at, points]] of runs.entries()) {
    const view = viewOf(await bytesOf(file, at, points * POINT));
    for (let p = 0; p < points * POINT; p += POINT, i++) {
      const x = view.getFloat32(p, true) / 1000;
      const y = view.getFloat32(p + 4, true) / 1000;
      const z = view.getFloat32(p + 8, true) / 1000;
      const grey = Math.min(view.getUint32(p + 16, true), 255);
      colors[3 * i] = colors[3 * i + 1] = colors[3 * i + 2] = grey;
      where[i] = NONE;
      // The two photographs whose axes are nearest the point's direction: at a picture's corner the second can show what the first doesn't.
      let first = -1;
      let second = -1;
      let firstNear = -Infinity;
      let secondNear = -Infinity;
      for (let q = 0, a = 0; q < usable.length; q++, a += 3) {
        const near = axes[a] * x + axes[a + 1] * y + axes[a + 2] * z;
        if (near > firstNear) {
          second = first;
          secondNear = firstNear;
          first = q;
          firstNear = near;
        } else if (near > secondNear) {
          second = q;
          secondNear = near;
        }
      }
      for (let k = 0, q = first; k < 2 && q >= 0; k++, q = second) {
        const pixel = projectors[q](x, y, z);
        if (pixel === null) continue;
        where[i] = ((q << PIXEL_BITS) | (Math.round(pixel.row) * widths[q] + Math.round(pixel.column))) >>> 0;
        taken[q]++;
        break;
      }
    }
    progress?.(step + 1, steps);
  }

  for (const [q, one] of usable.entries()) {
    const { photograph } = one;
    const pixels = taken[q] > 0 ? await one.open().catch(() => null) : null;
    if (pixels !== null) {
      const { width, height, data } = pixels;
      // Pixels of another size than the record says would put every colour in another place.
      if (width === photograph.width && height === photograph.height)
        for (let j = 0; j < count; j++) {
          const one = where[j];
          if (one === NONE || one >>> PIXEL_BITS !== q) continue;
          const from = 4 * (one & PIXEL);
          colors[3 * j] = data[from];
          colors[3 * j + 1] = data[from + 1];
          colors[3 * j + 2] = data[from + 2];
        }
    }
    progress?.(runs.length + q + 1, steps);
  }
  return colors;
}

/** The file of a scan's colours on the cloud's disk, by the scan's place among the files. */
export const colorsName = (file: number): string => `colors-${file}`;

/** The pixels of one of the overview camera's photographs, four bytes each. */
const PHOTOGRAPH = 4 * 2592 * 1944;

/** What colouring a scan holds: 7 bytes a point, and a photograph three times over while it is opened (the picture, the canvas and its pixels). */
export const colorRoom = (points: number): number => 7 * points + 3 * PHOTOGRAPH;

/** How much the scans coloured side by side hold together, at most: S8c's 300 MB, less what else a worker holds. */
export const COLOR_ROOM = 280_000_000;

/** A scan to colour: which file it is among the files, the part it is, and what it is coloured from. */
export interface ScanToColor<T> {
  readonly at: number;
  readonly part: RwcxPart;
  readonly given: T;
}

/** The files whose scan is coloured: a scan of an SX10 alone in its file, for which `givenOf` has something. */
export function scansToColor<T>(files: readonly { readonly parts: readonly CloudPart[] }[], givenOf: (file: number) => T | null): ScanToColor<T>[] {
  return files.flatMap(({ parts }, at) => {
    const given = parts.length === 1 && parts[0].kind === 'rwcx' ? givenOf(at) : null;
    return given === null ? [] : [{ at, part: parts[0] as RwcxPart, given }];
  });
}

export interface ColorScans<T> {
  readonly files: readonly { readonly parts: readonly CloudPart[] }[];
  readonly scans: readonly ScanToColor<T>[];
  /** Colours one scan into the file `name` on the cloud's disk; `progress` is the share of it that is done. */
  color(scan: ScanToColor<T>, name: string, progress: (share: number) => void): Promise<void>;
  /** How many are coloured side by side at most. */
  readonly workers: number;
  /** How much they hold together at most (`colorRoom`); a scan that needs more is coloured alone. */
  readonly room?: number;
  /** The share of all the points that is coloured. */
  readonly progress?: (share: number) => void;
}

/**
 * Colours the scans, in their order and side by side as far as `workers` and `room` let them. Gives every file's parts, those coloured marked so
 * (`coloredScan`), and the files of colours written, which the tiles take in. The first that fails ends it, once those under way are done.
 */
export async function colorScans<T>({ files, scans, color, workers, room = COLOR_ROOM, progress }: ColorScans<T>): Promise<{ readonly parts: CloudPart[]; readonly written: readonly string[] }> {
  const shares = new Array<number>(scans.length).fill(0);
  const points = scans.map(({ part }) => part.points ?? 0);
  const total = Math.max(1, points.reduce((sum, count) => sum + count, 0));
  const report = (): void => progress?.(shares.reduce((sum, share, i) => sum + share * points[i], 0) / total);
  const running = new Set<Promise<void>>();
  let next = 0;
  let held = 0;
  let failure: { readonly error: unknown } | null = null;
  while (failure === null && (next < scans.length || running.size > 0)) {
    const needs = next < scans.length ? colorRoom(points[next]) : 0;
    if (next < scans.length && running.size < workers && (running.size === 0 || held + needs <= room)) {
      const i = next++;
      held += needs;
      const one: Promise<void> = color(scans[i], colorsName(scans[i].at), (share) => {
        shares[i] = share;
        report();
      })
        .catch((error: unknown) => void (failure ??= { error }))
        .finally(() => {
          held -= needs;
          running.delete(one);
        });
      running.add(one);
      continue;
    }
    await Promise.race(running);
  }
  // Those still under way are done: `race` returned for the one that failed.
  await Promise.all(running);
  if (failure !== null) throw (failure as { readonly error: unknown }).error;
  const colored = new Set(scans.map(({ at }) => at));
  return { parts: files.flatMap(({ parts }, at) => (colored.has(at) ? [coloredScan(parts[0], colorsName(at))] : parts)), written: [...colored].map(colorsName) };
}
