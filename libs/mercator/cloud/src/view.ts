import { heightColor, heightRange, type Bounds3, type CloudStore, type CloudTile, type HeightRange, type PointBlock, type Vec3 } from '@mintplayer/mercator-view3d';
import type { ByteFile } from './file';
import type { CloudDisk } from './tiles/disk';
import type { CloudIndex, IndexedPart } from './tiles/make';
import { unpackTile, type StepBox, type TileNode, type TilePoints } from './tiles/records';
import { GRID_BITS, type TileEntry } from './tiles/worker';

// The tiles of a cloud as the 3D renderer asks for them (docs/mercator_point_clouds_PRD.md D3): in the files' own unit, each tile from an origin of
// its own.

/** What a point's colour says. What a part hasn't got is replaced: its own colours by how bright it is, and that by how high it is. */
export type CloudColors = 'own' | 'brightness' | 'kind' | 'part';

export interface CloudLook {
  readonly colors: CloudColors;
  /** The parts that are left out. */
  readonly hidden: ReadonlySet<number>;
}

type Rgb = readonly [number, number, number];

/** The classes of a LAS file that have a colour everybody expects. Ground is 2, a building 6, water 9. */
const KINDS: ReadonlyMap<number, Rgb> = new Map([
  [2, [176, 132, 84]],
  [3, [150, 200, 90]],
  [4, [88, 170, 70]],
  [5, [38, 128, 54]],
  [6, [226, 104, 74]],
  [7, [230, 60, 230]],
  [9, [64, 140, 230]],
  [10, [150, 110, 190]],
  [11, [130, 130, 140]],
  [13, [240, 210, 60]],
  [14, [240, 210, 60]],
  [15, [230, 160, 40]],
  [16, [240, 210, 60]],
  [17, [180, 190, 210]],
  [18, [230, 60, 230]],
]);
const NO_KIND: Rgb = [200, 200, 200];

/** A colour for each number: neighbours are far apart on the wheel. */
function wheel(index: number): Rgb {
  const turn = (index * 0.618034) % 1;
  return [0, 2, 1].map((third) => {
    const at = Math.abs(((turn + third / 3) % 1) * 6 - 3) - 1;
    return Math.round(80 + 165 * Math.min(Math.max(at, 0), 1));
  }) as unknown as Rgb;
}

interface Tile extends CloudTile {
  bounds: Bounds3;
  readonly entry: TileEntry | null;
  readonly children: Tile[];
}

const keyOf = ({ level, x, y, z }: TileNode): string => `${level}-${x}-${y}-${z}`;

export class CloudTiles implements CloudStore {
  readonly root: Tile;
  private look: CloudLook = { colors: 'own', hidden: new Set() };
  private readonly files = new Map<string, Promise<ByteFile>>();
  private limits: Promise<{ readonly bright: HeightRange; readonly heights: HeightRange }> | null = null;

  constructor(
    private readonly index: CloudIndex,
    private readonly disk: Pick<CloudDisk, 'open'>,
  ) {
    const tiles = new Map<string, Tile>();
    const { tiles: entries, cube, frame } = index;
    const boxOf = ({ min, max }: StepBox): Bounds3 => ({ min: this.placeOf(min), max: this.placeOf(max) });
    const add = (node: TileNode, entry: TileEntry | null): Tile => {
      const spacing = 2 ** (cube.bits - node.level - GRID_BITS) * frame.step;
      const tile: Tile = { id: keyOf(node), bounds: boxOf(entry?.box ?? index.box), spacing, count: entry?.count ?? 0, children: [], entry };
      tiles.set(tile.id, tile);
      return tile;
    };
    for (const entry of entries) add(entry, entry);
    this.root = tiles.get('0-0-0-0') ?? add({ level: 0, x: 0, y: 0, z: 0 }, null);
    // From the finest up, so that a tile's children have theirs already. One without points of its own isn't in the index.
    const nodes: TileNode[] = [...entries].sort((a, b) => a.level - b.level);
    const known = new Set(tiles.keys());
    for (let node = nodes.pop(); node !== undefined; node = nodes.pop()) {
      if (node.level === 0) continue;
      const up = { level: node.level - 1, x: node.x >>> 1, y: node.y >>> 1, z: node.z >>> 1 };
      const tile = tiles.get(keyOf(node))!;
      let parent = tiles.get(keyOf(up));
      if (parent === undefined) {
        parent = { ...add(up, null), bounds: tile.bounds };
        tiles.set(parent.id, parent);
      }
      if (!known.has(parent.id)) {
        known.add(parent.id);
        nodes.push(up);
        nodes.sort((a, b) => a.level - b.level);
      }
      parent.children.push(tile);
      parent.bounds = round(parent.bounds, tile.bounds);
    }
  }

