import { fromRadians, toRadians } from '@mintplayer/mercator-core';
import { STYLE_MODE_GROUPS, styleModeGroupOf, styleModeGroupOfRow, type PropertyChange, type PropertyRow, type PropertyValue } from '@mintplayer/mercator-snap';
import {
  attributeValue,
  scaffoldPersistentObject,
  type EntityType,
  type PersistentObject,
  type SparkClientActions,
  type SparkClientRefusal,
  type TranslatedString,
} from '@mintplayer/ng-spark/models';
import { STYLE_MODE_MESSAGES, loadStyleMode, showStyleModeField, specificLinetypes, styleModeRefusalAttribute, styleModeValue } from './style-mode-fields';

/**
 * The properties sidebar as client objects (docs/spark_client_objects_PRD.md D7–D17, M9): the worker's rows become a
 * `MercatorShape`, which `spark-client-object-form` renders like any persistent object, and a committed field becomes the
 * row change the panel always sent. The types are JSON-only (App_Data/Model), so their labels, groups, lookups and
 * rights come from the server like a stored type's; their lifecycle is here.
 *
 * Colour, linetype, lineweight and transparency are each a mode first (ByLayer, ByBlock, …) and then the field the mode
 * shows (docs/mercator_PRD.md §5.55, D72): the snap library's style mode groups.
 */

/** Why the drawing refused a new layer; null when it added it. */
export type LayerRefusal = 'empty' | 'invalid' | 'duplicate' | 'readOnly';

/** What the shape is loaded from: the worker's answer and the page's readout, and where its changes go. */
export interface ShapeContext {
  readonly rows: readonly PropertyRow[];
  /** The drawing's layers and linetypes, by name: the Layer and Linetype references' candidates. */
  readonly layers: readonly string[];
  readonly linetypes: readonly string[];
  /** The readout's angle unit: angles are shown and typed in it, and sent in radians. */
  readonly angleUnit: 'deg' | 'gon';
  /** Applies a row change to the selection (or to the drawing's current properties). */
  readonly edit: (change: PropertyChange) => void;
  /** Adds a layer to the drawing, as an undoable, saved command (D13). */
  readonly addLayer: (name: string) => Promise<LayerRefusal | null>;
}

/** The attribute that stands for a row key, and back: `startX` is `StartX`. */
export const attributeNameOf = (key: string): string => key.charAt(0).toUpperCase() + key.slice(1);
export const rowKeyOf = (name: string): string => name.charAt(0).toLowerCase() + name.slice(1);

/** A number as the form shows it: no float noise past the sixth decimal. */
const shownNumber = (value: number): number => Math.round(value * 1e6) / 1e6;

/** The value the shapes share in a row, or null when they differ or have none. */
const sharedValue = (row: PropertyRow | undefined): PropertyValue | null => (row === undefined || row.varies ? null : row.value);

/** The Layer and Linetype references' candidates and shown names: the drawing's layers, its linetypes but ByLayer and ByBlock. */
function referenceOptions(object: PersistentObject, context: ShapeContext): void {
  for (const attribute of object.attributes) {
    if (attribute.name !== 'Layer' && attribute.name !== 'Linetype') continue;
    const names = attribute.name === 'Layer' ? context.layers : specificLinetypes(context.linetypes);
    attribute.options = names.map((name) => ({ key: name }));
    attribute.breadcrumb = typeof attribute.value === 'string' ? attribute.value : undefined;
  }
}

/** The shape the rows describe: each row's attribute shown with its value, the others hidden (D16). */
export function shapeObject(entityType: EntityType, context: ShapeContext): PersistentObject {
  const rows = new Map(context.rows.map((row) => [row.key, row]));
  // properties-model.test.ts holds the model to the rows; a row that still has no attribute would vanish unannounced.
  for (const key of rows.keys()) {
    const name = styleModeGroupOfRow(key)?.mode ?? attributeNameOf(key);
    if (!entityType.attributes.some((attribute) => attribute.name === name)) console.error(`[mercator] the properties row '${key}' has no MercatorShape attribute.`);
  }
  const object = scaffoldPersistentObject(entityType, {}, 'selection');
  for (const attribute of object.attributes) {
    if (styleModeGroupOf(attribute.name) !== undefined) continue;
    const row = rows.get(rowKeyOf(attribute.name));
    if (row === undefined) {
      attribute.showedOn = 'None';
      continue;
    }
    attribute.showedOn = 'PersistentObject';
    attribute.isReadOnly = row.readOnly;
    attribute.differsInBulkEditMode = row.varies;
    attribute.value = shownValue(row, context.angleUnit);
  }
  for (const group of STYLE_MODE_GROUPS) loadStyleMode(object, group, rows.get(group.row));
  referenceOptions(object, context);
  const type = rows.get('type');
  object.breadcrumb = type === undefined || type.varies ? undefined : String(type.value);
  object.isBulkEdit = context.rows.some((row) => row.varies);
  return object;
}

