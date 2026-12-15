import { signal } from '@angular/core';
import { XYZ } from '@mintplayer/mercator-cad';
import { routeTiles, type ImagePlacement, type ImageTileSource, type LayerStateMode } from '@mintplayer/mercator-render';
import type { ImageUse, SelectedEntity, UnderlaySnap } from '@mintplayer/mercator-snap';
import { underlaySnaps } from '@mintplayer/mercator-snap';
import { DrawingFilesService } from '../files/drawing-files.service';
import type { DrawingFileInfo } from '../files/file-types';
import { decodeTiffToBitmap } from '../files/image-prepare';
import { openPdfUnderlay, type PageLines, type PdfUnderlay } from '../files/pdf-underlay';
import { openPicture, type PictureNote, type PictureTiles, type TileFn } from '../files/tile-sources';
import { isBitonalFile } from '../files/file-bitonal';
import { displayName, fileFor, hiddenByLayers, insideClip, orderOf, placementOf, provisionalSize, sourceKey, usesOf, type PictureSize } from './picture-match';
import type { PictureItem, PicturesResponse } from './picture-types';

// The pictures of the open drawing on the page (annotation PRD D17, D25, D26, D27; M8, M9). The worker tells where each IMAGE and PDFUNDERLAY
// lies (`pictures` messages, one scope for each cell and edit layer); this finds the file of each among the drawing's files, opens a file
// once however often it is placed and only when a tile of it is wanted, and gives the renderer the placements. It says what goes wrong:
// a file the drawing lacks, a scan the server is still cutting, a reduced copy, a locked PDF.

/** What the page lets this know of itself. */
export interface PictureLayerHost {
  drawingKey(): string;
  /** A layer's state by its index in the drawing's list. */
  layerMode(index: number): LayerStateMode | undefined;
  /** A layer's name by its index; a viewport's frozen layers are named. */
  layerName?(index: number): string | undefined;
  /** A frame is needed: something arrived. */
  repaint(): void;
  /** The renderer lets go of a picture's tiles (it asked for them at another size, or the file changed). */
  forget(imageId: string): void;
}

/** What the notices say; the page turns each into a sentence (`app.pictureNote_<kind>` and `_<reason>`). */
export interface PictureNoteLine {
  readonly key: string;
  readonly kind: 'missing' | 'making' | 'reduced' | 'unavailable';
  readonly name: string;
  readonly reason: string;
  /** 0 to 1 for a scan that is being cut; null otherwise. */
  readonly progress: number | null;
  readonly pictureKind: 'image' | 'underlay';
  /** The shapes of the drawing that show this file: where a file that is added is linked to. */
  readonly entities: readonly SelectedEntity[];
}

/** The password a PDF asks for: the page shows the question and answers it. */
export interface PasswordAsk {
  readonly name: string;
  readonly reason: 'needed' | 'wrong';
  answer(password: string | null): void;
}

/** Sources kept open at once: the bitmaps and pages that are not in view go first. */
const OPEN_AT_ONCE = 6;
const OPEN_AT_ONCE_PHONE = 3;
/** A source that nobody asked a tile of for this long may be let go when there are more open than allowed. */
const IDLE_MS = 3000;

/** The renderer's texture budget: a phone has less to spare (the pass's default is 128 MB). */
export function textureBudget(phone: boolean): number {
  return (phone ? 48 : 128) * 1024 * 1024;
}

/** A small screen with a finger: it keeps fewer pictures open. */
export const isPhone = (): boolean => typeof matchMedia === 'function' && matchMedia('(pointer: coarse) and (max-width: 900px)').matches;

interface Entry {
  readonly key: string;
  readonly item: PictureItem;
  readonly file: DrawingFileInfo;
}

interface Source {
  readonly controller: AbortController;
  /** Null when it could not be opened. */
  readonly ready: Promise<boolean>;
  lastUsed: number;
  size: PictureSize | null;
  /** A one-bit scan (the header says so); null while it is not known. Only a bitonal picture's white can be see-through. */
  bitonal: boolean | null;
  picture: PictureTiles | null;
  underlay: PdfUnderlay | null;
  layersOff: string;
  lines: PageLines | null;
  linesAsked: boolean;
  disposed: boolean;
}

