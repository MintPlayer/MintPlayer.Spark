import { Color } from '@mintplayer/mercator-cad';
import { areaFromUnit, areaToUnit, fromRadians, lengthFromUnit, lengthToUnit, METRIC_SCALE, toRadians, type LengthScale } from '@mintplayer/mercator-core';
import { EMPTY_ROWS, PCB_LENGTH_ROWS, STYLE_MODE_GROUPS, styleModeGroupOf, type PropertyChange, type PropertyRow, type PropertyValue } from '@mintplayer/mercator-snap';
import {
  attributeValue,
  scaffoldPersistentObject,
  type EntityType,
  type PersistentObject,
  type SparkClientActions,
  type SparkClientRefusal,
  type TranslatedString,
} from '@mintplayer/ng-spark/models';
import { linetypeLabel } from './styles/linetype-labels';
import { STYLE_MODE_MESSAGES, loadStyleMode, showStyleModeField, specificLinetypes, styleModeRefusalAttribute, styleModeValue } from './style-mode-fields';

/**
 * The properties sidebar as client objects (docs/spark_client_objects_PRD.md D7–D17, M9): the worker's rows become a
 * `MercatorShape`, which `spark-client-object-form` renders like any persistent object, and a committed field becomes the
 * row change the panel always sent. The types are JSON-only (App_Data/Model), so their labels, groups, lookups and
 * rights come from the server like a stored type's; their lifecycle is here.
 *
 * Colour, linetype, lineweight and transparency are each a mode first (ByLayer, ByBlock, …) and then the field the mode
 * shows (docs/mercator_PRD.md §5.55, D72): the snap library's style mode groups. Since #811 the shape is the one place
 * to edit a style (docs/mercator_style_editor_PRD.md D1, D3): a plane's Fill and Border attributes, which the Style
 * dialog had, carry those words before their names (a prefix), the Fill on the shapes' own rows and the Border on their
 * boundary entities' rows.
 */

/** Why the drawing refused a new layer; null when it added it. */
export type LayerRefusal = 'empty' | 'invalid' | 'duplicate' | 'readOnly' | 'cancelled';

/** What adds a layer to the drawing, as an undoable, saved command (D13): the Layer field's Add new. */
export interface LayerHost {
  readonly addLayer: (name: string) => Promise<LayerRefusal | null>;
}

/** A Pattern list entry: a built-in pattern's lookup key, or a style drawing's `group$name` key, with the name it shows. */
export interface PatternOption {
  readonly key: string;
  readonly label: TranslatedString;
}

/** What the shape is loaded from: the worker's answer and the page's readout, and where its changes go. */
export interface ShapeContext extends LayerHost {
  readonly rows: readonly PropertyRow[];
  /** The drawing's layers and linetypes, by name: the Layer and Linetype references' candidates. */
  readonly layers: readonly string[];
  readonly linetypes: readonly string[];
  /** Styles PRD D43: the layers that take no new shapes (not Edit); the picker marks them. */
  readonly closedLayers?: ReadonlySet<string>;
  /** The readout's angle unit: angles are shown and typed in it, and sent in radians. */
  readonly angleUnit: 'deg' | 'gon';
  /** The length unit and the drawing's unit: lengths are shown and typed in the length unit, and sent in drawing units (D22). */
  readonly lengthScale?: LengthScale;
  /**
   * #811 D3: whether the shapes hold planes. Their Border group then shows: from `borderRows`, or read-only and empty
   * when they have no boundary entities (#753 D10).
   */
  readonly planes?: boolean;
  /** The planes' Border: their boundary entities' rows (§5.55, M-e). */
  readonly borderRows?: readonly PropertyRow[];
  /** Styles PRD D34: the Pattern list, the built-in patterns and the style drawings'; absent, the lookup's. */
  readonly patterns?: readonly PatternOption[];
  /**
   * The drawing can't be edited (another tab or person has it, or no rights): every field is read-only (leftovers PRD D11), the
   * Border's and the Fill's too.
   */
  readonly readOnly?: boolean;
  /** Applies a row change to the shapes (or to the drawing's current properties). */
  readonly edit: (change: PropertyChange) => void;
  /** Applies the Border's changes to the planes' boundary entities (#811 D3). */
  readonly editBorder?: (changes: readonly PropertyChange[]) => void;
}

