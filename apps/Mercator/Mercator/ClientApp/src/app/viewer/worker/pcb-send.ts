import {
  boardById,
  boardCopperLayers,
  boardSpace,
  boardsOf,
  cloneEntity,
  eraseCommand,
  headerCommand,
  implementationOf,
  ON_NO_BOARD,
  recordValueOf,
  sendParts,
  transformEntity,
  translation,
  type CadDocument,
  type Command,
  type Entity,
  type PcbBoard,
  type PcbDesign,
  type PcbImplementation,
  type RecordObject,
} from '@mintplayer/mercator-cad';
import { cutNets, type Circuit, type CutPlan } from '@mintplayer/mercator-pcb';
import { divideCopper, insideWindow, type DividedBoard } from '@mintplayer/mercator-snap';
import type { PcbBlockFacts } from '../annotate/annotation.protocol';
import { emptyCommand, joined, type StylesHost } from '../styles/styles-host';
import { copperOn } from './pcb-arrange';
import { circuitOf, designPlan, designSchematic, placedParts, type DesignSheets } from './pcb-board';
import { addToBoard, copiesOf } from './pcb-board-edits';
import { footprintBoxes, ownerEntities, readBoard, type BoardModel } from './pcb-board-items';
import { cutCommand } from './pcb-board-symbols';
import { boardEdges, outlineBeside } from './pcb-probe';
import { connectorParts } from './pcb-wiring';
import { drawnBox } from './reference-ties';

// "Send to board" (docs/mercator_multi_board_PRD.md D8): the parts that stay together go to another board of the same implementation, with the
// tracks between them. What led to the parts that stay is taken off. Parts that a signal joins are only parted by a board connection symbol (D44),
// which the same step can put in the wires.

type Box = readonly [number, number, number, number];

/** How far parts are put from a board they do not fit on where they stood. */
const BESIDE = 5;

/** The parts of what is selected: the gates on a sheet, or the footprints on a board. */
export async function partsOf(host: StylesHost, handles: readonly string[]): Promise<number[]> {
  const picked = new Set(handles);
  return [...new Set((await placedParts(host)).flatMap(({ records, entity }) => (picked.has(records[0][0]) ? (entity.pcb?.part?.id ?? []) : [])))];
}

/** What goes along with the selected parts, and how less could (D8): what the form shows before anything moves. */
export async function blockFacts(host: StylesHost, document: CadDocument, design: PcbDesign, board: PcbBoard, asked: { readonly handles: readonly string[]; readonly parts?: readonly number[] }): Promise<PcbBlockFacts | null> {
  const implementation = implementationOf(design, board);
  if (implementation === null) return null;
  const all = await designPlan(host, document, design);
  const own = all.implementations.find((plan) => plan.implementation === implementation)!;
  const selected = (asked.parts ?? (await partsOf(host, asked.handles))).filter((part) => all.parts.has(part));
  if (selected.length === 0) return null;
  const block = all.circuit.blocksOf(selected);
  const boards = new Set(block.map((part) => own.places.of(part)));
  const named = (parts: readonly number[]) => parts.map((part) => ({ part, designator: all.parts.get(part)?.designator ?? '' }));
  return {
    implementation: implementation.id,
    selected: named(selected),
    block: named(block),
    divisions: all.circuit.divisions(selected).map(({ parts, nets }) => ({ parts: named(parts), nets: [...new Set(nets.map(({ name }) => name))] })),
    board: boards.size === 1 ? [...boards][0] : null,
  };
}

/** A board's own copper as a division reads it: what a letter or a logo draws stays where it is. */
const dividedOf = ({ pads, tracks, vias, zones }: BoardModel): DividedBoard => ({ pads, tracks: tracks.filter(({ kind }) => kind !== 'drawing'), vias, zones });

const united = (boxes: readonly (Box | null)[]): Box | null => {
  const there = boxes.filter((box): box is Box => box !== null);
  return there.length === 0 ? null : [Math.min(...there.map((box) => box[0])), Math.min(...there.map((box) => box[1])), Math.max(...there.map((box) => box[2])), Math.max(...there.map((box) => box[3]))];
};
const apart = (a: Box, b: Box): boolean => a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1];
const within = (a: Box, b: Box): boolean => a[0] >= b[0] && a[1] >= b[1] && a[2] <= b[2] && a[3] <= b[3];
const flat = (points: readonly number[]): Box => {
  const [xs, ys] = [points.filter((_, i) => i % 2 === 0), points.filter((_, i) => i % 2 === 1)];
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};

