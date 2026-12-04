import type { PropertyRow, PropertyValue, StyleModeGroup } from '@mintplayer/mercator-snap';
import { attributeValue, type PersistentObject, type PersistentObjectAttribute, type TranslatedString } from '@mintplayer/ng-spark/models';

/**
 * A ByLayer/ByBlock property on a client object (docs/mercator_PRD.md §5.55, D72): its mode attribute first, then the
 * one field the mode shows. The values come from the snap library's `StyleModeGroup`. The properties sidebar names the
 * attributes as the group does; the Style dialog's plane puts `Fill` or `Border` before them (`prefix`).
 */

const attributeNamed = (object: PersistentObject, name: string): PersistentObjectAttribute | undefined =>
  object.attributes.find((attribute) => attribute.name === name);

/**
 * Puts the group's row on the object: the mode and its field's value, read-only and "Varies" as the row is. Without a
 * row (no selected shape has the property) the group is hidden. A row whose shapes differ shows its mode as "Varies"
 * and no field until a mode is chosen.
 */
export function loadStyleMode(object: PersistentObject, group: StyleModeGroup, row: PropertyRow | undefined, prefix = ''): void {
  const parts = row === undefined || row.varies || row.value === null ? null : group.split(row.value);
  for (const name of [group.mode, ...group.fields]) {
    const attribute = attributeNamed(object, prefix + name);
    if (attribute === undefined) continue;
    if (row === undefined) {
      attribute.showedOn = 'None';
      continue;
    }
    attribute.showedOn = 'PersistentObject';
    attribute.isReadOnly = row.readOnly;
    attribute.differsInBulkEditMode = row.varies;
    attribute.value = (name === group.mode ? parts?.mode : parts?.fields[name]) ?? null;
  }
  if (row !== undefined) showStyleModeField(object, group, row.varies ? null : row.value, prefix);
}

/**
 * Shows the field the chosen mode needs and hides the others; a shown field that holds nothing starts from `previous`,
 * the value the shapes share. A chosen mode no longer varies: it is what every shape gets.
 */
export function showStyleModeField(object: PersistentObject, group: StyleModeGroup, previous: PropertyValue | null, prefix = ''): void {
  const modeAttribute = attributeNamed(object, prefix + group.mode);
  if (modeAttribute === undefined || modeAttribute.showedOn === 'None') return;
  const mode = attributeValue<string>(object, prefix + group.mode);
  const shown = group.shown(mode);
  if (mode !== null) modeAttribute.differsInBulkEditMode = false;
  for (const field of group.fields) {
    const attribute = attributeNamed(object, prefix + field);
    if (attribute === undefined) continue;
    attribute.showedOn = field === shown ? 'PersistentObject' : 'None';
    if (field === shown && (attribute.value === null || attribute.value === '')) attribute.value = group.start(field, previous);
    if (mode !== null) attribute.differsInBulkEditMode = false;
  }
}

/** The row value the group's attributes give, or null when its field gives none. */
export function styleModeValue(object: PersistentObject, group: StyleModeGroup, prefix = ''): PropertyValue | null {
  const fields = Object.fromEntries(group.fields.map((field) => [field, attributeValue(object, prefix + field)]));
  return group.join(attributeValue<string>(object, prefix + group.mode), fields);
}

/** Where a refusal of the group shows: under the field its mode shows, else under the mode. */
export function styleModeRefusalAttribute(object: PersistentObject, group: StyleModeGroup, prefix = ''): string {
  const shown = group.shown(attributeValue<string>(object, prefix + group.mode));
  return prefix + (shown ?? group.mode);
}

/** Why a group's field gives no value. */
export const STYLE_MODE_MESSAGES: Readonly<Record<StyleModeGroup['row'], TranslatedString>> = {
  color: { en: 'Choose a colour.', fr: 'Choisissez une couleur.', nl: 'Kies een kleur.' },
  linetype: { en: 'Choose a linetype.', fr: 'Choisissez un type de ligne.', nl: 'Kies een lijntype.' },
  lineweight: { en: 'Enter a lineweight in millimetres.', fr: 'Saisissez une épaisseur en millimètres.', nl: 'Vul een lijndikte in millimeter in.' },
  transparency: { en: 'Enter a percentage from 0 to 90.', fr: 'Saisissez un pourcentage de 0 à 90.', nl: 'Vul een percentage van 0 tot 90 in.' },
};

/** The drawing's linetypes a shape may be given: its ByLayer and ByBlock records are modes, not entries (D72). */
export function specificLinetypes(names: readonly string[]): string[] {
  return names.filter((name) => !/^by(layer|block)$/i.test(name));
}
