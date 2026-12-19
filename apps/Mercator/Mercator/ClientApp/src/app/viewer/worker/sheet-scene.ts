import { AttributeBase, boardOfOwner, MText, TextEntity, Viewport, type CadDocument, type Command, type Layout } from '@mintplayer/mercator-cad';
import { buildScene, sheetOf, viewportViewOf, type Tile } from '@mintplayer/mercator-render';
import { editDocument, entityByKey, sheetsOf, unitsPerMetreOfDocument, viewportScaleOf } from '@mintplayer/mercator-snap';
import { mmPerUnitOf, type SheetInfo, type SheetViewInfo, type ViewEdit } from '../sheets/sheet-info';
import { placeLoadedRecords, placeOperations } from './sheet-modify';
import { applyViewEdit } from './view-edit';
import type { StylesHost } from '../styles/styles-host';
import type { ViewRequest } from '../view.protocol';

// The worker's side of the sheet on the screen (annotation PRD D9, D10, D22; M5): what the page needs to draw a layout as white paper
// with its views, the edit of a view by hand (one command, one undo step), and the vector texts of tiles with large letters (D2).

const hex = (handle: number): string => handle.toString(16).toUpperCase();

/** The layout a paper block belongs to: the sheet whose block it is, or for a DXF the layout the block record names. None for a board's space. */
export function layoutOfOwner(document: CadDocument, owner: string): Layout | null {
  const own = sheetsOf(document).find((layout) => layout.associatedBlock !== null && hex(layout.associatedBlock.handle) === owner);
  if (own !== undefined) return own;
  if (boardOfOwner(document, owner) !== null) return null;
  const block = document.blockRecords.entries().find((record) => hex(record.handle) === owner);
  return block === undefined ? null : (document.layouts().find((layout) => layout.handle === block.layoutHandle) ?? null);
}

/** The millimetres a paper unit is on the sheet whose paper block is `owner`; 1 for the model, or a sheet in mm (the property tables' `paperMmPerUnit`). */
export function paperMmPerUnitOf(document: CadDocument, owner: string): number {
  const layout = layoutOfOwner(document, owner);
  const sheet = layout === null ? null : sheetOf(layout);
  return sheet === null ? 1 : mmPerUnitOf(sheet);
}

/** A sheet's views: the viewports of its paper block but the first, which is the paper space's own (`viewsOf` of the snap library). */
export function viewportsOf(document: CadDocument, owner: string): Viewport[] {
  const block = document.blockRecords.entries().find((record) => hex(record.handle) === owner);
  return (block?.entities ?? []).filter((entity): entity is Viewport => entity instanceof Viewport).slice(1);
}

/** The paper and the views of the sheet whose paper block is `owner`. */
export async function sheetInfoOf(host: StylesHost, owner: string): Promise<SheetInfo> {
  const document = (await host.freshDocument?.(owner, [])) as CadDocument;
  const layout = layoutOfOwner(document, owner);
  const unitsPerMetre = unitsPerMetreOfDocument(document);
  const sheet = layout === null ? null : sheetOf(layout);
  const mmPerUnit = sheet === null ? 1 : mmPerUnitOf(sheet);
  const views = viewportsOf(document, owner).map((viewport): SheetViewInfo => {
    const view = viewportViewOf(viewport);
    return {
      handle: hex(viewport.handle),
      view,
      box: view?.box ?? [viewport.center.x - viewport.width / 2, viewport.center.y - viewport.height / 2, viewport.center.x + viewport.width / 2, viewport.center.y + viewport.height / 2],
      locked: (viewport.status & 16384) !== 0,
      on: view !== null,
      plotted: viewport.layer?.plotFlag ?? true,
      scale: viewportScaleOf(viewport, 0.001 * unitsPerMetre, mmPerUnit),
    };
  });
  return {
    sheet,
    views,
    unitsPerMetre,
  };
}

