import type { SpaceContent } from '@mintplayer/mercator-drawing3d';
import type { LayerState } from '@mintplayer/mercator-render';
import type { OpenedLayout, ViewRequest } from '../view.protocol';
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
