import { PcbLayerRole, currentLayer, type CadDocument, type PcbDesign } from '@mintplayer/mercator-cad';
import { netlist } from '@mintplayer/mercator-pcb';
import type { PcbRulesSettings, RouteBoard } from '@mintplayer/mercator-snap';
import type { PcbProbe, PcbRulesFacts } from '../annotate/annotation.protocol';
import type { StylesHost } from '../styles/styles-host';
import { designSchematic } from './pcb-board';
import { readBoard, type BoardModel } from './pcb-board-items';

// Cross-probing (docs/mercator_pcb_PRD.md §5.6 B3) and what ROUTE, ZONE and RULES read of the design. A part is one id across the
// design and a net one name, so what is selected on one side names its parts and nets, and the other side draws them.

const hex = (handle: number): string => handle.toString(16).toUpperCase();

/** The parts and nets of what is selected in `owner` (a sheet or the board), and their copper and wires on every side. */
export async function pcbProbe(host: StylesHost, document: CadDocument, design: PcbDesign, owner: string, handles: readonly string[]): Promise<PcbProbe> {
  const empty: PcbProbe = { board: { segments: [], dots: [] }, sheets: [], parts: [], nets: [] };
  const space = document.modelSpace();
  if (space === null || handles.length === 0) return empty;
  const selected = new Set(handles);
  const { schematic, index, sheets } = await designSchematic(host, document);
  const nets = netlist(schematic).nets;
  const board = await readBoard(host, document);
  const parts = new Set<number>();
  const netNames = new Set<string>();
  const nameOf = new Map(design.nets.map((net) => [net.id, net.name]));

  if (owner === hex(space.handle)) {
    // From the board: a footprint names its part, copper names its net.
    for (const pad of board.pads) if (selected.has(pad.handle) && pad.part !== 0) parts.add(pad.part);
    for (const item of [...board.tracks, ...board.vias, ...board.zones]) if (selected.has(item.handle) && item.net !== 0) netNames.add(nameOf.get(item.net) ?? '');
  } else {
    // From a sheet: a placed gate names its part; a wire, a label or a pin's gate names the nets it is on.
    const ids = new Set([...index.handles].filter(([, handle]) => selected.has(handle)).map(([id]) => id));
    for (const pin of schematic.pins) if (ids.has(pin.id) && pin.part !== 0) parts.add(pin.part);
    for (const net of nets) {
      if (net.wires.some((id) => ids.has(id)) || net.labels.some((id) => ids.has(id))) netNames.add(net.name);
    }
  }
  netNames.delete('');
  const netIds = new Set(design.nets.filter((net) => netNames.has(net.name)).map((net) => net.id));

  // The board's side: the parts' pads, and the nets' copper.
  const segments: number[] = [];
  const dots: number[] = [];
  for (const pad of board.pads) if (parts.has(pad.part) || netIds.has(pad.net)) dots.push(pad.x, pad.y, Math.max(pad.w, pad.h) / 2);
  for (const via of board.vias) if (netIds.has(via.net)) dots.push(via.x, via.y, via.diameter / 2);
  for (const track of board.tracks) {
    if (!netIds.has(track.net)) continue;
    for (let i = 0; i + 3 < track.points.length; i += 2) segments.push(...track.points.slice(i, i + 4));
  }

  // The sheets' side: the parts' pins, and the nets' wires and pins.
  const bySheet = new Map<number, { segments: number[]; dots: number[] }>();
  const sheetOf = (sheet: number) => {
    let found = bySheet.get(sheet);
    if (found === undefined) bySheet.set(sheet, (found = { segments: [], dots: [] }));
    return found;
  };
  const wireIds = new Set<number>();
  const pinIds = new Set<number>();
  for (const net of nets) {
    if (!netNames.has(net.name)) continue;
    for (const id of net.wires) wireIds.add(id);
    for (const id of net.pins) pinIds.add(id);
  }
  for (const wire of schematic.wires) if (wireIds.has(wire.id)) sheetOf(wire.sheet).segments.push(wire.x0, wire.y0, wire.x1, wire.y1);
  for (const pin of schematic.pins) if (pinIds.has(pin.id) || parts.has(pin.part)) sheetOf(pin.sheet).dots.push(pin.x, pin.y, 0.6);
  const drawn = [...bySheet].flatMap(([sheet, marks]) => {
    const block = sheets[sheet - 1]?.associatedBlock;
    return block === null || block === undefined ? [] : [{ owner: hex(block.handle), ...marks }];
  });
  return { board: { segments, dots }, sheets: drawn, parts: [...parts], nets: [...netNames] };
}