/** A view edited by hand, stored as one undoable command; the page then gets the sheet as it is. */
export async function viewEdit(host: StylesHost, request: { owner: string; name: string; handle: string; edit: ViewEdit }): Promise<void> {
  const started = performance.now();
  const said: string[] = [];
  const refuse = async (reason: string): Promise<void> => {
    said.push(`view${reason.charAt(0).toUpperCase()}${reason.slice(1)}`);
    await host.applyEdit([], [], started, [], said);
  };
  const document = (await host.freshDocument?.(request.owner, [request.handle])) as CadDocument;
  document.header.handleSeed = Math.max(document.header.handleSeed, host.view.seed.value);
  const seed = document.header.handleSeed;
  const found = entityByKey(document, request.handle);
  if (found === null || !(found.entity instanceof Viewport) || !viewportsOf(document, request.owner).includes(found.entity)) return refuse('unknownView');
  const viewport = found.entity;
  const planned = editDocument(request.name, document, () => applyViewEdit(viewport, request.edit));
  if ('refused' in planned) return refuse(planned.refused);
  const command: Command = planned;
  host.view.seed.raise(document.header.handleSeed);
  if (command.operations.length === 0) return host.applyEdit([], [], started, [], said);
  await placeLoadedRecords(host, command, seed);
  placeOperations(host, command.operations, seed, document);
  const recorded = host.recorded(await host.associated(request.owner, command));
  await host.applyEdit(recorded.operations, [request.owner], started, [], said);
}

/** The ArrayBuffers a tile holds, to hand over to the page. */
export function tileBuffers(tile: Tile): ArrayBuffer[] {
  const arrays = [tile.segments, tile.segmentBytes, tile.arcs, tile.arcBytes, tile.points, tile.pointBytes, tile.glyphs, tile.glyphBytes, tile.hatchVertices, tile.hatchBytes, tile.hatchSpacing, tile.hatchIndices];
  return arrays.map((array) => array.buffer as ArrayBuffer);
}

/**
 * The texts of tiles whose letters are too large for the glyph atlas (annotation PRD D2): the texts of the cells those tiles belong
 * to, as vectors (outline fonts as shapes, stroke fonts as lines), cut to the tiles asked for. The renderer draws such a tile from this
 * twin, without its atlas glyphs.
 */
export async function textTwinTiles(host: StylesHost, cells: readonly number[], keys: readonly string[]): Promise<Tile[]> {
  const { view } = host;
  const names = cells.map((cell) => view.cells[cell]?.name).filter((name): name is string => name !== undefined);
  if (names.length === 0 || keys.length === 0) return [];
  const keyed = await Promise.all(names.map(async (key) => ({ key, records: await host.cellRecords(key) })));
  const { document, entities } = view.builder.entities(keyed);
  const texts = entities.flat().map(([, entity]) => entity).filter((entity) => entity instanceof TextEntity || entity instanceof MText || entity instanceof AttributeBase);
  if (texts.length === 0) return [];
  const wanted = new Set(keys);
  return buildScene(document, { glyphs: view.atlas, text: view.fonts.engine, vectorText: true, layers: 'all' }, texts).tiles.filter((tile) => wanted.has(tile.key));
}

/**
 * Cells drawn again with a view's correction factor (annotation PRD D22): a text's height and a line's weight divided by it, as the library's
 * `correction` option does. They are made from the cells as the worker has them now, apart from the dark ones the pane of model space draws.
 */
export async function correctedCells(host: StylesHost, correction: number, cells: readonly number[]): Promise<{ cell: number; tiles: Tile[] }[]> {
  const { view } = host;
  const made: { cell: number; tiles: Tile[] }[] = [];
  for (const cell of cells) {
    const name = view.cells[cell]?.name;
    if (name === undefined) continue;
    const { document, entities } = view.builder.entities([{ key: name, records: await host.cellRecords(name) }]);
    const scene = buildScene(document, { glyphs: view.atlas, text: view.fonts.engine, layers: 'all', instanceSymbols: true, correction }, entities[0].map(([, entity]) => entity));
    made.push({ cell, tiles: scene.tiles });
  }
  return made;
}

/** The page's requests about a sheet (view.protocol.ts), answered in the order the edits come. */
export async function sheetScene(host: StylesHost, data: Extract<ViewRequest, { type: 'sheetInfo' | 'viewEdit' | 'textTwins' | 'correctedCells' }>): Promise<void> {
  if (data.type === 'correctedCells') {
    const cells = await correctedCells(host, data.correction, data.cells);
    host.post({ type: 'correctedCells', correction: data.correction, cells }, cells.flatMap(({ tiles }) => tiles.flatMap(tileBuffers)));
    return;
  }
  if (data.type === 'textTwins') {
    const tiles = await textTwinTiles(host, data.cells, data.tiles);
    host.post({ type: 'textTwins', seq: data.seq, tiles }, tiles.flatMap(tileBuffers));
    return;
  }
  if (data.type === 'viewEdit') await viewEdit(host, data);
  // After an edit too: the page draws the sheet as the document has it.
  host.post({ type: 'sheetInfo', owner: data.owner, info: await sheetInfoOf(host, data.owner) });
}