  /** What \`read\` gives from now on. */
  show(look: CloudLook): void {
    this.look = look;
  }

  async read(tile: CloudTile): Promise<PointBlock> {
    const { entry } = tile as Tile;
    if (entry === null) return { origin: [0, 0, 0], positions: new Float32Array(0) };
    const { look } = this;
    const points = await this.pointsOf(entry);
    const { step } = this.index.frame;
    const count = look.hidden.size === 0 ? points.count : points.part.reduce((sum, part) => sum + (look.hidden.has(part) ? 0 : 1), 0);
    const colorOf = await this.colorsBy(look.colors, points);
    const positions = new Float32Array(3 * count);
    const colors = new Uint8Array(3 * count);
    for (let i = 0, to = 0; i < points.count; i++) {
      if (look.hidden.has(points.part[i])) continue;
      positions[to] = points.x[i] * step;
      positions[to + 1] = points.y[i] * step;
      positions[to + 2] = points.z[i] * step;
      const color = colorOf(i);
      colors[to++] = color[0];
      colors[to++] = color[1];
      colors[to++] = color[2];
    }
    return { origin: this.placeOf(points.min), positions, colors };
  }

  /** The heights that most points are at, in the files' unit. */
  async heights(): Promise<HeightRange> {
    return (await this.most()).heights;
  }

  /** In the files' unit. */
  private placeOf([x, y, z]: StepBox['min']): Vec3 {
    const { step, origin } = this.index.frame;
    return [x * step + origin[0], y * step + origin[1], z * step + origin[2]];
  }

  private async pointsOf({ file, at, bytes, count }: TileEntry): Promise<TilePoints> {
    let open = this.files.get(file);
    if (open === undefined) this.files.set(file, (open = this.disk.open(file)));
    return unpackTile(await (await open).read(at, bytes), count);
  }

  /** Between which values most points are. The coarsest tile that has points knows: it has some of everywhere. */
  private most(): Promise<{ readonly bright: HeightRange; readonly heights: HeightRange }> {
    return (this.limits ??= this.measure().catch((error: unknown) => {
      this.limits = null;
      throw error;
    }));
  }

  private async measure(): Promise<{ readonly bright: HeightRange; readonly heights: HeightRange }> {
    const nothing: HeightRange = { low: 0, high: 1 };
    const { tiles, frame, parts } = this.index;
    const coarsest = tiles.reduce<TileEntry | null>((best, tile) => (best === null || tile.level < best.level || (tile.level === best.level && tile.count > best.count) ? tile : best), null);
    if (coarsest === null) return { bright: nothing, heights: nothing };
    const points = await this.pointsOf(coarsest);
    const bright = points.brightness.filter((_, i) => parts[points.part[i]].has.brightness);
    return {
      bright: heightRange(bright) ?? nothing,
      heights: heightRange(Array.from(points.z, (z) => (z + points.min[2]) * frame.step + frame.origin[2])) ?? nothing,
    };
  }

  private async colorsBy(wanted: CloudColors, points: TilePoints): Promise<(i: number) => Rgb> {
    const { bright, heights } = await this.most();
    const { step, origin } = this.index.frame;
    const own = (i: number): Rgb => [points.colors[3 * i], points.colors[3 * i + 1], points.colors[3 * i + 2]];
    const brightness = (i: number): Rgb => {
      const part = (points.brightness[i] - bright.low) / Math.max(bright.high - bright.low, 1);
      const grey = Math.round(40 + 215 * Math.min(Math.max(part, 0), 1));
      return [grey, grey, grey];
    };
    const height = (i: number): Rgb => heightColor((points.z[i] + points.min[2]) * step + origin[2], heights);
    /** For a part that hasn't got what is wanted. */
    const else_ = ({ has }: IndexedPart): ((i: number) => Rgb) => (has.brightness ? brightness : height);
    const by = this.index.parts.map((part, number): ((i: number) => Rgb) => {
      switch (wanted) {
        case 'own':
          return part.has.colors ? own : else_(part);
        case 'brightness':
          return else_(part);
        case 'kind':
          return part.has.kind ? (i) => KINDS.get(points.kind[i]) ?? NO_KIND : () => NO_KIND;
        case 'part': {
          const color = wheel(number);
          return () => color;
        }
      }
    });
    return (i) => by[points.part[i]](i);
  }
}

const round = (a: Bounds3, b: Bounds3): Bounds3 => ({
  min: [Math.min(a.min[0], b.min[0]), Math.min(a.min[1], b.min[1]), Math.min(a.min[2], b.min[2])],
  max: [Math.max(a.max[0], b.max[0]), Math.max(a.max[1], b.max[1]), Math.max(a.max[2], b.max[2])],
});
