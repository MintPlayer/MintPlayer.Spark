import { STYLE_MODE_GROUPS, type PropertyChange, type PropertyRow, type StyleKind, type StyleTarget } from '@mintplayer/mercator-snap';
import { scaffoldPersistentObject, type EntityType, type PersistentObject, type SparkClientActions, type TranslatedString } from '@mintplayer/ng-spark/models';
import {
  isRowChangesRefusal,
  layerActions,
  linetypeActions,
  loadRows,
  referenceOptions,
  refreshRows,
  rowChanges,
  type LayerHost,
  type RowsOf,
} from './shape-object';

/**
 * The Style dialog's tabs as client objects (docs/mercator_PRD.md §5.55, D70, D71): a `MercatorPointStyle`, a
 * `MercatorLineStyle` and a `MercatorPlaneStyle`, each loaded from its kind's rows, as the properties sidebar loads a
 * `MercatorShape`. A tab's save writes nothing: it hands its changes to the dialog, which writes every tab's at once on
 * OK, as one undo step.
 */

/** One tab: its kind's rows, and the dialog it hands its changes to (by `StyleTarget`: its kind, or the border). */
export interface StyleContext extends LayerHost {
  readonly kind: StyleKind;
  readonly rows: readonly PropertyRow[];
  /**
   * A plane's border, its boundary entities' rows (M-e). With none, a plane's Border group is read-only and empty, and
   * the dialog says how many planes have no border (#753 D10).
   */
  readonly borderRows: readonly PropertyRow[];
  /** The drawing's layers and linetypes, by name: the Layer and Linetype references' candidates. */
  readonly layers: readonly string[];
  readonly linetypes: readonly string[];
  /** Styles PRD D43: the layers that take no new shapes (not Edit); the picker marks them. */
  readonly closedLayers?: ReadonlySet<string>;
  /** Styles PRD D34: the Plane tab's Pattern list; absent, the MercatorFillPattern lookup's built-in patterns. */
  readonly patterns?: readonly PatternOption[];
  readonly angleUnit: 'deg' | 'gon';
  /** Keeps a tab's saved changes until OK writes them (D71). */
  readonly collect: (target: StyleTarget, changes: readonly PropertyChange[]) => void;
}

/** Each kind's type. */
export const STYLE_TYPES: Readonly<Record<StyleKind, string>> = {
  point: 'MercatorPointStyle',
  line: 'MercatorLineStyle',
  plane: 'MercatorPlaneStyle',
};

/** The plane's Fill attributes are its own rows; its Border attributes are its boundary's. */
const PREFIXES = ['Fill', 'Border', ''];
const rowsOf = (context: StyleContext): RowsOf => (prefix) => (prefix === 'Border' ? context.borderRows : context.rows);

/**
 * Planes without a border (#753 D10): the Border group shows, read-only and empty, and the dialog's note says the planes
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

/** A Pattern list entry: a built-in pattern's lookup key, or a style drawing's `group$name` key, with the name it shows. */
export interface PatternOption {
  readonly key: string;
  readonly label: TranslatedString;
}

/** The Plane tab's Pattern list (D34): given ones replace the lookup's, which the form then does not fetch. */
function patternOptions(object: PersistentObject, patterns: readonly PatternOption[] | undefined): void {
  if (patterns === undefined) return;
  const attribute = object.attributes.find((a) => a.name === 'FillPattern');
  if (attribute !== undefined) attribute.options = patterns.map((p) => ({ key: p.key, label: p.label }));
}

function styleObject(entityType: EntityType, context: StyleContext): PersistentObject {
  const object = scaffoldPersistentObject(entityType, {}, context.kind);
  loadRows(object, rowsOf(context), context.angleUnit, PREFIXES);
  if (context.kind === 'plane' && context.borderRows.length === 0) showNoBorder(object);
  referenceOptions(object, context.layers, context.linetypes, context.closedLayers);
  patternOptions(object, context.patterns);
  object.isBulkEdit = [...context.rows, ...context.borderRows].some((row) => row.varies);
  return object;
}

/** A tab's actions: loaded from its rows, refreshed by a mode, saved into the dialog's collector. */
export const styleActions: SparkClientActions<StyleContext> = {
  onLoad: ({ entityType, context }) => styleObject(entityType, context),
  onRefresh: ({ entityType, object, context }) => {
    const shaped = refreshRows(styleObject(entityType, context), object, rowsOf(context), PREFIXES);
    referenceOptions(shaped, context.layers, context.linetypes, context.closedLayers);
    patternOptions(shaped, context.patterns);
    return shaped;
  },
  onSave: ({ object, changed, context }) => {
    const changes = rowChanges(object, changed, rowsOf(context), context.angleUnit, PREFIXES);
    if (isRowChangesRefusal(changes)) return changes;
    const own = [...(changes.get('') ?? []), ...(changes.get('Fill') ?? [])];
    if (own.length > 0) context.collect(context.kind, own);
    const border = changes.get('Border') ?? [];
    if (border.length > 0) context.collect('border', border);
    return undefined;
  },
};

/** The dialog's types and the ones their references open, as `spark-client-object-form`'s `actions` input takes them. */
export const mercatorStyleActions: Readonly<Record<string, SparkClientActions>> = {
  MercatorPointStyle: styleActions,
  MercatorLineStyle: styleActions,
  MercatorPlaneStyle: styleActions,
  MercatorLayer: layerActions,
  MercatorLinetype: linetypeActions,
};
