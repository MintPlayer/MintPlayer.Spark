import {
  addEntitiesCommand,
  boardOfOwner,
  boardOfSpace,
  currentLayer,
  designAfter,
  eraseCommand,
  headerCommand,
  Insert,
  isDesignPiece,
  layerOfRole,
  Line,
  newEntitiesCommand,
  PCB_WIRE_LAYER,
  instrumentTerminals,
  PcbInstrument,
  PcbJunction,
  PcbLabel,
  PcbLabelKind,
  PcbLayerRole,
  PcbSheetSymbol,
  recordValueOf,
  referenceKey,
  replaceCommand,
  XYZ,
  type CadDocument,
  type Command,
  type Entity,
  type Operation,
  type PcbDesign,
  type RecordObject,
  type RecordValue,
} from '@mintplayer/mercator-cad';
import { junctionsNeeded, Schematic } from '@mintplayer/mercator-pcb';
import { isPcbDesign, ownValue, partValue, setOwnValue, sheetsOf, showValue } from '@mintplayer/mercator-snap';
import { emptyCommand, joined, type StylesHost } from '../styles/styles-host';
import { boardOwner, designPlan, onBoard, placedParts } from './pcb-board';
import { applyDesignPlan } from './pcb-board-apply';
import { arrangePorts } from './pcb-advanced-modify';
import { symbolNamesCommand } from './pcb-board-symbols';
import { nameInstruments } from './pcb-instrument-edits';
import { componentBlocks } from './pcb-library';
import { addSheet, connectionPoints, isSchematicItem, isWire, newSheetIndex, pointKey, samePoint, sheetItems, type SheetPoint } from './pcb-sheet';
import { connectorParts } from './pcb-wiring';

// The schematic's followers (docs/mercator_pcb_PRD.md §5.5 C4), in the command that changes the sheet, so one undo takes back both:
// - a wire stays on what it ended on: a moved gate, label, junction or flag takes the wire ends at its old points to its new ones
//   (rubber-banding), unless the wire moved with it;
// - the junctions follow the wires: a dot is added where three or more ends meet or a wire ends on another's middle (`junctionsNeeded`),
//   and a dot that fewer than two wires or pins touch any more is taken away. A dot the user put where two wires cross stays: it is
//   what joins them.

const SCHEMATIC_TYPES = new Set(['Line', 'Insert', 'PcbJunction', 'PcbLabel', 'PcbNoConnect', 'PcbSheetSymbol', 'PcbBoardSymbol', 'PcbInstrument']);

/** The last state of each handle a command's operations leave: its record, or null when it is removed. */
function finalStates(operations: readonly Operation[]): Map<string, RecordObject | null> {
  const states = new Map<string, RecordObject | null>();
  for (const operation of operations) {
    if (operation.op === 'put') states.set(operation.handle, operation.record);
    else if (operation.op === 'remove') states.set(operation.handle, null);
  }
  return states;
}

/** The records that travel with an entity's and are records of their own: an insert's attributes and their end, a 3D polyline's corners. */
const PART_TYPES: ReadonlySet<string> = new Set(['AttributeEntity', 'Seqend', 'Vertex3D']);

/** The handles a record refers to, at any depth. */
export function referredKeys(value: RecordValue | undefined, into: string[] = []): string[] {
  if (value === null || value === undefined || typeof value !== 'object') return into;
  if (Array.isArray(value)) {
    for (const item of value) referredKeys(item, into);
    return into;
  }
  const key = referenceKey(value);
  if (key !== undefined) into.push(key);
  else for (const member of Object.values(value)) referredKeys(member, into);
  return into;
}

/**
 * A decoder of a command's state: an entity's record with the parts that state holds of it, by their owner, and the records of that
 * state it refers to, theirs in turn. An insert's record names its attributes by handle alone, and a new insert's attributes are in the
 * command only (not yet in the document), so its record alone does not decode ("Record B5 is referred to, but missing",
 * docs/mercator_pcb_PRD.md §5.7, the hand check). Nor does a new sheet's title block, whose block is new in the same command (§5.9,
 * the hand check: NEWSHEET stopped on "Record 82 is referred to, but missing").
 */