/** A row's value as its attribute holds it: an angle in the readout's unit. */
function shownValue(row: PropertyRow, unit: 'deg' | 'gon'): unknown {
  if (row.value === null) return null;
  if (row.kind === 'angle') return shownNumber(fromRadians(row.value as number, unit));
  if (row.kind === 'number') return shownNumber(row.value as number);
  return row.value;
}

/** A changed attribute as the row change the drawing takes; a refusal message when the value is no value for it. */
function changeOf(object: PersistentObject, name: string, context: ShapeContext): PropertyChange | TranslatedString {
  const key = rowKeyOf(name);
  const row = context.rows.find((r) => r.key === key);
  const raw = attributeValue<PropertyValue>(object, name);
  if (row === undefined || raw === null || raw === '') return NO_VALUE;
  switch (row.kind) {
    case 'bool':
      return { key, value: raw === true };
    case 'angle':
    case 'number': {
      const n = Number(raw);
      if (!Number.isFinite(n)) return NO_VALUE;
      return { key, value: row.kind === 'angle' ? toRadians(n, context.angleUnit) : n };
    }
    default:
      return { key, value: String(raw) };
  }
}

const NO_VALUE: TranslatedString = { en: 'Enter a value.', fr: 'Saisissez une valeur.', nl: 'Vul een waarde in.' };

const refusal = (attributeName: string, errorMessage: TranslatedString): SparkClientRefusal => ({
  validationErrors: [{ attributeName, errorMessage, ruleType: 'client' }],
});

const isMessage = (change: PropertyChange | TranslatedString): change is TranslatedString => !('key' in change);

/** `MercatorShape`: the selection, or the drawing's current properties when nothing is selected. */
export const shapeActions: SparkClientActions<ShapeContext> = {
  onLoad: ({ entityType, context }) => shapeObject(entityType, context),
  /**
   * Only a mode refreshes: it decides which of its fields shows (D72). The form posts the values alone, as it does to
   * the server, so the answer is the whole shape again with the posted values in it.
   */
  onRefresh: ({ entityType, object, context }) => {
    const shaped = shapeObject(entityType, context);
    const posted = new Map(object.attributes.map((attribute) => [attribute.name, attribute.value]));
    for (const attribute of shaped.attributes) {
      if (posted.has(attribute.name)) attribute.value = posted.get(attribute.name) ?? null;
    }
    const rows = new Map(context.rows.map((row) => [row.key, row]));
    for (const group of STYLE_MODE_GROUPS) showStyleModeField(shaped, group, sharedValue(rows.get(group.row)));
    referenceOptions(shaped, context);
    return shaped;
  },
  onSave: ({ object, changed, context }) => {
    const changes: PropertyChange[] = [];
    const groupsDone = new Set<string>();
    for (const name of changed) {
      const group = styleModeGroupOf(name);
      if (group !== undefined) {
        // A group's mode and field are one row change.
        if (groupsDone.has(group.row)) continue;
        groupsDone.add(group.row);
        const value = styleModeValue(object, group);
        if (value === null) return refusal(styleModeRefusalAttribute(object, group), STYLE_MODE_MESSAGES[group.row]);
        changes.push({ key: group.row, value });
        continue;
      }
      const change = changeOf(object, name, context);
      if (isMessage(change)) return refusal(name, change);
      changes.push(change);
    }
    for (const change of changes) context.edit(change);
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
};

/** A named table entry as an object: its id and breadcrumb are its name. */
const namedObject = (entityType: EntityType, name: string): PersistentObject => ({
  ...scaffoldPersistentObject(entityType, { Name: name }, name),
  breadcrumb: name,
});

/** `MercatorLayer`: Add new on the Layer field (D13), a layer added to the drawing. */
export const layerActions: SparkClientActions<ShapeContext> = {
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
export const linetypeActions: SparkClientActions<ShapeContext> = {
  onLoad: ({ entityType }) => namedObject(entityType, ''),
};

/** The three types' actions, as `spark-client-object-form`'s `actions` input takes them. */
export const mercatorShapeActions: Readonly<Record<string, SparkClientActions<ShapeContext>>> = {
  MercatorShape: shapeActions,
  MercatorLayer: layerActions,
  MercatorLinetype: linetypeActions,
};
