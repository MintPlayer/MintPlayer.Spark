import { boardCopperLayers, boardOfOwner, currentLayer, type CadDocument, type Layer, type PcbBoard, type PcbDesign } from '@mintplayer/mercator-cad';
import { holeFreePieces, inPolygon, loopsOf, segmentPolygon, type PourPolygon, type Schematic, type SchematicNet } from '@mintplayer/mercator-pcb';
import { copperSpan, insideWindow, makerOf, netSizes, sizesOf, trackOfRun, type RatsnestConnection, type RatsnestSpot, type RouteBoard } from '@mintplayer/mercator-snap';
import type { PcbProbe, PcbRulesFacts } from '../annotate/annotation.protocol';
import type { StylesHost } from '../styles/styles-host';
import { designPlan, designSchematic, planOf } from './pcb-board';
import { boardParts, readBoard, viaBarredAreas, type BoardModel } from './pcb-board-items';
import { boardWithFills, connectivityOf } from './pcb-board-view';
import { netAbout } from './pcb-connection-state';
import { freeNetNames } from './pcb-sheet-join';
import { boardStackup, viaHeight } from './pcb-stackup';

// Cross-probing (docs/mercator_pcb_PRD.md §5.6 B3) and what ROUTE, ZONE and RULES read of the design. A part is one id across the
// design and a net one name, so what is selected on one side names its parts and nets, and the other side draws them.

const hex = (handle: number): string => handle.toString(16).toUpperCase();

const NOTHING: PcbProbe = { boards: [], sheets: [], parts: [], nets: [], about: null };

/** How far a pin reaches about its end on a sheet, in mm. */
const PIN_REACH = 0.6;

/** The net of the wire or the pin at a place of a sheet. */
function netOnSheet(schematic: Schematic, nets: readonly SchematicNet[], sheet: number, { x, y, reach }: ProbeAt): string | null {
  const near = <T>(items: readonly T[], distance: (item: T) => number, most: number): T | undefined =>
    items.map((item) => [item, distance(item)] as const).filter(([, at]) => at <= most).sort(([, a], [, b]) => a - b)[0]?.[0];
  const pin = near(schematic.pins.filter((one) => one.sheet === sheet), (one) => Math.hypot(one.x - x, one.y - y), Math.max(reach, PIN_REACH));
  const wire = pin !== undefined ? undefined : near(schematic.wires.filter((one) => one.sheet === sheet), (one) => toSegment(x, y, one.x0, one.y0, one.x1, one.y1), reach);
  return nets.find((net) => (pin !== undefined && net.pins.includes(pin.id)) || (wire !== undefined && net.wires.includes(wire.id)))?.name ?? null;
}

/** The net of the via or the track at a place of a board. */
function netOnBoard({ vias, tracks }: BoardModel, { x, y, reach }: ProbeAt): number {
  const via = vias.find((one) => Math.hypot(one.x - x, one.y - y) <= one.diameter / 2 + reach);
  const onTrack = ({ points, width }: BoardModel['tracks'][number]): boolean =>
    Array.from({ length: Math.max(0, points.length / 2 - 1) }, (_, at) => toSegment(x, y, points[2 * at], points[2 * at + 1], points[2 * at + 2], points[2 * at + 3])).some((distance) => distance <= width / 2 + reach);
  return via?.net ?? tracks.find(onTrack)?.net ?? 0;
}

interface ProbeAt {
  readonly x: number;
  readonly y: number;
  readonly reach: number;
}

/**
 * The parts and nets of what is selected in `owner` (a sheet or a board), or the one net `net`, or these `parts`, or the net `at` a place of `owner`, and
 * their copper and wires on every side. What a single net joins is said by the boards of the implementation `shown` is of (multi-board PRD D45).
 */
