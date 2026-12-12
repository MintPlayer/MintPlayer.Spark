import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { QUICK_SELECT_TYPES, quickSelectProperties, type PropertyKind } from './properties';
import { STYLE_MODE_GROUPS, styleModeGroupOfRow } from './style-modes';
import { BORDER_KEYS, FILL_KEYS } from './styles';

// The properties sidebar renders these rows as Spark's MercatorShape (docs/spark_client_objects_PRD.md D7, M8): a
// JSON-only virtual type of the Mercator app, one attribute per row key. A row without its attribute would vanish from
// the sidebar without a word, and an attribute without its row would never show, so the two are held together here.
// The model file is this test's input (project.json), so a cached run never hides a change to it.

interface ModelAttribute {
  name: string;
  dataType: string;
  referenceType?: string;
  lookupReferenceType?: string;
  triggersRefresh?: string;
}

const modelPath = fileURLToPath(new URL('../../../../apps/Mercator/Mercator/App_Data/Model/MercatorShape.json', import.meta.url));
const model = JSON.parse(readFileSync(modelPath, 'utf8')) as { persistentObject: { attributes: ModelAttribute[] } };
const attributes = new Map(model.persistentObject.attributes.map((attribute) => [attribute.name, attribute]));

/** Every row key the worker can answer, with its kind: the type, the general rows and each type's geometry. */
const rows = new Map<string, PropertyKind>([['type', 'type']]);
for (const type of [null, ...QUICK_SELECT_TYPES]) for (const { key, kind } of quickSelectProperties(type)) rows.set(key, kind);

const attributeOf = (key: string): string => key.charAt(0).toUpperCase() + key.slice(1);

/**
 * The attributes a row becomes: a ByLayer/ByBlock row its mode group's mode and fields (§5.55, D72), any other row the
 * attribute of its name.
 */
const attributesOfRow = (key: string): string[] => {
  const group = styleModeGroupOfRow(key);
  return group === undefined ? [attributeOf(key)] : [group.mode, ...group.fields];
};

/**
 * #811 D3 (docs/mercator_style_editor_PRD.md): a plane's Fill rows and its Border, its boundary entities' rows, carry
 * their group's name before their attribute's.
 */
const prefixed = [
  ...FILL_KEYS.map((key) => `Fill${attributeOf(key)}`),
  ...BORDER_KEYS.flatMap((key) => attributesOfRow(key).map((name) => `Border${name}`)),
];

describe('MercatorShape and the properties rows', () => {
  it('has an attribute for every row', () => {
    const missing = [...[...rows.keys()].flatMap(attributesOfRow), ...prefixed].filter((name) => !attributes.has(name));
    expect(missing).toEqual([]);
  });

  it('has a row for every attribute', () => {
    const known = new Set([...[...rows.keys()].flatMap(attributesOfRow), ...prefixed]);
    const orphans = [...attributes.keys()].filter((name) => !known.has(name));
    expect(orphans).toEqual([]);
  });

  it('gives every mode its lookup and a refresh, so choosing one shows its field (D72, D73)', () => {
    const wrong = STYLE_MODE_GROUPS.filter((group) => {
      const mode = attributes.get(group.mode);
      return mode?.dataType !== 'string' || mode.lookupReferenceType !== group.lookup || mode.triggersRefresh !== 'ValueChanged';
    }).map((group) => group.mode);
    expect(wrong).toEqual([]);
  });

  it('gives each row the data type its kind is edited with', () => {
    const expected = (kind: PropertyKind): Partial<ModelAttribute> => {
      switch (kind) {
        case 'bool':
          return { dataType: 'boolean' };
        case 'layer':
          return { dataType: 'Reference', referenceType: 'MercatorLayer' };
        case 'linetype':
          return { dataType: 'Reference', referenceType: 'MercatorLinetype' };
        case 'lineweight':
          // Millimetres, rounded to a supported weight when saved (D74).
          return { dataType: 'decimal', lookupReferenceType: undefined };
        case 'transparency':
          // A whole percent, 0 to 90.
          return { dataType: 'number', lookupReferenceType: undefined };
        case 'number':
        case 'angle':
          return { dataType: 'decimal' };
        default:
          return { dataType: 'string' };
      }
    };
    const wrong = [...rows]
      .filter(([key]) => key !== 'color')
      .filter(([key, kind]) => {
        const attribute = attributes.get(attributeOf(key));
        return attribute !== undefined && Object.entries(expected(kind)).some(([member, value]) => attribute[member as keyof ModelAttribute] !== value);
      })
      .map(([key, kind]) => `${key} (${kind})`);
    expect(wrong).toEqual([]);
  });
});
