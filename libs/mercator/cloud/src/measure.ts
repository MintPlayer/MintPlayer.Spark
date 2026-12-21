import { heightRange, type Bounds3, type HeightRange } from '@mintplayer/mercator-view3d';
import type { ByteFile } from './file';
import type { CloudDisk } from './tiles/disk';
import type { CloudIndex } from './tiles/make';
import { unpackTile, type TilePoints } from './tiles/records';
import type { TileEntry } from './tiles/worker';

// What most points of a cloud say (docs/mercator_point_clouds_PRD.md D11). A bird, or a reflection in a window, is a point far from all
// others: by the box round everything, a street would be a speck in its own picture.

export interface CloudMeasure {
  /** Between which values the brightness of most points is. */
  readonly bright: HeightRange;
  /** The heights that most points are at, in the files' unit. */
  readonly heights: HeightRange;
  /** Round nearly all points, in the files' unit. */
  readonly main: Bounds3;
}

/** Reads tiles, and opens each file once for it. */
export class TileReader {
  private readonly files = new Map<string, Promise<ByteFile>>();

  constructor(private readonly disk: Pick<CloudDisk, 'open'>) {}

  async read({ file, at, bytes, count }: TileEntry): Promise<TilePoints> {
    let open = this.files.get(file);
    if (open === undefined) this.files.set(file, (open = this.disk.open(file)));
    return unpackTile(await (await open).read(at, bytes), count);
  }
}

/** So many points know it. */
const SAMPLE = 10_000;
/** The part of the points, at each end, that may stand far from the rest. */
const STRAY = 0.001;
const NOTHING: HeightRange = { low: 0, high: 1 };

export async function measureCloud({ tiles, frame: { step, origin }, parts, box }: CloudIndex, disk: Pick<CloudDisk, 'open'>): Promise<CloudMeasure> {
  const reader = new TileReader(disk);
  // The tiles of one level have a thin selection of all places together, so a level is read whole.
  const sample: TilePoints[] = [];
  let [count, level] = [0, -1];
  for (const tile of [...tiles].sort((a, b) => a.level - b.level)) {
    if (count >= SAMPLE && tile.level !== level) break;
    level = tile.level;
    count += tile.count;
    sample.push(await reader.read(tile));
  }

  const along = (axis: 0 | 1 | 2): Float64Array => {
    const values = new Float64Array(count);
    let to = 0;
    for (const points of sample) for (const value of [points.x, points.y, points.z][axis]) values[to++] = (value + points.min[axis]) * step + origin[axis];
    return values.sort();
  };
  const all = [along(0), along(1), along(2)];
  const main = all.map((values, axis): readonly [number, number] => {
    const [least, most] = [box.min[axis] * step + origin[axis], box.max[axis] * step + origin[axis]];
    if (count === 0) return [least, most];
    const [low, high] = [values[Math.round(STRAY * (count - 1))], values[Math.round((1 - STRAY) * (count - 1))]];
    // With room for what stands out and belongs to it, as a chimney does.
    const room = (high - low) / 2;
    return [Math.max(least, low - room), Math.min(most, high + room)];
  });
  return {
    bright: heightRange(sample.flatMap((points) => [...points.brightness].filter((_, i) => parts[points.part[i]].has.brightness))) ?? NOTHING,
    heights: heightRange(all[2]) ?? NOTHING,
    main: { min: [main[0][0], main[1][0], main[2][0]], max: [main[0][1], main[1][1], main[2][1]] },
  };
}
