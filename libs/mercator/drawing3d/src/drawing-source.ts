import {
  type Bend,
  bentBounds,
  type Bounds3,
  boundsCenter,
  boxAfterCut,
  boxInFrustum,
  distanceToBox,
  frustumPlanes,
  type HeightRange,
  heightRange,
  lookMatrix,
  type Mat4,
  mat4Identity,
  mat4Multiply,
  mat4Translate,
  type SceneAnswer,
  type SceneAsk,
  type ScenePart,
  type SceneSource,
  transformPoint,
  unionBounds,
  vec3Dot,
  vec3Length,
  vec3Scale,
  vec3Sub,
} from '@mintplayer/mercator-view3d';
import { bentContent, type LayerContent, type SpaceContent } from './content';

// A drawing in a 3D scene (docs/mercator_3d_views_PRD.md D24, S9). Its cells are read nearest first, until everything is there or the budget is
// full: a whole drawing mostly fits. What was read stays, so turning the drawing asks for nothing.

/** A piece of the drawing that can be read on its own. */
export interface SpaceCell {
  readonly id: number;
  /** Round it in the plan: left, bottom, right, top, in the drawing's unit. */
  readonly box: readonly [number, number, number, number];
}

export interface SpaceStore {
  readonly cells: readonly SpaceCell[];
  /** The content of these cells, in the same order. */
  read(cells: readonly number[], signal?: AbortSignal): Promise<readonly SpaceContent[]>;
}

/** The most corners that are kept: about 90 MB on the graphics card, and some 26 ms a frame on a laptop without a card of its own (S9). */
const KEPT = 6_000_000;
/** How many cells are asked for at once: the first are there soon, and the drawing's worker still answers others in between. */
const BATCH = 4;

interface Loaded {
  readonly content: SpaceContent;
  readonly corners: number;
  /** Its content converted, for the bend that the drawing had when it was. */
  bent: { readonly bend: Bend; readonly content: SpaceContent } | null;
  /** For the place and the bend that the drawing had when they were made. */
  parts: { readonly place: Mat4; readonly bend: Bend | null; readonly made: readonly { layer: LayerContent; part: ScenePart }[] } | null;
}

export class DrawingSource implements SceneSource {
  /** Whether what is on a layer is hidden: \`top\` is the layer of the INSERT that brought it, or the same one. */
  hides: (layer: number, top: number) => boolean = () => false;
  /** Told when cells couldn't be read for a window, which then has a gap; `changed([])` makes it ask again. */
  failed: (error: unknown) => void = () => undefined;
  private place = mat4Identity();
  /** Into the scene's system, where the drawing's own is another one. */
  private bend: Bend | null = null;
  private readonly loaded = new Map<number, Loaded>();
  /** Content that is in no cell: what was edited since the drawing was opened. */
  private readonly extra = new Map<string, Loaded>();
  private readonly listeners = new Set<() => void>();
  /** Cells whose content changed since it was read. They are shown as they were until they are read again, so an edit doesn't flicker. */
  private readonly outdated = new Set<number>();
  private corners = 0;
  private reading: Promise<void> | null = null;
  /** The heights that most of what was read has, in the drawing's unit; undefined when that has to be found again. */
  private range: HeightRange | null | undefined;

  constructor(
    private readonly store: SpaceStore,
    private readonly kept = KEPT,
  ) {}

  /**
   * Where the drawing stands in the scene, its unit and its exaggerated heights included. `bend` converts its plan into the scene's system first,
   * where the two differ (docs/mercator_field_scans_PRD.md D41): each cell where it is drawn, and nothing is read again for it.
   */
  put(place: Mat4, bend: Bend | null = null): void {
    this.place = place;
    this.bend = bend;
    this.tell();
  }

  /** What was edited, under a name; null takes it away. */
  putExtra(name: string, content: SpaceContent | null): void {
    if (content === null) this.extra.delete(name);
    else this.extra.set(name, loadedOf(content));
    this.tell();
  }

  /** These cells changed: they are read again when they are wanted. */
  changed(cells: Iterable<number>): void {
    for (const id of cells) this.outdated.add(id);
    this.tell();
  }

  /** The fonts came: what has letters is drawn again with them. */
  lettersChanged(): void {
    this.changed([...this.loaded].filter(([, { content }]) => content.layers.some(({ flats }) => flats !== undefined)).map(([id]) => id));
  }

  /** How many of its cells were read, and whether the memory is full before they all were. */
  get progress(): { readonly read: number; readonly all: number; readonly full: boolean } {
    return { read: this.loaded.size, all: this.store.cells.length, full: this.corners >= this.kept && this.unread().length > 0 };
  }