export async function pcbProbe(
  host: StylesHost,
  document: CadDocument,
  design: PcbDesign,
  owner: string,
  handles: readonly string[],
  { net, parts: asked, at }: { readonly net?: number; readonly parts?: readonly number[]; readonly at?: ProbeAt } = {},
  shown: PcbBoard | null = null,
): Promise<PcbProbe> {
  if (handles.length === 0 && net === undefined && asked === undefined && at === undefined) return NOTHING;
  const selected = new Set(handles);
  const all = await designPlan(host, document, design);
  const { schematic, index, sheets } = all;
  const { nets } = all.circuit;
  const boards = await Promise.all(design.boards.map((board) => readBoard(host, document, board)));
  const from = boardOfOwner(document, owner);
  const parts = new Set<number>(asked);
  const netNames = new Set<string>();
  const nameOf = new Map(design.nets.map((net) => [net.id, net.name]));

  if (net !== undefined) netNames.add(nameOf.get(net) ?? '');
  else if (at !== undefined) {
    const sheet = sheets.findIndex(({ associatedBlock }) => associatedBlock !== null && hex(associatedBlock.handle) === owner) + 1;
    netNames.add((from === null ? netOnSheet(schematic, nets, sheet, at) : nameOf.get(netOnBoard(boards[design.boards.indexOf(from)], at))) ?? '');
    if (netNames.has('')) return NOTHING;
  } else if (from !== null) {
    // From a board: a footprint names its part, copper names its net.
    const board = boards[design.boards.indexOf(from)];
    for (const pad of board.pads) if (selected.has(pad.handle) && pad.part !== 0) parts.add(pad.part);
    for (const item of [...board.tracks, ...board.areas, ...board.vias, ...board.zones]) if (selected.has(item.handle) && item.net !== 0) netNames.add(nameOf.get(item.net) ?? '');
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

  // The boards' side: the parts' pads, and the nets' copper.
  const onBoards = boards.map((board) => {
    const segments: number[] = [];
    const dots: number[] = [];
    for (const pad of board.pads) if (parts.has(pad.part) || netIds.has(pad.net)) dots.push(pad.x, pad.y, Math.max(pad.w, pad.h) / 2);
    for (const via of board.vias) if (netIds.has(via.net)) dots.push(via.x, via.y, via.diameter / 2);
    for (const track of board.tracks) {
      if (!netIds.has(track.net)) continue;
      for (let i = 0; i + 3 < track.points.length; i += 2) segments.push(...track.points.slice(i, i + 4));
    }
    return { owner: board.owner, segments, dots };
  });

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
  const [only, ...more] = netNames;
  const about = only === undefined || more.length > 0 || parts.size > 0 ? null : netAbout(all, shown === null ? undefined : planOf(all, shown), only);
  return { boards: onBoards.filter(({ segments, dots }) => segments.length + dots.length > 0), sheets: drawn, parts: [...parts], nets: [...netNames], about };
}

/** The sizes of a net, as ROUTE takes them: its class's, or the board's. */
function routeRules(design: PcbDesign, { rules }: PcbBoard, netClass: number) {
  const { trackWidth: width, clearance, viaDiameter, viaDrill } = netSizes(rules, design.netClasses, netClass);
  return { width, clearance, viaDiameter, viaDrill };
}

/** The copper layer a route or a zone starts on: the page's current layer when it is one of the board's (command UI PRD D32), else the top. */
function currentCopper(document: CadDocument, layers: readonly Layer[], layer: string | undefined): number {
  const current = (layer === undefined ? null : document.layers.get(layer)) ?? currentLayer(document);
  return Math.max(0, layers.findIndex(({ handle }) => handle === current?.handle));
}

/**
 * The board as ROUTE, DRAG, TUNE, KEEPOUT and AUTOROUTE take it: its copper, each net's rules, the layer a route starts on, the pairs and
 * length groups, the via kinds the rules allow, the edge and keep-outs (§5.9 A8). `ratsnest` adds the connections still to make, which
 * needs the pours filled: only AUTOROUTE asks for it.
 */
export async function pcbRouteBoard(host: StylesHost, document: CadDocument, design: PcbDesign, board: PcbBoard, ratsnest = false, current?: string): Promise<RouteBoard> {
  const filled = ratsnest ? await boardWithFills(host, document, design, board) : null;
  const model: BoardModel = filled?.model ?? (await readBoard(host, document, board));
  const layer = currentCopper(document, model.layers, current);
  const stackup = boardStackup(board, model.copperCount);
  const { rules } = board;
  // A frozen board does not follow its schematic, so no track can join two nets there (D48).
  const free = board.frozen ? new Set<string>() : freeNetNames((await designSchematic(host, document)).schematic);
  const classOf = (net: number) => design.netClasses.find((netClass) => netClass.id !== 0 && netClass.id === design.nets.find((candidate) => candidate.id === net)?.netClass);
  return {
    copperCount: model.copperCount,
    layer,
    tracks: model.tracks.map(({ id, handle, kind, layer: copper, net, width, points }) => ({ id, handle, layer: copper, net, width, points: [...points], ...(kind === 'track' ? {} : { fixed: true }) })),
    areas: model.areas.map(({ id, layer: copper, net, points }) => ({ id, layer: copper, net, points: [...points] })),
    vias: model.vias.map(({ id, net, x, y, diameter, drill, from, to }) => ({ id, net, x, y, diameter, drill, from, to, height: viaHeight(stackup, from, to) })),
    pads: model.pads.map(({ id, handle, net, x, y, w, h, round, polygon, layers, drill, plated }) => ({ id, handle, net, x, y, w, h, round, polygon: [...polygon], layers, drill, plated })),
    nets: design.nets.map((net) => ({ id: net.id, name: net.name, free: free.has(net.name), ...routeRules(design, board, net.netClass) })),
    rules: routeRules(design, board, 0),
    maker: makerOf(board.rules),
    viaRules: {
      blindBuried: rules.allowBlindBuried,
      micro: rules.allowMicroVias,
      microDiameter: rules.minMicroViaDrill + 0.1,
      microDrill: rules.minMicroViaDrill,
      microMaxSpan: rules.microViaMaxSpan,
    },
    pairs: design.diffPairs.map((pair) => {
      const netClass = classOf(pair.positive);
      return {
        positive: pair.positive,
        negative: pair.negative,
        width: pair.width > 0 ? pair.width : (netClass?.diffWidth ?? 0),
        gap: pair.gap > 0 ? pair.gap : (netClass?.diffGap ?? 0),
        maxSkew: pair.maxSkew,
      };
    }),
    groups: design.lengthGroups.map((group) => ({ name: group.name, nets: [...group.nets], target: group.target, tolerance: group.tolerance })),
    outlines: boardEdges(model),
    keepOuts: model.keepOuts.map(({ points, layers, noTracks, noVias }) => ({ points: [...points], layers, noTracks, noVias })),
    edgeClearance: rules.copperToEdge,
    holeClearance: rules.copperToHole,
    holeToHole: rules.minHoleToHole,
    viaBarred: viaBarredAreas(model),
    parts: boardParts(document, model),
    grid: design.grid,
    poured: [...new Set(model.zones.map(({ net }) => net))],
    ...(filled === null ? {} : ratsnestOf(model, filled.fills, design)),
  };
}

/** AUTOROUTE's connections, and the lines none stands for (D5). */
function ratsnestOf(model: BoardModel, fills: ReadonlyMap<string, PourPolygon[]>, design: PcbDesign): Pick<RouteBoard, 'ratsnest' | 'ratsnestLeft'> {
  const classOf = new Map(design.nets.map((net) => [net.id, net.netClass]));
  const { connections, left } = ratsnestConnections(model, fills, (net) => routeRules(design, model.board, classOf.get(net) ?? 0));
  return { ratsnest: connections, ratsnestLeft: left };
}

/** The board's outlines, x, y pairs each: its edge first, which is the largest, then its cut-outs. */
export const boardEdges = (model: Pick<BoardModel, 'outlines'>): number[][] => [...model.outlines].sort((a, b) => boxArea(b.points) - boxArea(a.points)).map(({ points }) => [...points]);

/**
 * The largest outline that lies beside the board's edge and not in it, which is no cut-out (multi-board PRD F1): someone drew a second board.
 * Null when every outline is in the edge.
 */
export function outlineBeside(model: Pick<BoardModel, 'outlines'>): number[] | null {
  const [edge, ...others] = boardEdges(model);
  if (edge === undefined) return null;
  const ring = Array.from({ length: edge.length / 2 }, (_, i) => [edge[2 * i], edge[2 * i + 1]] as const);
  return others.find((outline) => outline.every((_, at) => at % 2 === 1 || !insideWindow(ring, [outline[at], outline[at + 1]]))) ?? null;
}

/** The area of a flat polygon's box: which outline is the edge. */
function boxArea(flat: readonly number[]): number {
  const xs = flat.filter((_, at) => at % 2 === 0);
  const ys = flat.filter((_, at) => at % 2 === 1);
  return (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
}

/** Where a connection begins or ends: a pad, filled copper, or a spot on a track or a via. */
interface ConnectionEnd {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly spot?: RatsnestSpot;
}

/** The first id of a via spot's stand-in pad (D5), and of a spot on loose copper: past the board's own ids, below the pour pieces' (`connectivityOf`). */
const VIA_SPOT_IDS = 1_500_000_000;

/** What a via spot must keep clear of: the other nets' copper, which a via meets on every layer. */
export interface ViaObstacles {
  readonly pads: readonly { readonly x: number; readonly y: number; readonly w: number; readonly h: number }[];
  readonly tracks: readonly { readonly width: number; readonly points: readonly number[] }[];
  readonly vias: readonly { readonly x: number; readonly y: number; readonly diameter: number }[];
  readonly areas?: readonly { readonly points: readonly number[] }[];
}

/** The distance from a point to a segment. */
function toSegment(x: number, y: number, x0: number, y0: number, x1: number, y1: number): number {
  const [dx, dy] = [x1 - x0, y1 - y0];
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / length));
  return Math.hypot(x - (x0 + t * dx), y - (y0 + t * dy));
}

