import {
  boardAsked,
  boardsBeside,
  footprintOfPart,
  implementationOf,
  Insert,
  ON_NO_BOARD,
  PcbLayerRole,
  PcbPad,
  PcbPadKind,
  PcbPadShape,
  writeDocumentDwg,
  writeDocumentDxf,
  type CadDocument,
  type Entity,
  type PcbBoard,
  type PcbDesign,
  type PcbPart,
} from '@mintplayer/mercator-cad';
import {
  BOARD_LAYER_NAMES,
  boardDocument,
  copperLayerName,
  drawnPads,
  FAB_HOUSES,
  fabBomFile,
  fabFiles,
  fabTurn,
  holeFreePieces,
  solidPieces,
  type FabFile,
  type FabBoard,
  type FabFill,
  type FabGraphicsLayer,
  type FabHouse,
  type FabPad,
  type FabPart,
  type FabStroke,
} from '@mintplayer/mercator-pcb';
import { documentSource, plotPdf } from '@mintplayer/mercator-plot';
import { DrawContext, drawEntity, entityBounds, type DrawSink, type DrawStyle, type Vec2 } from '@mintplayer/mercator-render';
import { isPcbDesign, partParameters, partValue } from '@mintplayer/mercator-snap';
import type { AnnotationAnswer, AnnotationQuery, AnnotationRequest, PcbBoardFormat, PcbBomPart, PcbFabFacts, PcbFabRequest } from '../annotate/annotation.protocol';
import { textOptions, workerFonts } from '../fonts/drawing-fonts';
import type { StylesHost } from '../styles/styles-host';
import { boardFootprints, designPlan, onBoard, placedParts, planOf } from './pcb-board';
import { ownerEntities, readBoard, type BoardModel, type BoardPadItem } from './pcb-board-items';
import { copperThicknessOf } from './pcb-board-setup';
import { arcPoints } from './pcb-drawn';
import { board3dFacts } from './pcb-board-3d';
import { pcbKicadProject } from './pcb-kicad';
import { boardWithFills } from './pcb-board-view';
import { boardStackup } from './pcb-stackup';
import { activeVariant, isDnp, unfittedCrosses, variantPart } from './pcb-variant';

// The board as the fab files take it (docs/mercator_pcb_PRD.md §5.7 F3): the copper from the board's reader (pads, tracks, vias, and
// each pour's fill cut into solid pieces), the graphics (silkscreen, fab drawing, courtyards) as the renderer draws them, texts as
// strokes or filled outlines, and the placed parts for the BOM and the pick-and-place file. The fab library (fab.ts) writes the files.
//
// Only the worker's entry (view.worker.ts) imports this file. It brings the plot and PDF libraries, and the PDF writer's dynamic import
// of pdf-lib: a page module that reached it (the page imports some worker modules, annotation-modify.ts among them) made the page's
// build emit pdf-lib as a script that nothing loads, with shared scripts the chunk optimizer then removed (#869's CI,
// production-build.test.mjs).

/** The PCB outputs' questions (§5.7 F4-F6), answered here rather than with the other annotation questions. */
export type PcbOutputQuery = Extract<AnnotationQuery, { readonly kind: 'pcbFabFacts' | 'pcbFab' | 'pcbTotalBom' | 'pcbBom' | 'pcbBoardExport' | 'pcbBoard3d' | 'pcbKicad' }>;

export const isPcbOutputQuery = (query: AnnotationQuery): query is PcbOutputQuery =>
  query.kind === 'pcbFabFacts' ||
  query.kind === 'pcbFab' ||
  query.kind === 'pcbTotalBom' ||
  query.kind === 'pcbBom' ||
  query.kind === 'pcbBoardExport' ||
  query.kind === 'pcbBoard3d' ||
  query.kind === 'pcbKicad';