function stateDecoder(host: StylesHost, states: ReadonlyMap<string, RecordObject | null>): (handle: string, record: RecordObject) => Entity | undefined {
  const parts = new Map<string, [string, RecordObject][]>();
  for (const [handle, record] of states) {
    if (record === null || !PART_TYPES.has(String(record.$t))) continue;
    const owner = referenceKey(record['owner']);
    if (owner !== undefined) parts.set(owner, [...(parts.get(owner) ?? []), [handle, record]]);
  }
  // A block the document holds is the document's, though the command puts its record: no record lists a block's entities (each
  // holds its place instead), so a block decoded from its record alone is empty. A library update redefines its blocks, and the
  // gates on them then had no pins: the netlist lost every net, and the board its nets (followups PRD S1, #878).
  const document: CadDocument = host.view.builder.entities([]).document;
  const held = new Set(document.blockRecords.entries().map((block) => hex(block.handle)));
  const referable = new Map([...states].filter(([handle, record]) => record === null || record.$t !== 'BlockRecord' || !held.has(handle)));
  return (handle, record) => host.view.builder.detached(withReferredRecords([[handle, record], ...(parts.get(handle) ?? [])], referable))[0] as Entity | undefined;
}

/** The records given, then the records of `states` they refer to and those refer to in turn, each once: what decodes them together. */
export function withReferredRecords(given: readonly (readonly [string, RecordObject])[], states: ReadonlyMap<string, RecordObject | null>): [string, RecordObject][] {
  const taken = new Map<string, RecordObject>(given);
  const queue = [...taken.values()];
  while (queue.length > 0) {
    for (const key of referredKeys(queue.pop())) {
      const own = states.get(key);
      if (own === undefined || own === null || taken.has(key)) continue;
      taken.set(key, own);
      queue.push(own);
    }
  }
  return [...taken];
}

/**
 * The command with its followers in it: the sheet's (wires and junctions), then the boards' (§5.6 B2, D4). The command alone when it
 * changes nothing of a schematic, or the drawing is no design.
 */
export async function pcbFollowersInCommand(host: StylesHost, owner: string, command: Command): Promise<Command> {
  const document: CadDocument = host.view.builder.entities([]).document;
  if (!isPcbDesign(document)) return command;
  command = await nameInstruments(host, command);
  command = await valueFollowers(host, document, changedLocally(host, document, owner, command));
  const followed = boardOfOwner(document, owner) !== null ? command : await portFollowers(host, document, owner, await sheetFollowers(host, document, owner, command));
  return boardFollowers(host, document, followed);
}

/** The own value of the placed part a record is, by the part's id; null for any other record. */
function partValueIn(record: RecordObject | null | undefined): { id: number; value: string } | null {
  const part = record?.$t === 'Insert' ? ((record['pcb'] as RecordObject | null | undefined)?.['part'] as RecordObject | null | undefined) : null;
  if (part === null || part === undefined) return null;
  const parameters = (part['parameters'] as RecordObject[] | undefined) ?? [];
  const own = parameters.find((parameter) => String(parameter['name'] ?? '').toLowerCase() === 'value');
  return { id: Number(part['id'] ?? 0), value: String(own?.['value'] ?? '') };
}

/**
 * A part is one part on every sheet and board: a value given to one of its gates, or to its footprint, is given to its other copies in the same
 * command (#944). A board that is frozen or that another tab holds is left alone; `applyDesignPlan` brings it in step later.
 */
async function valueFollowers(host: StylesHost, document: CadDocument, command: Command): Promise<Command> {
  const after = finalStates(command.operations);
  const values = new Map<number, string>();
  for (const [handle, record] of finalStates(command.inverses)) {
    const was = partValueIn(record);
    const now = partValueIn(after.get(handle));
    if (was !== null && now !== null && was.id === now.id && was.value !== now.value) values.set(now.id, now.value);
  }
  if (values.size === 0) return command;
  const followers = (await placedParts(host)).filter(({ records, entity }) => {
    const part = entity.pcb!.part!;
    const value = values.get(part.id);
    if (value === undefined || after.has(records[0][0]) || (ownValue(part) ?? '') === value) return false;
    const board = boardOfSpace(document, entity.owner?.handle);
    return board === null || !host.view.parts.leavesAlone(board);
  });
  if (followers.length === 0) return command;
  for (const { entity } of followers) {
    const part = entity.pcb!.part!;
    setOwnValue(part, values.get(part.id)!);
    if (entity instanceof Insert) showValue(entity, partValue(part.parameters, document.header.pcb!.components.find(({ id }) => id === part.component)));
  }
  return joined(command, replaceCommand(command.name, followers));
}

