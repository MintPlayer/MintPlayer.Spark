import { Color } from '@mintplayer/mercator-cad';
import { fromRadians, toRadians } from '@mintplayer/mercator-core';
import { formatColor, parseColor, type PropertyChange, type PropertyRow, type PropertyValue } from '@mintplayer/mercator-snap';
import {
  attributeValue,
  scaffoldPersistentObject,
  type EntityType,
  type PersistentObject,
  type SparkClientActions,
  type SparkClientRefusal,
  type TranslatedString,
} from '@mintplayer/ng-spark/models';

/**
 * The properties sidebar as client objects (docs/spark_client_objects_PRD.md D7–D17, M9): the worker's rows become a
 * `MercatorShape`, which `spark-client-object-form` renders like any persistent object, and a committed field becomes the
 * row change the panel always sent. The types are JSON-only (App_Data/Model), so their labels, groups, lookups and
 * rights come from the server like a stored type's; their lifecycle is here.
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

/** The colour modes, as `MercatorColorMode`'s keys (D14). */
export type ColorMode = 'ByLayer' | 'ByBlock' | 'Index' | 'TrueColor';

const BY_LAYER = 256;
const BY_BLOCK = 0;
/** The index a new index colour starts from: white/black, AutoCAD's own default. */
const DEFAULT_INDEX = 7;

/** The attribute that stands for a row key, and back: `startX` is `StartX`. */
export const attributeNameOf = (key: string): string => key.charAt(0).toUpperCase() + key.slice(1);
export const rowKeyOf = (name: string): string => name.charAt(0).toLowerCase() + name.slice(1);

/** The attributes the colour row becomes. */
const COLOR_ATTRIBUTES = ['ColorMode', 'ColorIndex', 'TrueColor'];
/** Rows edited through a lookup, whose keys are the numbers the drawing stores. */
const LOOKUP_NUMBERS = new Set(['lineweight', 'transparency']);

/** A number as the form shows it: no float noise past the sixth decimal. */
const shownNumber = (value: number): number => Math.round(value * 1e6) / 1e6;

/** The colour row's value as its mode and its index or true colour. */
export function colorParts(value: number | null): { mode: ColorMode | null; index: number | null; trueColor: string | null } {
  if (value === null) return { mode: null, index: null, trueColor: null };
  if (value === BY_LAYER) return { mode: 'ByLayer', index: null, trueColor: null };
  if (value === BY_BLOCK) return { mode: 'ByBlock', index: null, trueColor: null };
  const color = new Color(value);
  if (color.isTrueColor) return { mode: 'TrueColor', index: null, trueColor: formatColor(value) };
  return { mode: 'Index', index: value, trueColor: null };
}

/** The colour the mode and its fields give, or null when they give none (an index colour without its index). */
export function colorValue(mode: ColorMode | null, index: unknown, trueColor: unknown): number | null {
  switch (mode) {
    case 'ByLayer':
      return BY_LAYER;
    case 'ByBlock':
      return BY_BLOCK;
    case 'Index': {
      const n = Number(index);
      return index !== null && index !== '' && Number.isInteger(n) && n >= 1 && n <= 255 ? n : null;
    }
    case 'TrueColor':
      return typeof trueColor === 'string' ? parseColor(trueColor) : null;
    default:
      return null;
  }
}

