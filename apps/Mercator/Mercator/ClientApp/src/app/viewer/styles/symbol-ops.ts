import {
  addEntitiesCommand,
  currentLayer,
  Insert,
  isSurveyPoint,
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
import { DrawContext } from '@mintplayer/mercator-render';
import {
  inCurrentStyle,
  insertToPoint,
  pointToInsert,
  symbolInsert,
  withSymbol,
  type PropertyChange,
  type PropertyTables,
  type SelectedEntity,
  type SymbolOp,
} from '@mintplayer/mercator-snap';
import { editLayerFor } from '../layer-mode-edit';
import type { PointLabelNames } from '../points/point-label-names';
import { surveySetup } from '../points/survey-setup';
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
 * applies to, `uses` what the page found the op needs from the library, `scale` the drawing's 1:n, and `current` the
 * user's current style, which a placed symbol or a marked point takes, as a drawn shape does.
 */
export async function symbolModify(
  host: StylesHost,
  request: {
    name: string;
    owner: string;
    entities: readonly SelectedEntity[];
    op: SymbolOp;
    uses: StyleUses | undefined;
    scale: number;
    current?: readonly PropertyChange[];
    pointLabels: PointLabelNames;
  },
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
    // The user's current style (#761 §4.4): a hotspot goes on the item chosen or just added in the Styles panel, which made
    // its layer current. D43: on an Edit layer only, the first one when the chosen layer is not, and none refuses. Decided
    // before the library's block is copied in, so a refusal leaves the drawing as it was.
    const tables: PropertyTables = { layer: (layer) => document.layers.get(layer), lineType: (lineType) => document.lineTypes.get(lineType) };
    const current = request.current ?? [];
    const layer = editLayerFor(inCurrentStyle([], current, tables, currentLayer(document)), new DrawContext(document).layers);
    if (layer === undefined) {
      host.post({ type: 'said', message: 'noEditLayer' });
      return;
    }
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
    // The current colour, linetype and lineweight.
    inCurrentStyle([entity], current, tables, layer);
    const added = addEntitiesCommand(name, [entity], owner, layer, view.seed);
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
  // A survey point without a symbol keeps its number (surveying PRD D1): it is an INSERT of the points' own block.
  const survey = op.op === 'toPoint' && found.some((f) => isSurveyPoint(f.entity)) ? surveySetup(host, name, request.pointLabels) : null;
  if (survey !== null) command = joined(command, survey.command);
  const pairs: { records: [string, RecordObject][]; entity: Entity }[] = [];
  for (const { records } of found) {
    const copy = view.builder.detached(records)[0] as Entity;
    if (op.op === 'toSymbol' && block !== null && copy instanceof Point) {
      pairs.push({ records, entity: pointToInsert(copy, block, op.scale, op.rotation) });
    } else if (op.op === 'toSymbol' && block !== null && symbolInsert(copy)) {
      withSymbol(copy, block, op.scale);
      pairs.push({ records, entity: copy });
    } else if (op.op === 'toPoint' && survey !== null && isSurveyPoint(copy)) {
      withSymbol(copy, survey.block, 1, 0);
      pairs.push({ records, entity: copy });
    } else if (op.op === 'toPoint' && symbolInsert(copy)) {
      pairs.push({ records, entity: insertToPoint(copy) });
    }
  }
  if (pairs.length > 0) command = joined(command, replaceCommand(name, pairs));
  if (command.operations.length === 0) {
    await host.applyEdit([], [], started);
    return;
  }
  command = host.recorded(command);
  await host.applyEdit(command.operations, ownersOf(command), started);
}
