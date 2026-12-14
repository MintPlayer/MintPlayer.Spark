import { planView, TiledView, VIEW_BUDGETS, viewIndexOf, type Tile, type TiledViewFrame, type ViewEvictor, type ViewRect } from '@mintplayer/mercator-render';
import type { OpenedLayout } from '../view.protocol';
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
}

export class LightModel {
  private tiled: TiledView | null = null;
  private owner = '';
  // The cells, by their number in the layout, that the light frames lacked and that the page has asked the worker for.
  private readonly wanted = new Set<number>();
  // Model space's edit layer as the worker last sent it, by owner: a light copy is made of it when a sheet needs one.
  private readonly edits = new Map<string, readonly Tile[]>();

  constructor(private readonly renderer: () => TileSets | null) {}

  /** The light copy's tiles for the layout, made when the first sheet shows it. */
  private tilesOf(model: OpenedLayout): TiledView | null {
    const renderer = this.renderer();
    if (renderer === null) return null;
    if (this.tiled !== null && this.owner !== model.owner) this.release();
    if (this.tiled === null) {
      this.owner = model.owner;
      // Not a raster of it: those are drawn for the dark screen, so every node is drawn from its vectors.
      this.tiled = new TiledView(viewIndexOf(model.cells, []), renderer, { vertexBytes: VIEW_BUDGETS.vertexBytes / 2, rasterBytes: 0 }, `light/${model.owner}/`);
      for (const [owner, tiles] of this.edits) renderer.setTileSet(lightEditKey(owner), lightTiles(tiles));
    }
    return this.tiled;
  }

  /** Lets go of every light cell: the last sheet was closed (a sheet off the screen holds no tiles, D90). */
  release(): void {
    this.tiled?.release();
    this.tiled = null;
    this.wanted.clear();
    const renderer = this.renderer();
    if (renderer !== null) for (const owner of this.edits.keys()) renderer.deleteTileSet(lightEditKey(owner));
  }

  /**
   * The frames of what a layout's views show, one per rectangle of model space, with the cells they lack in `missingCells`. They are
   * planned over the light copy's own index, which has no rasters, so every tile is drawn from its cells.
   */
  frames(model: OpenedLayout, rects: readonly ViewRect[], margin: number): TiledViewFrame[] {
    const tiled = this.tilesOf(model);
    if (tiled === null || rects.length === 0) return rects.map(() => ({ frame: { rasters: [], vectors: { squares: [], sets: [] } }, drawnCells: [], missingCells: [], missingRasters: [] }));
    const frames = tiled.frames(rects.map((rect) => planView(tiled.index, rect, margin)));
    for (const frame of frames) for (const cell of frame.missingCells) this.wanted.add(cell);
    return frames.map((frame) => ({ ...frame, frame: { ...frame.frame, background: 'light' as const } }));
  }

  /** A model cell arrived: its light copy is made when a view shows it, or already held it (the cell was drawn again). */
  modelCell(local: number, tiles: readonly Tile[]): void {
    const renderer = this.renderer();
    if (renderer === null || this.tiled === null) return;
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
