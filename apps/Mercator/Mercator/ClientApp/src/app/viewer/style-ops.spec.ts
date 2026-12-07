import { BlockRecord, type RecordObject } from '@mintplayer/mercator-cad';
import type { StyleDrawingData, StyleItemHost } from '@mintplayer/mercator-snap';
import { describe, expect, it } from 'vitest';
import { runStyleOp, type StyleEnv, type StylePart } from './style-ops';

/** Styles PRD D5, M3, M14: what the worker does for a style drawing's requests, against a fake worker. */
function env(): { env: StyleEnv; commits: { name: string; parts: readonly StylePart[] }[] } {
  const commits: { name: string; parts: readonly StylePart[] }[] = [];
  let next = 100;
  const owner = new BlockRecord('*Model_Space');
  owner.handle = 0x17;
  const host: StyleItemHost = {
    layersTable: ['1', { $t: 'LayerTable', byName: { $m: [['0', 0]] }, items: [{ $h: '27' }] }],
    template: { $t: 'Layer', name: '0', flags: 0 },
    appIdTable: ['3', { $t: 'AppIdTable', byName: { $m: [['ACAD', 0]] }, items: [{ $h: '2A' }] }],
    appIds: new Map([['2A', 'ACAD']]),
    take: () => next++,
  };
  const data: StyleDrawingData = { id: 'd', name: 'Survey', version: '1', layers: [], shapes: [] };
  return {
    commits,
    env: {
      name: 'Survey',
      drawing: async () => data,
      host: () => host,
      modelSpace: () => owner,
      layerRecord: (): RecordObject | undefined => undefined,
      appIds: () => host.appIds,
      commit: async (name, parts) => void commits.push({ name, parts }),
    },
  };
}

describe('the worker\'s style operations', () => {
  it('adds a layer as one command, or says why not', async () => {
    const { env: e, commits } = env();
    const settings = { kind: 'symbol', size: 'print', display: 'printedMin', rotatable: true, north: false } as const;
    expect(await runStyleOp(e, { op: 'addLayer', name: 'Tree', settings })).toEqual({ op: 'addLayer', refused: null });
    expect(commits).toHaveLength(1);
    expect(await runStyleOp(e, { op: 'addLayer', name: '0', settings })).toEqual({ op: 'addLayer', refused: 'duplicate' });
    expect(commits).toHaveLength(1);
  });

  it('imports every line type of a .lin file as ONE command, a name twice getting a suffix', async () => {
    const { env: e, commits } = env();
    const text = '*FENCE,Fence\nA,4,-2\n*FENCE,Fence again\nA,2,-1\n*BAD\n';
    const answer = await runStyleOp(e, { op: 'importFile', format: 'lin', text });
    expect(answer).toMatchObject({ op: 'importFile', added: 2, unreadable: 1 });
    expect(commits).toHaveLength(1);
    expect(commits[0].parts).toHaveLength(2);
    // The second layer is named in the command's operations, with its suffix.
    const names = commits[0].parts.flatMap((p) => p.operations.filter((o) => o.op === 'put' && o.record.$t === 'Layer').map((o) => (o.op === 'put' ? o.record['name'] : null)));
    expect(names).toEqual(['FENCE', 'FENCE_2']);
  });

  it('commits nothing for a file with no readable definition', async () => {
    const { env: e, commits } = env();
    expect(await runStyleOp(e, { op: 'importFile', format: 'pat', text: 'nothing here' })).toMatchObject({ added: 0 });
    expect(commits).toHaveLength(0);
  });

  it('exports the drawing\'s items as text, with their count', async () => {
    const { env: e } = env();
    expect(await runStyleOp(e, { op: 'exportFile', format: 'lin' })).toEqual({ op: 'exportFile', format: 'lin', text: '', count: 0 });
  });
});
