import { describe, expect, it, vi } from 'vitest';
import { viewIndexOf, type TiledView } from '@mintplayer/mercator-render';
import { SketchView, stageSize, stageStyle, type SketchElements } from './sketch-view';

/** A pane's content of a size on screen, its canvas counting what is copied into it and cleared from it. */
function elements(width: number, height: number): SketchElements & { readonly context: { drawImage: ReturnType<typeof vi.fn>; clearRect: ReturnType<typeof vi.fn> } } {
  const host = document.createElement('div');
  const canvas = document.createElement('canvas');
  Object.defineProperty(canvas, 'clientWidth', { value: width });
  Object.defineProperty(canvas, 'clientHeight', { value: height });
  const context = { drawImage: vi.fn(), clearRect: vi.fn() };
  canvas.getContext = (() => context) as unknown as HTMLCanvasElement['getContext'];
  return { host, canvas, context };
}

describe('SketchView (PRD §5.56)', () => {
  it('is told of its pane’s content, and lets go of it unless the pane was made again', () => {
    const gone = vi.fn();
    const shown = vi.fn(() => gone);
    const sketch = new SketchView('sheet', shown);
    const first = elements(100, 50);
    const leave = sketch.attach(first);
    expect(shown).toHaveBeenCalledWith(sketch, first);
    expect(sketch.elements).toBe(first);

    const second = elements(100, 50);
    sketch.attach(second);
    leave();
    expect(gone).toHaveBeenCalledOnce();
    expect(sketch.elements).toBe(second);
  });

  it('follows its pane’s size until the user chooses a view', () => {
    const sketch = new SketchView('model', () => () => undefined);
    sketch.place({ x: 1, y: 2, pixel: 3 });
    expect(sketch.fitting).toBe(true);
    const view = sketch.getView();
    view.x = 99;
    expect(sketch.getView()).toEqual({ x: 1, y: 2, pixel: 3 });
    sketch.setView({ x: 4, y: 5, pixel: 6 });
    expect(sketch.fitting).toBe(false);
  });

  it('stays seen from below through every view put in it, until it is turned back (docs/mercator_pcb_quality_PRD.md Q-D24)', () => {
    const sketch = new SketchView('board', () => () => undefined);
    sketch.place({ x: 1, y: 2, pixel: 3 });
    sketch.below.set(true);
    expect(sketch.getView()).toEqual({ x: 1, y: 2, pixel: 3, mirror: true });
    sketch.place({ x: 4, y: 5, pixel: 6 });
    expect(sketch.getView()).toEqual({ x: 4, y: 5, pixel: 6, mirror: true });
    sketch.setView(sketch.getView());
    sketch.below.set(false);
    expect(sketch.getView()).toEqual({ x: 4, y: 5, pixel: 6 });
  });

  it('knows the box of what this session drew beside what the drawing opened with', () => {
    const sketch = new SketchView('model', () => () => undefined);
    expect(sketch.extent()).toBeNull();
    sketch.edits = [5, 5, 30, 8];
    expect(sketch.extent()).toEqual([5, 5, 30, 8]);
    sketch.tiled = { index: { ...viewIndexOf([], []), extent: [0, 0, 10, 10] } } as unknown as TiledView;
    expect(sketch.extent()).toEqual([0, 0, 30, 10]);
    sketch.edits = null;
    expect(sketch.extent()).toEqual([0, 0, 10, 10]);
  });

  it('measures its canvas in device pixels, and is not on screen without a size there', () => {
    const sketch = new SketchView('sheet', () => () => undefined);
    expect(sketch.measure(2)).toBe(false);
    const pane = elements(100, 50);
    sketch.attach(pane);
    expect(sketch.measure(1.5)).toBe(true);
    expect([pane.canvas.width, pane.canvas.height]).toEqual([150, 75]);
    sketch.attach(elements(0, 0));
    expect(sketch.measure(1.5)).toBe(false);
    expect(sketch.visible).toBe(false);
  });

  it('copies the bottom-left part of the renderer’s canvas, and clears the copy once the canvas stands there itself (D85)', () => {
    const sketch = new SketchView('sheet', () => () => undefined);
    const pane = elements(100, 50);
    sketch.attach(pane);
    sketch.measure(1);
    const stage = document.createElement('canvas');
    stage.width = 300;
    stage.height = 200;
    sketch.uncover();
    expect(pane.context.clearRect).not.toHaveBeenCalled();
    sketch.copy(stage);
    expect(pane.context.drawImage).toHaveBeenCalledWith(stage, 0, 150, 100, 50, 0, 0, 100, 50);
    sketch.uncover();
    sketch.uncover();
    expect(pane.context.clearRect).toHaveBeenCalledOnce();
  });

  it('lets go of a paper layout’s tiles and of a board’s, and never of model space’s (D90)', () => {
    for (const kind of ['model', 'board', 'sheet'] as const) {
      const model = kind === 'model';
      const sketch = new SketchView(kind, () => () => undefined);
      // A board is drawn as model space is, wherever it stands (multi-board PRD D2).
      expect(sketch.model).toBe(kind !== 'sheet');
      const release = vi.fn();
      sketch.tiled = { release } as unknown as SketchView['tiled'];
      sketch.viewports = [];
      sketch.asked = true;
      sketch.place({ x: 1, y: 2, pixel: 3 });
      sketch.release();
      expect(release).toHaveBeenCalledTimes(model ? 0 : 1);
      expect(sketch.tiled === null).toBe(!model);
      expect(sketch.asked).toBe(model);
      expect(sketch.getView().pixel).toBe(3);
    }
  });
});

describe('the renderer’s canvas over the panes (D85)', () => {
  it('is as wide as the widest and as tall as the tallest', () => {
    expect(stageSize([{ width: 800, height: 300 }, { width: 400, height: 600 }])).toEqual({ width: 800, height: 600 });
    expect(stageSize([])).toEqual({ width: 1, height: 1 });
  });

  it('keeps a device pixel one in a pane smaller than it', () => {
    expect(stageStyle({ width: 800, height: 600 }, { width: 400, height: 600 })).toEqual({ width: '200%', height: '100%' });
  });
});
