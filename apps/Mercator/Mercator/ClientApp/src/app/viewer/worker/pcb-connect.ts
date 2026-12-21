import {
  boardById,
  boardSpace,
  composeSimilarity,
  newEntitiesCommand,
  PcbBody3D,
  PcbComponent,
  PcbFootprintChoice,
  PcbParameter,
  rotationAbout,
  transformEntity,
  translation,
  XYZ,
  type CadDocument,
  type Command,
  type Insert,
  type PcbBoard,
  type PcbDesign,
  type Similarity,
} from '@mintplayer/mercator-cad';
import { connectorBox, connectorFamily, connectorFootprint, footprintToDrawing, partTemplate } from '@mintplayer/mercator-pcb';
import {
  connectionFrom,
  contactPoints,
  DESIGNATOR_TAG,
  footprintPadNets,
  lineUp,
  motionBetween,
  partBlockPayload,
  PartMove,
  placement,
  plugPlace,
  plugSpot,
  stackOfConnection,
  VALUE_TAG,
  type BoardRoom,
  type ConnectionNews,
  type ConnectorSpot,
} from '@mintplayer/mercator-snap';
import { newDrawingTemplate } from '../../import/new-drawing-template';
import { boardRef, inImplementation } from '../pcb/board-refs';
import type { PlacedCopy } from '../styles/placed-copies';
import { emptyCommand, joined, type StylesHost } from '../styles/styles-host';
import { newFootprint, trackBoxes, turnFootprint, type Box } from './pcb-arrange';
import { padNetsOf, padNumbers, type DesignPlan, type ImplementationPlan, type Overlay } from './pcb-board';
import { followedTracks, movedVias } from './pcb-board-edits';
import { footprintBoxes, readBoard, settleTexts } from './pcb-board-items';
import { boardEdges, pcbRouteBoard } from './pcb-probe';
import { CONNECTOR_SOURCE, connectorComponent, placeOf, samePlace, sameTurn, type PlugPart } from './pcb-wiring';

// The connectors on the boards (docs/mercator_multi_board_PRD.md D9, D37, D42): made, placed, and kept at one place over the boards of a stack, in the
// command that changes what they follow.

const hex = (handle: number): string => handle.toString(16).toUpperCase();
/** A message's parts are split at its colons. */
const plain = (text: string): string => text.replaceAll(':', ' ');

/**
 * The footprints and the components of the connectors that the design lacks (D14), made ahead of what uses them. Without a connection to the server the
 * first connector can't be made: the boards follow without it, and it comes with the next change.
 */
export async function connectorBlocks(host: StylesHost, document: CadDocument, design: PcbDesign, all: DesignPlan, name: string): Promise<{ readonly command: Command; readonly made: boolean }> {
  const wanted = new Map<string, PlugPart[]>();
  for (const { wiring } of all.implementations) for (const plug of wiring?.plugs.values() ?? []) wanted.set(plug.part.footprint, [...(wanted.get(plug.part.footprint) ?? []), plug]);
  let command = emptyCommand(name);
  let made = false;
  for (const [footprint, plugs] of wanted) {
    const drawn = connectorFootprint(plugs[0].connector);
    if (document.blockRecords.get(footprint) === null) {
      try {
        const drawing = footprintToDrawing(partTemplate(await newDrawingTemplate(), 'Footprint'), drawn, { source: 'mercator' });
        const block = host.payloadBlocks?.(partBlockPayload(drawing, footprint, `connector-${footprint}`), name);
        if (block !== undefined) command = joined(command, block);
      } catch (error) {
        console.error('A connector could not be made.', error);
        host.post({ type: 'said', message: `pcbConnectorFailed:${plain(footprint)}` });
        continue;
      }
    }
    let component = connectorComponent(design, footprint);
    if (component === undefined) {
      component = Object.assign(new PcbComponent(), { id: design.nextId++, name: footprint, prefix: 'J', source: CONNECTOR_SOURCE, description: drawn.description });
      // What to order, where the parts lists look for it.
      const order = plugs[0].connector.mount === 'cable' ? connectorFamily(plugs[0].connector.family).order?.(plugs[0].connector.pins) : undefined;
      if (order !== undefined) component.parameters = Object.entries({ Manufacturer: order.maker, MPN: order.board }).map(([name, value]) => Object.assign(new PcbParameter(), { name, value }));
      component.footprints = [Object.assign(new PcbFootprintChoice(), { block: footprint, body: Object.assign(new PcbBody3D(), { height: drawn.body?.height ?? 0 }) })];
      design.components.push(component);
      made = true;
    }
    for (const { part } of plugs) part.component = component.id;
  }
  return { command, made };
}

