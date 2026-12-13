import { describe, expect, it } from 'vitest';
import type { ClipboardPayload } from '@mintplayer/mercator-cad';
import { WORLD_UCS } from '@mintplayer/mercator-core';
import type { ImportIntoViewRequest, ImportPlacedResponse } from '../../import/import-into.protocol';
import { handleImportInto, type ImportWorkerHost } from './import-into-worker';

/** Styles PRD D45, surveying PRD S2: the dialog stays open until the shapes are in the drawing, and hears why they are not. */
describe('handleImportInto', () => {
  const request: ImportIntoViewRequest = {
    type: 'importInto',
    seq: 7,
    owner: '17',
    name: 'import',
    id: 'a',
    placement: { kind: 'system', ucs: WORLD_UCS },
    unitScale: 1,
  };
  const payload = { id: 'a', count: 2, extents: null, source: { drawingKey: null, crs: '' } } as unknown as ClipboardPayload;

  function host(stored: ClipboardPayload | null, paste: () => Promise<void>): { host: ImportWorkerHost; log: (string | ImportPlacedResponse['refused'])[] } {
    const log: (string | ImportPlacedResponse['refused'])[] = [];
    return {
      log,
      host: {
        read: async () => stored,
        paste: async () => {
          await paste();
          log.push('pasted');
        },
        post: (response) => void log.push(response.refused),
      },
    };
  }

  it('answers after the paste', async () => {
    const { host: worker, log } = host(payload, async () => {});
    await handleImportInto(request, worker);
    expect(log).toEqual(['pasted', null]);
  });

  it('says where the shapes are in the drawing (surveying PRD F11)', async () => {
    const { host: worker } = host({ ...payload, extents: { min: [0, 0], max: [10, 20] } }, async () => {});
    const boxes: ImportPlacedResponse['box'][] = [];
    const placement = { kind: 'system', ucs: { name: null, origin: [100, 200], angle: Math.PI / 2 } } as const;
    await handleImportInto({ ...request, placement }, { ...worker, post: (response) => void boxes.push(response.box) });
    expect(boxes).toHaveLength(1);
    [80, 200, 100, 210].forEach((value, i) => expect(boxes[0]![i]).toBeCloseTo(value, 9));
  });

  it('says that nothing was there to import', async () => {
    const { host: worker, log } = host(null, async () => {});
    await handleImportInto(request, worker);
    expect(log).toEqual(['empty']);
  });

  it('says that the paste failed, and lets the worker report the error', async () => {
    const { host: worker, log } = host(payload, () => Promise.reject(new Error('no')));
    await expect(handleImportInto(request, worker)).rejects.toThrow('no');
    expect(log).toEqual(['failed']);
  });
});
