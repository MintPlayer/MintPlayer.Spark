import { planView, TiledView, VIEW_BUDGETS, viewIndexOf, type Tile, type TiledViewFrame, type ViewEvictor, type ViewRect } from '@mintplayer/mercator-render';
import type { OpenedLayout, ViewRequest } from '../view.protocol';
import { lightTiles } from './light-tiles';

// Model space seen through the views of a sheet (annotation PRD D9, M5). A sheet is white paper, so model space is drawn through its
// views for a light background, which the cells' tiles are not (they were drawn for the dark screen). The page therefore keeps a
// light copy of the cells that a view needs, beside the dark one model space's own pane uses: the same cells (a view never asks the
// worker for a cell twice more than the page already did), their tiles with white made black (`light-tiles.ts`), and no rasters,
// whose pixels are baked for the dark screen. Only the cells that a view shows are held. The paper's own cells are shown through
// the same light conversion, so they need no copy: a sheet's pane holds only that.

/** The renderer's name for the edit layer of a layout (the viewer's, `edits:<owner>`). */
const editKey = (owner: string): string => `edits:${owner}`;

/** The key of the light copy of model space's edit layer. */
export const lightEditKey = (owner: string): string => `${editKey(owner)}:light`;

/** What a renderer does with tile sets: the viewer's `Renderer`. */
export interface TileSets extends ViewEvictor {
  setTileSet(key: string, tiles: readonly Tile[]): void;
  tileSetBytes(key: string): number;
  setRaster(key: string, image: TexImageSource & { width: number; height: number }, layer?: TexImageSource & { width: number; height: number }): void;
  rasterBytesOf(key: string): number;
}

export class LightModel {
  private tiled: TiledView | null = null;
  private owner = '';
  // The cells, by their number in the layout, that the light frames lacked and that the page has asked the worker for.
  private readonly wanted = new Set<number>();
  // The same for the rasters, by `cellKey`.
  private readonly wantedRasters = new Set<string>();
  // Model space's edit layer as the worker last sent it, by owner: a light copy is made of it when a sheet needs one.
  private readonly edits = new Map<string, readonly Tile[]>();

  // The same cells drawn for a view with a correction factor (D22), one copy per factor: the worker draws them again with it, on request.
  private readonly corrected = new Map<number, { tiled: TiledView; asked: Set<number> }>();

  constructor(
    private readonly renderer: () => TileSets | null,
    private readonly send: (request: ViewRequest) => void,
  ) {}

  /** The light copy's tiles for the layout, made when the first sheet shows it. */
  private tilesOf(model: OpenedLayout): TiledView | null {
    const renderer = this.renderer();
    if (renderer === null) return null;
    if (this.tiled !== null && this.owner !== model.owner) this.release();
    if (this.tiled === null) {
      this.owner = model.owner;
      // The coarse levels are the layout's own rasters, drawn for the dark screen: the raster shader turns their white (a colour of its own) black
      // and gives the layer's colour from the light layer state, so a sheet over a big model draws a few tiles, not every shape.
      this.tiled = new TiledView(viewIndexOf(model.cells, model.rasters), renderer, { vertexBytes: VIEW_BUDGETS.vertexBytes / 2, rasterBytes: VIEW_BUDGETS.rasterBytes / 2 }, `light/${model.owner}/`);
      for (const [owner, tiles] of this.edits) renderer.setTileSet(lightEditKey(owner), lightTiles(tiles));
    }
    return this.tiled;
  }

  /** Lets go of every light cell: the last sheet was closed (a sheet off the screen holds no tiles, D90). */
  release(): void {
    this.tiled?.release();
    this.tiled = null;
    this.wanted.clear();
    this.wantedRasters.clear();
    for (const group of this.corrected.values()) group.tiled.release();
    this.corrected.clear();
    const renderer = this.renderer();
    if (renderer !== null) for (const owner of this.edits.keys()) renderer.deleteTileSet(lightEditKey(owner));
  }

  private groupOf(model: OpenedLayout, correction: number): { tiled: TiledView; asked: Set<number> } | null {
    const renderer = this.renderer();
    if (renderer === null) return null;
    let group = this.corrected.get(correction);
    if (group === undefined) {
      group = { tiled: new TiledView(viewIndexOf(model.cells, []), renderer, { vertexBytes: VIEW_BUDGETS.vertexBytes / 4, rasterBytes: 0 }, `light/${model.owner}/x${correction}/`), asked: new Set() };
      this.corrected.set(correction, group);
    }
    return group;
  }

