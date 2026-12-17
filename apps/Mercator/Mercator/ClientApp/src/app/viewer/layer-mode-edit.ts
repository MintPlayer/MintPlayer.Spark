import { appIdCommand, appIdNamesOf, LAYER_APP, layerModeCommand, type Command, type Layer, type LayerMode, type RecordObject } from '@mintplayer/mercator-cad';
import { layerAcceptsShapes, layerModeOf } from '@mintplayer/mercator-render';

/** An APPID record of Mercator's own (MERCATOR, MERCATOR_LAYER, MERCATOR_STYLE, MERCATOR_COMMENT). */
export const isMercatorAppId = (record: RecordObject): boolean => record.$t === 'AppId' && typeof record['name'] === 'string' && record['name'].startsWith('MERCATOR');

/**
 * Styles PRD D43: new shapes go on Edit layers only. The layer the user's style chose, when it is in Edit; else the first
 * Edit layer of the drawing; `undefined` when no layer is in Edit (the shape is refused). A drawing with no layer table
 * entry (`chosen` null) is left as it is.
 */
export function editLayerFor<T extends Layer>(chosen: T | null, layers: readonly T[]): T | null | undefined {
  if (chosen === null) return null;
  const accepts = (layer: Layer): boolean => layerAcceptsShapes({ name: layer.name, rgb: [0, 0, 0], mode: layerModeOf(layer) });
  return accepts(chosen) ? chosen : layers.find(accepts);
}

/**
 * Followups PRD D26 (#889): the owners whose edit layers hold an entity on the layer `name`, which a change of the layer's mode
 * rebuilds (their tiles and snaps are the page's copy of what the session drew there). Order and duplicates of `owners` are kept out.
 */
export function ownersOnLayer(owners: Iterable<string>, name: string, entitiesOf: (owner: string) => readonly { readonly layer: { readonly name: string } | null }[]): string[] {
  return [...new Set(owners)].filter((owner) => entitiesOf(owner).some((entity) => entity.layer?.name === name));
}

/** The command with another one's operations after its own, and the inverses the other way round. */
function joined(command: Command, other: Command): Command {
  return {
    name: command.name,
    operations: [...command.operations, ...other.operations],
    inverses: [...other.inverses, ...command.inverses],
  };
}

/**
 * Styles PRD D43: the command that puts a layer in a state, as an edit. Frozen writes MERCATOR_LAYER xdata, and both file
 * formats drop the xdata of an application id the APPID table lacks, so the same command registers it (undo takes both
 * back). `registered` is the new APPID record's handle, for the worker to place; null when none was needed. Null when the
 * layer is in that state already.
 *
 * @param layer The layer's handle and record.
 * @param appIds The head's APPID table (handle and record) and its records.
 * @param take Takes the next free handle from the drawing's seed.
 */
export function layerModeEdit(
  name: string,
  layer: readonly [string, RecordObject],
  mode: LayerMode,
  appIds: { readonly table: readonly [string, RecordObject] | undefined; readonly records: Iterable<readonly [string, RecordObject]> },
  take: () => number,
): { command: Command; registered: string | null } | null {
  const names = appIdNamesOf(appIds.records);
  let registration: Command | null = null;
  let registered: string | null = null;
  if (mode === 'frozen' && appIds.table !== undefined && ![...names.values()].includes(LAYER_APP)) {
    const handle = take();
    registration = appIdCommand(name, appIds.table, handle, LAYER_APP);
    if (registration !== null) {
      registered = handle.toString(16).toUpperCase();
      names.set(registered, LAYER_APP);
    }
  }
  const command = layerModeCommand(name, layer[0], layer[1], mode, names);
  if (command === null) return null;
  return { command: registration === null ? command : joined(command, registration), registered };
}
