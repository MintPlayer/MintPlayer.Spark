import { boardById, implementationOf, type CadDocument, type PcbBoard, type PcbDesign } from '@mintplayer/mercator-cad';
import {
  boardSize,
  panelCuts,
  panelDesigns,
  panelDifferences,
  panelFabBoard,
  refitPanel,
  stopsPanel,
  type FabBoard,
  type PanelBoard,
  type PanelMake,
} from '@mintplayer/mercator-pcb';
import { panelOf } from '@mintplayer/mercator-snap';
import type { PcbPanelAsk, PcbPanelFacts } from '../annotate/annotation.protocol';
import type { StylesHost } from '../styles/styles-host';
import { edgeAndCutouts } from './pcb-board-edge';
import { readBoard, type BoardModel } from './pcb-board-items';
import { copperThicknessOf } from './pcb-board-setup';
import { pcbFabBoard } from './pcb-fab-board';

// Several boards made as one (docs/mercator_multi_board_PRD.md D34, §8.6). The form and the files ask the same question, so what the user saw is what the fab gets.

/** How far a point is from a segment. */
function distance(x: number, y: number, x0: number, y0: number, x1: number, y1: number): number {
  const [dx, dy] = [x1 - x0, y1 - y0];
  const length = dx * dx + dy * dy;
  const at = length === 0 ? 0 : Math.min(1, Math.max(0, ((x - x0) * dx + (y - y0) * dy) / length));
  return Math.hypot(x - x0 - at * dx, y - y0 - at * dy);
}

/** Whether a board has copper or a hole this close to a point. Its pours keep the board's own distance from the edge, and losing a bit of one harms nothing. */
function copperNear({ pads, vias, tracks }: BoardModel): NonNullable<PanelBoard['copperNear']> {
  return (x, y, reach) =>
    pads.some((pad) => {
      const turn = (pad.rotation * Math.PI) / 180;
      const [dx, dy] = [x - pad.x, y - pad.y];
      const [along, across] = [Math.abs(dx * Math.cos(turn) + dy * Math.sin(turn)), Math.abs(dy * Math.cos(turn) - dx * Math.sin(turn))];
      const [w, h] = [Math.max(pad.w, pad.drill), Math.max(pad.h, pad.drill)];
      return Math.hypot(Math.max(0, along - w / 2), Math.max(0, across - h / 2)) < reach;
    }) ||
    vias.some((via) => Math.hypot(x - via.x, y - via.y) < reach + via.diameter / 2) ||
    tracks.some(({ points, width }) => points.some((_, at) => at % 2 === 0 && at + 3 < points.length && distance(x, y, points[at], points[at + 1], points[at + 2], points[at + 3]) < reach + width / 2));
}

/** A board as the panel takes it, with what it is made of. */
function panelBoard(board: PcbBoard, model: BoardModel): { readonly board: PanelBoard; readonly make: PanelMake } {
  const { rules } = board;
  return {
    board: { id: board.id, outlines: edgeAndCutouts(model), copperNear: copperNear(model), copperToEdge: rules.copperToEdge, thickness: rules.boardThickness },
    make: {
      id: board.id,
      layers: model.copperCount,
      copperBottom: model.copperBottom,
      thickness: rules.boardThickness,
      copper: model.layers.map((layer, at) => copperThicknessOf(board, layer, at)),
      finish: rules.surfaceFinish,
      maskColor: rules.maskColor,
      silkColor: rules.silkColor,
    },
  };
}

/** The panel as it would be made now: where the boards lie, what parts them, and what is wrong with it. */
export async function panelFacts(host: StylesHost, document: CadDocument, design: PcbDesign, shown: PcbBoard, ask: Omit<PcbPanelAsk, 'q'>): Promise<PcbPanelFacts | null> {
  const implementation = implementationOf(design, shown);
  if (implementation === null) return null;
  const counts = new Map(ask.boards.filter(({ board, count }) => count > 0 && implementation.boards.includes(board)).map(({ board, count }) => [board, count]));
  const read = [];
  for (const id of counts.keys()) {
    const board = boardById(design, id);
    if (board !== null) read.push(panelBoard(board, await readBoard(host, document, board)));
  }
  const boards = read.map(({ board }) => board);
  const kinds = boards.flatMap((board) => {
    const size = boardSize(board);
    return size === null ? [] : [{ board: board.id, ...size, count: counts.get(board.id)! }];
  });
  const layout = refitPanel(kinds, ask.places ?? [], ask);
  const cuts = panelCuts(boards, { ...ask, width: layout.width, height: layout.height, places: layout.places });
  // A board without an edge lies nowhere, so the panel itself doesn't miss it.
  const bare = boards.filter((board) => boardSize(board) === null).map((board) => ({ trouble: 'edge' as const, boards: [board.id] }));
  return {
    width: layout.width,
    height: layout.height,
    places: layout.places,
    left: layout.left,
    shapes: boards.filter(({ outlines }) => outlines.length > 0).map(({ id, outlines }) => ({ board: id, outlines })),
    cuts: { ...cuts, problems: [...bare, ...cuts.problems] },
    designs: panelDesigns(ask.parting, layout.places),
    differs: panelDifferences(read.map(({ make }) => make)),
  };
}

/** The panel of a board's implementation as the fab files take it; null without one, and for one that would spoil a board. */
export async function panelFab(host: StylesHost, document: CadDocument, design: PcbDesign, shown: PcbBoard, name: string): Promise<{ readonly made: FabBoard; readonly board: PcbBoard } | null> {
  const implementation = implementationOf(design, shown);
  const panel = implementation === null ? null : panelOf(implementation);
  if (panel === null) return null;
  const counts = new Map<number, number>();
  for (const { board } of panel.places) counts.set(board, (counts.get(board) ?? 0) + 1);
  const facts = await panelFacts(host, document, design, shown, { ...panel, boards: [...counts].map(([board, count]) => ({ board, count })) });
  if (facts === null || facts.left.length > 0 || facts.differs.length > 0 || facts.cuts.problems.some(stopsPanel)) return null;
  const boards = new Map<number, FabBoard>();
  for (const id of counts.keys()) boards.set(id, await pcbFabBoard(host, document, design, boardById(design, id)!, name));
  const made = panelFabBoard(name, boards, facts.places, facts.cuts);
  return made === null ? null : { made, board: boardById(design, facts.places[0].board)! };
}