/** A board's manufacturing outputs and the design's BOM, from the session as it is now. */
export async function answerPcbOutputs(host: StylesHost, request: AnnotationRequest, query: PcbOutputQuery): Promise<void> {
  const document = host.view.builder.entities([]).document;
  const design = isPcbDesign(document) ? document.header.pcb : null;
  const board = boardAsked(document, null, request.board);
  const answer = async (): Promise<AnnotationAnswer> => {
    if (query.kind === 'pcbFabFacts') return { kind: 'pcbFabFacts', facts: design === null || board === null ? null : await pcbFabFacts(host, document, design, board) };
    if (query.kind === 'pcbFab') return { kind: 'pcbFab', files: design === null || board === null ? [] : await pcbFab(host, document, design, board, query.request) };
    if (query.kind === 'pcbTotalBom') return { kind: 'pcbTotalBom', file: design === null || board === null ? null : await pcbTotalBom(host, document, design, board, query.name, query.fab) };
    if (query.kind === 'pcbBom') return { kind: 'pcbBom', parts: design === null || board === null ? [] : await pcbBom(host, document, design, board) };
    // §5.10 T7: the board in 3D, from the same board the fab files take.
    if (query.kind === 'pcbBoard3d') {
      if (design === null || board === null) return { kind: 'pcbBoard3d', board: null, models: [], maskColor: '', silkColor: '' };
      return { kind: 'pcbBoard3d', ...(await board3dFacts(host, document, design, board, await pcbFabBoard(host, document, design, board, ''))) };
    }
    // §5.11 I1: the design as a KiCad project.
    if (query.kind === 'pcbKicad') return { kind: 'pcbKicad', files: design === null || board === null ? [] : await pcbKicadProject(host, document, design, board, query.name) };
    return { kind: 'pcbBoardExport', parts: design === null || board === null ? null : await pcbBoardExport(host, document, design, board, query.format, query.layers) };
  };
  host.post({ type: 'annotationAnswer', seq: request.seq, answer: await answer() });
}

/** 1 oz of copper per square foot, in mm (pcb-stack.ts's OUNCE_MM). */
const OUNCE_MM = 0.035;
/** The segments a quarter of a round rectangle's corner takes. */
const CORNER_STEPS = 6;

/** The graphics layer and side a PCB layer role draws on; null for copper and everything else. */
function graphicsOf(role: PcbLayerRole | undefined): { layer: FabGraphicsLayer; side: number } | null {
  switch (role) {
    case PcbLayerRole.SilkTop:
      return { layer: 'silk', side: 0 };
    case PcbLayerRole.SilkBottom:
      return { layer: 'silk', side: 1 };
    case PcbLayerRole.FabTop:
      return { layer: 'fab', side: 0 };
    case PcbLayerRole.FabBottom:
      return { layer: 'fab', side: 1 };
    case PcbLayerRole.CourtyardTop:
      return { layer: 'courtyard', side: 0 };
    case PcbLayerRole.CourtyardBottom:
      return { layer: 'courtyard', side: 1 };
    default:
      return null;
  }
}

/** A round rectangle or an octagon as the polygon the fab files flash: corners rounded or cut, then turned and placed. */
function cornered(pad: BoardPadItem): number[] {
  const [hw, hh] = [pad.w / 2, pad.h / 2];
  const local: number[] = [];
  if (pad.shape === PcbPadShape.Octagon) {
    // A regular octagon's corner cut, of the smaller side.
    const c = Math.min(pad.w, pad.h) / (2 + Math.SQRT2);
    local.push(-hw + c, -hh, hw - c, -hh, hw, -hh + c, hw, hh - c, hw - c, hh, -hw + c, hh, -hw, hh - c, -hw, -hh + c);
  } else {
    const r = Math.max(0, Math.min(0.5, pad.cornerRatio)) * Math.min(pad.w, pad.h);
    const centres: [number, number, number][] = [
      [hw - r, -hh + r, -Math.PI / 2],
      [hw - r, hh - r, 0],
      [-hw + r, hh - r, Math.PI / 2],
      [-hw + r, -hh + r, Math.PI],
    ];
    for (const [cx, cy, start] of centres) {
      for (let step = 0; step <= CORNER_STEPS; step++) {
        const angle = start + (step / CORNER_STEPS) * (Math.PI / 2);
        local.push(cx + r * Math.cos(angle), cy + r * Math.sin(angle));
      }
    }
  }
  const turn = (pad.rotation * Math.PI) / 180;
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  const placed: number[] = [];
  for (let i = 0; i + 1 < local.length; i += 2) placed.push(pad.x + local[i] * c - local[i + 1] * s, pad.y + local[i] * s + local[i + 1] * c);
  return placed;
}

