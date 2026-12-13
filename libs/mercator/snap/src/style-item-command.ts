import {
  appIdCommand,
  BoundaryPathFlags,
  Color,
  draftEntity,
  Hatch,
  HatchBoundaryPath,
  HatchPattern,
  HatchPatternType,
  HatchPolylineEdge,
  Layer,
  MText,
  mtextOf,
  XYZ,
  layerAddCommand,
  newEntitiesCommand,
  STYLE_APP,
  withRecordKeyValues,
  type AttachmentPointType,
  type BlockRecord,
  type Command,
  type Entity,
  type LayerNameRefusal,
  type LineWeightType,
  type Operation,
  type RecordObject,
  type XDataValue,
} from '@mintplayer/mercator-cad';
import type { StyleDisplay, StyleItemKind, StyleSize } from './styles-library';
import type { SeedFill, SeedShape, SeedText, StyleItemSeed } from './style-files';

// Adding an item to a style drawing (docs/mercator_styles_symbols_PRD.md D5, D23, M14): the layer with its MERCATOR_STYLE
// pairs, the application id that makes a file keep them, and (for an imported file) the item's shapes, as ONE command, so
// one undo takes all of it back.

/** What "Add layer" asks in a style drawing (D5). A line style or a pattern ignores `rotatable` and `north`. */
export interface StyleLayerSettings {
  readonly kind: StyleItemKind;
  readonly size: StyleSize;
  readonly display: StyleDisplay;
  readonly rotatable: boolean;
  readonly north: boolean;
}

/** The layer's MERCATOR_STYLE pairs, in the order the starter's DXF writes them. */
export const styleSettingsPairs = (settings: StyleLayerSettings): Record<string, XDataValue> => ({
  kind: settings.kind,
  size: settings.size,
  display: settings.display,
  rotatable: settings.kind === 'symbol' && settings.rotatable,
  north: settings.kind === 'symbol' && settings.north,
});

/** What the command needs of the drawing: the layer table and a template layer, the APPID table, and the handles. */
export interface StyleItemHost {
  readonly layersTable: readonly [string, RecordObject];
  readonly template: RecordObject;
  /** Undefined when the drawing has no APPID table (nothing is then registered). */
  readonly appIdTable: readonly [string, RecordObject] | undefined;
  /** The APPID table's handles and names, as `appIdNamesOf` gives them. */
  readonly appIds: ReadonlyMap<string, string>;
  /** The next free handle. */
  readonly take: () => number;
}

/** The layer's record with its pairs; an application id registered in the same command is referred to by its handle. */
function styledLayer(command: Command, layerKey: string, pairs: Record<string, XDataValue>, appIds: ReadonlyMap<string, string>): Command {
  const operations = command.operations.map((operation): Operation =>
    operation.op === 'put' && operation.handle === layerKey ? { ...operation, record: withRecordKeyValues(operation.record, STYLE_APP, pairs, appIds) } : operation,
  );
  return { ...command, operations };
}

/** A seed shape's own colour, 0xRRGGBB, as a true colour. */
export const seedColor = (rgb: number): Color => Color.fromRgb((rgb >> 16) & 0xff, (rgb >> 8) & 0xff, rgb & 0xff);

/**
 * A seed's filled area as a solid HATCH: one boundary path of line edges per ring, the first ring the outer one. It is not
 * associative: nothing in the style drawing bounds it.
 */
export function fillEntity(fill: SeedFill): Hatch {
  const hatch = new Hatch();
  fill.rings.forEach((ring, index) => {
    const path = new HatchBoundaryPath();
    path.flags = index === 0 ? BoundaryPathFlags.External : BoundaryPathFlags.Default;
    const edge = new HatchPolylineEdge();
    edge.isClosed = true;
    edge.vertices = ring.map(([x, y, bulge]) => new XYZ(x, y, bulge ?? 0));
    path.edges.push(edge);
    hatch.paths.push(path);
  });
  hatch.isSolid = true;
  hatch.patternType = HatchPatternType.SolidFill;
  hatch.pattern = new HatchPattern('SOLID');
  return hatch;
}

