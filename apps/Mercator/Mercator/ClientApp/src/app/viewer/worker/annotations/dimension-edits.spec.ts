import { describe, expect, it } from 'vitest';
import { DimensionLinear, Leader, MultiLeader, XYZ } from '@mintplayer/mercator-cad';
import { LEADER_EDIT_ROWS, MULTILEADER_EDIT_ROWS, type Modification, type PropertyTables } from '@mintplayer/mercator-snap';
import type { StylesHost } from '../../styles/styles-host';
import type { ViewRequest } from '../../view.protocol';
import { dimensionEditsOf } from './dimension-edits';

// Quick select and the property panel (annotation PRD D5, D28): one row of a dimension is one change of the dimension's own op,
// which builds its picture again; a leader's row sets one field of the entity, which draws from the entity itself (no block).

type ModifyRequest = Extract<ViewRequest, { type: 'modify' }>;

function dimensionHost(dimension: DimensionLinear): { host: StylesHost; request: ModifyRequest } {
  const host = { readShapes: async () => [{ entity: dimension, records: [['D1', {}]] }] } as unknown as StylesHost;
  const request = { type: 'modify', name: 'properties', owner: '', entities: [{ handle: 'D1', cell: null }] } as unknown as ModifyRequest;
  return { host, request };
}

const rows = (...changes: { key: string; value: unknown }[]): Modification => ({ kind: 'properties', changes } as unknown as Modification);

describe('the editable rows of a dimension', () => {
  const dimension = new DimensionLinear();
  dimension.textMiddlePoint = new XYZ(5, 2, 0);
  const { host, request } = dimensionHost(dimension);

  it.each([
    ['dimensionText', '12 m', 'text'],
    ['dimensionText', '', 'measured'],
    ['dimensionTextX', 7, 'moveText'],
    ['dimensionTextY', 3, 'moveText'],
    ['dimensionTextMoved', false, 'resetText'],
    ['dimensionFlipFirst', true, 'flipArrows'],
    ['dimensionFlipSecond', true, 'flipArrows'],
  ])('%s = %s is one change (%s), so one command that builds the picture again', async (key, value, kind) => {
    const edits = await dimensionEditsOf(host, request, rows({ key, value }));
    expect(edits).toHaveLength(1);
    expect(edits![0].changes.map((c) => c.kind)).toEqual([kind]);
  });

  it('leaves a row it has no operation for to the generic path', async () => {
    expect(await dimensionEditsOf(host, request, rows({ key: 'dimensionMeasurement', value: 4 }))).toBeNull();
  });

  it('moves the text on one axis and keeps the other', async () => {
    const edits = await dimensionEditsOf(host, request, rows({ key: 'dimensionTextX', value: 9 }));
    expect(edits![0].changes[0]).toEqual({ kind: 'moveText', at: [9, 2] });
  });
});

describe('the editable rows of a leader', () => {
  // A leader's rows read no table: no layer, line type or text style of the drawing.
  const tables: PropertyTables = { layer: () => null, lineType: () => null };

  it('sets each row of a MULTILEADER on the entity', () => {
    const leader = new MultiLeader();
    const values: Record<string, unknown> = { leaderText: 'A', leaderArrowSize: 3, leaderLanding: 2, leaderGap: 1, leaderTextHeight: 4, leaderFrame: true, leaderCurve: true };
    for (const row of MULTILEADER_EDIT_ROWS) {
      expect(row.set!(leader, values[row.key] as never, tables), row.key).toBe(true);
      expect(row.get(leader), row.key).toEqual(values[row.key]);
    }
  });

  it('sets each row of an old LEADER on the entity', () => {
    const leader = new Leader();
    for (const [key, value] of [['leaderArrow', false], ['leaderTextHeight', 2.5]] as const) {
      const row = LEADER_EDIT_ROWS.find((r) => r.key === key)!;
      expect(row.set!(leader, value as never, tables), key).toBe(true);
      expect(row.get(leader), key).toBe(value);
    }
  });

  it('refuses a value of the wrong type', () => {
    expect(LEADER_EDIT_ROWS[1].set!(new Leader(), 'x' as never, tables)).toBe(false);
  });
});
