import { layerOfRole, PcbLayerRole, PcbZoneConnection, Transparency, type CadDocument, type Hatch, type PcbDesign } from '@mintplayer/mercator-cad';
import {
  Board,
  BoardCourtyard,
  BoardKeepOut,
  BoardNet,
  BoardOutline,
  BoardPad,
  BoardSilk,
  BoardTrack,
  BoardVia,
  BoardZoneFill,
  Connectivity,
  drc,
  DrcLengthGroup,
  DrcNetClass,
  DrcPair,
  DrcRules,
  DrcSeverity,
  fillZones,
  holeFreePieces,
  loopsOf,
  type PourConnection,
  type PourInput,
  type PourObstacles,
  type PourPolygon,
  type PourZoneInput,
} from '@mintplayer/mercator-pcb';
import { buildScene, DrawContext, entityBounds, type Tile } from '@mintplayer/mercator-render';
import { fillEntity } from '@mintplayer/mercator-snap';
import type { PcbBoardView, PcbMarker } from '../annotate/annotation.protocol';
import type { StylesHost } from '../styles/styles-host';
import { placedParts } from './pcb-board';
import { readBoard, type BoardModel, type BoardZoneItem } from './pcb-board-items';
import { markerKey } from './pcb-check';
import { boardStackup, viaHeight } from './pcb-stackup';
import { unfittedCrosses } from './pcb-variant';

// What the board pane draws over the drawing and what DRC checks (docs/mercator_pcb_PRD.md §5.6 B4, B6, B7): the ratsnest, the pours'
// fills, and the design rule check. The fill is derived, never stored (D12): it is worked out here from the zones' outlines and rules
// and the copper around them, and kept per zone while that input stays the same, so an edit refills only the zones it meets.

const hex = (handle: number): string => handle.toString(16).toUpperCase();

/** The rules a net follows: its class's, or the board's. */
interface NetRules {
  readonly clearance: number;
  readonly width: number;
}

function netRules(design: PcbDesign): (net: number) => NetRules {
  const classes = new Map(design.netClasses.map((netClass) => [netClass.id, netClass]));
  const classOf = new Map(design.nets.map((net) => [net.id, classes.get(net.netClass)]));
  const fallback = { clearance: Math.max(design.rules.minClearance, 0.2), width: Math.max(design.rules.minTrackWidth, 0.25) };
  return (net) => {
    const netClass = classOf.get(net) ?? classes.get(0);
    return netClass === undefined ? fallback : { clearance: netClass.clearance, width: netClass.trackWidth };
  };
}

const CONNECTIONS: Record<number, PourConnection> = {
  [PcbZoneConnection.Solid]: 'solid',
  [PcbZoneConnection.Thermal]: 'thermal',
  [PcbZoneConnection.None]: 'none',
};

/** The pours' input: each zone with its rules made whole, the copper by layer, and the board's edge. */
export function pourInput(model: BoardModel, design: PcbDesign): PourInput {
  const rulesOf = netRules(design);
  const layers: Record<string, PourObstacles> = {};
  for (let copper = 0; copper < model.copperCount; copper++) {
    const bit = 1 << copper;
    layers[String(copper)] = {
      pads: model.pads
        .filter((pad) => (pad.layers & bit) !== 0)
        .map((pad) => ({ net: pad.net, x: pad.x, y: pad.y, shape: pad.round ? 'circle' : pad.oval ? 'oval' : 'rect', w: pad.w, h: pad.round ? pad.w : pad.h, rotation: pad.rotation })),
      vias: model.vias.filter((via) => via.from <= copper && copper <= via.to).map((via) => ({ net: via.net, x: via.x, y: via.y, diameter: via.diameter })),
      tracks: model.tracks
        .filter((track) => track.layer === copper)
        .flatMap((track) => {
          const runs = [];
          for (let i = 0; i + 3 < track.points.length; i += 2) {
            runs.push({ net: track.net, a: [track.points[i], track.points[i + 1]] as const, b: [track.points[i + 2], track.points[i + 3]] as const, width: track.width });
          }
          return runs;
        }),
      // §5.9 A8: the teardrops and the areas drawn as copper, which the other nets' pours keep clear of and their own net's join.
      polygons: [...model.teardrops, ...model.areas].filter((drop) => drop.layer === copper).map((drop) => ({ net: drop.net, outline: pairs(drop.points) })),
    };
  }
  const zones = model.zones.map((zone) => zoneInput(zone, rulesOf(zone.net), design));
  // The board's edge is its largest outline; the others are cut-outs, which the zones' own outlines keep clear of.
  const edge = [...model.outlines].sort((a, b) => extentOf(b.points) - extentOf(a.points))[0];
  const outline = edge === undefined ? null : pairs(edge.points);
  // §5.9 A6: the keep-outs that forbid pours, by the layers they cover.
  const keepOuts = model.keepOuts
    .filter((keepOut) => keepOut.noPours)
    .map((keepOut) => ({
      outline: pairs(keepOut.points),
      layers: Array.from({ length: model.copperCount }, (_, copper) => copper).filter((copper) => (keepOut.layers & (1 << copper)) !== 0).map(String),
      noPours: true,
    }));
  return { zones, keepOuts, layers, board: { outline, edgeClearance: design.rules.copperToEdge } };
}

