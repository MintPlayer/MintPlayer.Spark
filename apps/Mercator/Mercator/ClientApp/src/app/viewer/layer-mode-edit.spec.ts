import { Layer, LAYER_APP, LayerFlags, layerModeOf, type RecordObject } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { editLayerFor, layerModeEdit, ownersOnLayer } from './layer-mode-edit';

// Styles PRD D43: a layer's state is an edit; Frozen registers MERCATOR_LAYER in the same command.

const layer: [string, RecordObject] = ['20', { $t: 'Layer', name: 'Walls' }];
const table: [string, RecordObject] = ['9', { $t: 'AppIdTable', byName: { $m: [] }, items: [] }];

describe('layerModeEdit', () => {
  it('is null when the layer has the state already', () => {
    expect(layerModeEdit('layerMode', layer, 'edit', { table, records: [] }, () => 99)).toBeNull();
  });

  it('puts the layer alone for Snap', () => {
    const edit = layerModeEdit('layerMode', layer, 'snap', { table, records: [] }, () => 99)!;
    expect(edit.registered).toBeNull();
    expect(edit.command.operations.map((o) => o.handle)).toEqual(['20']);
    expect(layerModeOf((edit.command.operations[0] as { record: RecordObject }).record)).toBe('snap');
  });

  it('registers the application id with Frozen, and undo restores both', () => {
    const edit = layerModeEdit('layerMode', layer, 'frozen', { table, records: [] }, () => 0x99)!;
    expect(edit.registered).toBe('99');
    expect(edit.command.operations.map((o) => o.handle)).toEqual(['20', '99', '9']);
    expect(edit.command.inverses.map((o) => o.handle)).toEqual(['99', '9', '20']);
    const appId = edit.command.operations[1] as { record: RecordObject };
    expect(appId.record['name']).toBe(LAYER_APP);
  });

  it('puts new shapes on an Edit layer only', () => {
    const open = new Layer('Open');
    const locked = new Layer('Locked');
    locked.layerFlags |= LayerFlags.Locked;
    expect(editLayerFor(open, [locked, open])).toBe(open);
    expect(editLayerFor(locked, [locked, open])).toBe(open);
    expect(editLayerFor(locked, [locked])).toBeUndefined();
    expect(editLayerFor(null, [locked])).toBeNull();
  });

  it('names the owners with an entity on the layer, once each (#889)', () => {
    const held: Record<string, { layer: { name: string } | null }[]> = { A: [{ layer: { name: 'Walls' } }], B: [{ layer: { name: 'Roads' } }, { layer: null }], C: [] };
    expect(ownersOnLayer(['A', 'B', 'C', 'A'], 'Walls', (owner) => held[owner])).toEqual(['A']);
    expect(ownersOnLayer(['A', 'B'], 'Roads', (owner) => held[owner])).toEqual(['B']);
    expect(ownersOnLayer(['C'], 'Walls', (owner) => held[owner])).toEqual([]);
  });

  it('does not register it twice', () => {
    const known: [string, RecordObject] = ['99', { $t: 'AppId', name: LAYER_APP }];
    const edit = layerModeEdit('layerMode', layer, 'frozen', { table, records: [known] }, () => 0x100)!;
    expect(edit.registered).toBeNull();
    expect(edit.command.operations).toHaveLength(1);
  });
});