/** The plane's Fill attributes are the shapes' own rows; its Border attributes are their boundary's (#811 D3). */
const PREFIXES: readonly string[] = ['Fill', 'Border', ''];
const shapeRowsOf = (context: ShapeContext): RowsOf => (prefix) => (prefix === 'Border' ? (context.borderRows ?? []) : context.rows);

/** The attribute that stands for a row key, and back: `startX` is `StartX`. */
export const attributeNameOf = (key: string): string => key.charAt(0).toUpperCase() + key.slice(1);
export const rowKeyOf = (name: string): string => name.charAt(0).toLowerCase() + name.slice(1);

/** The rows an object is loaded from, by the prefix of its attributes ('' for the attributes with none). */
export type RowsOf = (prefix: string) => readonly PropertyRow[];

/** An attribute's prefix (one of `prefixes`, or '') and its name without it. */
function splitName(name: string, prefixes: readonly string[]): { prefix: string; bare: string } {
  const prefix = prefixes.find((p) => p !== '' && name.startsWith(p)) ?? '';
  return { prefix, bare: name.slice(prefix.length) };
}

/** A number as the form shows it: no float noise past the sixth decimal. */
const shownNumber = (value: number): number => Math.round(value * 1e6) / 1e6;

const pascalOf = (snake: string): string => snake.split('_').map((w) => w.charAt(0) + w.slice(1).toLowerCase()).join('');
const snakeOf = (pascal: string): string => pascal.replace(/(?<=[a-z])(?=[A-Z])/g, '_').toUpperCase();
const hex2 = (n: number): string => n.toString(16).padStart(2, '0');

/**
 * The Plane tab's fill rows against their lookups and colour control (styles PRD D34): the fill kind (`solid`) is the
 * lookup key (`Solid`), a pattern (`DIAGONAL_BACK`) is `DiagonalBack`, and a background (an index, or 0xRRGGBB, -1 for
 * none) is `#rrggbb` or empty.
 */
function planeShown(key: string, value: PropertyValue): unknown {
  if (key === 'fill' && typeof value === 'string') return value.charAt(0).toUpperCase() + value.slice(1);
  // A style drawing's pattern (D34) is shown by its `group$name` key, as its list entry is.
  if (key === 'pattern' && typeof value === 'string') return value.includes('$') ? value : pascalOf(value);
  if (key === 'backgroundColor' && typeof value === 'number') {
    if (value < 0) return null;
    if (value > 255) return `#${hex2((value >> 16) & 255)}${hex2((value >> 8) & 255)}${hex2(value & 255)}`;
    const color = new Color(value);
    return `#${hex2(color.r)}${hex2(color.g)}${hex2(color.b)}`;
  }
  return value;
}

/** What `planeShown` shows, back as the row's value. */
function planeStored(key: string, raw: PropertyValue | null): PropertyValue | null {
  if (key === 'fill' && typeof raw === 'string') return raw.charAt(0).toLowerCase() + raw.slice(1);
  if (key === 'pattern' && typeof raw === 'string') return raw.includes('$') ? raw : snakeOf(raw);
  if (key === 'backgroundColor') {
    const hex = typeof raw === 'string' ? /^#([0-9a-f]{6})$/i.exec(raw) : null;
    return hex === null ? -1 : Math.max(256, parseInt(hex[1], 16));
  }
  return raw;
}

const PLANE_ROWS: ReadonlySet<string> = new Set(['fill', 'pattern', 'backgroundColor']);

/**
 * The number rows that are lengths, in drawing units (line tools PRD D22): shown and typed in the length unit. The other
 * number rows (the scales and the ratio) are plain numbers.
 */
