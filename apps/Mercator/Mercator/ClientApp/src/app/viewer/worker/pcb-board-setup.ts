import {
  addEntitiesCommand,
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
  type PcbDesign,
  type RecordObject,
  type RecordValue,
} from '@mintplayer/mercator-cad';
import type { PolylineVertex } from '@mintplayer/mercator-core';
import { mmToOunces, ouncesToMm, stackPlan, type BoardSetup, type BoardStack, type CopperLayerFacts } from '@mintplayer/mercator-snap';
import { emptyCommand, HEAD_PLACE, hexOf, joined, type StylesHost } from '../styles/styles-host';
import { newLayer } from '../points/survey-setup';

// The board's stack and edge in the worker (docs/mercator_pcb_PRD.md §5.6 B1, D9): what BOARDSETUP shows, the command that makes the
// stack a preset's (its layers added, numbered again from the top, or taken away when they hold nothing), and OUTLINE's polyline.

const COPPER_MARK = (handle: string): string => `"layer":{"$h":"${handle}"}`;

/** The handles of the layers among `handles` that hold anything: a shape on the board or a sheet, in a cell or the edit layer. */
async function layersInUse(host: StylesHost, handles: readonly string[]): Promise<Set<string>> {
  const { view } = host;
  const used = new Set<string>();
  for (const cell of view.cells) {
    if (used.size === handles.length) break;
    const text = await host.cellText(cell.name);
    for (const handle of handles) if (!used.has(handle) && text.includes(COPPER_MARK(handle))) used.add(handle);
  }
  for (const owner of view.layoutOwners) {
    for (const { handle } of view.builder.placesOf(owner, null)) {
      const layer = view.builder.record(handle)?.['layer'] as { $h?: string } | undefined;
      if (layer?.$h !== undefined && handles.includes(layer.$h)) used.add(layer.$h);
    }
  }
  return used;
}

/** The copper layers of the design, top to bottom, with whether they hold anything. */
async function copperLayers(host: StylesHost, document: CadDocument): Promise<(CopperLayerFacts & { readonly thickness: number })[]> {
  const copper = document.layers
    .entries()
    .filter((layer) => layer.pcb?.role === PcbLayerRole.Copper)
    .sort((a, b) => (a.pcb?.copper ?? 0) - (b.pcb?.copper ?? 0));
  const used = await layersInUse(
    host,
    copper.map((layer) => hexOf(layer.handle)),
  );
  return copper.map((layer) => ({
    handle: hexOf(layer.handle),
    name: layer.name,
    copper: layer.pcb!.copper,
    used: used.has(hexOf(layer.handle)),
    thickness: layer.pcb!.copperThickness,
  }));
}

/** What BOARDSETUP shows (B1): the copper layers with their weights, the board's thickness and its finish. */
export async function boardStack(host: StylesHost, document: CadDocument, design: PcbDesign): Promise<BoardStack> {
  const layers = await copperLayers(host, document);
  return {
    layers: layers.map(({ thickness, ...layer }) => ({ ...layer, ounces: mmToOunces(thickness) })),
    thickness: design.rules.boardThickness,
    finish: design.rules.surfaceFinish,
  };
}

const pcbLayer = (copper: number, ounces: number): RecordValue =>
  recordValueOf(Object.assign(new PcbLayer(), { role: PcbLayerRole.Copper, copper, copperThickness: ouncesToMm(ounces) }));

/**
 * The command that makes the stack `setup`'s (B1): the preset's copper layers added, every copper layer at its place from the top with
 * its weight, the empty ones the preset has not taken away, and the thickness and finish in the design (the caller stores the design).
 * `kept` names the layers that stay because they hold something.
 */
export async function stackCommand(host: StylesHost, document: CadDocument, design: PcbDesign, setup: BoardSetup, name: string): Promise<{ command: Command; kept: readonly string[] }> {
  const { view } = host;
  const existing = await copperLayers(host, document);
  const plan = stackPlan(existing, setup.copper);
  const ounces = new Map(setup.weights.map(({ name: layer, ounces: weight }) => [layer, weight]));
  const weightOf = (layer: string, thickness = 0): number => ounces.get(layer) ?? mmToOunces(thickness);
  let command = emptyCommand(name);

  for (const { name: layer, copper } of plan.add) {
    command = joined(
      command,
      newLayer(host, name, layer, (record) => ({ ...record, pcb: pcbLayer(copper, weightOf(layer)) })),
    );
  }

  const places = new Map(plan.renumber.map(({ handle, copper }) => [handle, copper]));
  for (const layer of existing) {
    if (plan.remove.includes(layer.handle)) continue;
    const copper = places.get(layer.handle) ?? layer.copper;
    const weight = weightOf(layer.name, layer.thickness);
    if (copper === layer.copper && ouncesToMm(weight) === layer.thickness) continue;
    const record = view.layerRecords.get(layer.handle);
    if (record === undefined) continue;
    view.saves.loaded(layer.handle, HEAD_PLACE);
    const changed = { ...record, pcb: pcbLayer(copper, weight) };
    const step: Command = { name, operations: [{ op: 'put', handle: layer.handle, record: changed }], inverses: [{ op: 'put', handle: layer.handle, record }] };
    host.prepare(step);
    command = joined(command, step);
  }

  if (plan.remove.length > 0) command = joined(command, removeLayers(host, plan.remove, name));

  design.rules.boardThickness = setup.thickness;
  design.rules.surfaceFinish = setup.finish;
  return { command, kept: plan.kept };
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

/** OUTLINE's polyline (B1): closed, on the outline layer, in model space (the board). */
export function outlineCommand(host: StylesHost, document: CadDocument, vertices: readonly PolylineVertex[], name: string): Command {
  const { view } = host;
  const board = document.modelSpace();
  if (board === null) return emptyCommand(name);
  const edge = new LwPolyline();
  for (const [x, y, bulge] of vertices) edge.vertices.push(Object.assign(new LwPolylineVertex(new XY(x, y)), { bulge }));
  edge.isClosed = true;
  const layer = layerOfRole(document, PcbLayerRole.Outline) ?? currentLayer(document);
  addEntitiesCommand(name, [edge], board, layer, view.seed);
  const added = newEntitiesCommand(name, [edge]);
  host.placeNew(hexOf(board.handle), document, [edge], added.operations);
  return added;
}
