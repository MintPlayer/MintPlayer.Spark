import { Renderer, type RenderCanvas, type TiledPass } from './renderer';

/** A WebGL2 context that draws nothing, and the viewport each draw call was made with. */
function recordingContext(width: number, height: number) {
  const drawn: number[][] = [];
  let viewport: number[] = [];
  const calls: Record<string, (...args: number[]) => unknown> = {
    viewport: (...args) => void (viewport = args),
    drawArrays: () => void drawn.push(viewport),
    drawArraysInstanced: () => void drawn.push(viewport),
  };
  const gl = new Proxy({} as WebGL2RenderingContext, {
    get: (_, name: string) => {
      if (name === 'drawingBufferWidth') return width;
      if (name === 'drawingBufferHeight') return height;
      // A constant is any number, and what a call makes or asks is there.
      return calls[name] ?? (/^[A-Z]/.test(name) ? 1 : () => ({}));
    },
  });
  return { drawn, canvas: { width, height, getContext: () => gl } as unknown as RenderCanvas };
}

const SQUARE = [0, 0, 10, 10] as const;
const FRAME = { rasters: [], vectors: { squares: [SQUARE], sets: ['cell'] } };

describe('a view in part of the canvas (docs/mercator_PRD.md §5.56, D85)', () => {
  const atlas = { width: 1, height: 1, data: new Uint8Array(4) } as never;

  it('is drawn in its own size, whether the frame is one view or drawn in passes', () => {
    const { drawn, canvas } = recordingContext(800, 600);
    const renderer = new Renderer(canvas, atlas);
    renderer.setView({ x: 5, y: 5, pixel: 0.1 });
    renderer.setSize([300, 500]);

    renderer.renderTiles(FRAME);
    expect(drawn).toEqual([[0, 0, 300, 500]]);

    drawn.length = 0;
    const pass: TiledPass = { view: { x: 5, y: 5, pixel: 0.1 }, scissor: [0, 0, 300, 500] };
    renderer.clearFrame();
    renderer.renderTiles(FRAME, pass);
    expect(drawn).toEqual([[0, 0, 300, 500]]);

    drawn.length = 0;
    renderer.setSize(null);
    renderer.renderTiles(FRAME);
    expect(drawn).toEqual([[0, 0, 800, 600]]);
  });
});
