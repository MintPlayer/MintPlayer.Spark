import { describe, expect, it } from 'vitest';
import { attributeOf, attributeValue, isSparkClientRefusal, scaffoldPersistentObject } from './client-actions';
import { overlayFromResponse, applyOverlay } from './refresh-overlay';
import type { EntityType } from './entity-type';
import { ShowedOn } from './showed-on';

const shapeType: EntityType = {
  id: 't-shape',
  name: 'Shape',
  clrType: null,
  attributes: [
    { id: 'a-layer', name: 'Layer', dataType: 'Reference', referenceType: 'Layer', isRequired: false, isReadOnly: false, order: 1, showedOn: ShowedOn.PersistentObject, rules: [], canAddNewReference: true },
    { id: 'a-radius', name: 'Radius', dataType: 'decimal', isRequired: true, isReadOnly: false, order: 2, showedOn: ShowedOn.None, rules: [] },
  ],
  tabs: [],
  groups: [],
} as any;

describe('client actions (#753)', () => {
  describe('scaffoldPersistentObject', () => {
    it('gives every attribute of the type, with its definition and the value given or null', () => {
      const object = scaffoldPersistentObject(shapeType, { Radius: 2.5 }, 'selection');

      expect(object.id).toBe('selection');
      expect(object.name).toBe('Shape');
      expect(object.objectTypeId).toBe('t-shape');
      expect(object.attributes.map(a => [a.name, a.value])).toEqual([['Layer', null], ['Radius', 2.5]]);
      expect(object.attributes[0].canAddNewReference).toBe(true);
      expect(object.attributes[1].isRequired).toBe(true);
      expect(object.attributes[1].showedOn).toBe(ShowedOn.None);
    });

    it('is a new object each call: an action changing one never touches the type', () => {
      const a = scaffoldPersistentObject(shapeType);
      a.attributes[1].showedOn = ShowedOn.PersistentObject;

      expect(scaffoldPersistentObject(shapeType).attributes[1].showedOn).toBe(ShowedOn.None);
      expect(shapeType.attributes[1].showedOn).toBe(ShowedOn.None);
    });
  });

  describe('attributeOf and attributeValue', () => {
    it('read an attribute by name', () => {
      const object = scaffoldPersistentObject(shapeType, { Layer: '0' });

      expect(attributeOf(object, 'Layer').id).toBe('a-layer');
      expect(attributeValue<string>(object, 'Layer')).toBe('0');
      expect(attributeValue(object, 'Radius')).toBeNull();
    });

    it('attributeOf throws on a name the object does not have; attributeValue answers null', () => {
      const object = scaffoldPersistentObject(shapeType);

      expect(() => attributeOf(object, 'Raduis')).toThrow(/Raduis/);
      expect(attributeValue(object, 'Raduis')).toBeNull();
    });
  });

  it('isSparkClientRefusal tells a refusal from an object and from nothing', () => {
    expect(isSparkClientRefusal({ validationErrors: [] })).toBe(true);
    expect(isSparkClientRefusal(scaffoldPersistentObject(shapeType))).toBe(false);
    expect(isSparkClientRefusal(undefined)).toBe(false);
  });

  describe('the bulk-edit flag in the overlay (D15)', () => {
    it('travels from an object to the overlay and onto the attribute, only when set', () => {
      const object = scaffoldPersistentObject(shapeType);
      object.attributes[0].differsInBulkEditMode = true;

      const overlay = overlayFromResponse(object);

      expect(overlay['Layer'].differsInBulkEditMode).toBe(true);
      expect('differsInBulkEditMode' in overlay['Radius']).toBe(false);
      expect(applyOverlay(shapeType.attributes[0], overlay['Layer']).differsInBulkEditMode).toBe(true);
      expect('differsInBulkEditMode' in applyOverlay(shapeType.attributes[1], overlay['Radius'])).toBe(false);
    });

    it('carries an object\'s options as the overlay\'s', () => {
      const object = scaffoldPersistentObject(shapeType);
      object.attributes[0].options = [{ key: '0' }, { key: 'Walls' }];

      expect(overlayFromResponse(object)['Layer'].options).toEqual([{ key: '0' }, { key: 'Walls' }]);
      expect(overlayFromResponse(object)['Radius'].options).toBeUndefined();
    });
  });
});