/** Whether a disc of radius `r` lies in a fill polygon's copper: inside its outline, outside its holes, and off all their edges by `r`. */
function discInFill(x: number, y: number, r: number, loops: readonly (readonly number[])[]): boolean {
  let inside = false;
  for (const loop of loops) {
    for (let i = 0, j = loop.length - 2; i < loop.length; j = i, i += 2) {
      const [xi, yi, xj, yj] = [loop[i], loop[i + 1], loop[j], loop[j + 1]];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
      if (toSegment(x, y, xi, yi, xj, yj) < r) return false;
    }
  }
  return inside;
}

/**
 * Followups PRD D5, S5 (#882): where a via joins a pad to its net's pour. The spot nearest the pad, on rings round it a quarter
 * millimetre apart, up to 6 mm away: the via's disc inside the pour's fill (so it stands in copper of its net, and the next fill joins
 * it), and clear of the other nets' copper by the clearance on every layer, as a via spans them all. Null when there is none.
 */
export function viaSpot(
  pad: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
  fill: readonly (readonly (readonly number[])[])[],
  others: ViaObstacles,
  rules: { readonly clearance: number; readonly viaDiameter: number },
): [number, number] | null {
  const r = rules.viaDiameter / 2;
  const clear = (x: number, y: number): boolean =>
    others.pads.every((p) => Math.hypot(p.x - x, p.y - y) >= Math.hypot(p.w, p.h) / 2 + r + rules.clearance) &&
    others.vias.every((v) => Math.hypot(v.x - x, v.y - y) >= v.diameter / 2 + r + rules.clearance) &&
    (others.areas ?? []).every(({ points }) => !inPolygon([...points], x, y) && segmentPolygon(x, y, x, y, [...points]) >= r + rules.clearance) &&
    others.tracks.every((t) => {
      for (let i = 0; i + 3 < t.points.length; i += 2) if (toSegment(x, y, t.points[i], t.points[i + 1], t.points[i + 2], t.points[i + 3]) < t.width / 2 + r + rules.clearance) return false;
      return true;
    });
  const first = Math.hypot(pad.w, pad.h) / 2 + rules.clearance + r;
  for (let ring = first; ring <= first + 6; ring += 0.25) {
    for (let step = 0; step < 16; step++) {
      const angle = (step * Math.PI) / 8;
      const [x, y] = [pad.x + ring * Math.cos(angle), pad.y + ring * Math.sin(angle)];
      if (fill.some((loops) => discInFill(x, y, r, loops)) && clear(x, y)) return [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000];
    }
  }
  return null;
}