/**
 * §5.9 A9: the sheet symbols that show this sheet keep a port for each of its hierarchical labels, in the command that changes them: a
 * new label adds its port, a renamed or erased one takes its port away. Nothing when the command touches no label.
 */
async function portFollowers(host: StylesHost, document: CadDocument, owner: string, command: Command): Promise<Command> {
  const after = finalStates(command.operations);
  const was = finalStates(command.inverses);
  const isLabel = (record: RecordObject | null): boolean => record !== null && String(record.$t) === 'PcbLabel';
  if (![...after.values(), ...was.values()].some(isLabel)) return command;
  try {
    const layout = sheetsOf(document).find((candidate) => candidate.associatedBlock !== null && hex(candidate.associatedBlock.handle) === owner);
    if (layout === undefined) return command;
    // The sheet's labels as the command leaves them.
    const decoder = stateDecoder(host, after);
    const sheet = new Map([...(await sheetItems(host, owner))].map(([handle, { entity }]) => [handle, entity]));
    for (const [handle, record] of after) {
      if (record === null) sheet.delete(handle);
      else if (isLabel(record)) {
        const entity = decoder(handle, record);
        if (entity !== undefined && entity.owner?.handle === parseInt(owner, 16)) sheet.set(handle, entity);
        else sheet.delete(handle);
      }
    }
    const names = [
      ...new Set(
        [...sheet.values()]
          .filter((entity): entity is PcbLabel => entity instanceof PcbLabel && entity.kind === PcbLabelKind.Hierarchical && entity.name.trim() !== '')
          .sort((a, b) => b.location.y - a.location.y || a.location.x - b.location.x)
          .map((label) => label.name.trim()),
      ),
    ];
    let followed = command;
    for (const other of sheetsOf(document)) {
      if (other === layout || other.associatedBlock === null) continue;
      const otherOwner = hex(other.associatedBlock.handle);
      const stale = [...(await sheetItems(host, otherOwner))].filter(([, { entity }]) => {
        if (!(entity instanceof PcbSheetSymbol) || entity.sheet.toUpperCase() !== layout.name.toUpperCase()) return false;
        const ports = arrangePorts(entity.ports, names, entity.width, entity.height);
        return ports.length !== entity.ports.length || ports.some((port, at) => port.name !== entity.ports[at].name || port.x !== entity.ports[at].x || port.y !== entity.ports[at].y);
      });
      if (stale.length === 0) continue;
      const shapes = await host.readShapes(stale.map(([handle, { cell }]) => ({ handle, cell })), true);
      const replaced = shapes.filter((shape) => shape.entity instanceof PcbSheetSymbol);
      for (const shape of replaced) {
        const symbol = shape.entity as PcbSheetSymbol;
        symbol.ports = arrangePorts(symbol.ports, names, symbol.width, symbol.height);
      }
      if (replaced.length > 0) followed = joined(followed, replaceCommand(command.name, replaced));
    }
    return followed;
  } catch {
    return command;
  }
}

const hex = (handle: number): string => handle.toString(16).toUpperCase();

/**
 * The boards kept in step (§5.6 B2): after a command that changes the schematic or the design's data, the footprints of deleted parts
 * go, a part's new footprint choice swaps its block, the pads take their new nets, the copper of a net that is gone follows the net
 * that took its pads, and the design's nets follow, in the same command. A frozen board is left as it is (D4): the page counts what waits. A failure returns the command alone, and says so with its reason (followups PRD D2): it used to pass in silence, and
 * the board fell out of step unseen.
 */