const stays = (m: Similarity): boolean => [1, 0, 0, 1, 0, 0].every((value, at) => Math.abs(m[at] - value) < 1e-6);

/** What stands on the boards, for a connector that looks for a place: as the command leaves them. */
class BoardRooms {
  private readonly known = new Map<number, Promise<{ readonly edge: number[] | null; readonly boxes: Box[]; readonly pads: readonly { net: number; x: number; y: number }[] }>>();

  constructor(
    private readonly host: StylesHost,
    private readonly document: CadDocument,
    private readonly overlay: Overlay,
    private readonly arrived: readonly { readonly insert: Insert; readonly board: PcbBoard }[],
    /** The footprints that the same command takes away: another connector may take the place of one. */
    private readonly going: ReadonlySet<string>,
  ) {}

  private async read(board: PcbBoard) {
    const model = await readBoard(this.host, this.document, board);
    const boxOf = footprintBoxes(this.document);
    const stays = model.footprints.filter(({ handle }) => !this.overlay.has(handle) && !this.going.has(handle));
    const footprints = new Set(model.footprints.map(({ handle }) => handle));
    const around = (x: number, y: number, w: number, h: number): Box => [x - w / 2, y - h / 2, x + w / 2, y + h / 2];
    const boxes: (Box | null)[] = [
      ...stays.map(({ block, placed }) => boxOf(block, placed)),
      ...this.arrived.filter((one) => one.board === board).map(({ insert }) => boxOf(insert.block?.name ?? '', placement([insert.insertPoint.x, insert.insertPoint.y], insert.rotation, insert.xScale < 0))),
      ...model.pads.filter(({ handle }) => !footprints.has(handle)).map(({ x, y, w, h }) => around(x, y, w + 1, h + 1)),
      ...model.vias.map(({ x, y, diameter }) => around(x, y, diameter + 0.4, diameter + 0.4)),
      ...model.tracks.filter(({ handle }) => !this.overlay.has(handle)).flatMap(trackBoxes),
    ];
    return { edge: boardEdges(model)[0] ?? null, boxes: boxes.filter((box): box is Box => box !== null), pads: model.pads.filter(({ handle }) => !this.going.has(handle)) };
  }

  /** A board's room for a connector with these nets. */
  async of(board: PcbBoard, nets: ReadonlySet<number>): Promise<BoardRoom> {
    if (!this.known.has(board.id)) this.known.set(board.id, this.read(board));
    const { edge, boxes, pads } = await this.known.get(board.id)!;
    const own = pads.filter(({ net }) => nets.has(net));
    const middle = (of: 'x' | 'y'): number => own.reduce((sum, pad) => sum + pad[of], 0) / own.length;
    return { edge, boxes, near: own.length === 0 ? null : [middle('x'), middle('y')] };
  }

  async add(board: PcbBoard, box: Box): Promise<void> {
    (await this.known.get(board.id))?.boxes.push(box);
  }
}

