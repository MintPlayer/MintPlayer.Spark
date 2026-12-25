import type { DrawingSource } from '@mintplayer/mercator-drawing3d';
import { box, lookAt, mat4Identity, mat4Translate, NodeSource, SceneNode, type PlacedCamera, type Vec3 } from '@mintplayer/mercator-view3d';
import { describe, expect, it, vi } from 'vitest';
import type { Board3DFacts } from '../annotate/annotation.protocol';
import type { AssemblyModel, AssemblyReader, AssemblyWish } from '../assembly/assembly-model';
import type { AssembledBoard, AssembledCase, Assembly } from '../assembly/assembly.protocol';
import type { CameraPictureAsk } from '../images/image-export-types';
import type { CameraScene, ImageCamera, ImageView } from '../images/image-setup';
import { inMillimetres } from '../space/drawing-in-space';
import { FakeWorker, layer } from '../space/space-test-kit';
import { colorOf, type PictureContent, type PictureSize } from './camera-pictures';
import { cameraMark } from './camera-marks';
import { CameraStudio, type StudioCloud, type StudioSource } from './camera-studio';
import { placedOf } from './scene-cameras';

// The pictures of cameras without a window (docs/mercator_3d_views_PRD.md D8). jsdom has no WebGL: what is looked at is which scene is drawn, by which camera.

const FACTS = {
  board: {
    items: [
      { kind: 'slab', layer: 'board', pieces: [[[0, 0, 50, 0, 50, 40, 0, 40]]], z0: 0, z1: 1.6, color: [0, 0.5, 0, 1] },
      { kind: 'slab', layer: 'copper', pieces: [[[1, 1, 5, 1, 5, 5, 1, 5]]], z0: 1.6, z1: 1.7, color: [1, 0.5, 0, 1] },
    ],
    min: [0, 0, 0],
    max: [50, 40, 1.7],
    thickness: 1.6,
  },
  models: [],
  maskColor: 'green',
  silkColor: 'white',
} as unknown as Board3DFacts;
const boardOf = (board: number): AssembledBoard =>
  ({ design: 'drawings/amp', designKey: 'amp', designName: 'Amp', board, name: `B${board}`, among: [{ id: 1 }, { id: 2 }], look: `amp/${board}`, copy: null, matrix: [...mat4Identity()], level: 0, lit: [], plate: null, empty: false }) as unknown as AssembledBoard;
const ASSEMBLY: Assembly = {
  units: [{ key: 'box', name: 'Box', box: [-5, -5, 55, 45], enclosure: { case: box([-5, -5, -5], [55, 45, 20]), lid: null } as unknown as AssembledCase, boards: [boardOf(1), boardOf(2)], problems: [] }],
  cables: [],
  looks: new Map(),
};
const WISH: AssemblyWish = { enclosures: [], designs: [], others: ['amp'], implementations: { amp: 1 }, lit: {}, open: null };

const SCENE: CameraScene = { board: null, cases: 'solid', lids: true, apart: 0, hidden: [], implementations: [] };
const cameraOf = (id: string, scene: Partial<CameraScene> = {}): ImageCamera => ({
  id,
  name: id,
  position: { x: 0, y: -100, z: 50 },
  aim: { x: 0, y: 0, z: 0 },
  up: { x: 0, y: 0, z: 1 },
  lens: 50,
  width: 200,
  height: 100,
  background: '#ffffff',
  scene: { ...SCENE, ...scene },
});
const ask = (camera: string): CameraPictureAsk => ({ camera, width: 20, height: 10, maskable: false });
const seen = (nodes: readonly SceneNode[]): string[] => nodes.flatMap((node) => (node.visible ? [node.tag || node.name, ...seen(node.children)].filter(Boolean) : []));