/** A seed's text as an MTEXT. */
function seedTextEntity(seed: SeedText): MText {
  const text = new MText();
  text.value = mtextOf(seed.text);
  text.height = seed.height;
  text.insertPoint = new XYZ(seed.at[0], seed.at[1], 0);
  text.alignmentPoint = new XYZ(Math.cos(seed.angle), Math.sin(seed.angle), 0);
  // 1 to 9: top left, centre and right, then the middle and the bottom row.
  text.attachmentPoint = ((2 - seed.down) * 3 + seed.across + 1) as AttachmentPointType;
  return text;
}

/** A seed's shape as an entity in its own colour and weight, without handle, owner or layer. */
export function seedEntity({ draft, color, weight }: SeedShape): Entity {
  const entity = draft.kind === 'fill' ? fillEntity(draft) : draft.kind === 'text' ? seedTextEntity(draft) : draftEntity(draft);
  if (color !== undefined) entity.color = seedColor(color);
  if (weight !== undefined) entity.lineWeight = weight as LineWeightType;
  return entity;
}

/**
 * The command that adds a style drawing's item layer: the application id MERCATOR_STYLE (when the drawing lacks it), the
 * layer with its pairs and, for an imported item, its `shapes` in `owner` (model space) on that layer. A refusal is the
 * layer name's. `owner` is needed with shapes only.
 */
export function styleItemCommand(
  commandName: string,
  name: string,
  settings: StyleLayerSettings,
  host: StyleItemHost,
  shapes: StyleItemSeed['shapes'] = [],
  owner: BlockRecord | null = null,
): (Command & { readonly layerHandle: string; readonly headOperations: number; readonly entities: Entity[] }) | { refused: LayerNameRefusal } {
  const trial = layerAddCommand(commandName, name, host.layersTable, host.template, 0);
  if ('refused' in trial) return trial;
  const appIds = new Map(host.appIds);
  let registered: Command | null = null;
  if (host.appIdTable !== undefined) {
    const probe = appIdCommand(commandName, host.appIdTable, 0, STYLE_APP);
    if (probe !== null) {
      const handle = host.take();
      registered = appIdCommand(commandName, host.appIdTable, handle, STYLE_APP);
      appIds.set(handle.toString(16).toUpperCase(), STYLE_APP);
    }
  }
  const layerHandle = host.take();
  const layerKey = layerHandle.toString(16).toUpperCase();
  const added = styledLayer(layerAddCommand(commandName, name, host.layersTable, host.template, layerHandle) as Command, layerKey, styleSettingsPairs(settings), appIds);
  const parts: Command[] = registered === null ? [added] : [registered, added];
  const headOperations = parts.reduce((sum, part) => sum + part.operations.length, 0);
  const made: Entity[] = [];
  if (shapes.length > 0) {
    if (owner === null) throw new Error('An item with shapes needs the block record they go into.');
    const layer = new Layer(name);
    layer.handle = layerHandle;
    const entities = shapes.map((shape) => {
      const entity = seedEntity(shape);
      entity.handle = host.take();
      entity.owner = owner;
      entity.layer = layer;
      return entity;
    });
    made.push(...entities);
    const roles = new Map(shapes.flatMap((shape, i) => (shape.role === null ? [] : [[entities[i].handle.toString(16).toUpperCase(), shape.role] as const])));
    const placed = newEntitiesCommand(commandName, entities);
    const operations = placed.operations.map((operation): Operation =>
      operation.op === 'put' && roles.has(operation.handle) ? { ...operation, record: withRecordKeyValues(operation.record, STYLE_APP, { role: roles.get(operation.handle)! }, appIds) } : operation,
    );
    parts.push({ ...placed, operations });
  }
  return {
    name: commandName,
    operations: parts.flatMap((part) => part.operations),
    inverses: [...parts].reverse().flatMap((part) => part.inverses),
    layerHandle: layerKey,
    headOperations,
    entities: made,
  };
}

/** The layer's changed settings, as one command (the layer's properties edit them later, D5): its record with the pairs. */
export function styleSettingsCommand(commandName: string, handle: string, record: RecordObject, settings: StyleLayerSettings, appIds: ReadonlyMap<string, string>): Command {
  return {
    name: commandName,
    operations: [{ op: 'put', handle, record: withRecordKeyValues(record, STYLE_APP, styleSettingsPairs(settings), appIds) }],
    inverses: [{ op: 'put', handle, record }],
  };
}