async function boardFollowers(host: StylesHost, document: CadDocument, command: Command): Promise<Command> {
  if (document.header.pcb === null) return command;
  const design = designAfter(document.header.pcb, command.operations);
  const after = finalStates(command.operations);
  const was = finalStates(command.inverses);
  const decodeIn = (states: ReadonlyMap<string, RecordObject | null>) => {
    const decoder = stateDecoder(host, states);
    return (handle: string, record: RecordObject | null): Entity | null => {
      if (record === null || !SCHEMATIC_TYPES.has(String(record.$t)) || typeof record['$k'] !== 'number') return null;
      return decoder(handle, record) ?? null;
    };
  };
  const decode = decodeIn(after);
  const decodeWas = decodeIn(was);
  const onSheet = (entity: Entity | null): boolean => entity !== null && entity.owner !== null && !onBoard(document, entity) && isSchematicItem(entity);
  const header = command.operations.some((operation) => operation.op === 'header' || isDesignPiece(operation.handle));
  const connectors = connectorParts(design);
  const isConnector = (entity: Entity | null): boolean => connectors.has(entity?.pcb?.part?.id ?? 0);
  try {
    const overlay = new Map<string, Entity | null>();
    for (const [handle, record] of after) {
      const entity = decode(handle, record);
      if (record === null || entity !== null) overlay.set(handle, entity);
    }
    // What changes a sheet, or a connector on a board: the other boards of its stack follow it (multi-board PRD D37).
    const follows = (entity: Entity | null): boolean => onSheet(entity) || isConnector(entity);
    const touched = [...overlay.values()].some(follows) || [...was].some(([handle, record]) => follows(decodeWas(handle, record)));
    if (!header && !touched) return command;
    const plan = await designPlan(host, document, design, overlay);
    const headRecord = host.view.contentHead.document['header'] as RecordObject | undefined;
    const own = new Set(after.keys());
    const names = await symbolNamesCommand(host, document, command.name, plan.circuit, plan.index, own);
    const sync = design.boards.every(({ frozen }) => frozen) ? emptyCommand(command.name) : await applyDesignPlan(host, document, design, headRecord, plan, command.name, { overlay, own, edges: movedEdges(document, design, after) });
    return [names, sync].reduce((all, next) => (next.operations.length === 0 ? all : joined(all, next)), command);
  } catch (error) {
    console.error('The board could not follow the schematic.', error);
    // The page splits a message at its colons: the reason keeps none.
    const reason = (error instanceof Error ? error.message : String(error)).replace(/:/g, ' -');
    host.post({ type: 'said', message: `pcbBoardFollowFailed:${reason}` });
    return command;
  }
}

/** The boards whose edge a command changes: a connector that moves with it moves the board over the others, and not its connection. */
function movedEdges(document: CadDocument, design: PcbDesign, after: ReadonlyMap<string, RecordObject | null>): ReadonlySet<number> {
  const outlines = new Set(document.layers.entries().filter((layer) => layer.pcb?.role === PcbLayerRole.Outline).map((layer) => hex(layer.handle)));
  const owners = new Set([...after.values()].flatMap((record) => (record !== null && outlines.has(referenceKey(record['layer']) ?? '') ? [referenceKey(record['owner'])] : [])));
  return new Set(design.boards.filter((board) => owners.has(boardOwner(document, board) ?? '')).map(({ id }) => id));
}