export class PictureLayer {
  /** What the page tells the user about the pictures. */
  readonly notes = signal<readonly PictureNoteLine[]>([]);
  /** The question of a locked PDF, or null. */
  readonly password = signal<PasswordAsk | null>(null);
  /** The drawing's files, null while they are not known (a file is then never called missing). */
  readonly files = signal<readonly DrawingFileInfo[] | null>(null);
  /** Bumped when the worker tells of pictures, so what is computed from them (the image manager's counts) follows. */
  private readonly revision = signal(0);

  private readonly scopes = new Map<string, { owner: string; items: readonly PictureItem[] }>();
  private readonly sources = new Map<string, Source>();
  private readonly wanted = new Map<string, Entry>();
  private readonly dynamic = new Map<string, PictureNoteLine>();
  private cache = new Map<string, readonly ImagePlacement[]>();
  private filesLoading = false;
  private missing: readonly PictureNoteLine[] = [];
  private generation = 0;

  /** The tile source for the renderer (`Renderer.setImages`): one function for every picture, routed by the file's key. */
  readonly tiles: ImageTileSource = routeTiles((key) => (this.wanted.has(key) ? (level, x, y) => this.tile(key, level, x, y) : null));

  constructor(
    private readonly host: PictureLayerHost,
    private readonly service: DrawingFilesService,
  ) {}

  /** A new drawing opens: nothing of the old one is true. */
  reset(): void {
    this.generation++;
    for (const key of [...this.sources.keys()]) this.dispose(key, false);
    this.scopes.clear();
    this.wanted.clear();
    this.dynamic.clear();
    this.files.set(null);
    this.filesLoading = false;
    this.missing = [];
    this.password.set(null);
    this.changed();
  }

  /** The worker's pictures of a cell or of an edit layer. */
  receive(message: PicturesResponse): void {
    this.revision.update((n) => n + 1);
    if (message.items.length === 0) this.scopes.delete(message.scope);
    else this.scopes.set(message.scope, { owner: message.owner, items: message.items });
    if (this.files() === null) void this.loadFiles();
    this.changed();
  }

  /** The drawing's files changed (one was added, deleted or copied): ask again. */
  filesChanged(): void {
    void this.loadFiles();
  }

  /**
   * The pictures of one layout's block, for the renderer: what a view of that block draws under its lines (annotation PRD D17, D26). A pane
   * of model space asks for the model block's owner; a sheet's viewport that shows model space asks for the same one, and the sheet's own
   * pictures for its paper block. Hidden layers' pictures are left out; a file that is not there is left out and told of.
   */
  placementsOf(owner: string, frozen: readonly string[] = []): readonly ImagePlacement[] {
    // A viewport that freezes layers (VPFREEZE) hides what is on them, pictures too, in that view only.
    const cacheKey = frozen.length === 0 ? owner : owner + '\u0000' + frozen.join('\u0001');
    const known = this.cache.get(cacheKey);
    if (known !== undefined) return known;
    const placements: ImagePlacement[] = [];
    const files = this.files();
    for (const [scope, entry] of this.scopes) {
      if (entry.owner !== owner) continue;
      for (const item of entry.items) {
        const file = files === null ? null : fileFor(item, files);
        if (file === null) continue;
        const key = sourceKey(item, file);
        this.wanted.set(key, { key, item, file });
        if (hiddenByLayers(item, (index) => this.host.layerMode(index))) continue;
        if (frozen.length > 0 && [item.layer, item.top].some((index) => index >= 0 && frozen.includes(this.host.layerName?.(index) ?? '\u0000'))) continue;
        const source = this.sources.get(key);
        placements.push(placementOf(item, key, source?.size ?? provisionalSize(item, file), orderOf(scope, item.order), source?.bitonal === true));
        if (source !== undefined) this.applyLayers(key, source, item);
      }
    }
    this.cache.set(cacheKey, placements);
    this.trim();
    return placements;
  }

  /**
   * The frames of the pictures of an owner whose file the drawing lacks, with the name each asks for: the page writes it on the frame (D17).
   * `at` is the frame's middle in the drawing. Nothing until the files are known.
   */
  missingOf(owner: string): { key: string; at: [number, number]; name: string }[] {
    const files = this.files();
    if (files === null) return [];
    const found: { key: string; at: [number, number]; name: string }[] = [];
    for (const [scope, entry] of this.scopes) {
      if (entry.owner !== owner) continue;
      for (const item of entry.items) {
        if (fileFor(item, files) !== null || hiddenByLayers(item, (index) => this.host.layerMode(index))) continue;
        // An image's matrix takes the unit square; a page's takes the page's own units.
        const [u, v] = item.kind === 'image' ? [0.5, 0.5] : [(item.pageWidth ?? 0) / 2, (item.pageHeight ?? 0) / 2];
        const m = item.matrix;
        found.push({ key: scope + ':' + item.handle + ':' + item.order, at: [m[0] * u + m[2] * v + m[4], m[1] * u + m[3] * v + m[5]], name: displayName(item) });
      }
    }
    return found;
  }

