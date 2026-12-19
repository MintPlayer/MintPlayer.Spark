import {
  addEntitiesCommand,
  boardCopperLayers,
  boardSpace,
  copperLayersOf,
  currentLayer,
  layerOfRole,
  LwPolyline,
  LwPolylineVertex,
  newEntitiesCommand,
  PcbLayer,
  PcbLayerRole,
  recordValueOf,
  XY,
  type CadDocument,
  type Command,
  type Layer,
  type PcbBoard,
  type PcbDesign,
  type RecordObject,
  type RecordValue,
} from '@mintplayer/mercator-cad';
import type { PolylineVertex } from '@mintplayer/mercator-core';
import { mmToOunces, ouncesToMm, stackPlan, type BoardSetup, type BoardStack, type CopperLayerFacts } from '@mintplayer/mercator-snap';
import { emptyCommand, HEAD_PLACE, hexOf, joined, type StylesHost } from '../styles/styles-host';
import { newLayer } from '../points/survey-setup';

// A board's stack and edge in the worker (docs/mercator_pcb_PRD.md §5.6 B1, D9): what BOARDSETUP shows, the command that makes the
// stack a preset's, and OUTLINE's polyline. The drawing has the copper layers of the thickest board (multi-board PRD D5), so its layers are
// added, numbered again from the top, or taken away when they hold nothing, for all the boards together.

const COPPER_MARK = (handle: string): string => `"layer":{"$h":"${handle}"}`;

/** The handles of the layers among `handles` that hold anything: a shape on a board or a sheet, or in `space` alone; in a cell or the edit layer. */
async function layersInUse(host: StylesHost, handles: readonly string[], space: string | null): Promise<Set<string>> {
  const { view } = host;
  const used = new Set<string>();
  for (const cell of view.cells) {
    if (used.size === handles.length) break;
    if (space !== null && cell.owner !== space) continue;
    const text = await host.cellText(cell.name);
    for (const handle of handles) if (!used.has(handle) && text.includes(COPPER_MARK(handle))) used.add(handle);
  }
  for (const owner of view.layoutOwners) {
    if (space !== null && owner !== space) continue;
    for (const { handle } of view.builder.placesOf(owner, null)) {
      const layer = view.builder.record(handle)?.['layer'] as { $h?: string } | undefined;
      if (layer?.$h !== undefined && handles.includes(layer.$h)) used.add(layer.$h);
    }
  }
  return used;
}

/** Copper layers, top to bottom, with whether they hold anything (in `space`, or anywhere when it is null). */
async function copperFacts(host: StylesHost, layers: readonly Layer[], space: string | null): Promise<CopperLayerFacts[]> {
  const used = await layersInUse(host, layers.map(({ handle }) => hexOf(handle)), space);
  return layers.map((layer, copper) => ({ handle: hexOf(layer.handle), name: layer.name, copper, used: used.has(hexOf(layer.handle)) }));
}

/** How thick a board's copper is on one of its layers: its own, else the layer's. */
export const copperThicknessOf = (board: PcbBoard, layer: Layer | undefined, copper: number): number => {
  const own = board.copperThickness[copper] ?? 0;
  return own > 0 ? own : (layer?.pcb?.copperThickness ?? 0);
};

const boardOwnerOf = (document: CadDocument, board: PcbBoard): string => {
  const space = boardSpace(document, board);
  return space === null ? '' : hexOf(space.handle);
};

/** What BOARDSETUP shows (B1): the board's copper layers with their weights, its thickness and its finish. */
export async function boardStack(host: StylesHost, document: CadDocument, board: PcbBoard): Promise<BoardStack> {
  const layers = boardCopperLayers(document, board);
  const facts = await copperFacts(host, layers, boardOwnerOf(document, board));
  return {
    layers: facts.map((layer, copper) => ({ ...layer, ounces: mmToOunces(copperThicknessOf(board, layers[copper], copper)) })),
    thickness: board.rules.boardThickness,
    finish: board.rules.surfaceFinish,
  };
}

const pcbLayer = (copper: number, copperThickness: number): RecordValue => recordValueOf(Object.assign(new PcbLayer(), { role: PcbLayerRole.Copper, copper, copperThickness }));

/** How many copper layers a board gets that asks for `wanted`: more, when it has something on a layer that would go. `kept` names those. */
export function copperCountFor(layers: readonly CopperLayerFacts[], wanted: number): { count: number; kept: string[] } {
  const last = layers.length - 1;
  if (wanted > last) return { count: wanted, kept: [] };
  // The bottom stays the bottom, unless the board keeps one side only; the inner layers go from the deepest up.
  const inner = Math.max(-1, ...layers.slice(0, last).map((layer, copper) => (copper > 0 && copper > wanted - 2 && layer.used ? copper : -1)));
  const bottom = wanted === 1 && layers[last].used;
  const count = inner > 0 ? inner + 2 : bottom ? 2 : wanted;
  return { count, kept: layers.filter((layer, copper) => layer.used && copper > 0 && (copper === last ? wanted === 1 : copper > wanted - 2)).map(({ name }) => name) };
}

