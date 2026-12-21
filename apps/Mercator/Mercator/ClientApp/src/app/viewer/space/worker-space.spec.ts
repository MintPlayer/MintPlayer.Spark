import type { SpaceContent } from '@mintplayer/mercator-drawing3d';
import type { OpenedLayout, ViewRequest } from '../view.protocol';
import { WorkerSpace } from './worker-space';

const content = (height: number | null): SpaceContent => ({
  origin: [0, 0, 0],
  bounds: height === null ? null : { min: [0, 0, height], max: [1, 1, height] },
  layers: [],
  heights: new Float32Array(),
  solids: 0,
  trimmed: false,
});

const layout = {
  owner: '1F',
  firstCell: 7,
  cells: [{ box: [0, 0, 10, 10] }, { box: null }, { box: [0, 0, Infinity, 10] }, { box: [10, 0, 20, 10] }],
} as unknown as OpenedLayout;

const opened = (): { space: WorkerSpace; sent: Extract<ViewRequest, { type: 'space' | 'spaceEdits' }>[] } => {
  const sent: Extract<ViewRequest, { type: 'space' | 'spaceEdits' }>[] = [];
  return { space: new WorkerSpace(layout, (request) => sent.push(request)), sent };
};

describe('WorkerSpace', () => {
  it('numbers the cells as the worker does, without those that have no place', () => {
    expect(opened().space.cells).toEqual([
      { id: 7, box: [0, 0, 10, 10] },
      { id: 10, box: [10, 0, 20, 10] },
    ]);
  });

  it('gives each answer to the one who asked, whatever the order', async () => {
    const { space, sent } = opened();
    const [cells, edits] = [space.read([7, 10]), space.edits()];
    expect(sent).toMatchObject([{ type: 'space', cells: [7, 10] }, { type: 'spaceEdits', owner: '1F' }]);
    space.answered({ type: 'space', seq: sent[1].seq, contents: [content(5)], error: null });
    space.answered({ type: 'space', seq: sent[0].seq, contents: [content(1), content(2)], error: null });
    expect((await cells).map((c) => c.bounds?.max[2])).toEqual([1, 2]);
    expect((await edits)?.bounds?.max[2]).toBe(5);
  });

  it('has nothing for an edit layer that draws nothing', async () => {
    const { space, sent } = opened();
    const edits = space.edits();
    space.answered({ type: 'space', seq: sent[0].seq, contents: [content(null)], error: null });
    expect(await edits).toBeNull();
  });

  it('tells who waits what went wrong, and that the drawing was closed', async () => {
    const { space, sent } = opened();
    const [failed, left] = [space.read([7]), space.read([10])];
    space.answered({ type: 'space', seq: sent[0].seq, contents: [], error: 'HTTP 500' });
    await expect(failed).rejects.toThrow('HTTP 500');
    space.close();
    await expect(left).rejects.toThrow('closed');
    await expect(space.read([7])).rejects.toThrow('closed');
    expect(sent.length).toBe(2);
  });

  it('leaves the answer to another drawing alone', () => {
    const { space } = opened();
    expect(() => space.answered({ type: 'space', seq: -1, contents: [], error: null })).not.toThrow();
  });
});