function zoneInput(zone: BoardZoneItem, rules: NetRules, design: PcbDesign): PourZoneInput {
  const clearance = zone.zone.clearance > 0 ? zone.zone.clearance : rules.clearance;
  return {
    id: String(zone.id),
    net: zone.net,
    layer: String(zone.layer),
    outline: zone.outline.map(([x, y]) => [x, y] as const),
    priority: zone.zone.priority,
    clearance,
    minWidth: zone.zone.minWidth > 0 ? zone.zone.minWidth : Math.max(design.rules.minTrackWidth, 0.2),
    connection: CONNECTIONS[zone.zone.connection] ?? 'thermal',
    spokeWidth: zone.zone.spokeWidth > 0 ? zone.zone.spokeWidth : rules.width,
    thermalGap: zone.zone.thermalGap > 0 ? zone.zone.thermalGap : clearance,
    removeIslands: zone.zone.removeIslands,
  };
}

const pairs = (flat: readonly number[]): [number, number][] => {
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) out.push([flat[i], flat[i + 1]]);
  return out;
};

function extentOf(flat: readonly number[]): number {
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 1 < flat.length; i += 2) {
    minX = Math.min(minX, flat[i]);
    maxX = Math.max(maxX, flat[i]);
    minY = Math.min(minY, flat[i + 1]);
    maxY = Math.max(maxY, flat[i + 1]);
  }
  return (maxX - minX) * (maxY - minY);
}

/**
 * The fills, by zone id. A zone keeps its last fill while what it is worked out from stays the same: its own input, the copper of its
 * layer inside its box, the zones of its layer and the board's edge. A higher-priority zone's change refills the lower ones on its
 * layer, which keep clear of it.
 */
export class PourCache {
  private readonly kept = new Map<string, { key: string; fill: PourPolygon[] }>();

  fills(input: PourInput, handles: ReadonlyMap<string, string>): Map<string, PourPolygon[]> {
    const out = new Map<string, PourPolygon[]>();
    const stale: PourZoneInput[] = [];
    const keys = new Map<string, string>();
    for (const zone of input.zones) {
      const handle = handles.get(zone.id) ?? zone.id;
      const key = this.keyOf(zone, input);
      keys.set(handle, key);
      const kept = this.kept.get(handle);
      if (kept !== undefined && kept.key === key) out.set(zone.id, kept.fill);
      else stale.push(zone);
    }
    if (stale.length > 0) {
      // A zone is filled with every zone of its layer, so its priority is kept; only the stale ones' fills are taken.
      const layers = new Set(stale.map((zone) => zone.layer));
      const filled = fillZones({ ...input, zones: input.zones.filter((zone) => layers.has(zone.layer)) });
      for (const zone of stale) out.set(zone.id, filled.get(zone.id) ?? []);
    }
    this.kept.clear();
    for (const zone of input.zones) {
      const handle = handles.get(zone.id) ?? zone.id;
      this.kept.set(handle, { key: keys.get(handle)!, fill: out.get(zone.id) ?? [] });
    }
    return out;
  }

  private keyOf(zone: PourZoneInput, input: PourInput): string {
    const xs = zone.outline.map(([x]) => x);
    const ys = zone.outline.map(([, y]) => y);
    const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const reach = zone.clearance + zone.thermalGap + 5;
    const near = (x: number, y: number) => x >= minX - reach && x <= maxX + reach && y >= minY - reach && y <= maxY + reach;
    const layer = input.layers[zone.layer] ?? { pads: [], vias: [], tracks: [] };
    const copper = {
      pads: layer.pads.filter((pad) => near(pad.x, pad.y)),
      vias: layer.vias.filter((via) => near(via.x, via.y)),
      tracks: layer.tracks.filter((track) => near(track.a[0], track.a[1]) || near(track.b[0], track.b[1])),
      polygons: (layer.polygons ?? []).filter((polygon) => polygon.outline.some(([x, y]) => near(x, y))),
    };
    const others = input.zones.filter((other) => other.layer === zone.layer && other.id !== zone.id).map(({ id: _, ...rest }) => rest);
    const { id: _, ...own } = zone;
    // A keep-out moved over the zone refills it (§5.9 A6).
    const keepOuts = (input.keepOuts ?? []).filter((keepOut) => keepOut.layers.includes(zone.layer));
    return JSON.stringify([own, copper, others, input.board, keepOuts]);
  }
}

