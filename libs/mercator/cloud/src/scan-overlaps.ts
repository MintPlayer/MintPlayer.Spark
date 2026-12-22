import type { OverlapTie } from '@mintplayer/mercator-formats';
import { matchScans, planesOf, type ScanPlanes, type Vec3 } from './match';
import { TileReader } from './measure';
import type { CloudDisk } from './tiles/disk';
import type { CloudIndex } from './tiles/make';

// The overlaps of a job's scans, from the tiles of its cloud (docs/mercator_field_scans_PRD.md D25, D37, S16, S17): each scan's points read
// from the tiles, then each scan matched with its nearest scans of other stations. What comes out is what the adjustment weighs.

/** A scan of the cloud: its part, the record of its station, and where the job put that station's nail and its instrument, in metres. */
export interface CloudScan {
  readonly part: number;
  readonly station: number;
  readonly place: Vec3;
  readonly eye: Vec3;
}

/** An overlap, with what the match says of itself. */
export interface MatchedOverlap extends OverlapTie {
  /** Points that lie on a plane of the other scan at the end. */
  readonly hits: number;
  /** How far half the points lie off after the fit, in metres. */
  readonly after: number;
}

/** So many points of a scan are read: enough for its planes (S17 read 400,000, from the files). */
export const SCAN_POINTS = 300_000;
/** A scan's points nearer to the instrument than this are mostly the tripod and the surveyor, and farther ones too thin for a plane. */
const NEAREST_POINT = 1;
const FARTHEST_POINT = 60;
/** Each scan is matched with this many nearest scans of other stations, between these distances (S17). */
const NEAREST_SCANS = 3;
const CLOSEST_STATION = 2;
const FARTHEST_STATION = 60;
/** A scan with fewer planes says too little; a pair that lies this far apart after the fit isn't the same surfaces. */
const FEWEST_PLANES = 200;
const WORST_AFTER = 0.01;

/** A scan's points as they come, at most twice `most`: when it is full, every other point is dropped, and every other one that comes after. */
class Gathered {
  private values: Float32Array;
  count = 0;
  private every = 1;
  private seen = 0;

  constructor(private readonly most: number) {
    this.values = new Float32Array(Math.min(2 * most, 65_536) * 3);
  }

  add(x: number, y: number, z: number): void {
    if (this.seen++ % this.every !== 0) return;
    if (this.count === 2 * this.most) {
      // The points kept are those 0, 2e, 4e … that came, e the old stride; this one came as number 2·most·e, which the new stride takes too.
      for (let i = 1; i < this.count / 2; i++) this.values.copyWithin(i * 3, i * 6, i * 6 + 3);
      this.count /= 2;
      this.every *= 2;
    }
    if ((this.count + 1) * 3 > this.values.length) {
      const more = new Float32Array(Math.min(2 * this.most * 3, this.values.length * 2));
      more.set(this.values);
      this.values = more;
    }
    this.values.set([x, y, z], this.count * 3);
    this.count++;
  }

  points(): Float32Array {
    return this.values.slice(0, this.count * 3);
  }
}

/**
 * Each scan's points from the tiles, relative to its station's nail: those 1 to 60 m from the instrument, in metres (`unit` metres to the
 * cloud's unit). A level of the tiles is a thin selection of every place together, so whole levels are read, until each scan has `most` points
 * or there are no more; a scan that gets more is thinned evenly, to between `most` and twice as many.
 */
export async function scanPoints(index: CloudIndex, disk: Pick<CloudDisk, 'open'>, scans: readonly CloudScan[], unit = 1, most = SCAN_POINTS): Promise<Map<number, Float32Array>> {
  const { step, origin } = index.frame;
  const reader = new TileReader(disk);
  const gathered = new Map(scans.map((scan) => [scan.part, { scan, points: new Gathered(most) }]));
  const levels = [...new Set(index.tiles.map((tile) => tile.level))].sort((a, b) => a - b);
  for (const level of levels) {
    for (const tile of index.tiles.filter((one) => one.level === level)) {
      const points = await reader.read(tile);
      const [mx, my, mz] = points.min;
      for (let i = 0; i < points.count; i++) {
        const one = gathered.get(points.part[i]);
        if (one === undefined) continue;
        const { place, eye } = one.scan;
        const x = ((points.x[i] + mx) * step + origin[0]) * unit;
        const y = ((points.y[i] + my) * step + origin[1]) * unit;
        const z = ((points.z[i] + mz) * step + origin[2]) * unit;
        const reach = Math.hypot(x - eye[0], y - eye[1], z - eye[2]);
        if (reach > NEAREST_POINT && reach < FARTHEST_POINT) one.points.add(x - place[0], y - place[1], z - place[2]);
      }
    }
    if ([...gathered.values()].every(({ points }) => points.count >= most)) break;
  }
  return new Map([...gathered].map(([part, { points }]) => [part, points.points()]));
}

/**
 * The overlaps of the scans (S17): each scan with its three nearest scans of other stations, 2 to 60 m away, and one overlap for each two
 * stations, the one with the most points on planes. A pair whose scans lie 10 mm apart after the fit isn't the same surfaces, and is left out.
 * `points` are each scan's, relative to its station's nail (`scanPoints`).
 */
export function scanOverlaps(scans: readonly CloudScan[], points: ReadonlyMap<number, ArrayLike<number>>, progress?: (done: number, of: number) => void): MatchedOverlap[] {
  const pairs = new Map<string, readonly [CloudScan, CloudScan]>();
  for (const a of scans) {
    const near = scans
      .filter((b) => b.station !== a.station)
      .map((b) => ({ b, far: Math.hypot(b.place[0] - a.place[0], b.place[1] - a.place[1]) }))
      .filter(({ far }) => far > CLOSEST_STATION && far < FARTHEST_STATION)
      .sort((p, q) => p.far - q.far)
      .slice(0, NEAREST_SCANS);
    // The station with the lower record first: each two stations' overlap goes the same way, whichever scans give it.
    for (const { b } of near) {
      const [first, second] = a.station < b.station ? [a, b] : [b, a];
      pairs.set(`${first.part}|${second.part}`, [first, second]);
    }
  }
  const planes = new Map<number, ScanPlanes>();
  const best = new Map<string, MatchedOverlap>();
  let done = 0;
  for (const [a, b] of pairs.values()) {
    progress?.(done++, pairs.size);
    const [pa, pb] = [points.get(a.part), points.get(b.part)];
    if (pa === undefined || pb === undefined) continue;
    let flat = planes.get(a.part);
    if (flat === undefined) planes.set(a.part, (flat = planesOf(pa, [0, 0, 0])));
    if (flat.count < FEWEST_PLANES) continue;
    // B's points where A's are: relative to A's nail.
    const offset: Vec3 = [b.place[0] - a.place[0], b.place[1] - a.place[1], b.place[2] - a.place[2]];
    const moved = new Float64Array(pb.length);
    for (let i = 0; i < pb.length; i++) moved[i] = pb[i] + offset[i % 3];
    const found = matchScans(flat, moved, offset);
    if (found === null || !(found.after < WORST_AFTER)) continue;
    const key = `${a.station}|${b.station}`;
    if ((best.get(key)?.hits ?? 0) >= found.hits) continue;
    best.set(key, { from: a.station, to: b.station, shift: found.shift, turn: found.turn, covariance: found.covariance, hits: found.hits, after: found.after });
  }
  progress?.(pairs.size, pairs.size);
  return [...best.values()];
}
