import type { FoundShape, LineFinder } from '@mintplayer/mercator-fit';
import { describe, expect, it, vi } from 'vitest';
import { findLinesBeside } from './find-lines';

// Lines are found in a worker, or by the page when that doesn't start (docs/mercator_3d_views_PRD.md D48).

/** A line of 4 m with a point each centimetre, 1 mm of noise. */
const line = { x: Float64Array.from({ length: 400 }, (_, i) => i / 100), y: Float64Array.from({ length: 400 }, (_, i) => 0.001 * Math.sin(7 * i)) };

describe('findLinesBeside', () => {
  it('takes what the worker finds, and passes the stopping on', async () => {
    const found: readonly FoundShape[] = [];
    const [stop, drop] = [vi.fn(), vi.fn()];
    const run = findLinesBeside(() => ({ result: Promise.resolve(found), stop, drop }))(line, () => undefined);
    run.stop();
    run.drop();
    expect(await run.result).toBe(found);
    expect([stop, drop].map((one) => one.mock.calls.length)).toEqual([1, 1]);
  });

  it('finds them itself when the worker does not start', async () => {
    const broken: LineFinder = () => ({ result: Promise.reject(new Error('gone')), stop: () => undefined, drop: () => undefined });
    const found = await findLinesBeside(broken)(line, () => undefined).result;
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: 'line' });
    expect(found[0].length).toBeCloseTo(3.99, 1);
  });
});