/** What the user's own command did to connectors: the place of one is the place of its connection (D37), or the whole board moved over the others. */
function followUser({ wiring, touched }: ImplementationPlan, edges: ReadonlySet<number>): void {
  for (const { insert, board } of touched) {
    const own = insert.pcb!.part!;
    const plug = wiring!.plugs.get(own.id);
    if (plug === undefined || plug.plug.board !== board.id) continue;
    if (own.designator !== '') plug.plug.designator = plug.part.designator = own.designator;
    const { connection, stack } = plug;
    const at = stack?.boards.find((one) => one.board === board.id);
    if (stack === null || at === undefined || !at.aligned || !connection.plugs.some(({ placed }) => placed)) continue;
    const [now, wanted] = [placeOf(insert), plugPlace(connection, stack, board.id)!];
    if (samePlace(now, wanted)) continue;
    if (edges.has(board.id) && now.bottom === wanted.bottom && sameTurn(now.rotation, wanted.rotation)) {
      at.dx += now.x - wanted.x;
      at.dy += now.y - wanted.y;
    } else Object.assign(connection, connectionFrom(connection, stack, board.id, now) ?? {});
  }
}

export interface ConnectorWork {
  /** The new connectors. */
  readonly command: Command;
  /** The tracks and teardrops that go, as their board is without them. */
  readonly erased: readonly PlacedCopy[];
  /** Whether the design's own data changed. */
  readonly stored: boolean;
}

/**
 * The connectors as the plan has them: new ones at a free place at the edge of their board, and those that stand there already at the place of their
 * connection, with their tracks (D37). `changed` gets the copies that change. `edges` are the boards whose edge the user's command moves.
 */