/** The sheet's followers: rubber-banding and junctions, on the sheet `owner` (§5.5 C4). */
async function sheetFollowers(host: StylesHost, document: CadDocument, owner: string, command: Command): Promise<Command> {
  const { view } = host;
  const after = finalStates(command.operations);
  const was = finalStates(command.inverses);
  const decodeIn = (states: ReadonlyMap<string, RecordObject | null>) => {
    const decoder = stateDecoder(host, states);
    return (handle: string, record: RecordObject): Entity | null => {
      if (!SCHEMATIC_TYPES.has(String(record.$t)) || typeof record['$k'] !== 'number') return null;
      const entity = decoder(handle, record);
      return entity !== undefined && isSchematicItem(entity) ? entity : null;
    };
  };
  const decode = decodeIn(after);
  const decodeWas = decodeIn(was);
  try {
    const nowItems = new Map<string, Entity | null>();
    const wasItems = new Map<string, Entity>();
    for (const [handle, record] of after) nowItems.set(handle, record === null ? null : decode(handle, record));
    for (const [handle, record] of was) {
      const entity = record === null ? null : decodeWas(handle, record);
      if (entity !== null) wasItems.set(handle, entity);
    }
    const touched = [...after.keys()].some((handle) => nowItems.get(handle) !== null || wasItems.has(handle));
    if (!touched) return command;

    // The sheet as the command leaves it: its cells and the edit layer, with the command's own records on top.
    const items = await sheetItems(host, owner);
    const where = new Map([...items].map(([handle, { cell }]) => [handle, cell]));
    const sheet = new Map([...items].map(([handle, { entity }]) => [handle, entity]));
    for (const [handle, record] of after) {
      if (record === null) sheet.delete(handle);
      else {
        const entity = nowItems.get(handle);
        if (entity !== null && entity !== undefined && entity.owner !== null && entity.owner.handle === parseInt(owner, 16)) sheet.set(handle, entity);
        else sheet.delete(handle);
      }
    }

    // Rubber-banding: the points a changed item joined at, and where they are now.
    const moved: { from: SheetPoint; to: SheetPoint }[] = [];
    for (const [handle, before] of wasItems) {
      const now = nowItems.get(handle);
      if (now === null || now === undefined || isWire(before)) continue;
      if (before instanceof PcbInstrument && now instanceof PcbInstrument) {
        // By their names: an oscilloscope can get two more channels.
        const places = new Map(instrumentTerminals(now).map(({ name, at }) => [name, at]));
        for (const { name, at } of instrumentTerminals(before)) {
          const to = places.get(name);
          if (to !== undefined && !samePoint(at, to)) moved.push({ from: at, to });
        }
        continue;
      }
      const from = connectionPoints(before);
      const to = connectionPoints(now);
      if (from.length !== to.length) continue;
      from.forEach((point, i) => {
        if (!samePoint(point, to[i])) moved.push({ from: point, to: to[i] });
      });
    }
    const stretched = new Map<string, Line>();
    if (moved.length > 0) {
      for (const [handle, entity] of sheet) {
        if (!isWire(entity) || after.has(handle)) continue;
        let start: SheetPoint = [entity.startPoint.x, entity.startPoint.y];
        let end: SheetPoint = [entity.endPoint.x, entity.endPoint.y];
        let changed = false;
        for (const { from, to } of moved) {
          if (samePoint(start, from)) {
            start = to;
            changed = true;
          }
          if (samePoint(end, from)) {
            end = to;
            changed = true;
          }
        }
        if (!changed) continue;
        // A copy for the netlist below: the sheet's own entity is the builder's, which only the command may change.
        const wire = Object.assign(new Line(), {
          startPoint: new XYZ(start[0], start[1], entity.startPoint.z),
          endPoint: new XYZ(end[0], end[1], entity.endPoint.z),
          pcb: entity.pcb,
        });
        stretched.set(handle, wire);
        sheet.set(handle, wire);
      }
    }

    // Junctions, only where the command changed something: a dot stays where it is needed, or where two wires cross (the user's dot
    // joins them); a dot elsewhere there goes, as does a dot that nothing touches any more.
    const changedItems = [...wasItems.values(), ...[...nowItems.values()].filter((entity): entity is Entity => entity !== null), ...stretched.values()];
    const affected = (point: SheetPoint): boolean =>
      changedItems.some((entity) => (isWire(entity) ? onSegment(point, [entity.startPoint.x, entity.startPoint.y], [entity.endPoint.x, entity.endPoint.y]) : connectionPoints(entity).some((at) => samePoint(at, point))));
    const schematic = new Schematic();
    addSheet(schematic, 1, [...sheet], newSheetIndex());
    const needed = junctionsNeeded(schematic, 1).map((point): SheetPoint => [point.x, point.y]);
    const neededAt = new Set(needed.map(pointKey));
    const dots = [...sheet].filter((pair): pair is [string, PcbJunction] => pair[1] instanceof PcbJunction);
    const dotAt = new Set(dots.map(([, dot]) => pointKey([dot.location.x, dot.location.y])));
    const missing = needed.filter((point) => !dotAt.has(pointKey(point)) && affected(point));
    const crossings = (point: SheetPoint): number =>
      schematic.wires.filter((wire) => onSegment(point, [wire.x0, wire.y0], [wire.x1, wire.y1]) && !samePoint(point, [wire.x0, wire.y0]) && !samePoint(point, [wire.x1, wire.y1])).length;
    const orphans = dots.filter(([handle, dot]) => {
      const point: SheetPoint = [dot.location.x, dot.location.y];
      return !after.has(handle) && affected(point) && !neededAt.has(pointKey(point)) && crossings(point) < 2;
    });
    if (stretched.size === 0 && missing.length === 0 && orphans.length === 0) return command;

    let followed = command;
    const tracked = await host.readShapes(
      [...stretched.keys(), ...orphans.map(([handle]) => handle)].map((handle) => ({ handle, cell: where.get(handle) ?? null })),
      true,
    );
    const byHandle = new Map(tracked.map((shape) => [shape.records[0][0], shape]));
    const replaced = [...stretched].flatMap(([handle, wire]) => {
      const shape = byHandle.get(handle);
      if (shape === undefined || !(shape.entity instanceof Line)) return [];
      shape.entity.startPoint = wire.startPoint;
      shape.entity.endPoint = wire.endPoint;
      return [shape];
    });
    if (replaced.length > 0) followed = joined(followed, replaceCommand(command.name, replaced));
    const erased = orphans.flatMap(([handle]) => {
      const shape = byHandle.get(handle);
      return shape === undefined ? [] : [shape.records];
    });
    if (erased.length > 0) followed = joined(followed, eraseCommand(command.name, erased));
    if (missing.length > 0) {
      const block = document.blockRecords.entries().find((record) => record.handle === parseInt(owner, 16));
      if (block !== undefined) {
        const layer = document.layers.get(PCB_WIRE_LAYER) ?? layerOfRole(document, PcbLayerRole.Schematic) ?? currentLayer(document);
        const made = missing.map((point) => Object.assign(new PcbJunction(), { location: new XYZ(point[0], point[1], 0) }));
        addEntitiesCommand(command.name, made, block, layer, view.seed);
        const added = newEntitiesCommand(command.name, made);
        host.placeNew(owner, document, made, added.operations);
        followed = joined(followed, added);
      }
    }
    return followed;
  } catch {
    // A follower never loses the edit itself: the ERC's dangling ends and junction checks are the safety net.
    return command;
  }
}