  bounds(): Bounds3 | null {
    const heights = this.heights();
    let all: Bounds3 | null = null;
    for (const { box } of this.store.cells) all = unionBounds(all, this.boxOf(box, heights));
    for (const { content } of this.extra.values()) if (content.bounds) all = unionBounds(all, this.inScene(content.bounds));
    return all;
  }

  /** The heights that most of what was read has, in the scene; null when it is all flat. Heights that nobody gave (0) don't count. */
  heights3d(): HeightRange | null {
    const range = this.heights();
    if (range === null) return null;
    const at = (z: number): number => transformPoint(this.place, [0, 0, z])[2];
    return { low: at(range.low), high: at(range.high) };
  }

  /** Solids that are only marked where they stand. */
  get solids(): number {
    let n = 0;
    for (const { content } of [...this.loaded.values(), ...this.extra.values()]) n += content.solids;
    return n;
  }

  ask(ask: SceneAsk): SceneAnswer {
    const { missing, full } = this.wanted(ask);
    const seen = this.seenIn(ask);
    const parts: ScenePart[] = [];
    let trimmed = full;
    for (const loaded of [...this.loaded.values(), ...this.extra.values()]) {
      trimmed ||= loaded.content.trimmed;
      for (const { layer, part } of this.partsOf(loaded)) if (!this.hides(layer.layer, layer.top) && seen(part.bounds)) parts.push(part);
    }
    // A cell that can't be read leaves a gap on the screen; whoever needs the picture whole asks \`load\`, which tells.
    if (missing.length > 0) void this.read(ask).catch((error: unknown) => this.failed(error));
    return { parts, complete: missing.length === 0, trimmed };
  }

  async load(ask: SceneAsk, signal?: AbortSignal): Promise<void> {
    while (this.wanted(ask).missing.length > 0) {
      signal?.throwIfAborted();
      await this.read(ask);
    }
  }

  /** Reads all of it, or as much as fits, wherever a picture looks: for what is asked of the whole drawing, such as its heights. */
  async whole(signal?: AbortSignal): Promise<void> {
    while (this.unread().length > 0 && this.corners < this.kept) {
      signal?.throwIfAborted();
      await this.read(null);
    }
  }