  /** The layers of the PDF of the underlays with these handles (the first that is open), and the names that are off now. */
  layersOf(handles: readonly string[]): { layers: string[]; off: string[] } {
    const files = this.files();
    for (const entry of this.scopes.values()) {
      for (const item of entry.items) {
        if (item.kind !== 'underlay' || !handles.includes(item.handle) || files === null) continue;
        const file = fileFor(item, files);
        const underlay = file === null ? undefined : this.sources.get(sourceKey(item, file))?.underlay;
        if (underlay != null) return { layers: underlay.layers.map((layer) => layer.name), off: [...item.layersOff] };
      }
    }
    return { layers: [], off: [] };
  }

  /** The image manager's list: the drawing's pictures with how often each is used, so far as the cells were seen. */
  uses(): { images: ImageUse[]; pdfUses: Record<string, number> } {
    this.revision();
    return usesOf([...this.scopes.values()].flatMap((entry) => entry.items), this.files() ?? []);
  }

  /** The drawing's layer states changed: what a layer hides is drawn again. */
  layersChanged(): void {
    this.cache.clear();
    this.host.repaint();
  }

  /**
   * The snaps of the lines of the PDF pages under a world point (annotation PRD D26, F6): the ends and middles of the lines, and the
   * closest point on one. A page's lines are made the first time the cursor comes over it, so the first look finds none and the next does.
   */
  linesNear(world: readonly [number, number], radius: number): UnderlaySnap[] {
    const found: UnderlaySnap[] = [];
    for (const entry of this.scopes.values()) {
      for (const item of entry.items) {
        if (item.kind !== 'underlay' || hiddenByLayers(item, (index) => this.host.layerMode(index))) continue;
        const file = this.files() === null ? null : fileFor(item, this.files()!);
        const source = file === null ? undefined : this.sources.get(sourceKey(item, file));
        if (source?.underlay == null || source.underlay.kind !== 'drawn') continue;
        const place = pagePlace(item);
        if (place === null || !overPage(place, world, radius, source.underlay)) continue;
        if (source.lines === null) {
          this.askLines(source);
          continue;
        }
        // What the clip hides is not there to snap to.
        found.push(...underlaySnaps(place, source.lines, [world[0], world[1]], radius).filter((snap) => insideClip(item.clip, snap.at)));
      }
    }
    return found;
  }

  // ---- the files -------------------------------------------------------------------------------------------------------------

  private async loadFiles(): Promise<void> {
    if (this.filesLoading) return;
    this.filesLoading = true;
    const generation = this.generation;
    try {
      const list = await this.service.list(this.host.drawingKey());
      if (generation !== this.generation) return;
      this.files.set(list.files);
    } catch {
      // A server that does not answer: no file is called missing on a guess.
    } finally {
      this.filesLoading = false;
    }
    if (generation === this.generation) this.changed();
  }

  // ---- what changed ----------------------------------------------------------------------------------------------------------

  private changed(): void {
    this.cache.clear();
    this.collect();
    this.host.repaint();
  }

  /** The files the drawing lacks, as notices; and the sources of pictures that are no longer there let go. */
  private collect(): void {
    const files = this.files();
    const lacking = new Map<string, { item: PictureItem; entities: SelectedEntity[] }>();
    const used = new Set<string>();
    for (const entry of this.scopes.values()) {
      for (const item of entry.items) {
        const file = files === null ? null : fileFor(item, files);
        if (file !== null) {
          used.add(sourceKey(item, file));
          continue;
        }
        if (files === null) continue;
        const key = `${item.kind}:${displayName(item).toLowerCase()}`;
        const known = lacking.get(key);
        if (known === undefined) lacking.set(key, { item, entities: [{ handle: item.handle, cell: item.cell }] });
        else known.entities.push({ handle: item.handle, cell: item.cell });
      }
    }
    for (const key of [...this.sources.keys()]) if (!used.has(key)) this.dispose(key, true);
    for (const key of [...this.wanted.keys()]) if (!used.has(key)) this.wanted.delete(key);
    for (const key of [...this.dynamic.keys()]) if (!used.has(key)) this.dynamic.delete(key);
    this.missing = [...lacking.entries()].map(([key, { item, entities }]) => ({
      key: `missing:${key}`,
      kind: 'missing' as const,
      name: displayName(item),
      reason: '',
      progress: null,
      pictureKind: item.kind,
      entities,
    }));
    this.publish();
  }