/**
 * The command that makes a board's stack `setup`'s (B1): the layers the thickest board now wants added, every copper layer at its place from
 * the top, and the empty ones no board has taken away; the board's layers, their weights, its thickness and its finish in the design (the
 * caller stores the design). `kept` names the layers that stay because they hold something.
 */
export async function stackCommand(host: StylesHost, document: CadDocument, design: PcbDesign, board: PcbBoard, setup: BoardSetup, name: string): Promise<{ command: Command; kept: readonly string[] }> {
  const { view } = host;
  const own = boardCopperLayers(document, board);
  const { count, kept } = copperCountFor(await copperFacts(host, own, boardOwnerOf(document, board)), setup.copper);
  const thickness = new Map(own.map((layer, copper) => [layer.name, copperThicknessOf(board, layer, copper)]));
  // A board that says "all of them" says how many that is, before there are more.
  for (const other of design.boards) if (other.copperLayers === 0) other.copperLayers = copperLayersOf(document).length;
  const others = design.boards.filter((other) => other !== board).map((other) => boardCopperLayers(document, other).length);
  const existing = copperLayersOf(document);
  const plan = stackPlan(await copperFacts(host, existing, null), Math.max(count, ...others));
  const ounces = new Map(setup.weights.map(({ name: layer, ounces: weight }) => [layer, weight]));
  const weightOf = (layer: string): number => ounces.get(layer) ?? mmToOunces(thickness.get(layer) ?? 0);
  let command = emptyCommand(name);

  for (const { name: layer, copper } of plan.add) {
    command = joined(
      command,
      newLayer(host, name, layer, (record) => ({ ...record, pcb: pcbLayer(copper, ouncesToMm(weightOf(layer))) })),
    );
  }
  const places = new Map(plan.renumber.map(({ handle, copper }) => [handle, copper]));
  for (const layer of existing) {
    const handle = hexOf(layer.handle);
    const copper = places.get(handle);
    const record = view.layerRecords.get(handle);
    if (copper === undefined || copper === layer.pcb!.copper || record === undefined) continue;
    view.saves.loaded(handle, HEAD_PLACE);
    const changed = { ...record, pcb: pcbLayer(copper, layer.pcb!.copperThickness) };
    const step: Command = { name, operations: [{ op: 'put', handle, record: changed }], inverses: [{ op: 'put', handle, record }] };
    host.prepare(step);
    command = joined(command, step);
  }
  if (plan.remove.length > 0) command = joined(command, removeLayers(host, plan.remove, name));

  board.copperLayers = count;
  const stack = plan.stack.length <= count ? plan.stack : count === 1 ? [plan.stack[0]] : [...plan.stack.slice(0, count - 1), plan.stack[plan.stack.length - 1]];
  board.copperThickness = stack.map((layer) => ouncesToMm(weightOf(layer)));
  board.rules.boardThickness = setup.thickness;
  board.rules.surfaceFinish = setup.finish;
  return { command, kept };
}

/** The command that takes empty layers away: their records, and the table without them, its names indexed again. */
function removeLayers(host: StylesHost, handles: readonly string[], name: string): Command {
  const { view } = host;
  const table = view.layerRecords.get(view.layersHandle);
  if (table === undefined) return emptyCommand(name);
  const items = (Array.isArray(table['items']) ? (table['items'] as { $h: string }[]) : []).filter((item) => !handles.includes(item.$h));
  const byName = items.map((item, at): [string, RecordValue] => [String(view.layerRecords.get(item.$h)?.['name'] ?? '').toUpperCase(), at]);
  const changed: RecordObject = { ...table, items, byName: { $m: byName } };
  view.saves.loaded(view.layersHandle, HEAD_PLACE);
  const removed = handles.flatMap((handle) => {
    const record = view.layerRecords.get(handle);
    if (record === undefined) return [];
    view.saves.loaded(handle, HEAD_PLACE);
    return [[handle, record] as const];
  });
  const command: Command = {
    name,
    operations: [{ op: 'put', handle: view.layersHandle, record: changed }, ...removed.map(([handle]) => ({ op: 'remove' as const, handle }))],
    inverses: [...removed.map(([handle, record]) => ({ op: 'put' as const, handle, record })), { op: 'put', handle: view.layersHandle, record: table }],
  };
  host.prepare(command);
  return command;
}

/** OUTLINE's polyline (B1): closed, on the outline layer, on the board. */
export function outlineCommand(host: StylesHost, document: CadDocument, board: PcbBoard, vertices: readonly PolylineVertex[], name: string): Command {
  const { view } = host;
  const space = boardSpace(document, board);
  if (space === null) return emptyCommand(name);
  const edge = new LwPolyline();
  for (const [x, y, bulge] of vertices) edge.vertices.push(Object.assign(new LwPolylineVertex(new XY(x, y)), { bulge }));
  edge.isClosed = true;
  const layer = layerOfRole(document, PcbLayerRole.Outline) ?? currentLayer(document);
  addEntitiesCommand(name, [edge], space, layer, view.seed);
  const added = newEntitiesCommand(name, [edge]);
  host.placeNew(hexOf(space.handle), document, [edge], added.operations);
  return added;
}
