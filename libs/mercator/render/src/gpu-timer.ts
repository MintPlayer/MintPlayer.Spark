/** What `GpuTimer` needs of `EXT_disjoint_timer_query_webgl2`: its two constants. */
interface TimerQueryExtension {
  readonly TIME_ELAPSED_EXT: number;
  readonly GPU_DISJOINT_EXT: number;
}

/** What `GpuTimer` needs of a WebGL2 context, named so a test can stand in for one. */
export interface TimerContext {
  readonly QUERY_RESULT: number;
  readonly QUERY_RESULT_AVAILABLE: number;
  getExtension(name: 'EXT_disjoint_timer_query_webgl2'): unknown;
  createQuery(): WebGLQuery | null;
  deleteQuery(query: WebGLQuery | null): void;
  beginQuery(target: number, query: WebGLQuery): void;
  endQuery(target: number): void;
  getQueryParameter(query: WebGLQuery, name: number): unknown;
  getParameter(name: number): unknown;
}

/**
 * The GPU's time per frame (D16's frame gate, PRD §5.19), from `EXT_disjoint_timer_query_webgl2`: the frame's own
 * interval also holds the browser's compositing and pacing, and its CPU time leaves the GPU out. Each `begin`/`end`
 * pair is one query; `poll` collects those the GPU has answered, a few frames later, and drops any a disjoint
 * operation (a clock change, a context loss) made meaningless.
 */
export class GpuTimer {
  private readonly ext: TimerQueryExtension | null;
  private readonly pending: WebGLQuery[] = [];
  private open: WebGLQuery | null = null;
  /** Each answered frame's GPU time, in milliseconds, in the order the frames were drawn. */
  readonly results: number[] = [];

  constructor(private readonly gl: TimerContext) {
    this.ext = (gl.getExtension('EXT_disjoint_timer_query_webgl2') as TimerQueryExtension | null) ?? null;
  }

  /** Whether this browser times the GPU at all. */
  get available(): boolean {
    return this.ext !== null;
  }

  /** The queries still waiting for the GPU. */
  get waiting(): number {
    return this.pending.length;
  }

  begin(): void {
    if (this.ext === null || this.open !== null) return;
    const query = this.gl.createQuery();
    if (query === null) return;
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, query);
    this.open = query;
  }

  end(): void {
    if (this.ext === null || this.open === null) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.pending.push(this.open);
    this.open = null;
  }

  /** Moves the answered queries' times into `results`, oldest first; one not yet answered holds back those after it. */
  poll(): void {
    if (this.ext === null) return;
    const disjoint = this.gl.getParameter(this.ext.GPU_DISJOINT_EXT) === true;
    while (this.pending.length > 0 && this.gl.getQueryParameter(this.pending[0], this.gl.QUERY_RESULT_AVAILABLE) === true) {
      const query = this.pending.shift()!;
      if (!disjoint) this.results.push((this.gl.getQueryParameter(query, this.gl.QUERY_RESULT) as number) / 1e6);
      this.gl.deleteQuery(query);
    }
  }
}
