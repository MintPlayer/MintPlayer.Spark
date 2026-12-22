import { basisOfScale, contentOf, waiting } from './test-content';
import { type Bend, bentBounds, lookAt, mat4Identity, mat4Multiply, mat4Scale, mat4Translate, type SceneAsk, type Vec3 } from '@mintplayer/mercator-view3d';
import { DrawingSource, type SpaceCell, type SpaceStore } from './drawing-source';
import type { SpaceContent } from './content';

const X = 152_000;
const Y = 171_000;

/** Ten cells of 100 by 100 in a row to the east. */
const CELLS: SpaceCell[] = Array.from({ length: 10 }, (_, id) => ({ id, box: [X + id * 100, Y, X + id * 100 + 100, Y + 100] }));
const cellContent = (id: number, height = 40 + id): SpaceContent => contentOf([X + id * 100 + 50, Y + 50, 0], height);

class Store implements SpaceStore {
  readonly cells = CELLS;
  readonly asked: number[][] = [];
  fails = false;
  content = cellContent;

  read(ids: readonly number[]): Promise<readonly SpaceContent[]> {
    this.asked.push([...ids]);
    return this.fails ? Promise.reject(new Error('no net')) : Promise.resolve(ids.map((id) => this.content(id)));
  }
}

const look = (eye: Vec3, aim: Vec3, extra: Partial<SceneAsk> = {}): SceneAsk => ({
  look: lookAt(eye, aim, [0, 0, 1], { kind: 'perspective', tanHalf: 0.5 }),
  width: 800,
  height: 600,
  cut: [],
  points: 1e6,
  spacing: 2,
  ...extra,
});
/** From the south, over the western end of the row. */
const WEST = look([X + 50, Y - 150, 60], [X + 50, Y + 50, 40]);
const ALL = look([X + 500, Y - 2000, 800], [X + 500, Y + 50, 40]);