/** A colour's RGB as #rrggbb: what an index colour looks like, for a true colour started from it. */
const hexOf = (value: number): string => {
  const color = new Color(value);
  return `#${[color.r, color.g, color.b].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
};

/**
 * Shows the colour fields the mode needs (D14): the index grid for an index colour, the picker for a true colour,
 * neither for ByLayer, ByBlock or a selection whose colours differ. A field the mode needs and that holds nothing starts
 * from the colour the selection had.
 */
function shapeColorFields(object: PersistentObject, previous: number | null): void {
  const mode = attributeValue<ColorMode>(object, 'ColorMode');
  for (const attribute of object.attributes) {
    if (attribute.name === 'ColorIndex') {
      attribute.showedOn = mode === 'Index' ? 'PersistentObject' : 'None';
      if (mode === 'Index' && (attribute.value === null || attribute.value === '')) attribute.value = previous !== null && colorParts(previous).mode === 'Index' ? previous : DEFAULT_INDEX;
    } else if (attribute.name === 'TrueColor') {
      attribute.showedOn = mode === 'TrueColor' ? 'PersistentObject' : 'None';
      if (mode === 'TrueColor' && (attribute.value === null || attribute.value === '')) attribute.value = previous !== null && previous !== BY_LAYER && previous !== BY_BLOCK ? hexOf(previous) : '#ffffff';
    }
  }
}

/** The shape the rows describe: each row's attribute shown with its value, the others hidden (D16). */
export function shapeObject(entityType: EntityType, context: ShapeContext): PersistentObject {
  const rows = new Map(context.rows.map((row) => [attributeNameOf(row.key), row]));
  // properties-model.test.ts holds the model to the rows; a row that still has no attribute would vanish unannounced.
  for (const name of rows.keys()) {
    if (name !== 'Color' && !entityType.attributes.some((attribute) => attribute.name === name)) console.error(`[mercator] the properties row '${rowKeyOf(name)}' has no MercatorShape attribute.`);
  }
  const color = rows.get('Color');
  const parts = colorParts(color === undefined || color.varies ? null : (color.value as number));
  const object = scaffoldPersistentObject(entityType, {}, 'selection');
  for (const attribute of object.attributes) {
    const row = COLOR_ATTRIBUTES.includes(attribute.name) ? color : rows.get(attribute.name);
    if (row === undefined) {
      attribute.showedOn = 'None';
      continue;
    }
    attribute.showedOn = 'PersistentObject';
    attribute.isReadOnly = row.readOnly;
    attribute.differsInBulkEditMode = row.varies;
    if (attribute.name === 'ColorMode') attribute.value = parts.mode;
    else if (attribute.name === 'ColorIndex') attribute.value = parts.index;
    else if (attribute.name === 'TrueColor') attribute.value = parts.trueColor;
    else attribute.value = shownValue(row, context.angleUnit);

    if (row.kind === 'layer' || row.kind === 'linetype') {
      const names = row.kind === 'layer' ? context.layers : context.linetypes;
      attribute.options = names.map((name) => ({ key: name }));
      attribute.breadcrumb = typeof row.value === 'string' ? row.value : undefined;
    }
  }
  // Mixed colours: the mode reads "Varies", and neither of its fields shows until one is chosen.
  shapeColorFields(object, parts.mode === null ? null : (color!.value as number));
  const type = rows.get('Type');
  object.breadcrumb = type === undefined || type.varies ? undefined : String(type.value);
  object.isBulkEdit = context.rows.some((row) => row.varies);
  return object;
}

/** A row's value as its attribute holds it: an angle in the readout's unit, a lookup's number as its key. */
function shownValue(row: PropertyRow, unit: 'deg' | 'gon'): unknown {
  if (row.value === null) return null;
  if (row.kind === 'angle') return shownNumber(fromRadians(row.value as number, unit));
  if (LOOKUP_NUMBERS.has(row.key)) return String(row.value);
  if (row.kind === 'number') return shownNumber(row.value as number);
  return row.value;
}

/** A changed attribute as the row change the drawing takes; a refusal message when the value is no value for it. */
function changeOf(object: PersistentObject, name: string, context: ShapeContext): PropertyChange | TranslatedString {
  if (COLOR_ATTRIBUTES.includes(name)) {
    const value = colorValue(attributeValue<ColorMode>(object, 'ColorMode'), attributeValue(object, 'ColorIndex'), attributeValue(object, 'TrueColor'));
    return value === null ? NO_COLOR : { key: 'color', value };
  }
  const key = rowKeyOf(name);
  const row = context.rows.find((r) => r.key === key);
  const raw = attributeValue<PropertyValue>(object, name);
  if (row === undefined || raw === null || raw === '') return NO_VALUE;
  switch (row.kind) {
    case 'bool':
      return { key, value: raw === true };
    case 'angle':
    case 'number':
    case 'lineweight':
    case 'transparency': {
      const n = Number(raw);
      if (!Number.isFinite(n)) return NO_VALUE;
      return { key, value: row.kind === 'angle' ? toRadians(n, context.angleUnit) : n };
    }
    default:
      return { key, value: String(raw) };
  }
}

const NO_VALUE: TranslatedString = { en: 'Enter a value.', fr: 'Saisissez une valeur.', nl: 'Vul een waarde in.' };
const NO_COLOR: TranslatedString = { en: 'Choose a colour.', fr: 'Choisissez une couleur.', nl: 'Kies een kleur.' };

const refusal = (attributeName: string, errorMessage: TranslatedString): SparkClientRefusal => ({
  validationErrors: [{ attributeName, errorMessage, ruleType: 'client' }],
});

const isMessage = (change: PropertyChange | TranslatedString): change is TranslatedString => !('key' in change);

/** `MercatorShape`: the selection, or the drawing's current properties when nothing is selected. */
export const shapeActions: SparkClientActions<ShapeContext> = {
  onLoad: ({ entityType, context }) => shapeObject(entityType, context),
  /**
   * Only the colour mode refreshes: it decides which colour field shows (D14). The form posts the values alone, as it
   * does to the server, so the answer is the whole shape again with the posted values in it.
   */
  onRefresh: ({ entityType, object, context }) => {
    const shaped = shapeObject(entityType, context);
    const posted = new Map(object.attributes.map((attribute) => [attribute.name, attribute.value]));
    for (const attribute of shaped.attributes) {
      if (posted.has(attribute.name)) attribute.value = posted.get(attribute.name) ?? null;
    }
    // A chosen mode no longer varies: it is the colour every shape gets.
    const mode = attributeValue<ColorMode>(shaped, 'ColorMode');
    if (mode !== null) for (const attribute of shaped.attributes) if (COLOR_ATTRIBUTES.includes(attribute.name)) attribute.differsInBulkEditMode = false;
    const color = context.rows.find((row) => row.key === 'color');
    shapeColorFields(shaped, color === undefined || color.varies ? null : (color.value as number));
    return shaped;
  },
  onSave: ({ object, changed, context }) => {
    const changes: PropertyChange[] = [];
    let colorDone = false;
    for (const name of changed) {
      if (COLOR_ATTRIBUTES.includes(name)) {
        if (colorDone) continue;
        colorDone = true;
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