  /**
   * The frames of what a layout's views show, one per view, with the cells they lack in `missingCells`. They are planned over the light
   * copy's own index, which has no rasters, so every tile is drawn from its cells. A view with a correction factor (D22) draws cells made
   * with it: those the worker is asked for by `correctedCells`, so their lack is not the page's `want` list's.
   */
  frames(model: OpenedLayout, views: readonly { rect: ViewRect; correction: number }[], margin: number): TiledViewFrame[] {
    const tiled = this.tilesOf(model);
    const none = (): TiledViewFrame => ({ frame: { rasters: [], vectors: { squares: [], sets: [] } }, drawnCells: [], missingCells: [], missingRasters: [] });
    if (tiled === null || views.length === 0) return views.map(none);
    const out: TiledViewFrame[] = views.map(none);
    const byFactor = new Map<number, number[]>();
    views.forEach((view, i) => byFactor.set(view.correction, [...(byFactor.get(view.correction) ?? []), i]));
    for (const [correction, indices] of byFactor) {
      const group = correction === 1 ? null : this.groupOf(model, correction);
      const own = group?.tiled ?? tiled;
      const frames = own.frames(indices.map((i) => planView(own.index, views[i].rect, margin)));
      const lacking = new Set<number>();
      frames.forEach((frame, k) => {
        if (group === null) for (const key of frame.missingRasters) this.wantedRasters.add(key);
        for (const cell of frame.missingCells) {
          if (group === null) this.wanted.add(cell);
          else if (!group.asked.has(cell)) lacking.add(cell);
        }
        out[indices[k]] = { ...frame, missingCells: group === null ? frame.missingCells : [], frame: { ...frame.frame, background: 'light' as const } };
      });
      if (group !== null && lacking.size > 0) {
        for (const cell of lacking) group.asked.add(cell);
        this.send({ type: 'correctedCells', correction, cells: [...lacking] });
      }
    }
    return out;
  }

  /** Cells the worker drew with a correction factor: held beside the others, for the views that have it. */
  correctedCells(correction: number, cells: readonly { cell: number; tiles: readonly Tile[] }[]): void {
    const renderer = this.renderer();
    const group = this.corrected.get(correction);
    if (renderer === null || group === undefined) return;
    for (const { cell, tiles } of cells) {
      const key = group.tiled.setKey(cell);
      renderer.setTileSet(key, lightTiles(tiles));
      group.tiled.cellLoaded(cell, renderer.tileSetBytes(key));
      group.asked.delete(cell);
    }
  }

  /** A stored raster arrived (`cellKey`): the light copy holds it too, for a sheet draws it under its own key, from the same image. */
  rasterLoaded(key: string, image: TexImageSource & { width: number; height: number }, layer: TexImageSource & { width: number; height: number }): void {
    const renderer = this.renderer();
    if (renderer === null || this.tiled === null) return;
    if (!this.wantedRasters.has(key) && !this.tiled.hasRaster(key)) return;
    const name = this.tiled.rasterKey(key);
    renderer.setRaster(name, image, layer);
    this.tiled.rasterLoaded(key, renderer.rasterBytesOf(name));
    this.wantedRasters.delete(key);
  }

  /** A save drew a raster again, or removed it (annotation PRD D9): as for the dark view. */
  rasterChanged(key: string, stored: boolean): void {
    this.tiled?.rasterChanged(key, stored);
  }

  /** A model cell arrived: its light copy is made when a view shows it, or already held it (the cell was drawn again). */
  modelCell(local: number, tiles: readonly Tile[]): void {
    const renderer = this.renderer();
    if (renderer === null) return;
    // A cell drawn again (an edit, a font that arrived) is drawn again for the views that correct it too.
    for (const [correction, group] of this.corrected) {
      if (!group.tiled.hasCell(local) || group.asked.has(local)) continue;
      group.asked.add(local);
      this.send({ type: 'correctedCells', correction, cells: [local] });
    }
    if (this.tiled === null) return;
    if (!this.wanted.has(local) && !this.tiled.hasCell(local)) return;
    const key = this.tiled.setKey(local);
    renderer.setTileSet(key, lightTiles(tiles));
    this.tiled.cellLoaded(local, renderer.tileSetBytes(key));
    this.wanted.delete(local);
  }

  /**
   * An edit layer arrived (or went, with no tiles). Model space's goes to the dark screen as it is, and, when a sheet shows model space,
   * as a light copy too; a paper layout's own is drawn for a light background only, under the usual key.
   */
  editLayer(renderer: TileSets, owner: string, tiles: readonly Tile[], model: boolean): void {
    const key = editKey(owner);
    if (!model) {
      if (tiles.length === 0) renderer.deleteTileSet(key);
      else renderer.setTileSet(key, lightTiles(tiles));
      return;
    }
    if (tiles.length === 0) {
      renderer.deleteTileSet(key);
      renderer.deleteTileSet(lightEditKey(owner));
      this.edits.delete(owner);
      return;
    }
    renderer.setTileSet(key, tiles);
    this.edits.set(owner, tiles);
    if (this.tiled !== null) renderer.setTileSet(lightEditKey(owner), lightTiles(tiles));
  }
}