/** How far the parts move: not at all when they fit on the new board where they stand, else beside all that is there, on the grid. */
export function shiftFor(moving: readonly Box[], there: readonly Box[], outline: Box | null, grid: number): readonly [number, number] {
  const box = united(moving);
  const taken = united([...there, outline]);
  if (box === null || taken === null) return [0, 0];
  if ((outline === null || within(box, outline)) && moving.every((one) => there.every((other) => apart(one, other)))) return [0, 0];
  const snapped = (value: number): number => (grid > 0 ? Math.ceil(value / grid - 1e-9) * grid : value);
  return [snapped(taken[2] + BESIDE - box[0]), snapped(taken[1] - box[1])];
}

/** Which parts go where. A null `board` is one that is still to be made. */
interface Sending {
  readonly parts: readonly number[];
  readonly board: number | null;
  readonly cut: boolean;
}

interface SendPlan {
  readonly implementation: PcbImplementation;
  readonly target: PcbBoard | null;
  readonly read: DesignSheets;
  readonly circuit: Circuit;
  /** The parts that go, and where their footprints stand now. */
  readonly going: ReadonlySet<number>;
  readonly sources: readonly { readonly board: PcbBoard; readonly model: BoardModel; readonly handles: ReadonlySet<string> }[];
  /** Where the nets between what goes and what stays are cut; null when whole blocks go. */
  readonly cuts: CutPlan | null;
}

/** What a send does, or the message when it can't be done. Nothing has changed yet. */
async function sendPlan(host: StylesHost, document: CadDocument, design: PcbDesign, from: PcbBoard, { parts, board, cut }: Sending): Promise<SendPlan | string> {
  const implementation = implementationOf(design, from);
  const chosen = board === null || board === ON_NO_BOARD ? null : board;
  const target = chosen === null ? null : boardById(design, chosen);
  if (implementation === null || (chosen !== null && (target === null || !implementation.boards.includes(chosen)))) return 'pcbSendNoBoard';
  const read = await designSchematic(host, document);
  const circuit = circuitOf(read, design.nets);
  const asked = parts.filter((part) => read.parts.has(part));
  if (asked.length === 0) return 'pcbSendNothing';
  const going = new Set(cut ? asked : circuit.blocksOf(asked));

  const sources: { board: PcbBoard; model: BoardModel; handles: Set<string> }[] = [];
  for (const own of boardsOf(design, implementation)) {
    if (own === target) continue;
    const model = await readBoard(host, document, own);
    const handles = new Set(model.footprints.filter(({ part }) => going.has(part.id)).map(({ handle }) => handle));
    if (handles.size > 0) sources.push({ board: own, model, handles });
  }
  if (target?.frozen === true || sources.some((source) => source.board.frozen)) return 'pcbSendFrozen';

  if (!cut) return { implementation, target, read, circuit, going, sources, cuts: null };
  const crossing = circuit.pieces.filter((piece) => !piece.supply && piece.parts.some((part) => going.has(part)) && piece.parts.some((part) => !going.has(part)));
  const cuts = cutNets(read.schematic, crossing.map(({ net }) => net), going);
  return cuts.failed.length > 0 ? `pcbSendNotCut:${cuts.failed.join(', ')}` : { implementation, target, read, circuit, going, sources, cuts };
}

/** Why parts can't go to a board that is still to be made, so that no empty board is left behind; null when they can. */
export async function sendRefusal(host: StylesHost, document: CadDocument, design: PcbDesign, from: PcbBoard, parts: readonly number[], cut: boolean): Promise<string | null> {
  const plan = await sendPlan(host, document, design, from, { parts, board: null, cut });
  return typeof plan === 'string' ? plan : null;
}

/**
 * The command that sends parts to a board of their implementation, or to none (`ON_NO_BOARD`). `cut` sends these and no others: the nets they share
 * with what stays get a board connection symbol. Without it their whole blocks go. A message when it can't be done.
 */