  arrived(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private tell(): void {
    this.range = undefined;
    for (const listener of this.listeners) listener();
  }

  private heights(): HeightRange | null {
    if (this.range === undefined) this.range = heightRange([...this.loaded.values(), ...this.extra.values()].flatMap(({ content }) => [...content.heights]));
    return this.range;
  }

  /** What is still to be read for a picture, the nearest first; what is in it goes before what isn't. */
  private wanted(ask: SceneAsk): { missing: SpaceCell[]; full: boolean } {
    const missing = this.unread();
    if (missing.length === 0) return { missing, full: false };
    const heights = this.heights();
    const seen = this.seenIn(ask);
    const { eye, forward, lens } = ask.look;
    const near = missing
      .map((cell) => {
        const box = this.boxOf(cell.box, heights);
        // Without perspective the eye stands anywhere on its line: there it counts how far from the middle of the picture something is.
        const from = vec3Sub(boundsCenter(box), eye);
        const distance = lens.kind === 'parallel' ? vec3Length(vec3Sub(from, vec3Scale(forward, vec3Dot(from, forward)))) : distanceToBox(eye, box);
        return { cell, inside: seen(box), distance };
      })
      .sort((a, b) => Number(b.inside) - Number(a.inside) || a.distance - b.distance);
    if (this.corners < this.kept) return { missing: near.map((n) => n.cell), full: false };
    // Full: only what is in the picture is worth the place of something that isn't.
    const outside = [...this.loaded.values()].some(({ content }) => content.bounds !== null && !seen(this.inScene(content.bounds)));
    return { missing: near.filter((n) => (outside && n.inside) || this.loaded.has(n.cell.id)).map((n) => n.cell), full: true };
  }

  private unread(): SpaceCell[] {
    return this.store.cells.filter((cell) => !this.loaded.has(cell.id) || this.outdated.has(cell.id));
  }

  private seenIn({ look, width, height, part, cut }: SceneAsk): (box: Bounds3) => boolean {
    // Its four sides. Near and far follow from what is drawn, not the other way round.
    const frustum = frustumPlanes(lookMatrix(look, width / height, null, part)).slice(0, 4);
    return (box) => boxInFrustum(frustum, box) && boxAfterCut(cut, box) !== 'goes';
  }

  /** The next few cells. One batch at a time, whoever asks: the nearest ones of the last look go first. */
  private read(ask: SceneAsk | null): Promise<void> {
    return (this.reading ??= this.readBatch(ask)
      .finally(() => (this.reading = null))
      // Not after a failure: whoever draws then would ask again at once, without an end.
      .then(() => this.tell()));
  }

  private async readBatch(ask: SceneAsk | null): Promise<void> {
    const batch = (ask === null ? this.unread() : this.wanted(ask).missing).slice(0, BATCH).map((cell) => cell.id);
    const again = batch.filter((id) => this.outdated.delete(id));
    let contents: readonly SpaceContent[];
    try {
      contents = await this.store.read(batch);
    } catch (error) {
      this.changedAgain(again);
      throw error;
    }
    batch.forEach((id, i) => {
      const loaded = loadedOf(contents[i]);
      this.corners += loaded.corners - (this.loaded.get(id)?.corners ?? 0);
      this.loaded.set(id, loaded);
    });
    if (ask !== null) this.makeRoom(ask, new Set(batch));
  }

  private changedAgain(cells: readonly number[]): void {
    for (const id of cells) this.outdated.add(id);
  }

  private makeRoom(ask: SceneAsk, needed: ReadonlySet<number>): void {
    if (this.corners <= this.kept) return;
    const seen = this.seenIn(ask);
    for (const [id, { content }] of [...this.loaded]) {
      if (this.corners <= this.kept) return;
      if (!needed.has(id) && content.bounds !== null && !seen(this.inScene(content.bounds))) this.drop(id);
    }
  }

  private drop(id: number): void {
    this.corners -= this.loaded.get(id)?.corners ?? 0;
    this.loaded.delete(id);
  }

  private boxOf([left, bottom, right, top]: SpaceCell['box'], heights: HeightRange | null): Bounds3 {
    return this.inScene({ min: [left, bottom, heights?.low ?? 0], max: [right, top, heights?.high ?? 0] });
  }

  /** A box of the drawing's own numbers in the scene. */
  private inScene(box: Bounds3): Bounds3 {
    return placed(this.bend === null ? box : bentBounds(box, this.bend), this.place);
  }

  private partsOf(loaded: Loaded): readonly { layer: LayerContent; part: ScenePart }[] {
    const { place, bend } = this;
    if (loaded.parts?.place !== place || loaded.parts.bend !== bend) loaded.parts = { place, bend, made: partsOf(this.bentOf(loaded), place) };
    return loaded.parts.made;
  }

  private bentOf(loaded: Loaded): SpaceContent {
    const { bend } = this;
    if (bend === null) return loaded.content;
    if (loaded.bent?.bend !== bend) loaded.bent = { bend, content: bentContent(loaded.content, bend) };
    return loaded.bent.content;
  }
}

const loadedOf = (content: SpaceContent): Loaded => {
  let corners = 0;
  for (const layer of content.layers) for (const places of [layer.lines, layer.points, layer.faces, layer.flats, ...(layer.washes ?? [])]) corners += (places?.positions.length ?? 0) / 3;
  return { content, corners, bent: null, parts: null };
};

function partsOf(content: SpaceContent, drawing: Mat4): { layer: LayerContent; part: ScenePart }[] {
  if (content.bounds === null) return [];
  const { origin } = content;
  const place = mat4Multiply(drawing, mat4Translate(origin[0], origin[1], origin[2]));
  const bounds = placed(content.bounds, drawing);
  return content.layers.flatMap((layer) => {
    const { lines, points, faces, flats, washes } = layer;
    const common = { place, bounds, color: [1, 1, 1, 1], byHeight: true } as const;
    const parts: ScenePart[] = [];
    if (faces) parts.push({ ...common, mesh: { positions: faces.positions, normals: faces.normals, indices: faces.indices, colors: rgbaOf(faces.colors) } });
    if (flats) parts.push({ ...common, flat: flats });
    if (lines) parts.push({ ...common, lines: lines.positions, lineColors: lines.colors });
    if (points) parts.push({ ...common, points: { origin, positions: points.positions, colors: points.colors } });
    for (const wash of washes ?? []) parts.push({ ...common, color: [1, 1, 1, wash.alpha], flat: wash });
    return parts.map((part) => ({ layer, part }));
  });
}

function rgbaOf(colors: Uint8Array): Float32Array {
  const out = new Float32Array((colors.length / 3) * 4);
  for (let i = 0, o = 0; i < colors.length; i += 3, o += 4) out.set([colors[i] / 255, colors[i + 1] / 255, colors[i + 2] / 255, 1], o);
  return out;
}

/** The box round a box that was moved, turned or stretched. */
function placed(box: Bounds3, place: Mat4): Bounds3 {
  let all: Bounds3 | null = null;
  for (let i = 0; i < 8; i++) {
    const at = transformPoint(place, [i & 1 ? box.max[0] : box.min[0], i & 2 ? box.max[1] : box.min[1], i & 4 ? box.max[2] : box.min[2]]);
    all = unionBounds(all, { min: at, max: at });
  }
  return all!;
}