const caches = new WeakMap<StylesHost, PourCache>();

/** The board's model and its pours' fills, from the session as it is now. */
export async function boardWithFills(host: StylesHost, document: CadDocument, design: PcbDesign): Promise<{ model: BoardModel; fills: Map<string, PourPolygon[]> }> {
  const model = await readBoard(host, document);
  const input = pourInput(model, design);
  let cache = caches.get(host);
  if (cache === undefined) caches.set(host, (cache = new PourCache()));
  const handles = new Map(model.zones.map((zone) => [String(zone.id), zone.handle]));
  return { model, fills: cache.fills(input, handles) };
}

/** The board's copper as connectivity sees it: pads, tracks, vias and the pours' fills, each with its net. */
export function connectivityOf(model: BoardModel, fills: ReadonlyMap<string, PourPolygon[]>): Connectivity {
  const connectivity = new Connectivity();
  for (const pad of model.pads) {
    if (pad.layers === 0) continue;
    if (pad.round || pad.polygon.length < 6) connectivity.addCapsule(pad.id, 0, pad.layers, pad.x, pad.y, pad.x, pad.y, Math.max(pad.w, pad.h), pad.net);
    else connectivity.addPolygon(pad.id, 0, pad.layers, [...pad.polygon], pad.net);
  }
  for (const track of model.tracks) {
    // One item per track, its first run; the others join it with ids past the board's own.
    for (let i = 0; i + 3 < track.points.length; i += 2) {
      const id = i === 0 ? track.id : 1_000_000 + track.id * 1000 + i / 2;
      connectivity.addCapsule(id, 0, 1 << track.layer, track.points[i], track.points[i + 1], track.points[i + 2], track.points[i + 3], track.width, track.net);
    }
  }
  for (const via of model.vias) {
    let mask = 0;
    for (let copper = via.from; copper <= via.to; copper++) mask |= 1 << copper;
    connectivity.addCapsule(via.id, 0, mask, via.x, via.y, via.x, via.y, via.diameter, via.net);
  }
  for (const area of model.areas) connectivity.addPolygon(area.id, 0, 1 << area.layer, [...area.points], area.net);
  let piece = 2_000_000_000;
  for (const zone of model.zones) {
    for (const points of holeFreePieces(fills.get(String(zone.id)) ?? [])) connectivity.addPolygon(piece--, 0, 1 << zone.layer, points, zone.net);
  }
  return connectivity;
}

/** The ratsnest and the fills; an empty view when the drawing is no design. */
export async function pcbBoardView(host: StylesHost, document: CadDocument, design: PcbDesign | null, layer?: string): Promise<PcbBoardView> {
  if (design === null) return { copperCount: 0, outlined: false, openEnds: [], parts: 0, ratsnest: [], pads: [], fills: [], fillTiles: { below: [], active: [] }, unfitted: [] };
  const { model, fills } = await boardWithFills(host, document, design);
  const connectivity = connectivityOf(model, fills);
  const netNames = new Map(design.nets.map((net) => [net.id, net.name]));
  const nets = new Set<number>();
  for (const item of [...model.pads, ...model.tracks, ...model.vias]) if (item.net !== 0) nets.add(item.net);
  const ratsnest: number[] = [];
  for (const net of [...nets].sort((a, b) => a - b)) for (const line of connectivity.ratsnest(net)) ratsnest.push(line.x0, line.y0, line.x1, line.y1);
  const drawn = model.zones.flatMap((zone) => (fills.get(String(zone.id)) ?? []).map((polygon) => ({ copper: zone.layer, net: zone.net, loops: loopsOf(polygon) })));
  return {
    copperCount: model.copperCount,
    outlined: model.outlines.length > 0,
    openEnds: model.openEnds,
    parts: model.footprints.length,
    ratsnest,
    pads: model.pads
      .filter(({ layers }) => layers !== 0)
      .map(({ x, y, w, h, round, polygon, net, designator, number }) => ({ x, y, w, h, round, polygon: [...polygon], net, netName: netNames.get(net) ?? '', name: `${designator}-${number}` })),
    fills: drawn,
    fillTiles: fillTiles(host, document, drawn, layer),
    unfitted: await unfittedMarks(host, document, design),
  };
}

