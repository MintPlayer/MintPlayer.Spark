import { describe, expect, it } from 'vitest';
import {
  ACadVersion,
  AppId,
  CadDocument,
  Layer,
  LAYER_APP,
  PartialDocument,
  appIdCommand,
  applyOperations,
  appIdNamesOf,
  fromRecords,
  layerModeCommand,
  layerModeOf,
  readDwg,
  readDxf,
  readKeyValues,
  recordKeyValues,
  toRecords,
  writeDwg,
  writeDxf,
  writeKeyValues,
  type LayerMode,
  type RecordObject,
} from './index';

// styles PRD D14, D43: the four layer states, and how a DWG or DXF holds each.
//   Edit   no flag
//   Snap   locked
//   Frozen locked, plus MERCATOR_LAYER xdata noSnap
//   Hidden frozen (read from off or frozen)

const LOCKED = 4;
const FROZEN = 1;

function layerWith(build: (layer: Layer) => void): { document: CadDocument; record: RecordObject } {
  const document = new CadDocument();
  const layer = new Layer('A');
  layer.handle = 5;
  build(layer);
  document.layers.add(layer);
  document.layers.handle = 4;
  return { document, record: toRecords(document).records.get('5')! };
}

describe('layerModeOf', () => {
  it('reads a layer with no flag as Edit', () => {
    expect(layerModeOf(layerWith(() => {}).record)).toBe('edit');
  });

  it('reads Locked as Snap', () => {
    expect(layerModeOf(layerWith((layer) => (layer.flags = LOCKED)).record)).toBe('snap');
  });

  it('reads Locked with noSnap as Frozen', () => {
    const { record } = layerWith((layer) => {
      layer.flags = LOCKED;
      writeKeyValues(layer, LAYER_APP, { noSnap: true });
    });
    expect(layerModeOf(record)).toBe('frozen');
  });

  it('reads noSnap on a layer that is not locked as Edit: the flag is the state, noSnap only refines Locked', () => {
    const { record } = layerWith((layer) => writeKeyValues(layer, LAYER_APP, { noSnap: true }));
    expect(layerModeOf(record)).toBe('edit');
  });

  it('reads Frozen, and Off, as Hidden, whatever else is set', () => {
    expect(layerModeOf(layerWith((layer) => (layer.flags = FROZEN)).record)).toBe('hidden');
    expect(layerModeOf(layerWith((layer) => (layer.isOn = false)).record)).toBe('hidden');
    expect(layerModeOf(layerWith((layer) => (layer.flags = FROZEN | LOCKED)).record)).toBe('hidden');
  });

  it('reads noSnap through the names of the application ids, when the group refers to its id', () => {
    const record: RecordObject = {
      $t: 'Layer',
      flags: LOCKED,
      extendedData: [{ $t: 'ExtendedData', appId: { $h: '9' }, records: [{ $o: { tag: 'ExtendedDataString', value: 'noSnap' } }, { $o: { tag: 'ExtendedDataInteger16', value: 1 } }] }],
    };
    expect(layerModeOf(record)).toBe('snap');
    expect(layerModeOf(record, new Map([['9', LAYER_APP]]))).toBe('frozen');
  });
});