function studio(key: string | null = 'amp', failed: string | null = null) {
  const show = vi.fn(async (_wish: AssemblyWish) => undefined);
  const stop = vi.fn();
  const whole = async (): Promise<void> => {
    if (failed !== null) throw new Error(failed);
  };
  const model = { show, stop, whole, assembly: () => ASSEMBLY, lookOf: () => FACTS, modelsOf: () => new Map() } as unknown as AssemblyModel;
  const drawn: { camera: PlacedCamera; background: string | null; seen: string[]; size: PictureSize; left: number }[] = [];
  const made = new CameraStudio(
    {} as AssemblyReader,
    { wish: () => WISH, drawingKey: () => key, places: () => new Map([['box', mat4Translate(1000, 0, 0)]]) },
    () => model,
    async (camera, background, { nodes }, size) => {
      drawn.push({ camera, background, seen: seen(nodes), size, left: nodes[0].worldBounds()!.min[0] });
      return { width: size.width, height: size.height, data: new Uint8ClampedArray(size.width * size.height * 4), trimmed: false };
    },
  );
  return { made, show, stop, drawn };
}
const { signal } = new AbortController();

describe('CameraStudio', () => {
  it('draws everything that belongs together, as the camera keeps it', async () => {
    const { made, drawn } = studio();
    const pictures = await made.pictures([ask('c1')], [cameraOf('c1', { hidden: [{ kind: 'board', id: 'drawings/amp/2/' }] })], signal);
    expect(pictures.map(({ camera, width, height, data }) => [camera, width, height, data.length])).toEqual([['c1', 20, 10, 800]]);
    expect(drawn[0].seen).toEqual(expect.arrayContaining(['box', 'case', 'drawings/amp/1/']));
    expect(drawn[0].seen).not.toContain('drawings/amp/2/');
    // Where the project has it.
    expect([drawn[0].left, drawn[0].background, drawn[0].camera]).toEqual([995, '#ffffff', placedOf(cameraOf('c1'))]);
  });

  it('draws one board alone, without the layers that are off, with its case or without', async () => {
    const { made, drawn } = studio();
    const hidden = [{ kind: 'board', id: 'drawings/amp/2/', layers: ['copper'] }] as const;
    await made.pictures([ask('c1'), ask('c2')], [cameraOf('c1', { board: 2, cases: 'off', hidden }), cameraOf('c2', { board: 2, cases: 'clear' })], signal);
    expect(drawn[0].seen).toContain('board');
    expect(drawn[0].seen).not.toContain('copper');
    expect(drawn[0].seen).not.toContain('case');
    expect(drawn[1].seen).toEqual(expect.arrayContaining(['board', 'copper', 'case']));
  });

  it('puts the boards together for the implementations that each camera was placed by', async () => {
    const { made, show } = studio();
    await made.pictures([ask('c1'), ask('c2')], [cameraOf('c1', { implementations: [{ design: 'amp', implementation: 2 }] }), cameraOf('c2')], signal);
    expect(show.mock.calls.map(([wish]) => wish.implementations).sort((a, b) => a['amp'] - b['amp'])).toEqual([{ amp: 1 }, { amp: 2 }]);
  });

  it('makes only what is asked, and says why it could not', async () => {
    const { made, drawn } = studio();
    expect(await made.pictures([ask('c1')], [cameraOf('c1'), cameraOf('c2')], signal)).toHaveLength(1);
    expect(drawn).toHaveLength(1);
    await expect(made.pictures([ask('c1')], [cameraOf('c1', { board: 9 })], signal)).rejects.toThrow(/board/);
    // A project has no board of its own.
    await expect(studio(null).made.pictures([ask('c1')], [cameraOf('c1', { board: 1 })], signal)).rejects.toThrow(/board/);
    await expect(studio('amp', 'offline').made.pictures([ask('c1')], [cameraOf('c1')], signal)).rejects.toThrow('offline');
    await expect(made.pictures([ask('c1')], [cameraOf('c1')], AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('draws a view as it draws a camera, and tells the two apart when they have one id', async () => {
    const show = vi.fn(async () => undefined);
    const model = { show, stop: () => undefined, whole: async () => undefined, assembly: () => ASSEMBLY, lookOf: () => FACTS, modelsOf: () => new Map() } as unknown as AssemblyModel;
    const blank = ({ width, height }: PictureSize) => ({ width, height, data: new Uint8ClampedArray(width * height * 4), trimmed: false });
    const camera = vi.fn(async (_camera: PlacedCamera, _background: string | null, _content: PictureContent, size: PictureSize) => blank(size));
    const drawnViews: [string, string[], number][] = [];
    const made = new CameraStudio({} as AssemblyReader, { wish: () => WISH, drawingKey: () => 'amp' }, () => model, camera, async (view, { nodes }, size) => {
      drawnViews.push([(view as ImageView).name, seen(nodes), size.width]);
      return blank(size);
    });
    const view: ImageView = { id: 'c1', name: 'Front', direction: { x: 0, y: 1, z: 0 }, up: { x: 0, y: 0, z: 1 }, scale: 10, background: null, scene: { ...SCENE, board: 2 } };
    const pictures = await made.pictures([{ ...ask('c1'), view: true }], [cameraOf('c1')], signal, [view]);
    expect(pictures.map(({ camera: id, view: isView }) => [id, isView])).toEqual([['c1', true]]);
    expect(camera).not.toHaveBeenCalled();
    expect(drawnViews.map(([name, , width]) => [name, width])).toEqual([['Front', 20]]);
    expect(drawnViews[0][1]).toContain('board');
  });

  it('lets what was read go when it closes', async () => {
    const { made, stop } = studio();
    made.close();
    expect(stop).not.toHaveBeenCalled();
    await made.pictures([ask('c1')], [cameraOf('c1')], signal);
    made.close();
    expect(stop).toHaveBeenCalledTimes(1);
  });
});

describe('the pictures of a drawing\'s own cameras', () => {
  const closed = vi.fn();
  const picturesOf = async (worker: FakeWorker, scene: Partial<CameraScene>, key: string | null = 'k1', clouds: readonly StudioCloud[] = []): Promise<PictureContent> => {
    const drawn: PictureContent[] = [];
    const source: StudioSource = {
      wish: () => WISH,
      drawingKey: () => key,
      drawings: async ({ drawing, hidden }) => [
        { space: worker.space, look: { place: inMillimetres(1000, drawing!.stretch), layers: [layer('0'), layer('Trees')], hidden: new Set(hidden.flatMap(({ layers = [] }) => layers)) } },
        ...clouds,
      ],
      closed,
    };
    const model = { show: async () => undefined, stop: () => undefined, whole: async () => undefined, assembly: () => ASSEMBLY, lookOf: () => FACTS, modelsOf: () => new Map() } as unknown as AssemblyModel;
    const made = new CameraStudio({} as AssemblyReader, source, () => model, async (_camera, _background, content, { width, height }) => {
      drawn.push(content);
      return { width, height, data: new Uint8ClampedArray(width * height * 4), trimmed: false };
    });
    await made.pictures([ask('c1')], [cameraOf('c1', scene)], signal);
    made.close();
    return drawn[0];
  };

  it('has all of the drawing in them, with the heights and the layers that the camera kept', async () => {
    const worker = new FakeWorker();
    const { nodes, sources, heights } = await picturesOf(worker, { drawing: { stretch: 2, byHeight: true }, hidden: [{ kind: 'drawing', id: 'x', layers: ['Trees'] }] });
    expect([nodes, heights]).toEqual([[], { low: 80_000, high: 84_000 }]);
    const [source] = sources as readonly DrawingSource[];
    expect(source.progress).toEqual({ read: 3, all: 3, full: false });
    expect([source.hides(0, 0), source.hides(1, 1)]).toEqual([false, true]);
    // It was closed: an edit is read by nobody.
    worker.asked.length = 0;
    worker.space.changed('all');
    expect(worker.asked).toEqual([]);
    expect(closed).toHaveBeenCalled();
  });

  it('shows heights in colour only when the camera did', async () => {
    expect((await picturesOf(new FakeWorker(), { drawing: { stretch: 1, byHeight: false } })).heights).toBeNull();
  });

  it('has point clouds with the drawings, and one scale of heights for all of them', async () => {
    const cloud: StudioCloud = { source: new NodeSource(new SceneNode()), heights: { low: 10_000, high: 41_000 } };
    const { sources, heights } = await picturesOf(new FakeWorker(), { drawing: { stretch: 1, byHeight: true } }, null, [cloud]);
    expect([sources!.length, sources![1] === cloud.source, heights]).toEqual([2, true, { low: 10_000, high: 42_000 }]);
  });

  it('is cut open as the camera keeps it, also where heights are shown larger', async () => {
    const cuts = [{ kind: 'plane', at: { x: 0, y: 0, z: 40_000 }, normal: { x: 0, y: 0, z: 1 } }] as const;
    expect((await picturesOf(new FakeWorker(), { drawing: { stretch: 5, byHeight: false }, cuts })).cut).toEqual([{ at: [0, 0, 200_000], normal: [0, 0, 1] }]);
    expect((await picturesOf(new FakeWorker(), { cuts }, null)).cut).toEqual([{ at: [0, 0, 40_000], normal: [0, 0, 1] }]);
    expect((await picturesOf(new FakeWorker(), {}, null)).cut).toEqual([]);
  });

  it('has the boards and the drawings together in a project', async () => {
    const { nodes, sources } = await picturesOf(new FakeWorker(), { drawing: { stretch: 1, byHeight: false } }, null);
    expect([seen(nodes).includes('box'), sources!.length]).toEqual([true, 1]);
    // One from before drawings were shown there has none.
    expect((await picturesOf(new FakeWorker(), {}, null)).sources).toBeUndefined();
  });
});

describe('a camera seen from outside', () => {
  it('has a block where it stands and one on its aim, to take hold of, also far from the origin', () => {
    const camera: PlacedCamera = { ...placedOf(cameraOf('c1')), position: [150_000_000, 210_000_000, 50], aim: [150_000_000, 210_000_100, 0] };
    const { node, handles, sized } = cameraMark(camera, true);
    // From 1 m beside it, where a picture of 500 pixels high covers 1 m: a pixel is 2 mm there.
    const eye: Vec3 = [150_001_000, 210_000_000, 50];
    sized(lookAt(eye, camera.position, [0, 0, 1], { kind: 'perspective', tanHalf: 0.5 }), 500, 4);
    const boxes = new Map([...handles].map(([handle, what]) => [what, handle.worldBounds()!]));
    expect([boxes.get('position')!.min, boxes.get('position')!.max]).toEqual([[149_999_992, 209_999_992, 42], [150_000_008, 210_000_008, 58]]);
    const aim = boxes.get('aim')!;
    for (const i of [0, 1, 2]) expect((aim.min[i] + aim.max[i]) / 2).toBeCloseTo(camera.aim[i], 5);
    // Ten times as far away it is ten times as large, so as large on the screen; behind the eye it is nothing.
    sized(lookAt([150_010_000, 210_000_000, 50], camera.position, [0, 0, 1], { kind: 'perspective', tanHalf: 0.5 }), 500, 4);
    const widthOf = (): number => {
      const { min, max } = [...handles.keys()][0].worldBounds()!;
      return max[0] - min[0];
    };
    expect(widthOf()).toBeCloseTo(160, 5);
    sized(lookAt(eye, [150_002_000, 210_000_000, 50], [0, 0, 1], { kind: 'perspective', tanHalf: 0.5 }), 500, 4);
    expect(widthOf()).toBeLessThan(0.001);
    // Its lines are a pyramid with a roof: eight edges and two.
    expect(node.lines!.length / 6).toBe(10);
  });

  it('takes the background as the renderer does', () => {
    expect(colorOf('#ff8000')).toEqual([1, 128 / 255, 0, 1]);
  });
});
