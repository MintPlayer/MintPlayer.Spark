import { describe, expect, it } from 'vitest';
import { DrawingInSpace, heightsOf, hiddenInPlan, inMillimetres } from './drawing-in-space';
import { FakeWorker, layer, lineAt } from './space-test-kit';

const LAYERS = [layer('0'), layer('Walls'), layer('Trees', 'hidden')];
const LOOK = { place: inMillimetres(1000, 1), layers: LAYERS, hidden: new Set<string>() };

describe('DrawingInSpace', () => {
  it('stands in millimetres, with its heights as large as asked', async () => {
    const drawing = new DrawingInSpace(new FakeWorker().space);
    drawing.look({ ...LOOK, place: inMillimetres(1000, 5) });
    await drawing.whole();
    expect(drawing.source.heights3d()).toEqual({ low: 200_000, high: 210_000 });
    expect(drawing.source.bounds()).toEqual({ min: [0, 0, 200_000], max: [210_000, 10_000, 210_000] });

    // With another drawing beside it, which is flat, and one that is lower.
    const [flat, low] = await Promise.all(
      [[null, null, null], [7, 7, 7]].map(async (heights) => {
        const worker = new FakeWorker();
        worker.heights = heights;
        const other = new DrawingInSpace(worker.space);
        await other.whole();
        return other.source;
      }),
    );
    expect(heightsOf([drawing.source, flat, low])).toEqual({ low: 7, high: 210_000 });
    expect(heightsOf([flat])).toBeNull();
  });

  it('leaves out what is on a hidden layer, and what a block on a hidden layer brings', () => {
    const { source, look } = ((drawing: DrawingInSpace) => ({ source: drawing.source, look: drawing.look.bind(drawing) }))(new DrawingInSpace(new FakeWorker().space));
    look({ ...LOOK, hidden: hiddenInPlan(LAYERS) });
    expect([source.hides(0, 0), source.hides(2, 2), source.hides(0, 2)]).toEqual([false, true, true]);
    look(LOOK);
    expect(source.hides(2, 2)).toBe(false);
  });

  it('follows the edits: the cells they changed, and what is in none', async () => {
    const worker = new FakeWorker();
    const drawing = new DrawingInSpace(worker.space);
    drawing.look({ ...LOOK, place: inMillimetres(1, 1) });
    await drawing.whole();
    worker.asked.length = 0;
    worker.heights[1] = 90;
    worker.edits = lineAt(5000, 60);
    worker.space.changed([1]);
    await drawing.whole();
    expect(worker.asked).toMatchObject([{ type: 'spaceEdits' }, { type: 'space', cells: [1] }]);
    expect(drawing.source.bounds()!.max).toEqual([5010, 10, 90]);
    // A block's definition is in any cell.
    worker.space.changed('all');
    await drawing.whole();
    expect(worker.asked.at(-1)).toMatchObject({ cells: [0, 1, 2] });
  });

  it('tells whoever needs all of it that it could not be read, and a window too', async () => {
    const worker = new FakeWorker();
    worker.fails = true;
    const drawing = new DrawingInSpace(worker.space);
    const failures: unknown[] = [];
    drawing.source.failed = (error) => failures.push(error);
    await expect(drawing.whole()).rejects.toThrow('no net');
    expect(failures.length).toBe(1);
  });

  it('hears nothing any more once it is stopped', async () => {
    const worker = new FakeWorker();
    const drawing = new DrawingInSpace(worker.space);
    await drawing.whole();
    drawing.stop();
    worker.asked.length = 0;
    worker.space.changed('all');
    expect(worker.asked).toEqual([]);
  });
});
