import type { SpaceContent } from '@mintplayer/mercator-drawing3d';
import type { LayerState } from '@mintplayer/mercator-render';
import type { OpenedLayout, ViewRequest, ViewResponse } from '../view.protocol';
import type { DrawingStarter } from './stored-drawings';
import { WorkerSpace } from './worker-space';

// A drawing of three cells for the tests: a worker that answers at once, unless it is told to fail.

export const layer = (name: string, mode: LayerState['mode'] = 'edit'): LayerState => ({ name, rgb: [255, 255, 255], mode });

/** One line of 10 units on layer 0, at a height. */
export const lineAt = (x: number, height: number | null): SpaceContent => ({
  origin: [x, 0, 0],
  bounds: { min: [x, 0, height ?? 0], max: [x + 10, 0, height ?? 0] },
  layers: [{ layer: 0, top: 0, lines: { positions: Float32Array.of(0, 0, height ?? 0, 10, 0, height ?? 0), colors: new Uint8Array(6) } }],
  heights: height === null ? new Float32Array() : Float32Array.of(height, height),
  solids: 0,
  trimmed: false,
});

const NOTHING: SpaceContent = { origin: [0, 0, 0], bounds: null, layers: [], heights: new Float32Array(), solids: 0, trimmed: false };

/** A stored drawing for the tests: three cells in a row, the middle one at `at`. */
export interface FakeDrawing {
  readonly crs?: string;
  readonly at?: readonly [number, number];
  /** 6: metres, 4: millimetres. */
  readonly insUnits?: number;
  readonly heights?: readonly (number | null)[];
  readonly layers?: readonly LayerState[];
  /** It can't be opened. */
  readonly error?: string;
}

/** What stands in for the workers of stored drawings, which answer at once. */
export class FakeDrawings {
  readonly opened: string[] = [];
  readonly stopped: string[] = [];
  readonly drawings = new Map<string, FakeDrawing>();

  readonly start: DrawingStarter = (heard) => {
    let key = '';
    const answer = (...messages: unknown[]): void => queueMicrotask(() => messages.forEach((message) => heard(message as ViewResponse)));
    return {
      post: (request) => {
        if (request.type === 'open') {
          key = request.key;
          this.opened.push(key);
          const { crs = 'EPSG:31370', at: [x, y] = [0, 0], insUnits = 6, layers = [layer('0')], error } = this.drawings.get(key) ?? {};
          if (error !== undefined) return answer({ type: 'failed', message: error, fatal: true, throttled: false });
          const cells = [-100, 0, 100].map((far) => ({ box: [x + far - 5, y - 5, x + far + 5, y + 5] }));
          return answer({ type: 'opened', crs, layers, layouts: [{ owner: '1F', firstCell: 0, cells }] }, { type: 'drawingUnit', insUnits });
        }
        const { at = [0, 0], heights = [40, 41, 42] } = this.drawings.get(key) ?? {};
        if (request.type === 'space') answer({ type: 'space', seq: request.seq, contents: request.cells.map((cell) => lineAt(at[0] + (cell - 1) * 100 - 5, heights[cell])), error: null });
        if (request.type === 'spaceEdits') answer({ type: 'space', seq: request.seq, contents: [NOTHING], error: null });
      },
      stop: () => this.stopped.push(key),
    };
  };
}

export class FakeWorker {
  readonly asked: ViewRequest[] = [];
  heights: (number | null)[] = [40, 41, 42];
  edits: SpaceContent = NOTHING;
  fails = false;
  readonly space = new WorkerSpace(
    { owner: '1F', firstCell: 0, cells: [0, 1, 2].map((i) => ({ box: [i * 100, 0, i * 100 + 10, 10] })) } as unknown as OpenedLayout,
    (request) => {
      this.asked.push(request);
      const contents = request.type === 'spaceEdits' ? [this.edits] : request.cells.map((cell) => lineAt(cell * 100, this.heights[cell]));
      queueMicrotask(() => this.space.answered({ type: 'space', seq: request.seq, contents: this.fails ? [] : contents, error: this.fails ? 'no net' : null }));
    },
  );
}