  private publish(): void {
    this.notes.set([...this.missing, ...this.dynamic.values()]);
  }

  private note(entry: Entry, note: PictureNote): void {
    const base = { key: entry.key, name: displayName(entry.item), pictureKind: entry.item.kind, entities: [] as SelectedEntity[], progress: null };
    if (note.kind === 'ready') this.dynamic.delete(entry.key);
    else if (note.kind === 'making') this.dynamic.set(entry.key, { ...base, kind: 'making', reason: '', progress: note.progress });
    else this.dynamic.set(entry.key, { ...base, kind: note.kind, reason: note.reason });
    this.publish();
  }

  // ---- the sources -----------------------------------------------------------------------------------------------------------

  /** A tile of a picture the renderer asks for: the file is opened now if it was not, and once. */
  private async tile(key: string, level: number, x: number, y: number): Promise<ImageBitmap | null> {
    const entry = this.wanted.get(key);
    if (entry === undefined) return null;
    const source = this.sourceOf(entry);
    source.lastUsed = performance.now();
    const had = source.size;
    if (!(await source.ready) || source.disposed) return null;
    // The first tiles were asked for the picture's provisional size: they are asked again for the size the source gave.
    if (had === null && source.size !== null) {
      this.cache.clear();
      this.host.forget(key);
      this.host.repaint();
      return null;
    }
    source.lastUsed = performance.now();
    return await (source.picture?.source ?? source.underlay?.source)?.(level, x, y) ?? null;
  }

  private sourceOf(entry: Entry): Source {
    const found = this.sources.get(entry.key);
    if (found !== undefined) return found;
    const controller = new AbortController();
    const made: Source = {
      controller,
      ready: Promise.resolve(false),
      lastUsed: performance.now(),
      size: null,
      picture: null,
      underlay: null,
      layersOff: '',
      lines: null,
      linesAsked: false,
      bitonal: null,
      disposed: false,
    };
    (made as { ready: Promise<boolean> }).ready = this.open(entry, made).catch(() => {
      this.note(entry, { kind: 'unavailable', reason: 'failed' });
      return false;
    });
    this.sources.set(entry.key, made);
    return made;
  }

  private async open(entry: Entry, source: Source): Promise<boolean> {
    const { item, file } = entry;
    const drawingKey = this.host.drawingKey();
    const options = {
      onNote: (note: PictureNote) => this.note(entry, note),
      // The source began to answer another way: what the renderer asked of the old one is asked again.
      onSwitch: () => {
        this.host.forget(entry.key);
        this.host.repaint();
      },
    };
    if (item.kind === 'image') {
      let picture = await openPicture({ drawingKey, file }, source.controller.signal, options);
      // A kind the browser cannot decode (a compressed TIFF) is decoded here, and cut as any other picture.
      if (picture === null && /\.tiff?$/i.test(file.name) && !source.controller.signal.aborted) {
        try {
          const response = await fetch(file.download, { credentials: 'same-origin', signal: source.controller.signal });
          if (response.ok) picture = await openPicture({ drawingKey, file, bitmap: await decodeTiffToBitmap(await response.blob()) }, source.controller.signal, options);
          if (picture !== null) this.dynamic.delete(entry.key);
        } catch {
          this.note(entry, { kind: 'unavailable', reason: 'undecodable' });
        }
      }
      if (source.disposed || source.controller.signal.aborted) {
        picture?.dispose();
        return false;
      }
      if (picture === null) return false;
      source.picture = picture;
      source.size = { pixelsWide: picture.width, pixelsHigh: picture.height };
      // Only a picture the drawing wants see-through needs to know: its header is read apart from the pixels.
      if (item.seeThrough === true) {
        void isBitonalFile(file, source.controller.signal).then((bitonal) => {
          source.bitonal = bitonal;
          if (!source.disposed) this.changed();
        });
      }
      return true;
    }
    const underlay = await openPdfUnderlay({ drawingKey, file, page: item.page }, source.controller.signal, {
      ...options,
      background: 'paper',
      askPassword: (reason) => this.askPassword(displayName(item), reason),
    });
    if (source.disposed || source.controller.signal.aborted) {
      underlay?.dispose();
      return false;
    }
    if (underlay === null) {
      this.note(entry, { kind: 'unavailable', reason: 'failed' });
      return false;
    }
    source.underlay = underlay;
    source.size = { pixelsWide: underlay.pixelWidth, pixelsHigh: underlay.pixelHeight, pageWidth: underlay.pageWidth, pageHeight: underlay.pageHeight };
    this.applyLayers(entry.key, source, item);
    return true;
  }