export async function sendCommand(
  host: StylesHost,
  document: CadDocument,
  design: PcbDesign,
  from: PcbBoard,
  header: RecordObject | undefined,
  name: string,
  sending: Sending & { readonly board: number },
): Promise<{ readonly command: Command; readonly said: readonly string[]; readonly sent: number } | string> {
  const plan = await sendPlan(host, document, design, from, sending);
  if (typeof plan === 'string') return plan;
  const { implementation, target, read, circuit, going, sources, cuts } = plan;

  let command = emptyCommand(name);
  const said: string[] = [];
  if (cuts !== null) {
    const made = await cutCommand(host, document, name, read, circuit, cuts);
    command = made.command;
    if (made.symbols > 0) said.push(`pcbSendSymbols:${made.symbols}`);
  }

  if (sources.length > 0) {
    const targetModel = target === null ? null : await readBoard(host, document, target);
    const boxOf = footprintBoxes(document);
    const boxesOf = (model: BoardModel, of: (handle: string) => boolean): Box[] => 
      model.footprints
        .filter(({ handle }) => of(handle))
        .map(({ block, placed }): Box | null => boxOf(block, placed))
        .filter((box) => box !== null);
    const [edge] = targetModel === null ? [] : boardEdges(targetModel);
    const shift =
      targetModel === null
        ? ([0, 0] as const)
        : shiftFor(sources.flatMap(({ model, handles }) => boxesOf(model, (handle) => handles.has(handle))), boxesOf(targetModel, () => true), edge === undefined ? null : flat(edge), design.grid);
    const inner = target === null ? 0 : boardCopperLayers(document, target).length;
    const arrived: Entity[] = [];
    for (const { model, handles } of sources) {
      // The outer layers are every board's; an inner one only comes along to a board that has it.
      const bottom = model.copperCount - 1;
      const { along, gone, missing } = divideCopper(dividedOf(model), handles, (copper) => target !== null && (copper === 0 || copper === bottom || copper < inner - 1));
      const teardrops = copperOn(model, handles).teardrops;
      const wanted = new Set([...handles, ...along, ...gone, ...teardrops]);
      const copies = await copiesOf(host, [...wanted].map((handle) => ({ handle, cell: model.cellOf.get(handle) ?? null })));
      for (const { records, entity } of target === null ? [] : copies) {
        const handle = records[0][0];
        if (!handles.has(handle) && !along.has(handle)) continue;
        const copy = cloneEntity(entity);
        transformEntity(copy, translation(shift[0], shift[1]));
        arrived.push(copy);
      }
      const leaves = copies.filter(({ records }) => handles.has(records[0][0]) || gone.has(records[0][0]) || teardrops.includes(records[0][0]));
      if (leaves.length > 0) command = joined(command, eraseCommand(name, leaves.map(({ records }) => records)));
      const lost = [...gone].filter((handle) => !along.has(handle)).length;
      if (lost > 0) said.push(`pcbSendUnrouted:${lost}`);
      if (target !== null && missing.length > 0) said.push(`pcbViasMissing:${missing.length}`);
    }
    if (target !== null) command = joined(command, addToBoard(host, document, target, name, arrived.map((entity) => ({ entity, layer: entity.layer }))));
    if (shift[0] !== 0 || shift[1] !== 0) said.push('pcbSendBeside');
  }
  sendParts(implementation, [...going], sending.board);
  command = joined(command, headerCommand(name, header, { pcb: recordValueOf(design) }, []));
  return { command, said, sent: going.size };
}


/** The parts that stand inside an outline which lies beside the board's edge (F1), and that outline; null when there is none. */
export async function partsBeside(host: StylesHost, document: CadDocument, board: PcbBoard): Promise<{ readonly parts: number[]; readonly outline: readonly number[] } | null> {
  const model = await readBoard(host, document, board);
  const outline = outlineBeside(model);
  if (outline === null) return null;
  const ring = ringOf(outline);
  // A connector stays with its connection, which makes one on the other board.
  const plugs = connectorParts(document.header.pcb);
  return { outline, parts: model.footprints.filter(({ x, y, part }) => !plugs.has(part.id) && insideWindow(ring, [x, y])).map(({ part }) => part.id) };
}

const ringOf = (flat: readonly number[]): (readonly [number, number])[] => Array.from({ length: flat.length / 2 }, (_, i) => [flat[2 * i], flat[2 * i + 1]] as const);

/**
 * What else lies in an outline goes to the other board, to the same place (F1): the outline itself, holes, texts, pours and loose copper. The
 * parts went before, with the copper between them.
 */
export async function shapesInside(host: StylesHost, document: CadDocument, from: PcbBoard, target: PcbBoard, outline: readonly number[], name: string): Promise<Command> {
  const space = boardSpace(document, from);
  if (space === null) return emptyCommand(name);
  const [x0, y0, x1, y1] = flat(outline);
  const boxOf = drawnBox(document);
  const inside = [...(await ownerEntities(host, space.handle.toString(16).toUpperCase()))].filter(([, { entity }]) => {
    const box = entity.pcb?.part == null ? boxOf(entity) : null;
    const [x, y] = box === null ? [NaN, NaN] : [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
    return x >= x0 && x <= x1 && y >= y0 && y <= y1;
  });
  if (inside.length === 0) return emptyCommand(name);
  const shapes = await copiesOf(host, inside.map(([handle, { cell }]) => ({ handle, cell })));
  const erased = eraseCommand(name, shapes.map(({ records }) => records));
  return joined(erased, addToBoard(host, document, target, name, shapes.map(({ entity }) => ({ entity: cloneEntity(entity), layer: entity.layer }))));
}