const LENGTH_ROWS: ReadonlySet<string> = new Set([
  'startX', 'startY', 'endX', 'endY', 'length', 'centerX', 'centerY', 'radius', 'diameter', 'circumference', 'arcLength',
  'majorRadius', 'minorRadius', 'globalWidth', 'elevation', 'height', 'pointHeight', 'positionX', 'positionY', 'thickness',
  // The heights (leftovers PRD D27). The slope is a percentage, so it is not here.
  'startHeight', 'endHeight', 'heightZ',
  // Annotation (annotation PRD F1). A view's own width and height are sizes on the paper, so they are not here.
  'insertRowSpacing', 'insertColumnSpacing', 'imageWidth', 'imageHeight', 'viewCenterX', 'viewCenterY',
  'dimensionMeasurement', 'dimensionTextX', 'dimensionTextY', 'leaderTextHeight', 'leaderArrowSize',
  // A symbol's pin and a footprint's pad (PCB PRD §5.4 L6).
  ...PCB_LENGTH_ROWS,
]);

/** The number rows that are areas, in drawing units squared. */
const AREA_ROWS: ReadonlySet<string> = new Set(['area']);

/** A row's value as its attribute holds it: an angle in the readout's unit, a length in the length unit. */
function shownValue(row: PropertyRow, unit: 'deg' | 'gon', scale: LengthScale): unknown {
  // A number row with no number (a point without a height) is an empty field.
  if (row.value === null || (row.kind === 'number' && row.value === '')) return null;
  if (PLANE_ROWS.has(row.key)) return planeShown(row.key, row.value);
  if (row.kind === 'angle') return shownNumber(fromRadians(row.value as number, unit));
  if (row.kind === 'number') {
    const value = row.value as number;
    return shownNumber(LENGTH_ROWS.has(row.key) ? lengthToUnit(value, scale) : AREA_ROWS.has(row.key) ? areaToUnit(value, scale) : value);
  }
  return row.value;
}

/** The value the shapes share in a row, or null when they differ or have none. */
const sharedValue = (row: PropertyRow | undefined): PropertyValue | null => (row === undefined || row.varies ? null : row.value);

/**
 * Puts the rows on the object: each row's attribute shown with its value, read-only and "Varies" as the row is, and a
 * ByLayer/ByBlock row as its mode and the field the mode shows (D72). An attribute without a row is hidden (#753 D16).
 */
export function loadRows(object: PersistentObject, rowsOf: RowsOf, unit: 'deg' | 'gon', prefixes: readonly string[] = [''], scale: LengthScale = METRIC_SCALE): void {
  for (const attribute of object.attributes) {
    const { prefix, bare } = splitName(attribute.name, prefixes);
    if (styleModeGroupOf(bare) !== undefined) continue;
    const row = rowsOf(prefix).find((r) => r.key === rowKeyOf(bare));
    if (row === undefined) {
      attribute.showedOn = 'None';
      continue;
    }
    attribute.showedOn = 'PersistentObject';
    attribute.isReadOnly = row.readOnly;
    attribute.differsInBulkEditMode = row.varies;
    attribute.value = shownValue(row, unit, scale);
  }
  for (const prefix of prefixes) {
    const rows = rowsOf(prefix);
    for (const group of STYLE_MODE_GROUPS) loadStyleMode(object, group, rows.find((r) => r.key === group.row), prefix);
  }
}

/**
 * A refresh's answer (only a mode refreshes: it decides which of its fields shows, D72): the object loaded afresh with
 * the values the form posted, and the field each chosen mode needs.
 */
export function refreshRows(loaded: PersistentObject, posted: PersistentObject, rowsOf: RowsOf, prefixes: readonly string[] = ['']): PersistentObject {
  const values = new Map(posted.attributes.map((attribute) => [attribute.name, attribute.value]));
  for (const attribute of loaded.attributes) {
    if (values.has(attribute.name)) attribute.value = values.get(attribute.name) ?? null;
  }
  for (const prefix of prefixes) {
    const rows = rowsOf(prefix);
    for (const group of STYLE_MODE_GROUPS) showStyleModeField(loaded, group, sharedValue(rows.find((r) => r.key === group.row)), prefix);
  }
  return loaded;
}