/** A pad of the board's reader as the fab files take it. */
export function fabPadOf(pad: BoardPadItem, netName: (net: number) => string): FabPad {
  const shaped = pad.shape === PcbPadShape.RoundRect || pad.shape === PcbPadShape.Octagon;
  const shape: FabPad['shape'] = pad.round ? 'circle' : pad.oval ? 'oval' : pad.shape === PcbPadShape.Rect ? 'rect' : 'polygon';
  // A surface pad has paste; a plated hole only when its part goes through reflow; a hole, an edge finger or a window has none.
  const paste = pad.kind === PcbPadKind.Smd || (pad.kind === PcbPadKind.ThroughHole && pad.pinInPaste);
  return {
    designator: pad.designator,
    number: pad.number,
    net: netName(pad.net),
    x: pad.x,
    y: pad.y,
    shape,
    w: pad.w,
    h: pad.h,
    rotation: pad.rotation,
    polygon: shaped ? cornered(pad) : [...pad.polygon],
    layers: pad.layers,
    drill: pad.drill,
    plated: pad.plated,
    maskExpansion: pad.layers === 0 ? null : pad.maskExpansion,
    pasteExpansion: paste && pad.layers !== 0 ? pad.pasteExpansion : null,
  };
}

/** A part's parameter by name, case aside; empty when it has none. */
function parameterOf(parameters: readonly { readonly name: string; readonly value: string }[], ...names: string[]): string {
  const wanted = names.map((name) => name.toLowerCase());
  return parameters.find((parameter) => wanted.includes(parameter.name.toLowerCase()))?.value ?? '';
}

/** The area of a closed polygon of x, y pairs, for telling the board's edge from its cut-outs. */
function area(points: readonly number[]): number {
  let sum = 0;
  for (let i = 0; i + 1 < points.length; i += 2) {
    const j = (i + 2) % points.length;
    sum += points[i] * points[j + 1] - points[j] * points[i + 1];
  }
  return Math.abs(sum / 2);
}

/**
 * The graphics of the board's entities as the renderer draws them: each segment and flattened arc on a silkscreen, fab or courtyard
 * layer a stroke, each solid fill there solid pieces. A footprint on the bottom draws on the bottom's layers (the renderer swaps them,
 * §5.7 F7). A stroke as thin as the thinnest line takes the board's smallest silk width.
 */
export function fabGraphics(entities: Iterable<Entity>, document: CadDocument, minWidth: number): { strokes: FabStroke[]; fills: FabFill[] } {
  const context = new DrawContext(document, textOptions());
  const graphics = context.layers.map((layer) => graphicsOf(layer.pcb?.role));
  const strokes: FabStroke[] = [];
  const fills: FabFill[] = [];
  const widthOf = (style: DrawStyle): number => (style.weight > 0 ? style.weight : minWidth);
  const stroke = (a: Vec2, b: Vec2, style: DrawStyle): void => {
    const g = graphics[style.layer];
    if (g === null || g === undefined || (a[0] === b[0] && a[1] === b[1])) return;
    strokes.push({ layer: g.layer, side: g.side, x0: a[0], y0: a[1], x1: b[0], y1: b[1], width: widthOf(style) });
  };
  const sink: DrawSink = {
    textMode: 'outlines',
    segment: (a, b, _dist, style) => stroke(a, b, style),
    arc(center, radius, start, sweep, _dist, style) {
      if (graphics[style.layer] === null || graphics[style.layer] === undefined || radius <= 0) return;
      const points = arcPoints(center, radius, start, sweep);
      for (let i = 1; i < points.length; i++) stroke(points[i - 1], points[i], style);
    },
    point: () => undefined,
    glyph: () => undefined,
    fill(loops, style, pattern) {
      const g = graphics[style.layer];
      // A hatch pattern is not copper or ink a fab prints; a solid is.
      if (g === null || g === undefined || pattern !== null) return;
      for (const points of solidPieces(loops)) fills.push({ layer: g.layer, side: g.side, points });
    },
  };
  for (const entity of entities) {
    const g = graphicsOf(entity.layer?.pcb?.role);
    // A footprint holds its own graphics; anything else draws only when it lies on a graphics layer.
    if (g === null && !(entity instanceof Insert)) continue;
    drawEntity(entity, sink, context, 'all');
  }
  return { strokes, fills };
}

/** Whether a footprint's pins go through holes, as a parts list says it; undefined when its block is not here. */
function mountOf(document: CadDocument, block: string): FabPart['mount'] {
  const pins = document.blockRecords.get(block)?.entities.filter((entity): entity is PcbPad => entity instanceof PcbPad && entity.number !== '') ?? [];
  return pins.length === 0 ? undefined : pins.some(({ drill }) => drill > 0) ? 'TH' : 'SMD';
}