describe('a drawing in a 3D scene', () => {
  it('reads what is in the picture first, the nearest cells first, and then the rest', async () => {
    const store = new Store();
    const source = new DrawingSource(store);
    let arrived = 0;
    source.arrived(() => arrived++);
    const first = source.ask(WEST);
    expect(first).toMatchObject({ parts: [], complete: false, trimmed: false });
    await waiting();
    expect(store.asked[0][0]).toBe(0);
    expect(store.asked[0]).toEqual([0, 1, 2, 3]);
    expect(arrived).toBe(1);
    // Asking twice while a batch is on its way doesn't read it twice.
    source.ask(WEST);
    source.ask(WEST);
    await waiting();
    expect(store.asked).toEqual([[0, 1, 2, 3], [4, 5, 6, 7]]);
    await source.load(ALL);
    expect(store.asked.flat().sort((a, b) => a - b)).toEqual(CELLS.map((c) => c.id));
    expect(source.ask(ALL)).toMatchObject({ complete: true, trimmed: false });
    expect(source.ask(ALL).parts.length).toBe(10);
  });

  it('gives only what the look sees, and what a cut leaves', async () => {
    const source = new DrawingSource(new Store());
    await source.load(ALL);
    const near = source.ask(WEST).parts.length;
    expect(near).toBeGreaterThan(0);
    expect(near).toBeLessThan(10);
    // Everything east of the third cell goes.
    expect(source.ask({ ...ALL, cut: [{ at: [X + 299, Y, 0], normal: [1, 0, 0] }] }).parts.length).toBe(3);
  });

  it('counts from the middle of the picture where there is no perspective', async () => {
    const store = new Store();
    const source = new DrawingSource(store);
    const eye: Vec3 = [X + 750, Y + 50, 90_000];
    source.ask({ ...WEST, look: lookAt(eye, [X + 750, Y + 50, 0], [0, 1, 0], { kind: 'parallel', halfHeight: 40 }) });
    await waiting();
    expect(store.asked[0][0]).toBe(7);
  });

  it('has a colour for each corner, and draws what is on a hidden layer only when it is shown', async () => {
    const source = new DrawingSource(new Store());
    await source.load(ALL);
    const [part] = source.ask(ALL).parts;
    expect(part.byHeight).toBe(true);
    expect([...part.lineColors!.slice(0, 3)]).toEqual([10, 20, 30]);
    source.hides = (layer) => layer === 1;
    expect(source.ask(ALL).parts).toEqual([]);
    source.hides = (_layer, top) => top === 1;
    expect(source.ask(ALL).parts.length).toBe(10);
  });

  it('stands where it is put, with its unit and its heights stretched', async () => {
    const source = new DrawingSource(new Store());
    await source.load(ALL);
    expect(source.heights3d()).toEqual({ low: 40, high: 49 });
    const place = mat4Multiply(mat4Scale(1000, 1000, 5000), mat4Translate(-X, -Y, 0));
    let told = 0;
    source.arrived(() => told++);
    source.put(place);
    expect(told).toBe(1);
    expect(source.heights3d()).toEqual({ low: 200_000, high: 245_000 });
    const { min, max } = source.bounds()!;
    expect(min).toEqual([0, 0, 200_000]);
    expect(max).toEqual([1_000_000, 100_000, 245_000]);
    expect(basisOfScale(source.ask(look([5e5, -2e6, 8e5], [5e5, 5e4, 2e5])).parts[0].place)).toEqual([1000, 1000, 5000]);
  });

  it('in another system, stands converted: every corner where it is drawn, and its boxes (docs/mercator_field_scans_PRD.md D41)', async () => {
    // A made-up conversion, as Lambert 72's into Lambert 2008's is: 500 km away and turned by 25".
    const turn = 1.2e-4;
    const point = (x: number, y: number): readonly [number, number] => [500_000 + x * Math.cos(turn) - y * Math.sin(turn), 500_000 + x * Math.sin(turn) + y * Math.cos(turn)];
    const bend: Bend = {
      point,
      points: ([x, y], positions) => {
        const origin = point(x, y);
        const converted = positions.map((value, i) => (i % 3 === 2 ? value : point(x + positions[i - (i % 3)], y + positions[i - (i % 3) + 1])[i % 3] - origin[i % 3]));
        return { origin, positions: converted };
      },
      near: () => mat4Identity(),
    };
    const source = new DrawingSource(new Store());
    await source.load(ALL);
    const before = source.bounds()!;
    source.put(mat4Identity(), bend);
    expect(source.bounds()).toEqual(bentBounds(before, bend));
    const parts = source.ask(look([X + 500_500, Y + 498_000, 800], [X + 500_500, Y + 500_050, 40])).parts;
    expect(parts.length).toBe(CELLS.length);
    for (const { place, lines } of parts) {
      // Each cell's line from its origin one unit east, now from where its origin went.
      const [x, y] = [place[12], place[13]];
      const own = CELLS.map(({ id }) => cellContent(id).origin).find((origin) => Math.hypot(point(origin[0], origin[1])[0] - x, point(origin[0], origin[1])[1] - y) < 1e-6)!;
      const east = point(own[0] + 1, own[1]);
      expect(lines![3] + x).toBeCloseTo(east[0], 3);
      expect(lines![4] + y).toBeCloseTo(east[1], 3);
      expect([lines![0], lines![1], lines![5]]).toEqual([0, 0, 40 + (own[0] - X - 50) / 100]);
    }
    // Without the conversion it stands as before, read once.
    source.put(mat4Identity());
    expect(source.bounds()).toEqual(before);
  });

  it('keeps a stray height out of its frame', async () => {
    const store = new Store();
    store.content = (id) => ({ ...cellContent(id), heights: Float32Array.from([...Array.from({ length: 100 }, () => 40 + id), ...(id === 0 ? [9000] : [])]) });
    const source = new DrawingSource(store);
    await source.load(ALL);
    expect(source.bounds()!.max[2]).toBe(49);
  });

  it('reads a cell again after an edit, and shows what is in no cell', async () => {
    const store = new Store();
    const source = new DrawingSource(store);
    await source.load(ALL);
    store.asked.length = 0;
    store.content = (id) => cellContent(id, 60);
    source.changed([3]);
    // Until it is there, the cell is shown as it was.
    const meanwhile = source.ask(ALL);
    expect(meanwhile.complete).toBe(false);
    expect(meanwhile.parts.length).toBe(10);
    await waiting();
    expect(store.asked).toEqual([[3]]);
    const after = source.ask(ALL);
    expect(after.complete).toBe(true);
    expect(after.parts.map((p) => p.bounds.max[2]).sort((a, b) => a - b)).toEqual([40, 41, 42, 44, 45, 46, 47, 48, 49, 60]);
    source.putExtra('edits', contentOf([X + 5000, Y, 0], 77));
    expect(source.ask({ ...ALL, look: lookAt([X + 5000, Y - 300, 80], [X + 5000, Y, 77], [0, 0, 1], { kind: 'perspective', tanHalf: 0.5 }) }).parts.length).toBe(1);
    expect(source.bounds()!.max[0]).toBe(X + 5001);
    source.putExtra('edits', null);
    expect(source.bounds()!.max[0]).toBe(X + 1000);
  });

  it('reads a cell again that changed while it was being read', async () => {
    const store = new Store();
    const source = new DrawingSource(store);
    source.ask(WEST);
    source.changed([1]);
    await waiting();
    await source.load(ALL);
    expect(store.asked.flat().filter((id) => id === 1).length).toBe(2);
  });

  it('gives up what is out of the picture when its memory is full, and says that something is missing', async () => {
    const store = new Store();
    // Two corners a cell: room for five.
    const source = new DrawingSource(store, 10);
    await source.load(WEST);
    expect(source.ask(ALL).trimmed).toBe(true);
    const east = look([X + 950, Y - 150, 60], [X + 950, Y + 50, 40]);
    await source.load(east);
    const last = source.ask(east);
    expect(last.complete).toBe(true);
    expect(last.parts.some((p) => p.bounds.min[0] >= X + 900)).toBe(true);
  });

  it('reads an edited cell again when its memory is full, and after a failure too', async () => {
    const store = new Store();
    const source = new DrawingSource(store, 20);
    await source.load(ALL);
    store.asked.length = 0;
    source.changed([5]);
    store.fails = true;
    await expect(source.load(ALL)).rejects.toThrow('no net');
    store.fails = false;
    await source.load(ALL);
    expect(store.asked).toEqual([[5], [5]]);
    expect(source.ask(ALL).parts.length).toBe(10);
  });

  it('reads everything for a question about the whole drawing, and says how far it is', async () => {
    const source = new DrawingSource(new Store());
    source.ask(WEST);
    await waiting();
    expect(source.progress).toEqual({ read: 4, all: 10, full: false });
    await source.whole();
    expect(source.progress).toEqual({ read: 10, all: 10, full: false });
    const small = new DrawingSource(new Store(), 10);
    await small.whole();
    expect(small.progress.full).toBe(true);
  });

  it('draws what has letters again when their fonts come', async () => {
    const store = new Store();
    const letters = { positions: new Float32Array(9), colors: new Uint8Array(9), indices: Uint32Array.of(0, 1, 2) };
    store.content = (id) => (id === 6 ? { ...cellContent(id), layers: [{ layer: 1, top: 1, flats: letters }] } : cellContent(id));
    const source = new DrawingSource(store);
    await source.whole();
    store.asked.length = 0;
    source.lettersChanged();
    await source.whole();
    expect(store.asked).toEqual([[6]]);
  });

  it('leaves a gap when a cell cannot be read, tells who needs the whole picture, and does not ask again by itself', async () => {
    const store = new Store();
    store.fails = true;
    const source = new DrawingSource(store);
    const failures: unknown[] = [];
    source.failed = (error) => failures.push(error);
    let arrived = 0;
    source.arrived(() => {
      arrived++;
      source.ask(ALL);
    });
    source.ask(ALL);
    await waiting();
    expect(store.asked.length).toBe(1);
    expect(arrived).toBe(0);
    expect(failures.length).toBe(1);
    await expect(source.load(ALL)).rejects.toThrow('no net');
    const stop = new AbortController();
    stop.abort();
    await expect(source.load(ALL, stop.signal)).rejects.toThrow();
  });
});