describe('layerModeCommand', () => {
  const modes: LayerMode[] = ['edit', 'snap', 'frozen', 'hidden'];

  it.each(modes)('sets %s, which layerModeOf then reads', (mode) => {
    const { record } = layerWith((layer) => (layer.flags = mode === 'edit' ? LOCKED : 0));
    const command = layerModeCommand('Layer state', '5', record, mode)!;
    const put = command.operations[0];
    expect(put.op === 'put' && layerModeOf(put.record)).toBe(mode);
  });

  it('writes the flags of the PRD table', () => {
    const flagsOf = (mode: LayerMode): number | undefined => {
      const { record } = layerWith(() => {});
      const op = layerModeCommand('Layer state', '5', record, mode)!.operations[0];
      return op.op === 'put' ? (op.record['flags'] as number | undefined) : undefined;
    };
    expect(flagsOf('snap')).toBe(LOCKED);
    expect(flagsOf('frozen')).toBe(LOCKED);
    expect(flagsOf('hidden')).toBe(FROZEN);
  });

  it('is only the noSnap group that tells Frozen from Snap, and only Frozen has it', () => {
    const { record } = layerWith(() => {});
    const noSnap = (mode: LayerMode): boolean | undefined => {
      const op = layerModeCommand('Layer state', '5', record, mode)!.operations[0];
      return op.op === 'put' ? (recordKeyValues(op.record, LAYER_APP).get('noSnap') as boolean | undefined) : undefined;
    };
    expect(noSnap('frozen')).toBe(true);
    expect(noSnap('snap')).toBeUndefined();
    expect(noSnap('hidden')).toBeUndefined();
  });

  it('switches a layer that was off back on when it leaves Hidden, and keeps the other flags and applications\' xdata', () => {
    const { record } = layerWith((layer) => {
      layer.isOn = false;
      layer.flags = 16;
      writeKeyValues(layer, 'OTHER', { a: 'b' });
    });
    const op = layerModeCommand('Layer state', '5', record, 'edit')!.operations[0];
    expect(op.op === 'put' && op.record['isOn']).toBeUndefined();
    expect(op.op === 'put' && op.record['flags']).toBe(16);
    expect(op.op === 'put' && [...recordKeyValues(op.record, 'OTHER')]).toEqual([['a', 'b']]);
  });

  it('does nothing when the layer has the state already: an untouched layer keeps its flags as read (D32 of the main PRD)', () => {
    const { record } = layerWith((layer) => (layer.flags = FROZEN | LOCKED));
    expect(layerModeCommand('Layer state', '5', record, 'hidden')).toBeNull();
  });

  it('undoes: the inverse puts the old record back', () => {
    const { record } = layerWith((layer) => (layer.flags = LOCKED));
    const command = layerModeCommand('Layer state', '5', record, 'hidden')!;
    expect(command.inverses).toEqual([{ op: 'put', handle: '5', record }]);
  });

  // The worker applies the command to its open document and reads the layers' states back from it for the page.
  it('reaches the open document: the layer table then holds the layer in its new state, each mode in turn', () => {
    const { document } = layerWith(() => {});
    const tables = [document.appIds, document.blockRecords, document.lineTypes, document.textStyles, document.dimensionStyles, document.ucss, document.views, document.vports];
    tables.forEach((table, i) => (table.handle = 0x10 + i));
    document.header.handleSeed = 0x100;
    const partial = PartialDocument.open(toRecords(document));
    let record = toRecords(document).records.get('5')!;
    for (const [mode, flags] of [['hidden', FROZEN], ['snap', LOCKED], ['frozen', LOCKED], ['edit', 0]] as const) {
      const command = layerModeCommand('Layer state', '5', record, mode)!;
      applyOperations(partial, command.operations);
      record = (command.operations[0] as { record: RecordObject }).record;
      expect(partial.document.layers.get('A')!.flags & (FROZEN | LOCKED), mode).toBe(flags);
    }
  });

  // The mapping survives the files.
  it.each([
    ['DWG', ACadVersion.AC1018],
    ['DWG', ACadVersion.AC1032],
    ['DXF', ACadVersion.AC1018],
    ['DXF', ACadVersion.AC1032],
  ])('survives a %s of version %s, each mode', (format, version) => {
    for (const mode of modes) {
      const { document, record } = layerWith(() => {});
      // The application id is registered first, as the worker does with appIdCommand: a file drops xdata of an
      // application id its APPID table lacks.
      const appId = new AppId(LAYER_APP);
      appId.handle = 6;
      document.appIds.add(appId);
      document.appIds.handle = 3;
      const stored = toRecords(document);
      const op = layerModeCommand('Layer state', '5', record, mode, appIdNamesOf(stored.records));
      if (op !== null && op.operations[0].op === 'put') stored.records.set('5', op.operations[0].record);
      const changed = fromRecords(stored);
      changed.header.version = version;
      const back = format === 'DWG' ? readDwg(writeDwg(changed).data).document : readDxf(writeDxf(changed).data).document;
      const layer = back.layers.get('A')!;
      const reread = toRecords(back);
      const handle = layer.handle.toString(16).toUpperCase();
      expect(layerModeOf(reread.records.get(handle)!, appIdNamesOf(reread.records)), `${format} ${mode}`).toBe(mode);
      if (mode === 'frozen') expect(readKeyValues(layer, LAYER_APP).get('noSnap')).toBe(true);
    }
  });
});

describe('appIdCommand for Mercator\'s other application ids', () => {
  it('registers the named application id', () => {
    const table: RecordObject = { $t: 'Table', kind: 41, byName: { $m: [] }, items: [] };
    const command = appIdCommand('Layer state', ['3', table], 9, LAYER_APP)!;
    expect(command.operations[0]).toEqual({ op: 'put', handle: '9', record: { $t: 'AppId', owner: { $h: '3' }, name: LAYER_APP } });
    expect(appIdCommand('Layer state', ['3', (command.operations[1] as { record: RecordObject }).record], 10, LAYER_APP)).toBeNull();
  });
});