/** Parts as the parts list and the pick-and-place file take them: those of the active variant (§5.9 A10). */
function fabPartsOf(document: CadDocument, design: PcbDesign, placed: readonly { readonly part: PcbPart; readonly block: string; readonly x: number; readonly y: number; readonly rotation: number }[]): FabPart[] {
  const components = new Map(design.components.map((component) => [component.id, component]));
  const variant = activeVariant(design);
  return placed.map(({ part, block, x, y, rotation }) => {
    const component = components.get(part.component);
    const { fitted, parameters: own } = variantPart(design, part, variant);
    // A component's fields count for each of its parts, as the parts list window shows them.
    const parameters = partParameters(own, component);
    // D13 (#887): the Comment is the value with its placeholders filled, else the MPN, else the component's name.
    const value = partValue(own, component);
    const footprint = part.footprint !== '' ? part.footprint : block;
    // §5.11 I5: Gerber X3's height is the body's (§5.10 T4), when the footprint sets one; its mount and outline come from the pads.
    const height = component?.footprints.find((choice) => choice.block === footprint)?.body?.height ?? 0;
    const mount = mountOf(document, block);
    return {
      ...(height > 0 ? { height } : {}),
      ...(mount === undefined ? {} : { mount }),
      designator: part.designator,
      component: component?.name ?? '',
      value,
      footprint,
      x,
      y,
      rotation,
      side: part.bottom ? 1 : 0,
      parameters: Object.fromEntries(parameters.map((parameter) => [parameter.name, parameter.value])),
      dnp: !fitted || isDnp(parameterOf(parameters, 'DNP', 'DNF')),
    };
  });
}

/**
 * The total parts list of the implementation `board` is of (multi-board PRD D32): what stands on its boards, and the parts that were sent to
 * none of them, such as a battery (D3), with what follows those. A part that waits for a place is in no list, as for one board.
 */
export async function pcbTotalBom(host: StylesHost, document: CadDocument, design: PcbDesign, board: PcbBoard, name: string, fab: PcbFabRequest['fab']): Promise<FabFile> {
  const parts: FabPart[] = [];
  for (const each of boardsBeside(design, board)) parts.push(...fabPartsOf(document, design, (await readBoard(host, document, each)).footprints));
  const gates = new Map<number, PcbPart>();
  if (implementationOf(design, board)?.parts.some((choice) => choice.board === ON_NO_BOARD)) {
    const places = planOf(await designPlan(host, document, design), board)?.places;
    for (const { entity } of await placedParts(host)) {
      const part = entity.pcb?.part;
      if (part != null && !gates.has(part.id) && places?.of(part.id) === ON_NO_BOARD) gates.set(part.id, part);
    }
  }
  parts.push(...fabPartsOf(document, design, [...gates.values()].map((part) => ({ part, block: part.footprint, x: 0, y: 0, rotation: 0 }))));
  return fabBomFile(name, parts, fab);
}

/** A board as the fab files take it (§5.7 F3), from the session as it is now. */
export async function pcbFabBoard(host: StylesHost, document: CadDocument, design: PcbDesign, board: PcbBoard, name: string): Promise<FabBoard> {
  const { model, fills } = await boardWithFills(host, document, design, board);
  const nets = new Map(design.nets.map((net) => [net.id, net.name]));
  const netName = (net: number): string => (net === 0 ? '' : (nets.get(net) ?? ''));
  const { rules } = board;

  const ounces = (thickness: number | undefined, preset: number): number => (thickness !== undefined && thickness > 0 ? Math.round((thickness / OUNCE_MM) * 100) / 100 : preset);

  const entities = model.owner === '' ? [] : [...(await ownerEntities(host, model.owner)).values()].map(({ entity }) => entity);
  const { strokes, fills: graphicFills } = fabGraphics(entities, document, rules.minSilkWidth);
  // §5.9 A10: a part the active variant leaves off is crossed on its side's fabrication layer (the assembly drawing).
  const context = new DrawContext(document, textOptions());
  for (const { part, runs } of unfittedCrosses(design, entities, (entity) => entityBounds(entity, context))) {
    const side = part.bottom ? 1 : 0;
    for (const at of [0, 4]) strokes.push({ layer: 'fab', side, x0: runs[at], y0: runs[at + 1], x1: runs[at + 2], y1: runs[at + 3], width: rules.minSilkWidth });
  }

  const parts = fabPartsOf(document, design, model.footprints);

  return {
    name,
    copperCount: model.copperCount,
    copperBottom: model.copperBottom,
    thickness: rules.boardThickness,
    outerCopperOz: ounces(copperThicknessOf(board, model.layers[0], 0), 1),
    innerCopperOz: ounces(model.layers.length > 2 ? copperThicknessOf(board, model.layers[1], 1) : undefined, 0.5),
    finish: rules.surfaceFinish,
    clearance: rules.minClearance,
    trackWidth: rules.minTrackWidth,
    // The board's edge first: the outline of the largest area; the others are its cut-outs.
    outlines: [...model.outlines].sort((a, b) => area(b.points) - area(a.points)).map((outline) => [...outline.points]),
    pads: model.pads.map((pad) => fabPadOf(pad, netName)),
    tracks: model.tracks.map((track) => ({ net: netName(track.net), layer: track.layer, width: track.width, points: [...track.points] })),
    vias: model.vias.map((via) => ({ net: netName(via.net), x: via.x, y: via.y, diameter: via.diameter, drill: via.drill, from: via.from, to: via.to, tented: via.tented })),
    regions: [
      ...model.zones.flatMap((zone) => holeFreePieces(fills.get(String(zone.id)) ?? []).map((points) => ({ net: netName(zone.net), layer: zone.layer, points }))),
      // §5.9 A8: the teardrops are copper regions of their net, and so are the areas drawn on a copper layer (command UI PRD D35).
      ...[...model.teardrops, ...model.areas].map((drop) => ({ net: netName(drop.net), layer: drop.layer, points: [...drop.points] })),
    ],
    strokes,
    fills: graphicFills,
    parts,
  };
}

