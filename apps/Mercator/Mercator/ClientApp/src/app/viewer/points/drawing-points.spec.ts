import { BlockRecord, Insert, Layer, Point, surveyPointOf, type Draft } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { DrawingPoints, surveyEntities, type PointReading } from './drawing-points';
import type { SurveySetup } from './survey-setup';

// The open drawing's survey points (docs/mercator_surveying_PRD.md D3, D5): its cells are read once, and a new point counts on.

/** A cell's line: a point whose attributes it holds itself, as Mercator stores one. */
const line = (handle: string, number: string): string =>
  JSON.stringify([handle, { $t: 'Insert', $k: 1, insertPoint: { x: 1, y: 2, z: 0 }, attributes: [{ $t: 'AttributeEntity', tagName: 'Pointnumber', value: number }] }]);

const keepsNothing = { kept: async () => null, keep: () => undefined, appIds: () => new Map<string, string>() };

function source(cells: Map<string, number>, texts: Record<string, string>, kept = new Map<string, string>()) {
  const read: string[] = [];
  return {
    read,
    points: new DrawingPoints({
      appIds: () => new Map(),
      kept: async (cell, version) => kept.get(`${cell}~${version}`) ?? null,
      keep: (cell, version, points) => void kept.set(`${cell}~${version}`, points),
      cells: () => cells,
      text: async (cell) => {
        read.push(cell);
        return texts[cell] ?? '';
      },
    }),
  };
}

describe('DrawingPoints', () => {
  it('reads every cell once, also for two who ask at once, and later only a cell at another version', async () => {
    const cells = new Map([['17:a', 1], ['17:b', 1]]);
    const { points, read } = source(cells, { '17:a': line('20', '7'), '17:b': line('21', '8') });
    await Promise.all([points.read(), points.read()]);
    expect(read).toEqual(['17:a', '17:b']);
    expect([points.index.size, points.index.has('7'), points.index.next()]).toEqual([2, true, '9']);
    await points.read();
    expect(read).toHaveLength(2);
    cells.set('17:b', 2);
    await points.read();
    expect(read).toEqual(['17:a', '17:b', '17:b']);
  });

  it('keeps what a cell holds, so that a later visit reads the cell only at another version', async () => {
    const texts = { '17:a': line('20', '7'), '17:b': '' };
    const kept = new Map<string, string>();
    await source(new Map([['17:a', 1], ['17:b', 1]]), texts, kept).points.read();
    const later = source(new Map([['17:a', 1], ['17:b', 1]]), texts, kept);
    await later.points.read();
    expect(later.read).toEqual([]);
    expect(later.points.index.all()).toMatchObject([{ handle: '20', cell: '17:a', number: '7', x: 1, y: 2 }]);
    const saved = source(new Map([['17:a', 2], ['17:b', 1]]), texts, kept);
    await saved.points.read();
    expect(saved.read).toEqual(['17:a']);
  });

  it('tells how far it is, and nothing once it is done', async () => {
    const { points } = source(new Map(Array.from({ length: 10 }, (_, i) => [`17:${i}`, 1])), {});
    const told: (PointReading | null)[] = [];
    points.progress = () => told.push(points.reading);
    await points.read();
    expect(told).toEqual([{ done: 0, total: 10 }, { done: 8, total: 10 }]);
    expect(points.reading).toBeNull();
  });

  it('reads again after a read that failed', async () => {
    let failing = true;
    const points = new DrawingPoints({
      ...keepsNothing,
      cells: () => new Map([['17:a', 1]]),
      text: async () => {
        if (failing) throw new Error('offline');
        return line('20', '7');
      },
    });
    await expect(points.read()).rejects.toThrow('offline');
    failing = false;
    await points.read();
    expect(points.index.has('7')).toBe(true);
  });
});

describe('surveyEntities', () => {
  const setup: SurveySetup = { command: { name: 'point', operations: [], inverses: [] }, block: new BlockRecord('SURVEYPOINT'), style: { height: 1, layers: { number: new Layer('Numbers') } } };
  const point = (number: string | null): Draft => ({ kind: 'point', at: [0, 0], survey: { number, code: '', height: null } });

  async function drawn(...drafts: Draft[]) {
    const { points } = source(new Map([['17:a', 1]]), { '17:a': `${line('20', '7')}\n${line('21', '10')}` });
    await points.read();
    const { entities, taken } = surveyEntities(drafts, setup, points.index);
    return { numbers: entities.map((entity) => (entity instanceof Insert ? surveyPointOf(entity).number : entity.objectName())), taken };
  }

  it('gives each point the next number no point has', async () => {
    expect(await drawn(point(null), point(null))).toEqual({ numbers: ['11', '12'], taken: false });
  });

  it('counts on from a number given by hand, past the ones there are', async () => {
    expect(await drawn(point('9'), point(null))).toEqual({ numbers: ['9', '11'], taken: false });
  });

  it('draws a number that is taken, and says so', async () => {
    expect(await drawn(point('7'))).toEqual({ numbers: ['7'], taken: true });
  });

  it('leaves other drafts what they are', async () => {
    expect(await drawn({ kind: 'point', at: [0, 0] })).toEqual({ numbers: [new Point().objectName()], taken: false });
  });
});
