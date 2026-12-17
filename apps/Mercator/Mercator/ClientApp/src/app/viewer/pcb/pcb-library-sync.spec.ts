import type { PersistentObject, PersistentObjectAttribute } from '@mintplayer/ng-spark/models';
import { describe, expect, it } from 'vitest';
import { isNewer, libraryVersion } from '../../pcb/place-component';
import { rowApplies, type LibraryRow } from './pcb-library-sync';

// A design's components and the user's library (docs/mercator_pcb_PRD.md §5.5 C9): which version is newer, and which rows the
// update and the save take.

const column = (name: string, value: unknown): PersistentObjectAttribute =>
  ({ id: name, name, value, dataType: 'string', isArray: false, isRequired: false, isReadOnly: false, order: 0, rules: [] }) as PersistentObjectAttribute;
const nested = (...attributes: PersistentObjectAttribute[]): PersistentObject => ({ id: '', name: 'Row', objectTypeId: 'row', attributes });
const list = (name: string, objects: PersistentObject[]): PersistentObjectAttribute =>
  ({ id: name, name, value: null, dataType: 'AsDetail', isArray: true, isRequired: false, isReadOnly: false, order: 0, rules: [], objects }) as PersistentObjectAttribute;

const component = (modified: string | null): PersistentObject => ({
  id: 'pcbcomponents/1',
  name: 'LM358',
  objectTypeId: 'component',
  attributes: [
    column('Name', 'LM358'),
    column('ModifiedAt', modified),
    list('Gates', [nested(column('Name', 'A'), column('Symbol', 'Drawings/s1')), nested(column('Name', 'B'), column('Symbol', 'Drawings/s1'))]),
    list('Footprints', [nested(column('Name', 'SOIC-8'), column('Footprint', 'Drawings/f1')), nested(column('Name', 'None'), column('Footprint', null))]),
  ],
});

const row = (members: Partial<LibraryRow>): LibraryRow => ({ libraryId: 'pcbcomponents/1', name: 'LM358', newer: false, changed: false, gone: false, ...members });

describe('a library component’s version', () => {
  it('is the latest change of the component and of its part drawings', () => {
    const times = new Map([
      ['s1', '2026-12-05T08:00:00Z'],
      ['f1', '2026-11-01T00:00:00Z'],
    ]);
    expect(libraryVersion(component('2026-12-01T10:00:00Z'), times)).toBe('2026-12-05T08:00:00.000Z');
    expect(libraryVersion(component('2026-12-09T10:00:00Z'), times)).toBe('2026-12-09T10:00:00.000Z');
    expect(libraryVersion(component(null), new Map())).toBe('');
  });

  it('is newer only when it is later than the copy’s, or the copy keeps none', () => {
    expect(isNewer('2026-12-05T08:00:00.000Z', '2026-12-01T10:00:00Z')).toBe(true);
    expect(isNewer('2026-12-05T08:00:00.000Z', '2026-12-05T08:00:00Z')).toBe(false);
    expect(isNewer('2026-12-01T00:00:00Z', '2026-12-05T08:00:00Z')).toBe(false);
    expect(isNewer('2026-12-01T00:00:00Z', '')).toBe(true);
    expect(isNewer('', '2026-12-01T00:00:00Z')).toBe(false);
  });
});

describe('the library dialog’s rows', () => {
  it('update the newer ones and save the changed ones, never one the library no longer has', () => {
    expect([rowApplies('update', row({ newer: true })), rowApplies('update', row({ changed: true }))]).toEqual([true, false]);
    expect([rowApplies('save', row({ changed: true })), rowApplies('save', row({ newer: true }))]).toEqual([true, false]);
    expect([rowApplies('update', row({ newer: true, gone: true })), rowApplies('save', row({ changed: true, gone: true }))]).toEqual([false, false]);
  });
});