/** The software the fab files name (`.GenerationSoftware`). */
const SOFTWARE = 'Mercator';
/** The white border round the board on BOARDEXPORT's PDF page, in mm. */
const PAGE_MARGIN = 5;

/** How the board's pick-and-place file turns a part on the bottom: as it was last made, else as its maker takes it; '' when nobody checked that. */
function bottomPartsOf({ bottomParts, rules }: PcbBoard): PcbFabFacts['bottomParts'] {
  const said = bottomParts !== '' ? bottomParts : rules.bottomParts;
  return said === 'above' || said === 'below' ? said : '';
}

/** The turn each fab's own parts need per footprint, read from the first part of the board that has it. */
function turnsOf({ footprints, pads }: BoardModel): PcbFabFacts['turns'] {
  const turns: Record<string, Partial<Record<FabHouse, number>>> = {};
  for (const { part, block, x, y, rotation } of footprints) {
    const name = part.footprint !== '' ? part.footprint : block;
    if (name in turns) continue;
    const own = pads.filter((pad) => pad.part === part.id);
    const drawn = drawnPads({ x, y, rotation, side: part.bottom ? 1 : 0 }, own);
    turns[name] = Object.fromEntries(
      FAB_HOUSES.flatMap((fab) => {
        const turn = fabTurn(fab, drawn);
        return turn === null ? [] : [[fab, turn] as const];
      }),
    );
  }
  return turns;
}