export async function applyConnectors(
  host: StylesHost,
  document: CadDocument,
  design: PcbDesign,
  all: DesignPlan,
  name: string,
  { overlay, edges }: { readonly overlay: Overlay; readonly edges: ReadonlySet<number> },
  changed: Map<string, PlacedCopy>,
): Promise<ConnectorWork> {
  let command = emptyCommand(name);
  const erased: PlacedCopy[] = [];
  let stored = false;
  for (const own of all.implementations) {
    const { implementation, wiring, footprints, touched, plan } = own;
    if (wiring === null) continue;
    const { connections, stacks, news } = wiring.plan;
    // By its own name when it has one: the page hears of an implementation that was just made later than of its connectors.
    const several = design.implementations.length > 1;
    const where = several && implementation.name !== '' ? ` (${plain(implementation.name)})` : inImplementation(design, implementation.id);
    const called = (names: readonly string[]): string => `${names.map(plain).join(', ')}${where}`;
    const before = JSON.stringify([implementation.connections, implementation.stacks]);
    followUser(own, edges);
    const standing = new Map([...footprints].map(([handle, { copy, board }]) => [copy.entity.pcb!.part!.id, { handle, copy, board }]));
    const arrived = new Set(touched.map(({ insert }) => insert.pcb!.part!.id));
    const rooms = new BoardRooms(host, document, overlay, touched, new Set(plan.remove));

    for (const connection of connections) {
      for (const plug of connection.plugs) if (standing.has(plug.part) || arrived.has(plug.part)) plug.placed = true;
      const stack = stackOfConnection(stacks, connection);
      const signals = new Set(connection.contacts.map(({ net }) => net).filter((net) => wiring.nets.some(({ id, supply }) => id === net && !supply)));
      const open = connection.plugs.flatMap((plug) => {
        const [board, made] = [boardById(design, plug.board), wiring.plugs.get(plug.part)!];
        const block = document.blockRecords.get(made.part.footprint);
        return plug.placed || board === null || host.view.parts.leavesAlone(board) || block === null ? [] : [{ plug, board, made, block }];
      });
      if (open.length === 0) continue;
      if (stack !== null) {
        const around = new Map<number, BoardRoom>();
        for (const { board: id } of connection.plugs) around.set(id, await rooms.of(boardById(design, id)!, signals));
        lineUp(connection, stack, around, design.grid);
      }
      for (const { plug, board, made, block } of open) {
        const space = boardSpace(document, board);
        const component = design.components.find(({ id }) => id === made.part.component);
        if (space === null || component === undefined) continue;
        const spot: ConnectorSpot = stack === null ? plugSpot(connection, await rooms.of(board, signals), design.grid) : plugPlace(connection, stack, board.id)!;
        const padNets = padNetsOf(footprintPadNets(plan, plug.part, padNumbers(block)));
        const insert = newFootprint(host, document, space, name, { component, part: made.part, block, at: [spot.x, spot.y], rotation: spot.rotation, bottom: made.bottom, padNets });
        const added = newEntitiesCommand(name, [insert]);
        host.placeNew(hex(space.handle), document, [insert], added.operations);
        command = joined(command, added);
        plug.placed = true;
        const box = footprintBoxes(document)(block.name, placement([spot.x, spot.y], spot.rotation, made.bottom)) ?? connectorBox(made.connector);
        await rooms.add(board, [...box] as unknown as Box);
      }
    }

    const moves = new Map<string, { readonly board: PcbBoard; readonly motion: Similarity; readonly handles: Set<string>; readonly names: string[] }>();
    for (const made of wiring.plugs.values()) {
      const here = standing.get(made.part.id);
      if (here === undefined || host.view.parts.leavesAlone(here.board)) continue;
      const insert = here.copy.entity as Insert;
      const part = insert.pcb!.part!;
      let differs = false;
      if (part.designator !== made.plug.designator) {
        part.designator = made.plug.designator;
        setText(insert, DESIGNATOR_TAG, part.designator);
        differs = true;
      }
      if (part.component !== made.part.component && made.part.component !== 0) {
        part.component = made.part.component;
        setText(insert, VALUE_TAG, made.part.footprint);
        differs = true;
      }
      const wanted = made.stack === null ? null : plugPlace(made.connection, made.stack, here.board.id);
      const now = placeOf(insert);
      if (wanted !== null && !samePlace(now, wanted)) {
        const flipped = made.stack!.boards.find(({ board }) => board === here.board.id)!.flipped;
        const motion = motionBetween(contactPoints(made.connection, flipped, now), contactPoints(made.connection, flipped, wanted));
        if (now.bottom !== wanted.bottom) turnFootprint(host, document, insert, wanted);
        else {
          transformEntity(insert, composeSimilarity(translation(wanted.x - now.x, wanted.y - now.y), rotationAbout([now.x, now.y], wanted.rotation - now.rotation)));
          insert.insertPoint = new XYZ(wanted.x, wanted.y, insert.insertPoint.z);
          settleTexts(document, insert);
        }
        differs = true;
        if (motion !== null && !stays(motion)) {
          const key = `${here.board.id}/${motion.map((value) => value.toFixed(5)).join('/')}`;
          const move = moves.get(key) ?? { board: here.board, motion, handles: new Set<string>(), names: [] };
          move.handles.add(here.handle);
          move.names.push(part.designator);
          moves.set(key, move);
        }
      }
      if (differs) changed.set(here.handle, here.copy);
    }
    for (const { board, motion, handles, names } of moves.values()) {
      const { tracks, lost } = new PartMove(await pcbRouteBoard(host, document, design, board), handles).at(motion);
      const model = await readBoard(host, document, board);
      const { followed, gone } = await followedTracks(host, model, handles, tracks, lost);
      for (const copy of [...followed, ...(await movedVias(host, model, handles, () => motion))]) changed.set(copy.records[0][0], copy);
      erased.push(...gone);
      host.post({ type: 'said', message: `pcbConnectorMoved:${called(names)}:${boardRef(board.id)}` });
      if (lost.length > 0) host.post({ type: 'said', message: `pcbMoveUnrouted:${lost.length}` });
    }

    for (const each of news) host.post({ type: 'said', message: newsText(each, called(each.connection.plugs.map(({ designator }) => designator))) });
    if (JSON.stringify([connections, stacks]) !== before) {
      Object.assign(implementation, { connections, stacks });
      stored = true;
    }
  }
  return { command, erased, stored };
}

function newsText({ what, connection }: ConnectionNews, names: string): string {
  if (what === 'made') return `pcbConnectionMade:${names}:${connection.plugs.map(({ board }) => boardRef(board)).join(', ')}`;
  return what === 'grown' ? `pcbConnectionGrown:${names}:${connection.pins}` : `pcbConnectionGone:${names}`;
}

function setText(insert: Insert, tag: string, text: string): void {
  for (const attribute of insert.attributes) if (attribute.tagName.toUpperCase() === tag) attribute.value = text;
}