/** The mark after the name of a layer that is not in Edit (styles PRD D43): a circled slash, "no new shapes here". */
export const CLOSED_LAYER_MARK = '⊘';

/**
 * The Layer and Linetype references' candidates and shown names: the drawing's layers, and its linetypes but ByLayer and
 * ByBlock, which are modes (D72).
 */
export function referenceOptions(object: PersistentObject, layers: readonly string[], linetypes: readonly string[], closedLayers: ReadonlySet<string> = new Set()): void {
  for (const attribute of object.attributes) {
    const isLayer = attribute.name === 'Layer';
    if (!isLayer && !(attribute.dataType === 'Reference' && attribute.name.endsWith('Linetype'))) continue;
    // Styles PRD D21: a built-in or library linetype shows its translated label. D43: a layer that takes no new shapes
    // shows a mark after its name, the same in every language.
    attribute.options = (isLayer ? layers : specificLinetypes(linetypes)).map((name) => {
      if (!isLayer) return { key: name, label: linetypeLabel(name) };
      if (!closedLayers.has(name)) return { key: name };
      const label = `${name} ${CLOSED_LAYER_MARK}`;
      return { key: name, label: { en: label, fr: label, nl: label } };
    });
    attribute.breadcrumb = typeof attribute.value === 'string' ? attribute.value : undefined;
  }
}

/** A plain attribute's value as its row's change; null when the value is no value for it. */
function changeOf(raw: PropertyValue | null, row: PropertyRow | undefined, unit: 'deg' | 'gon', scale: LengthScale): PropertyChange | null {
  // An empty background is "none"; an empty fill or pattern is no value.
  if (row?.key === 'backgroundColor') return { key: row.key, value: planeStored(row.key, raw) as PropertyValue };
  if (row === undefined) return null;
  if (raw === null || raw === '') return EMPTY_ROWS.has(row.key) ? { key: row.key, value: '' } : null;
  if (PLANE_ROWS.has(row.key)) return { key: row.key, value: planeStored(row.key, raw) as PropertyValue };
  switch (row.kind) {
    case 'bool':
      return { key: row.key, value: raw === true };
    case 'angle':
    case 'number': {
      const n = Number(raw);
      if (!Number.isFinite(n)) return null;
      const value = row.kind === 'angle' ? toRadians(n, unit) : LENGTH_ROWS.has(row.key) ? lengthFromUnit(n, scale) : AREA_ROWS.has(row.key) ? areaFromUnit(n, scale) : n;
      return { key: row.key, value };
    }
    default:
      return { key: row.key, value: String(raw) };
  }
}

const NO_VALUE: TranslatedString = { en: 'Enter a value.', fr: 'Saisissez une valeur.', nl: 'Vul een waarde in.' };

export const refusal = (attributeName: string, errorMessage: TranslatedString): SparkClientRefusal => ({
  validationErrors: [{ attributeName, errorMessage, ruleType: 'client' }],
});

/**
 * The row changes the changed attributes give, by prefix: a mode group's mode and field are one change (D72). A
 * refusal, under the field, when a value is none.
 */
export function rowChanges(
  object: PersistentObject,
  changed: readonly string[],
  rowsOf: RowsOf,
  unit: 'deg' | 'gon',
  prefixes: readonly string[] = [''],
  scale: LengthScale = METRIC_SCALE,
): Map<string, PropertyChange[]> | SparkClientRefusal {
  const changes = new Map<string, PropertyChange[]>();
  const add = (prefix: string, change: PropertyChange) => changes.set(prefix, [...(changes.get(prefix) ?? []), change]);
  const groupsDone = new Set<string>();
  for (const name of changed) {
    const { prefix, bare } = splitName(name, prefixes);
    const group = styleModeGroupOf(bare);
    if (group !== undefined) {
      if (groupsDone.has(prefix + group.row)) continue;
      groupsDone.add(prefix + group.row);
      const value = styleModeValue(object, group, prefix);
      if (value === null) return refusal(styleModeRefusalAttribute(object, group, prefix), STYLE_MODE_MESSAGES[group.row]);
      add(prefix, { key: group.row, value });
      continue;
    }
    const row = rowsOf(prefix).find((r) => r.key === rowKeyOf(bare));
    const change = changeOf(attributeValue<PropertyValue>(object, name), row, unit, scale);
    if (change === null) return refusal(name, NO_VALUE);
    add(prefix, change);
  }
  return changes;
}