/**
 * C9: an edit inside a component's symbol or footprint block (BEDIT) makes the design's copy "changed locally", in the same command, so
 * undo takes the mark back with the edit. The page then offers "Save to library" and reminds of it on leaving.
 */
function changedLocally(host: StylesHost, document: CadDocument, owner: string, command: Command): Command {
  const ids = componentBlocks(document).get(owner);
  const design = document.header.pcb;
  if (ids === undefined || design === null || command.operations.length === 0) return command;
  const fresh = design.components.filter((component) => ids.includes(component.id) && !component.changedLocally);
  if (fresh.length === 0) return command;
  for (const component of fresh) component.changedLocally = true;
  const header = host.view.contentHead.document['header'] as RecordObject | undefined;
  return joined(command, headerCommand(command.name, header, { pcb: recordValueOf(design) }, []));
}

/** Whether `point` lies on the segment from `a` to `b`, its ends included. */
function onSegment(point: SheetPoint, a: SheetPoint, b: SheetPoint, tolerance = 1e-6): boolean {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = Math.hypot(dx, dy);
  if (length <= tolerance) return samePoint(point, a, tolerance);
  const cross = ((point[0] - a[0]) * dy - (point[1] - a[1]) * dx) / length;
  if (Math.abs(cross) > tolerance) return false;
  const along = ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / length;
  return along >= -tolerance && along <= length + tolerance;
}
