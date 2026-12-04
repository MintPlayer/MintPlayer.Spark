import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { QUICK_SELECT_TYPES, quickSelectProperties, type PropertyKind } from './properties';

// The properties sidebar renders these rows as Spark's MercatorShape (docs/spark_client_objects_PRD.md D7, M8): a
// JSON-only virtual type of the Mercator app, one attribute per row key. A row without its attribute would vanish from
// the sidebar without a word, and an attribute without its row would never show, so the two are held together here.
// The model file is this test's input (project.json), so a cached run never hides a change to it.

interface ModelAttribute {
  name: string;
  dataType: string;
  referenceType?: string;
  lookupReferenceType?: string;
}

const modelPath = fileURLToPath(new URL('../../../../apps/Mercator/Mercator/App_Data/Model/MercatorShape.json', import.meta.url));
const model = JSON.parse(readFileSync(modelPath, 'utf8')) as { persistentObject: { attributes: ModelAttribute[] } };
const attributes = new Map(model.persistentObject.attributes.map((attribute) => [attribute.name, attribute]));

/** Every row key the worker can answer, with its kind: the type, the general rows and each type's geometry. */
const rows = new Map<string, PropertyKind>([['type', 'type']]);
for (const type of [null, ...QUICK_SELECT_TYPES]) for (const { key, kind } of quickSelectProperties(type)) rows.set(key, kind);

/** The colour row is three attributes: its mode, and the index or the true colour the mode shows (D14). */
const COLOR = ['ColorMode', 'ColorIndex', 'TrueColor'];
const attributeOf = (key: string): string => key.charAt(0).toUpperCase() + key.slice(1);

describe('MercatorShape and the properties rows', () => {
  it('has an attribute for every row', () => {
    const missing = [...rows.keys()].filter((key) => (key === 'color' ? COLOR.some((name) => !attributes.has(name)) : !attributes.has(attributeOf(key))));
    expect(missing).toEqual([]);
  });

  it('has a row for every attribute', () => {
    const keys = new Set([...rows.keys()].map(attributeOf));
    const orphans = [...attributes.keys()].filter((name) => !COLOR.includes(name) && !keys.has(name));
    expect(orphans).toEqual([]);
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
          return { dataType: 'number', lookupReferenceType: 'MercatorLineweight' };
        case 'transparency':
          return { dataType: 'number', lookupReferenceType: 'MercatorTransparency' };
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
