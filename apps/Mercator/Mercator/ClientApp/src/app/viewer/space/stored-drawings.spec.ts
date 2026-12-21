import { describe, expect, it } from 'vitest';
import { FakeDrawings } from './space-test-kit';
import { StoredDrawings } from './stored-drawings';

// Stored drawings that are only looked at in 3D (docs/mercator_3d_views_PRD.md D27): who wants which, and what stays open.

const wanted = (...keys: string[]) => keys.map((key) => ({ key: key[0], version: key.slice(1) }));
const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));

describe('StoredDrawings', () => {
  it('opens what is wanted, tells its unit and its system, and closes what nobody wants any more', async () => {
    const workers = new FakeDrawings();
    workers.drawings.set('b', { crs: 'EPSG:3812', insUnits: 4 });
    const stored = new StoredDrawings(workers.start);
    stored.want('window', wanted('a', 'b'));
    stored.want('window', wanted('a', 'b'));
    await settled();
    expect(workers.opened).toEqual(['a', 'b']);
    expect([...stored.open()].map(([key, { crs, unit }]) => [key, crs, unit])).toEqual([['a', 'EPSG:31370', 1000], ['b', 'EPSG:3812', 1]]);
    // A picture needs one of them too.
    expect(await stored.whole('pictures', wanted('a'))).toEqual([stored.open().get('a')]);
    stored.want('window', []);
    expect([[...stored.open().keys()], workers.stopped]).toEqual([['a'], ['b']]);
    stored.stop();
    expect([stored.open().size, workers.stopped]).toEqual([0, ['b', 'a']]);
  });

  it('opens one again after it was saved, with the one before it there until then', async () => {
    const workers = new FakeDrawings();
    const stored = new StoredDrawings(workers.start);
    const [before] = await stored.whole('window', wanted('a1'));
    stored.want('window', wanted('a2'));
    // Saved again while it is being opened: that one is opened after it.
    stored.want('window', wanted('a3'));
    expect(stored.open().get('a')).toBe(before);
    await settled();
    expect(workers.opened).toEqual(['a', 'a', 'a']);
    expect(stored.open().get('a')).not.toBe(before);
    expect(workers.stopped).toEqual(['a', 'a']);
    await expect(before.space.read([0])).rejects.toThrow(/closed/);
  });

  it('says why one could not be opened, and tries again when it is told to, or when it is saved', async () => {
    const workers = new FakeDrawings();
    workers.drawings.set('a', { error: 'gone' });
    const stored = new StoredDrawings(workers.start);
    await expect(stored.whole('pictures', wanted('a1', 'b'))).rejects.toThrow('gone');
    expect([[...stored.failed()], [...stored.open().keys()]]).toEqual([[['a', 'gone']], ['b']]);
    stored.want('pictures', wanted('a1', 'b'));
    expect(workers.opened).toEqual(['a', 'b']);
    workers.drawings.delete('a');
    stored.retry();
    await settled();
    expect([stored.failed().size, stored.open().size]).toEqual([0, 2]);
  });

  it('lets who waits for a drawing know that it was closed', async () => {
    const stored = new StoredDrawings(new FakeDrawings().start);
    const waiting = stored.whole('pictures', wanted('a'));
    stored.want('pictures', []);
    await expect(waiting).rejects.toThrow(/closed/);
  });
});