/** What FAB's form starts from (§5.7 F4). The board is read without its pours, which the form does not need. */
export async function pcbFabFacts(host: StylesHost, document: CadDocument, design: PcbDesign, board: PcbBoard): Promise<PcbFabFacts> {
  const model = await readBoard(host, document, board);
  const footprints = [...new Set(model.footprints.map(({ part, block }) => (part.footprint !== '' ? part.footprint : block)))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const count = Math.max(1, model.copperCount);
  return {
    fab: board.fab !== '' ? board.fab : board.rules.fileNames,
    rotationOffsets: design.rotationOffsets.map((offset) => ({ fab: offset.fab, footprint: offset.footprint, degrees: offset.degrees })),
    footprints,
    turns: turnsOf(model),
    parts: model.footprints.length,
    below: model.footprints.filter(({ part }) => part.bottom).length,
    bottomParts: bottomPartsOf(board),
    unplated: board.rules.platesHoles ? model.pads.filter(({ kind, drill, plated }) => kind === PcbPadKind.ThroughHole && drill > 0 && !plated).length : 0,
    outlined: model.outlines.length > 0,
    layers: [...Array.from({ length: count }, (_, k) => copperLayerName(k, count, model.copperBottom)), ...BOARD_LAYER_NAMES],
  };
}

/** The fab files of the board (§5.7 F4), for the fab and the files asked for. */
export async function pcbFab(host: StylesHost, document: CadDocument, design: PcbDesign, board: PcbBoard, request: PcbFabRequest): Promise<FabFile[]> {
  const made = await pcbFabBoard(host, document, design, board, request.name);
  return fabFiles(made, {
    fab: request.fab,
    date: request.date,
    software: SOFTWARE,
    version: request.version,
    job: request.job,
    bom: request.bom,
    cpl: request.cpl,
    ipcD356: request.ipcD356,
    gerberX3: request.gerberX3,
    ipc2581: request.ipc2581,
    rotationOffsets: request.rotationOffsets,
    ...(request.bottomParts === '' ? {} : { bottomParts: request.bottomParts }),
    // §5.9 A4: the job file's MaterialStackup, the board's own or the generic one.
    stackup: boardStackup(board, made.copperCount),
  });
}

/**
 * The design's parts for the BOM editor (§5.7 F5): each part once, by its id, from every copy (its gates on the sheets, its footprints
 * on the boards). A part's own parameters are the same on every copy (the editor sets them on all); the component's are the defaults. Its
 * footprint, and whether it is placed, are those of the implementation `board` is of (multi-board PRD D42), and a part that only stands on
 * another implementation's boards, as its connectors do, is left out.
 */
export async function pcbBom(host: StylesHost, document: CadDocument, design: PcbDesign, board: PcbBoard): Promise<PcbBomPart[]> {
  const implementation = implementationOf(design, board);
  const components = new Map(design.components.map((component) => [component.id, component]));
  const placed = await placedParts(host);
  const onBoards = new Set(boardFootprints(document, placed, implementation).map(({ entity }) => entity.pcb!.part!.id));
  const parts = new Map<number, PcbBomPart>();
  // What the schematic says of each part: a footprint on a board has its implementation's.
  const own = new Map<number, string>();
  const onSheets = new Set<number>();
  for (const { entity } of placed) {
    const part = entity.pcb?.part;
    if (part === null || part === undefined) continue;
    const known = parts.get(part.id);
    const component = components.get(part.component);
    const footprintOnly = onBoard(document, entity);
    if (!footprintOnly) onSheets.add(part.id);
    if (part.footprint !== '' && !(footprintOnly && own.has(part.id))) own.set(part.id, part.footprint);
    const footprint = implementation === null ? (own.get(part.id) ?? '') : footprintOfPart(implementation, part.id, own.get(part.id) ?? '');
    parts.set(part.id, {
      part: part.id,
      designator: part.designator,
      component: component?.name ?? '',
      footprint,
      placed: onBoards.has(part.id),
      parameters: known?.parameters ?? Object.fromEntries(part.parameters.map((parameter) => [parameter.name, parameter.value])),
      defaults: Object.fromEntries((component?.parameters ?? []).map((parameter) => [parameter.name, parameter.value])),
    });
  }
  return [...parts.values()].filter(({ part }) => implementation === null || onSheets.has(part) || onBoards.has(part)).sort((a, b) => a.designator.localeCompare(b.designator, 'en', { numeric: true }));
}

/**
 * The board as a drawing (§5.7 F6): DXF or DWG with every layer, KiCad's names, in mm; or a PDF of the layers named, the board at its
 * real size on a page as large as it with a white border. Null when the board is empty (no outline and no copper).
 */
export async function pcbBoardExport(host: StylesHost, document: CadDocument, design: PcbDesign, board: PcbBoard, format: PcbBoardFormat, layers: readonly string[] | null): Promise<(Blob | Uint8Array)[] | null> {
  const made = await pcbFabBoard(host, document, design, board, 'board');
  const points = [...made.outlines.flat(), ...made.pads.flatMap((pad) => [pad.x, pad.y]), ...made.tracks.flatMap((track) => track.points)];
  if (points.length < 2) return null;
  const drawing = boardDocument(made, layers === null ? {} : { layers: new Set(layers) });
  if (format === 'dxf') return [writeDocumentDxf(drawing).data];
  if (format === 'dwg') return [writeDocumentDwg(drawing).data];
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 1 < points.length; i += 2) {
    x0 = Math.min(x0, points[i]);
    x1 = Math.max(x1, points[i]);
    y0 = Math.min(y0, points[i + 1]);
    y1 = Math.max(y1, points[i + 1]);
  }
  const zone = { centre: { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }, width: x1 - x0 + 2 * PAGE_MARGIN, height: y1 - y0 + 2 * PAGE_MARGIN, angle: 0 };
  // One model unit is one millimetre on the page.
  const plotted = await plotPdf(documentSource(drawing, { drawingScale: 1 }), [{ kind: 'zone', zone, name: 'Board' }], {
    fonts: workerFonts().set,
    lineweights: true,
    title: 'Board',
    creationDate: new Date(),
  });
  return plotted.output;
}