/** How transparent a pour's fill is drawn, in percent: its own tracks and pads stay apart from it, and the other side shows through. */
const FILL_TRANSPARENCY = 55;

/**
 * The fills as tiles the page lays under the board's vectors (followups PRD D20, #894), each polygon a solid hatch on its zone's copper
 * layer, so it takes that layer's colour and is hidden with it: the current layer's (the page's, or the drawing's own) in `active`, drawn last,
 * the others in `below`.
 */
export function fillTiles(host: StylesHost, document: CadDocument, fills: PcbBoardView['fills'], layer?: string): PcbBoardView['fillTiles'] {
  const current = (layer ?? document.header.currentLayerName).toUpperCase();
  const below: Hatch[] = [];
  const active: Hatch[] = [];
  for (const { copper, loops } of fills) {
    const layer = layerOfRole(document, PcbLayerRole.Copper, copper);
    if (!layer) continue;
    const hatch = fillEntity({ kind: 'fill', rings: loops.map((loop) => Array.from({ length: loop.length / 2 }, (_, i) => [loop[i * 2], loop[i * 2 + 1]] as const)) });
    hatch.layer = layer;
    hatch.transparency = Transparency.of(FILL_TRANSPARENCY);
    (layer.name.toUpperCase() === current ? active : below).push(hatch);
  }
  const tiles = (hatches: readonly Hatch[]): Tile[] =>
    hatches.length === 0 ? [] : buildScene(document, { glyphs: host.view.atlas, text: host.view.fonts.engine, layers: 'all' }, hatches).tiles;
  return { below: tiles(below), active: tiles(active) };
}

/** §5.9 A10: the crosses over the copies of the parts the active variant leaves off, on the board and on each sheet. */
async function unfittedMarks(host: StylesHost, document: CadDocument, design: PcbDesign): Promise<{ owner: string; segments: number[] }[]> {
  const copies = (await placedParts(host)).map(({ entity }) => entity);
  const context = new DrawContext(document);
  const byOwner = new Map<string, number[]>();
  for (const { entity, runs } of unfittedCrosses(design, copies, (copy) => entityBounds(copy, context))) {
    const owner = entity.owner!.handle.toString(16).toUpperCase();
    byOwner.set(owner, [...(byOwner.get(owner) ?? []), ...runs]);
  }
  return [...byOwner].map(([owner, segments]) => ({ owner, segments }));
}

/** The board as DRC takes it: the model's items, and each fill as polygons without holes. */
export function drcBoard(model: BoardModel, fills: ReadonlyMap<string, PourPolygon[]>, design: PcbDesign): Board {
  const board = new Board();
  board.copperLayers = model.copperCount;
  for (const net of design.nets) board.nets.push(Object.assign(new BoardNet(), { id: net.id, name: net.name }));
  for (const track of model.tracks) {
    for (let i = 0; i + 3 < track.points.length; i += 2) {
      const [x0, y0, x1, y1] = track.points.slice(i, i + 4);
      board.tracks.push(Object.assign(new BoardTrack(), { id: track.id, layer: track.layer, net: track.net, x0, y0, x1, y1, width: track.width }));
    }
  }
  // §5.9 A6: a via's span counts in a net's length by its height through the stack-up.
  const stackup = boardStackup(design, model.copperCount);
  for (const via of model.vias) {
    board.vias.push(
      Object.assign(new BoardVia(), {
        id: via.id,
        net: via.net,
        x: via.x,
        y: via.y,
        diameter: via.diameter,
        drill: via.drill,
        fromLayer: via.from,
        toLayer: via.to,
        micro: via.micro,
        height: viaHeight(stackup, via.from, via.to),
      }),
    );
  }
  for (const keepOut of model.keepOuts) board.keepOuts.push(Object.assign(new BoardKeepOut(), { ...keepOut, points: [...keepOut.points] }));
  for (const drop of model.teardrops) board.zones.push(Object.assign(new BoardZoneFill(), { id: drop.id, net: drop.net, layer: drop.layer, points: [...drop.points], teardrop: true }));
  for (const pair of design.diffPairs) {
    const netClass = design.netClasses.find((candidate) => candidate.id === design.nets.find((net) => net.id === pair.positive)?.netClass);
    const gap = pair.gap > 0 ? pair.gap : netClass !== undefined && netClass.diffGap > 0 ? netClass.diffGap : (netClass?.clearance ?? design.rules.minClearance);
    board.pairs.push(Object.assign(new DrcPair(), { positive: pair.positive, negative: pair.negative, gap, maxSkew: pair.maxSkew }));
  }
  for (const group of design.lengthGroups) board.lengthGroups.push(Object.assign(new DrcLengthGroup(), { nets: [...group.nets], target: group.target, tolerance: group.tolerance }));
  for (const pad of model.pads) {
    const polygon = !pad.round && pad.polygon.length >= 6;
    board.pads.push(
      Object.assign(new BoardPad(), {
        id: pad.id,
        part: pad.part,
        designator: pad.designator,
        number: pad.number,
        net: pad.net,
        x: pad.x,
        y: pad.y,
        shape: polygon ? 1 : 0,
        size: polygon ? Math.max(pad.w, pad.h) : pad.w,
        points: polygon ? [...pad.polygon] : [],
        layers: pad.layers,
        drill: pad.drill,
        plated: pad.plated,
      }),
    );
  }
  for (const zone of model.zones) {
    for (const points of holeFreePieces(fills.get(String(zone.id)) ?? [])) board.zones.push(Object.assign(new BoardZoneFill(), { id: zone.id, net: zone.net, layer: zone.layer, points }));
  }
  for (const area of model.areas) board.zones.push(Object.assign(new BoardZoneFill(), { id: area.id, net: area.net, layer: area.layer, points: [...area.points] }));
  for (const outline of model.outlines) board.outlines.push(Object.assign(new BoardOutline(), { id: outline.id, points: [...outline.points] }));
  for (const silk of model.silk) board.silk.push(Object.assign(new BoardSilk(), silk));
  for (const courtyard of model.courtyards) board.courtyards.push(Object.assign(new BoardCourtyard(), { ...courtyard, points: [...courtyard.points] }));
  return board;
}

