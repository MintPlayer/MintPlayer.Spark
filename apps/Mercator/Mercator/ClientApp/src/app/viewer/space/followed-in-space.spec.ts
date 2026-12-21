import { mat4Translate } from '@mintplayer/mercator-view3d';
import { describe, expect, it, vi } from 'vitest';
import { inMillimetres } from './drawing-in-space';
import { FollowedInSpace } from './followed-in-space';
import { FakeDrawings, layer } from './space-test-kit';
import { StoredDrawings } from './stored-drawings';

describe('FollowedInSpace', () => {
  it('keeps what was read in the picture until the drawing that was saved since is read', async () => {
    const workers = new FakeDrawings();
    const stored = new StoredDrawings(workers.start);
    const open = async (version: string) => (await stored.whole('window', [{ key: 'a', version }]))[0];
    const changed = vi.fn();
    const failed = vi.fn();
    const first = await open('1');
    const followed = new FollowedInSpace(first, changed, failed);
    const place = inMillimetres(1000, 1);
    followed.put(first, place);
    await followed.source.whole();
    const before = followed.source;
    expect(before.heights3d()).toEqual({ low: 40_000, high: 42_000 });

    workers.drawings.set('a', { heights: [50, 51, 52], layers: [layer('0', 'hidden')] });
    followed.put(await open('2'), place);
    expect(followed.source).toBe(before);
    // Its layers are as they are in the plan now, also on what was read before.
    expect(before.hides(0, 0)).toBe(true);
    changed.mockClear();
    await vi.waitFor(() => expect(followed.source).not.toBe(before));
    expect(changed).toHaveBeenCalled();
    expect(followed.source.heights3d()).toEqual({ low: 50_000, high: 52_000 });
    expect(failed).not.toHaveBeenCalled();

    // The one before it is nobody's any more.
    changed.mockClear();
    before.put(mat4Translate(1, 2, 3));
    expect(changed).not.toHaveBeenCalled();
    followed.put(first, mat4Translate(5, 0, 0));
    followed.stop();
  });
});