  /** A PDF's layers switched off, as the underlay says: the page is drawn again without them, and so are its lines. */
  private applyLayers(key: string, source: Source, item: PictureItem): void {
    const underlay = source.underlay;
    if (underlay === null) return;
    const signature = [...item.layersOff].sort().join('\n');
    if (signature === source.layersOff) return;
    source.layersOff = signature;
    underlay.setLayersOff(item.layersOff);
    source.lines = null;
    source.linesAsked = false;
    this.host.forget(key);
    this.host.repaint();
  }

  private askLines(source: Source): void {
    if (source.linesAsked || source.underlay === null) return;
    source.linesAsked = true;
    const underlay = source.underlay;
    void underlay
      .pageLines()
      .then((lines) => {
        if (source.disposed) return;
        source.lines = lines;
      })
      .catch(() => {
        source.lines = { lines: new Float32Array(0), near: () => [] };
      });
  }

  private askPassword(name: string, reason: 'needed' | 'wrong'): Promise<string | null> {
    return new Promise((resolve) => {
      this.password.set({
        name,
        reason,
        answer: (password) => {
          this.password.set(null);
          resolve(password);
        },
      });
    });
  }

  /** Lets go of a source: its bitmaps and its page. `gpu` also tells the renderer to drop the tiles it holds of it. */
  private dispose(key: string, gpu: boolean): void {
    const source = this.sources.get(key);
    if (source === undefined) return;
    source.disposed = true;
    source.controller.abort();
    source.picture?.dispose();
    source.underlay?.dispose();
    this.sources.delete(key);
    if (gpu) this.host.forget(key);
  }

  /**
   * Keeps no more sources open than the machine should: those nobody asked a tile of lately go first. Their tiles on the GPU stay
   * (the renderer has its own budget); a picture that is asked for again is opened again.
   */
  trim(now = performance.now(), phone = isPhone()): void {
    const limit = phone ? OPEN_AT_ONCE_PHONE : OPEN_AT_ONCE;
    if (this.sources.size <= limit) return;
    const idle = [...this.sources.entries()].filter(([, s]) => now - s.lastUsed > IDLE_MS).sort((a, b) => a[1].lastUsed - b[1].lastUsed);
    for (const [key] of idle) {
      if (this.sources.size <= limit) break;
      this.dispose(key, false);
    }
  }

  /** How many pictures are open, for the checks. */
  get openCount(): number {
    return this.sources.size;
  }
}

/** The underlay as `underlaySnaps` reads it: where a page's origin is, how it is turned and scaled, from the matrix of its page units. */
function pagePlace(item: PictureItem): { insertPoint: XYZ; rotation: number; xScale: number; yScale: number } | null {
  const [a, b, c, d, e, f] = item.matrix;
  const xScale = Math.hypot(a, b);
  const yScale = Math.hypot(c, d);
  if (!(xScale > 0) || !(yScale > 0)) return null;
  return { insertPoint: new XYZ(e, f, 0), rotation: Math.atan2(b, a), xScale, yScale };
}

/** Whether a world point is over the page (with the radius to spare): a page's lines are only made for a cursor that is there. */
function overPage(place: NonNullable<ReturnType<typeof pagePlace>>, world: readonly [number, number], radius: number, underlay: Pick<PdfUnderlay, 'pageWidth' | 'pageHeight'>): boolean {
  const [dx, dy] = [world[0] - place.insertPoint.x, world[1] - place.insertPoint.y];
  const [c, s] = [Math.cos(place.rotation), Math.sin(place.rotation)];
  const [px, py] = [(c * dx + s * dy) / place.xScale, (-s * dx + c * dy) / place.yScale];
  const [rx, ry] = [radius / place.xScale, radius / place.yScale];
  return px >= -rx && py >= -ry && px <= underlay.pageWidth + rx && py <= underlay.pageHeight + ry;
}

export type { TileFn };
