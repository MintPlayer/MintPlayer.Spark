import {
  boardAsked,
  boardsBeside,
  footprintOfPart,
  implementationOf,
  ON_NO_BOARD,
  PcbPadKind,
  writeDocumentDwg,
  writeDocumentDxf,
  type CadDocument,
  type PcbBoard,
  type PcbDesign,
  type PcbPart,
} from '@mintplayer/mercator-cad';
import { BOARD_LAYER_NAMES, boardDocument, cableDocument, copperLayerName, copyName, drawnPads, FAB_HOUSES, fabBomFile, fabFiles, fabTurn, isWireHoles, litCopper, type CableSheet, type FabFile, type FabHouse, type FabPart } from '@mintplayer/mercator-pcb';
import { documentSource, plotPdf, type ZoneSheet } from '@mintplayer/mercator-plot';
import { isPcbDesign } from '@mintplayer/mercator-snap';
import type { AnnotationAnswer, AnnotationQuery, AnnotationRequest, PcbBoardFormat, PcbBomPart, PcbFabFacts, PcbFabRequest } from '../annotate/annotation.protocol';
import { workerFonts } from '../fonts/drawing-fonts';
import type { StylesHost } from '../styles/styles-host';
import { boardFootprints, designPlan, onBoard, placedParts, planOf } from './pcb-board';
import { readBoard, type BoardModel } from './pcb-board-items';
import { board3dFacts } from './pcb-board-3d';
import { pcbKicadProject } from './pcb-kicad';
import { panelFab } from './pcb-panel';
import { boardStackup } from './pcb-stackup';
import { fabPartsOf, pcbFabBoard } from './pcb-fab-board';

// What a board is made and ordered with (docs/mercator_pcb_PRD.md §5.7): its files for a fab, its parts list, its pick-and-place file and its exports.
// pcb-fab-board.ts reads the board for them, and the fab library (fab.ts) writes the files.
//
// Only the worker's entry (view.worker.ts) imports this file. It brings the plot and PDF libraries, and the PDF writer's dynamic import
// of pdf-lib: a page module that reached it (the page imports some worker modules, annotation-modify.ts among them) made the page's
// build emit pdf-lib as a script that nothing loads, with shared scripts the chunk optimizer then removed (#869's CI,
// production-build.test.mjs).

/** The PCB outputs' questions (§5.7 F4-F6), answered here rather than with the other annotation questions. */
export type PcbOutputQuery = Extract<AnnotationQuery, { readonly kind: 'pcbFabFacts' | 'pcbFab' | 'pcbTotalBom' | 'pcbCable' | 'pcbBom' | 'pcbBoardExport' | 'pcbBoard3d' | 'pcbLitCopper' | 'pcbKicad' }>;

export const isPcbOutputQuery = (query: AnnotationQuery): query is PcbOutputQuery =>
  query.kind === 'pcbFabFacts' ||
  query.kind === 'pcbFab' ||
  query.kind === 'pcbTotalBom' ||
  query.kind === 'pcbCable' ||
  query.kind === 'pcbBom' ||
  query.kind === 'pcbBoardExport' ||
  query.kind === 'pcbBoard3d' ||
  query.kind === 'pcbLitCopper' ||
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
    if (query.kind === 'pcbCable') return { kind: 'pcbCable', parts: await pcbCablePdf(query.sheet) };
    if (query.kind === 'pcbBom') return { kind: 'pcbBom', parts: design === null || board === null ? [] : await pcbBom(host, document, design, board) };
    // §5.10 T7: the board in 3D, from the same board the fab files take.
    if (query.kind === 'pcbBoard3d') {
      if (design === null || board === null) return { kind: 'pcbBoard3d', board: null, models: [], maskColor: '', silkColor: '' };
      return { kind: 'pcbBoard3d', ...(await board3dFacts(host, document, design, board, await pcbFabBoard(host, document, design, board, ''))) };
    }
    if (query.kind === 'pcbLitCopper') {
      if (design === null || board === null) return { kind: 'pcbLitCopper', items: [] };
      return { kind: 'pcbLitCopper', items: litCopper(await pcbFabBoard(host, document, design, board, ''), new Set(query.nets), board.rules.boardThickness) };
    }
    // §5.11 I1: the design as a KiCad project.
    if (query.kind === 'pcbKicad') return { kind: 'pcbKicad', files: design === null || board === null ? [] : await pcbKicadProject(host, document, design, board, query.name) };
    return { kind: 'pcbBoardExport', parts: design === null || board === null ? null : await pcbBoardExport(host, document, design, board, query.format, query.layers) };
  };
  host.post({ type: 'annotationAnswer', seq: request.seq, answer: await answer() });
}

/**
 * The total parts list of the implementation `board` is of (multi-board PRD D32): what stands on its boards, and the parts that were sent to
 * none of them, such as a battery (D3), with what follows those. A part that waits for a place is in no list, as for one board.
 */
export async function pcbTotalBom(host: StylesHost, document: CadDocument, design: PcbDesign, board: PcbBoard, name: string, fab: PcbFabRequest['fab']): Promise<FabFile> {
  const parts: FabPart[] = [];
  for (const each of boardsBeside(design, board)) {
    const own = fabPartsOf(document, design, (await readBoard(host, document, each)).footprints);
    // A board that is made several times has its parts as often (D33), under the names they have on a panel.
    for (let copy = 1; copy <= each.count; copy++) parts.push(...own.map((part) => ({ ...part, designator: copyName(part.designator, copy) })));
  }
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

/** A cable's drawing on a page of A4 (multi-board PRD D35). */
export async function pcbCablePdf(sheet: CableSheet): Promise<(Blob | Uint8Array)[]> {
  const { document, width, height } = cableDocument(sheet);
  return pagePdf(document, { centre: { x: width / 2, y: height / 2 }, width, height, angle: 0 }, sheet.title);
}

/** A part of a drawing in mm as a PDF at its real size, the page as large as the part. */
async function pagePdf(document: CadDocument, zone: ZoneSheet, name: string): Promise<(Blob | Uint8Array)[]> {
  const plotted = await plotPdf(documentSource(document, { drawingScale: 1 }), [{ kind: 'zone', zone, name }], { fonts: workerFonts().set, lineweights: true, title: name, creationDate: new Date() });
  return plotted.output;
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

/** The fab files of the board (§5.7 F4), for the fab and the files asked for; or of the panel it is on (multi-board PRD D34), none for one that can't be made. */
export async function pcbFab(host: StylesHost, document: CadDocument, design: PcbDesign, board: PcbBoard, request: PcbFabRequest): Promise<FabFile[]> {
  const panel = request.panel === true ? await panelFab(host, document, design, board, request.name) : null;
  if (request.panel === true && panel === null) return [];
  const made = panel?.made ?? (await pcbFabBoard(host, document, design, board, request.name));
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
    stackup: boardStackup(panel?.board ?? board, made.copperCount),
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
  return [...parts.values()].filter(({ part, footprint }) => !isWireHoles(footprint) && (implementation === null || onSheets.has(part) || onBoards.has(part))).sort((a, b) => a.designator.localeCompare(b.designator, 'en', { numeric: true }));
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
  return pagePdf(drawing, zone, 'Board');
}