const isRefusal = (result: Map<string, PropertyChange[]> | SparkClientRefusal): result is SparkClientRefusal => !(result instanceof Map);
export { isRefusal as isRowChangesRefusal };

/**
 * Planes without a border (#753 D10): the Border group shows, read-only and empty, and the panel's note says the planes
 * have none. Its modes and its linetype scale show; a mode's field does not, as no mode is chosen.
 */
function showNoBorder(object: PersistentObject): void {
  for (const attribute of object.attributes) {
    if (!attribute.name.startsWith('Border')) continue;
    const bare = attribute.name.slice('Border'.length);
    if (STYLE_MODE_GROUPS.some((group) => group.fields.includes(bare))) continue;
    attribute.showedOn = 'PersistentObject';
    attribute.isReadOnly = true;
    attribute.value = null;
  }
}

/** The Pattern list (styles PRD D34): given entries replace the lookup's, which the form then does not fetch. */
function patternOptions(object: PersistentObject, patterns: readonly PatternOption[] | undefined): void {
  if (patterns === undefined) return;
  const attribute = object.attributes.find((a) => a.name === 'FillPattern');
  if (attribute !== undefined) attribute.options = patterns.map((p) => ({ key: p.key, label: p.label }));
}

/** The shape the rows describe: each row's attribute shown with its value, the others hidden (D16). */
export function shapeObject(entityType: EntityType, context: ShapeContext): PersistentObject {
  // properties-model.test.ts holds the model to the rows; a row that still has no attribute would vanish unannounced.
  for (const row of context.rows) {
    const name = STYLE_MODE_GROUPS.find((group) => group.row === row.key)?.mode ?? attributeNameOf(row.key);
    const named = (candidate: string) => entityType.attributes.some((attribute) => attribute.name === candidate);
    if (!named(name) && !named(`Fill${name}`)) console.error(`[mercator] the properties row '${row.key}' has no MercatorShape attribute.`);
  }
  const rowsOf = shapeRowsOf(context);
  const object = scaffoldPersistentObject(entityType, {}, 'selection');
  loadRows(object, rowsOf, context.angleUnit, PREFIXES, context.lengthScale);
  if (context.planes === true && (context.borderRows ?? []).length === 0) showNoBorder(object);
  referenceOptions(object, context.layers, context.linetypes, context.closedLayers);
  patternOptions(object, context.patterns);
  if (context.readOnly === true) for (const attribute of object.attributes) attribute.isReadOnly = true;
  const type = context.rows.find((row) => row.key === 'type');
  object.breadcrumb = type === undefined || type.varies ? undefined : String(type.value);
  object.isBulkEdit = [...context.rows, ...(context.borderRows ?? [])].some((row) => row.varies);
  return object;
}

/**
 * What Copy style and Paste style run with (§5.55, D75): the viewer's copy of the style of the shape the menu or the
 * gesture is on, and its paste onto the shapes it is for. The copied style stays the viewer's.
 */
export interface StyleCopyContext {
  readonly copy: () => void;
  readonly paste: () => void;
}

/**
 * `MercatorShape`: the selection, or the drawing's current properties when nothing is selected; and its client custom
 * actions, Copy style and Paste style (`actions.json`, `"runsOn": "client"`), which run only when the server lists them
 * for the caller.
 */
