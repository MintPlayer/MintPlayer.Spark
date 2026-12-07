import {
  addEntitiesCommand,
  currentLayer,
  Insert,
  ownersOf,
  Point,
  replaceCommand,
  STYLE_APP,
  writeKeyValues,
  XYZ,
  type BlockRecord,
  type Command,
  type Entity,
  type RecordObject,
} from '@mintplayer/mercator-cad';
import { insertToPoint, pointToInsert, symbolInsert, type SelectedEntity, type SymbolOp } from '@mintplayer/mercator-snap';
import { applyStyleUses, styleAppIdCommand } from './styles-apply';
import { emptyCommand, joined, type StylesHost } from './styles-host';
import { hasUses, type StyleUses } from './style-uses';

// The worker's handling of the `symbol` modifications of the Insert symbol, Hotspot, Snap point commands and the Point
// tab's Symbol choice (styles PRD D23, D27, D28). Copy on use is part of the same command (D25): one undo takes the
// block and the INSERT back together.

/** The block a name is in the drawing now. */
const blockNamed = (host: StylesHost, name: string): BlockRecord | null => host.view.builder.entities([]).document.blockRecords.get(name) ?? null;

/**
 * Runs a symbol op as one command. `owner` is the layout's block record handle, `entities` the selection a conversion
 * applies to, `uses` what the page found the op needs from the library, and `scale` the drawing's 1:n.
 */
export async function symbolModify(
  host: StylesHost,
  request: { name: string; owner: string; entities: readonly SelectedEntity[]; op: SymbolOp; uses: StyleUses | undefined; scale: number },
): Promise<void> {
  const started = performance.now();
  const view = host.view;
  const { op, name } = request;
  let command: Command = emptyCommand(name);

  // The block an op names, added to the drawing first when it lacks it, in this command.
  const useBlock = (item: string): BlockRecord | null => {
    if (!hasUses(request.uses)) return null;
    const applied = applyStyleUses(host, name, request.uses, request.scale);
    command = joined(command, applied.command);
    // The new records are in the document before the INSERT that names them is built.
    if (applied.command.operations.length > 0) view.builder.apply(applied.command.operations);
    const blockName = applied.names.get(item);
    return blockName === undefined ? null : blockNamed(host, blockName);
  };

  if (op.op === 'insert' || op.op === 'mark') {
    const { document } = view.builder.entities([]);
    const owner = document.blockRecords.entries().find((record) => record.handle.toString(16).toUpperCase() === request.owner);
    if (owner === undefined) throw new Error(`The drawing has no block record ${request.owner}.`);
    let entity: Entity;
    if (op.op === 'insert') {
      const block = useBlock(op.item);
      if (block === null) {
        host.post({ type: 'said', message: 'noSymbolChosen' });
        return;
      }
      const insert = new Insert();
      insert.block = block;
      insert.insertPoint = new XYZ(op.at[0], op.at[1], 0);
      insert.rotation = op.rotation;
      insert.xScale = op.scale;
      insert.yScale = op.scale;
      insert.zScale = op.scale;
      entity = insert;
    } else {
      const point = new Point();
      point.location = new XYZ(op.at[0], op.at[1], 0);
      writeKeyValues(point, STYLE_APP, { role: op.role });
      // MERCATOR_STYLE is registered in the same command, or a file drops the role (cad api).
      const registered = styleAppIdCommand(host, name);
      if (registered !== null) command = joined(command, registered.command);
      entity = point;
    }
    const added = addEntitiesCommand(name, [entity], owner, currentLayer(document), view.seed);
    host.placeNew(request.owner, document, [entity], added.operations);
    command = host.recorded(joined(command, added));
    await host.applyEdit(command.operations, ownersOf(command), started);
    return;
  }

  // D28: the selected points become symbols, or the selected symbols points, each in place and with its handle.
  const found = await host.readShapes(request.entities, true);
  const block = op.op === 'toSymbol' ? useBlock(op.item) : null;
  if (op.op === 'toSymbol' && block === null) {
    host.post({ type: 'said', message: 'noSymbolChosen' });
    return;
  }
  const pairs: { records: [string, RecordObject][]; entity: Entity }[] = [];
  for (const { records } of found) {
    const copy = view.builder.detached(records)[0] as Entity;
    if (op.op === 'toSymbol' && block !== null && copy instanceof Point) pairs.push({ records, entity: pointToInsert(copy, block, op.scale, op.rotation) });
    else if (op.op === 'toPoint' && symbolInsert(copy)) pairs.push({ records, entity: insertToPoint(copy) });
  }
  if (pairs.length > 0) command = joined(command, replaceCommand(name, pairs));
  if (command.operations.length === 0) {
    await host.applyEdit([], [], started);
    return;
  }
  command = host.recorded(command);
  await host.applyEdit(command.operations, ownersOf(command), started);
}