/**
 * The ratsnest as connections the router makes (§5.9 A2, followups PRD D5): each line between two pieces of a net, from the copper at one
 * end to that at the other: a pad, or a spot on a loose track or via. A line to a pour goes from its copper to a via spot in the pour's
 * fill (`viaSpot`). A line no connection can stand for (a pour with no room for a via) has its net in `left`, never dropped silently.
 */
export function ratsnestConnections(
  model: BoardModel,
  fills: ReadonlyMap<string, PourPolygon[]>,
  rulesOf: (net: number) => { readonly clearance: number; readonly viaDiameter: number; readonly viaDrill: number },
): { connections: RatsnestConnection[]; left: number[] } {
  const connectivity = connectivityOf(model, fills);
  // The pour pieces' ids, as `connectivityOf` gives them: counting down from 2e9, zone by zone.
  const pourOf = new Map<number, BoardModel['zones'][number]>();
  let piece = 2_000_000_000;
  for (const zone of model.zones) {
    const count = holeFreePieces(fills.get(String(zone.id)) ?? []).length;
    for (let k = 0; k < count; k++) pourOf.set(piece--, zone);
  }
  const padOf = new Map(model.pads.map((pad) => [pad.id, pad]));
  const trackOf = new Map(model.tracks.map((track) => [track.id, track]));
  const viaOf = new Map(model.vias.map((via) => [via.id, via]));
  const areaOf = new Map(model.areas.map((area) => [area.id, area]));
  const nets = [...new Set(model.pads.map((pad) => pad.net).filter((net) => net !== 0))].sort((a, b) => a - b);
  const connections: RatsnestConnection[] = [];
  const left: number[] = [];
  let spots = VIA_SPOT_IDS;
  for (const net of nets) {
    const pads = model.pads.filter((pad) => pad.net === net && pad.layers !== 0);
    const nearest = (x: number, y: number): ConnectionEnd | null => {
      let best: ConnectionEnd | null = null;
      let distance = Infinity;
      for (const pad of pads) {
        const d = Math.hypot(pad.x - x, pad.y - y);
        if (d < distance) [distance, best] = [d, pad];
      }
      return best;
    };
    const spotted = (x: number, y: number, size: number, layers: number): ConnectionEnd => {
      const spot = { id: spots++, x, y, size, layers };
      return { ...spot, w: size, h: size, spot };
    };
    // The copper at a line's end, where the line meets it; for a piece of a pour the net's nearest pad.
    const endAt = (id: number, x: number, y: number): ConnectionEnd | null => {
      const pad = padOf.get(id);
      if (pad !== undefined && pad.layers !== 0) return pad;
      const [track, via] = [trackOf.get(trackOfRun(id)), viaOf.get(id)];
      if (track !== undefined) return spotted(x, y, track.width, 1 << track.layer);
      if (via !== undefined) return spotted(via.x, via.y, via.diameter, copperSpan(via.from, via.to));
      return areaOf.has(id) ? { id, x, y, w: 0, h: 0 } : nearest(x, y);
    };
    const spotsOf = (...ends: readonly ConnectionEnd[]): Pick<RatsnestConnection, 'spots'> => {
      const found = ends.flatMap(({ spot }) => (spot === undefined ? [] : [spot]));
      return found.length === 0 ? {} : { spots: found };
    };
    const others: ViaObstacles = {
      pads: model.pads.filter((pad) => pad.net !== net && pad.layers !== 0),
      tracks: model.tracks.filter((track) => track.net !== net),
      vias: model.vias.filter((via) => via.net !== net),
      areas: model.areas.filter((area) => area.net !== net),
    };
    for (const line of connectivity.ratsnest(net)) {
      const pour = pourOf.get(line.fromId) ?? pourOf.get(line.toId);
      if (pour !== undefined) {
        // A pad to its pour, through a via in the pour's fill (D5).
        const from = pourOf.has(line.toId) ? endAt(line.fromId, line.x0, line.y0) : endAt(line.toId, line.x1, line.y1);
        const rules = rulesOf(net);
        const fill = (fills.get(String(pour.id)) ?? []).map((polygon) => loopsOf(polygon).map((loop) => [...loop]));
        const at = from === null ? null : viaSpot(from, fill, others, rules);
        if (from === null || at === null) left.push(net);
        else connections.push({ net, fromPad: from.id, toPad: spots++, ...spotsOf(from), via: { x: at[0], y: at[1], diameter: rules.viaDiameter, drill: rules.viaDrill } });
        continue;
      }
      const [from, to] = [endAt(line.fromId, line.x0, line.y0), endAt(line.toId, line.x1, line.y1)];
      if (from !== null && to !== null && from.id !== to.id) connections.push({ net, fromPad: from.id, toPad: to.id, ...spotsOf(from, to) });
      else left.push(net);
    }
  }
  return { connections, left };
}

/** What the window of the net classes and ZONE show: the sizes and the classes as they are, who makes the boards, the nets, and the copper layers. */
export function pcbRulesFacts(document: CadDocument, design: PcbDesign, board: PcbBoard, current?: string): PcbRulesFacts {
  const settings = {
    sizes: sizesOf(board.rules),
    classes: design.netClasses.filter(({ id }) => id !== 0).map((netClass) => ({ id: netClass.id, name: netClass.name, ...sizesOf(netClass) })),
    netClass: Object.fromEntries(design.nets.map((net) => [net.id, net.netClass])),
  };
  const layers = boardCopperLayers(document, board);
  // Each maker once: their limits are held over what the user wants (docs/mercator_pcb_capabilities_PRD.md C-D12).
  const makers = [...new Map(design.boards.filter(({ rules }) => rules.maker !== '').map(({ rules }) => [rules.maker, makerOf(rules)])).values()];
  return { settings, makers, nets: design.nets.map(({ id, name }) => ({ id, name })), copper: layers.map(({ name }, copper) => ({ copper, name })), layer: currentCopper(document, layers, current) };
}