export const shapeActions: SparkClientActions<ShapeContext, StyleCopyContext> = {
  customActions: {
    CopyStyle: ({ context }) => context.copy(),
    PasteStyle: ({ context }) => context.paste(),
  },
  onLoad: ({ entityType, context }) => shapeObject(entityType, context),
  /** The form posts the values alone, as it does to the server, so the answer is the whole shape again with them in it. */
  onRefresh: ({ entityType, object, context }) => {
    const shaped = refreshRows(shapeObject(entityType, context), object, shapeRowsOf(context), PREFIXES);
    referenceOptions(shaped, context.layers, context.linetypes, context.closedLayers);
    patternOptions(shaped, context.patterns);
    return shaped;
  },
  onSave: ({ object, changed, context }) => {
    const changes = rowChanges(object, changed, shapeRowsOf(context), context.angleUnit, PREFIXES, context.lengthScale);
    if (isRefusal(changes)) return changes;
    // The Fill is the shapes' own (#811 D3); the Border goes to their planes' boundary entities.
    for (const change of [...(changes.get('') ?? []), ...(changes.get('Fill') ?? [])]) context.edit(change);
    const border = changes.get('Border') ?? [];
    if (border.length > 0) context.editBorder?.(border);
    // The worker answers with new rows, and the new context loads the shape again.
    return undefined;
  },
};

const LAYER_REFUSALS: Record<LayerRefusal, TranslatedString> = {
  empty: { en: 'Enter a name.', fr: 'Saisissez un nom.', nl: 'Vul een naam in.' },
  invalid: {
    en: 'A layer name cannot hold < > / \\ " : ; ? * | , = or `, nor be longer than 255 characters.',
    fr: 'Un nom de calque ne peut contenir < > / \\ " : ; ? * | , = ni `, ni dépasser 255 caractères.',
    nl: 'Een laagnaam mag geen < > / \\ " : ; ? * | , = of ` bevatten, en niet langer zijn dan 255 tekens.',
  },
  duplicate: { en: 'The drawing already has a layer with this name.', fr: 'Le dessin a déjà un calque de ce nom.', nl: 'De tekening heeft al een laag met deze naam.' },
  readOnly: { en: 'This drawing cannot be changed.', fr: 'Ce dessin ne peut pas être modifié.', nl: 'Deze tekening kan niet gewijzigd worden.' },
  // Styles PRD D5: the style drawing's Add layer dialog was closed without a layer.
  cancelled: { en: 'No layer was added.', fr: "Aucun calque n'a été ajouté.", nl: 'Er is geen laag toegevoegd.' },
};

/** A named table entry as an object: its id and breadcrumb are its name. */
const namedObject = (entityType: EntityType, name: string): PersistentObject => ({
  ...scaffoldPersistentObject(entityType, { Name: name }, name),
  breadcrumb: name,
});

/**
 * `MercatorLayer`: Add new on a Layer field (D13), a layer added to the drawing at once, as its own undo step, from any
 * of the panel's forms (§5.55, D78).
 */
export const layerActions: SparkClientActions<LayerHost> = {
  onLoad: ({ entityType }) => namedObject(entityType, ''),
  onNew: ({ entityType, searchTerm }) => namedObject(entityType, searchTerm ?? ''),
  onSave: async ({ entityType, object, context }) => {
    const name = String(attributeValue(object, 'Name') ?? '').trim();
    const refused = await context.addLayer(name);
    if (refused !== null) return refusal('Name', LAYER_REFUSALS[refused]);
    return namedObject(entityType, name);
  },
};

/** `MercatorLinetype`: the drawing's linetypes, read-only (D13). */
export const linetypeActions: SparkClientActions<unknown> = {
  onLoad: ({ entityType }) => namedObject(entityType, ''),
};

/** The three types' actions, as `spark-client-object-form`'s `actions` input takes them. */
export const mercatorShapeActions: Readonly<Record<string, SparkClientActions>> = {
  MercatorShape: shapeActions,
  MercatorLayer: layerActions,
  MercatorLinetype: linetypeActions,
};