/** DRC's rules from the design's: the board's minimums and the net classes. */
export function drcRules(design: PcbDesign): DrcRules {
  const rules = design.rules;
  const out = Object.assign(new DrcRules(), {
    minClearance: rules.minClearance,
    minTrackWidth: rules.minTrackWidth,
    minDrill: rules.minDrill,
    minAnnularRing: rules.minAnnularRing,
    minHoleToHole: rules.minHoleToHole,
    copperToEdge: rules.copperToEdge,
    silkToPad: rules.silkToPad,
    minSilkWidth: rules.minSilkWidth,
    // §5.9 A6: blind, buried and micro vias as the rules allow them. A micro via's pad is its drill and a 0.05 mm ring each side, as
    // the laser-drilled vias of the fabs' HDI services.
    allowBlindBuried: rules.allowBlindBuried,
    allowMicro: rules.allowMicroVias,
    microMaxSpan: rules.microViaMaxSpan,
    microDrill: rules.minMicroViaDrill,
    microDiameter: rules.minMicroViaDrill + 0.1,
  });
  for (const netClass of design.netClasses) {
    const nets = design.nets.filter((net) => net.netClass === netClass.id).map((net) => net.id);
    out.netClasses.push(Object.assign(new DrcNetClass(), { id: netClass.id, clearance: netClass.clearance, trackWidth: netClass.trackWidth, nets }));
  }
  return out;
}

/** The design rule check of the board, its markers on model space, each with its shapes and its exclusion. */
export async function pcbDrc(host: StylesHost, document: CadDocument, design: PcbDesign): Promise<PcbMarker[]> {
  const board = document.modelSpace();
  if (board === null) return [];
  // Every zone is filled before the check (D12): the cache refills what changed.
  const { model, fills } = await boardWithFills(host, document, design);
  const excluded = new Map(design.exclusions.map((exclusion) => [exclusion.key, exclusion.reason]));
  const owner = hex(board.handle);
  // A board's marker names no sheet; its owner is model space, where "Show" goes.
  const sheet = '';
  const found = (code: string, severity: PcbMarker['severity'], x: number, y: number, args: string[], items: readonly number[]): PcbMarker => {
    const key = markerKey(code, sheet, x, y, args);
    return {
      code,
      severity,
      sheet,
      owner,
      x,
      y,
      args,
      handles: [...new Set(items.map((id) => model.handleOf.get(id)).filter((handle): handle is string => handle !== undefined))],
      key,
      excluded: excluded.get(key) ?? null,
    };
  };
  return [
    // D37 of the command UI PRD: what does not close is not cut. Without any edge there is no board; beside one it is a line too many.
    ...model.openEnds.map(([x, y]) => found('outlineOpen', model.outlines.length === 0 ? 'error' : 'warning', x, y, [], [])),
    ...drc(drcBoard(model, fills, design), drcRules(design)).map((marker) =>
      found(marker.code, marker.severity === DrcSeverity.Error ? 'error' : 'warning', marker.x, marker.y, [...marker.args], marker.items),
    ),
  ];
}