/** The rules of a net, as ROUTE takes them: its class's, or the board's. */
function routeRules(design: PcbDesign, netClass: number) {
  const found = design.netClasses.find((candidate) => candidate.id === netClass) ?? design.netClasses.find((candidate) => candidate.id === 0);
  const rules = design.rules;
  return found === undefined
    ? { width: Math.max(rules.minTrackWidth, 0.25), clearance: Math.max(rules.minClearance, 0.2), viaDiameter: 0.6, viaDrill: Math.max(rules.minDrill, 0.3) }
    : { width: found.trackWidth, clearance: found.clearance, viaDiameter: found.viaDiameter, viaDrill: found.viaDrill };
}

/** The copper layer a route or a zone starts on: the current layer when it is copper, else the top. */
function currentCopper(document: CadDocument, copperCount: number): number {
  const current = currentLayer(document);
  return current?.pcb?.role === PcbLayerRole.Copper ? Math.max(0, Math.min(current.pcb.copper, copperCount - 1)) : 0;
}

/** The board as ROUTE and DRAG take it: its copper, each net's rules, and the layer a route starts on. */
export async function pcbRouteBoard(host: StylesHost, document: CadDocument, design: PcbDesign): Promise<RouteBoard> {
  const model: BoardModel = await readBoard(host, document);
  const layer = currentCopper(document, model.copperCount);
  return {
    copperCount: model.copperCount,
    layer,
    tracks: model.tracks.map(({ id, handle, layer: copper, net, width, points }) => ({ id, handle, layer: copper, net, width, points: [...points] })),
    vias: model.vias.map(({ id, net, x, y, diameter, from, to }) => ({ id, net, x, y, diameter, from, to })),
    pads: model.pads.map(({ id, net, x, y, w, h, round, polygon, layers }) => ({ id, net, x, y, w, h, round, polygon: [...polygon], layers })),
    nets: design.nets.map((net) => ({ id: net.id, ...routeRules(design, net.netClass) })),
    rules: routeRules(design, 0),
  };
}

/** What RULES and ZONE show: the rules as they are, the nets, and the copper layers. */
export function pcbRulesFacts(document: CadDocument, design: PcbDesign): PcbRulesFacts {
  const rules = design.rules;
  const settings: PcbRulesSettings = {
    preset: rules.preset,
    presetChecked: rules.presetChecked,
    minimums: {
      minClearance: rules.minClearance,
      minTrackWidth: rules.minTrackWidth,
      minDrill: rules.minDrill,
      minAnnularRing: rules.minAnnularRing,
      minHoleToHole: rules.minHoleToHole,
      copperToEdge: rules.copperToEdge,
      silkToPad: rules.silkToPad,
      minSilkWidth: rules.minSilkWidth,
    },
    classes: design.netClasses.map(({ id, name, clearance, trackWidth, viaDiameter, viaDrill }) => ({ id, name, clearance, trackWidth, viaDiameter, viaDrill })),
    netClass: Object.fromEntries(design.nets.map((net) => [net.id, net.netClass])),
  };
  const copper = document.layers
    .entries()
    .filter((layer) => layer.pcb?.role === PcbLayerRole.Copper)
    .sort((a, b) => a.pcb!.copper - b.pcb!.copper)
    .map((layer) => ({ copper: layer.pcb!.copper, name: layer.name }));
  return { settings, nets: design.nets.map(({ id, name }) => ({ id, name })), copper, layer: currentCopper(document, copper.length) };
}
