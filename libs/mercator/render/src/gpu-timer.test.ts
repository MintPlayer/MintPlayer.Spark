import { GpuTimer, type TimerContext } from './gpu-timer';

/** A context whose queries answer when `answer` says so, with the nanoseconds given. */
function fakeContext(options: { extension?: boolean } = {}) {
  let next = 0;
  const answered = new Map<number, number>();
  const deleted: number[] = [];
  const state = { disjoint: false, begun: 0 };
  const gl: TimerContext = {
    QUERY_RESULT: 1,
    QUERY_RESULT_AVAILABLE: 2,
    getExtension: () => (options.extension === false ? null : { TIME_ELAPSED_EXT: 10, GPU_DISJOINT_EXT: 11 }),
    createQuery: () => ({ id: next++ }) as unknown as WebGLQuery,
    deleteQuery: (query) => deleted.push((query as unknown as { id: number }).id),
    beginQuery: () => void state.begun++,
    endQuery: () => undefined,
    getQueryParameter: (query, name) => {
      const id = (query as unknown as { id: number }).id;
      return name === 2 ? answered.has(id) : answered.get(id);
    },
    getParameter: () => state.disjoint,
  };
  return { gl, answered, deleted, state };
}

describe('GpuTimer (§5.19)', () => {
  it('collects each frame\'s GPU time in milliseconds once answered, in order', () => {
    const { gl, answered, deleted } = fakeContext();
    const timer = new GpuTimer(gl);
    for (let frame = 0; frame < 3; frame++) {
      timer.begin();
      timer.end();
    }
    answered.set(1, 2_000_000);
    timer.poll();
    // The first frame is not answered yet, so the second waits behind it.
    expect(timer.results).toEqual([]);
    answered.set(0, 4_500_000);
    timer.poll();
    expect(timer.results).toEqual([4.5, 2]);
    expect(deleted).toEqual([0, 1]);
    expect(timer.waiting).toBe(1);
  });

  it('drops what a disjoint operation answered', () => {
    const { gl, answered, state } = fakeContext();
    const timer = new GpuTimer(gl);
    timer.begin();
    timer.end();
    answered.set(0, 1_000_000);
    state.disjoint = true;
    timer.poll();
    expect(timer.results).toEqual([]);
    expect(timer.waiting).toBe(0);
  });

  it('does nothing where the browser times nothing, and never nests a query', () => {
    const none = new GpuTimer(fakeContext({ extension: false }).gl);
    none.begin();
    none.end();
    none.poll();
    expect(none.available).toBe(false);
    expect(none.results).toEqual([]);
    const { gl, state } = fakeContext();
    const timer = new GpuTimer(gl);
    timer.begin();
    timer.begin();
    expect(state.begun).toBe(1);
  });
});
