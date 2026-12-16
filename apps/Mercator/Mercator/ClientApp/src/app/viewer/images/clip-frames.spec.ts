import {
  animationClip,
  animationKey,
  animationTrack,
  AnimationEasing,
  AnimationProperty,
  blockModelSpaceName,
  EntityAnimation,
  LayerAnimation,
  type Entity,
  type Line,
} from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { invented, line } from '../../../../../../../../libs/mercator/plot/src/testing/invented';
import { openForPlot } from '../worker/plot/plot-source';
import { hostOf } from '../worker/plot/plot-test-kit';
import { clipFramesOf, clipsOf, svgMappingOf } from './clip-frames';

// An export plays a clip frame by frame (docs/mercator_image_icon_export_PRD.md D13 to D18): each frame is the zone's plot source at a time,
// with every animated shape replaced by its animated copy and the drawing's own shapes left as drawn.

function animated(patch: (move: Line, still: Line) => void = () => undefined) {
  const d = invented();
  const move = line(0, 0, 10, 0);
  const still = line(0, 20, 10, 20);
  d.document.header.animationClips = [animationClip(1, 'spin', 2, true), animationClip(2, 'other', 1, false)];
  patch(move, still);
  d.add(move);
  d.add(still);
  const opened = openForPlot(hostOf(d, 10));
  return { d, opened };
}

const withMove = (entity: Line, ...keys: ReturnType<typeof animationKey>[]): void => {
  const animation = new EntityAnimation();
  animation.tracks = [animationTrack(1, AnimationProperty.Move, keys)];
  entity.animation = animation;
};

async function model(source: ReturnType<ReturnType<typeof openForPlot>['source']>, opened: ReturnType<typeof openForPlot>): Promise<Entity[]> {
  const block = opened.document.blockRecords.get(blockModelSpaceName)!;
  const found: Entity[] = [];
  for await (const entity of source.entities(block)) found.push(entity);
  return found;
}

describe('the drawing\'s clips', () => {
  it('lists each clip by name, length and loop', () => {
    const { opened } = animated();
    expect(clipsOf(opened.document)).toEqual([
      { name: 'spin', durationS: 2, loops: true },
      { name: 'other', durationS: 1, loops: false },
    ]);
  });

  it('has no frames for a clip the drawing lacks', () => {
    const { opened } = animated();
    expect(clipFramesOf(opened, opened.source(), 'gone')).toBeNull();
  });
});

describe('the source at a time', () => {
  it('moves an animated shape and leaves the others, every frame from the rest pose', async () => {
    const { opened } = animated((move) => withMove(move, animationKey(0, [0, 0, 0]), animationKey(2, [10, 4, 0])));
    const frames = clipFramesOf(opened, opened.source(), 'spin')!;
    const at1 = await model(frames.sourceAt(1), opened);
    const moved = at1.find((e) => (e as Line).startPoint.y === 2 || Math.abs((e as Line).startPoint.y - 2) < 1e-9) as Line | undefined;
    expect(moved).toBeDefined();
    expect(moved!.startPoint.x).toBeCloseTo(5);
    expect(moved!.endPoint.x).toBeCloseTo(15);
    // The shape that has no track stands where it was drawn.
    expect(at1.some((e) => Math.abs((e as Line).startPoint.y - 20) < 1e-9 && Math.abs((e as Line).startPoint.x) < 1e-9)).toBe(true);
    // Asking for time 1 again after time 2 gives the same pixels: nothing carries over from the frame before.
    await model(frames.sourceAt(2), opened);
    const again = await model(frames.sourceAt(1), opened);
    expect(again.map((e) => (e as Line).startPoint.x).sort()).toEqual(at1.map((e) => (e as Line).startPoint.x).sort());
    // And the drawing's own shape is as drawn.
    const rest = await model(opened.source(), opened);
    expect(rest.map((e) => (e as Line).startPoint.x).sort()).toEqual([0, 0]);
  });

  it('wraps a looping clip and holds the ends of one that does not loop', async () => {
    const { opened } = animated((move) => {
      const animation = new EntityAnimation();
      animation.tracks = [
        animationTrack(1, AnimationProperty.Move, [animationKey(0, [0, 0, 0]), animationKey(2, [10, 0, 0])]),
        animationTrack(2, AnimationProperty.Move, [animationKey(0, [0, 0, 0]), animationKey(1, [8, 0, 0])]),
      ];
      move.animation = animation;
    });
    const spin = clipFramesOf(opened, opened.source(), 'spin')!;
    const wrapped = await model(spin.sourceAt(2.5), opened);
    expect(Math.min(...wrapped.map((e) => (e as Line).startPoint.x))).toBeCloseTo(0);
    expect(Math.max(...wrapped.map((e) => (e as Line).startPoint.x))).toBeCloseTo(2.5);
    const other = clipFramesOf(opened, opened.source(), 'other')!;
    const held = await model(other.sourceAt(5), opened);
    expect(Math.max(...held.map((e) => (e as Line).startPoint.x))).toBeCloseTo(8);
  });

  it('gives the shape\'s opacity times its layer\'s beside the copy, and fades a shape that only its layer fades', async () => {
    const { d, opened } = animated((move) => {
      const animation = new EntityAnimation();
      animation.tracks = [animationTrack(1, AnimationProperty.Opacity, [animationKey(0, [1]), animationKey(2, [0])])];
      move.animation = animation;
    });
    const layer = d.document.layers.get('0')!;
    const fade = new LayerAnimation();
    fade.tracks = [animationTrack(1, AnimationProperty.Opacity, [animationKey(0, [1]), animationKey(2, [0.5])])];
    layer.animation = fade;
    const reopened = openForPlot(hostOf(d, 10));
    const frames = clipFramesOf(reopened, reopened.source(), 'spin')!;
    const source = frames.sourceAt(1);
    const entities = await model(source, reopened);
    const opacities = entities.map((e) => source.opacityOf?.(e)).sort();
    // The animated shape: 0.5 of its own times 0.75 of its layer's; the other shape only has its layer's.
    expect(opacities[0]).toBeCloseTo(0.375);
    expect(opacities[1]).toBeCloseTo(0.75);
  });

  it('applies only the vertex keys in the vertex source, for the paths of an SVG', async () => {
    const { opened } = animated((move) => {
      const animation = new EntityAnimation();
      animation.tracks = [
        animationTrack(1, AnimationProperty.Move, [animationKey(0, [0, 0, 0]), animationKey(2, [10, 0, 0])]),
        animationTrack(1, AnimationProperty.Vertex, [animationKey(0, [0, 0, 0]), animationKey(2, [0, 6, 0])], [0, 0, 0], 1),
      ];
      move.animation = animation;
    });
    const frames = clipFramesOf(opened, opened.source(), 'spin')!;
    const only = (await model(frames.vertexSourceAt(1), opened)).find((e) => Math.abs((e as Line).startPoint.y) < 1e-9 && (e as Line).endPoint.y > 1) as Line;
    expect(only).toBeDefined();
    // The end moved up by half of 6; the line did not move right (that is a group of its own in an SVG).
    expect(only.endPoint.y).toBeCloseTo(3);
    expect(only.startPoint.x).toBeCloseTo(0);
  });
});

describe('the clip\'s tracks for an SVG', () => {
  it('maps vectors, base points and angles into the page: y down, the zone\'s turn applied', async () => {
    const { opened } = animated((move) => {
      const animation = new EntityAnimation();
      animation.tracks = [
        animationTrack(1, AnimationProperty.Move, [animationKey(0, [0, 0, 0]), animationKey(2, [10, 4, 0], AnimationEasing.EaseInOut)]),
        animationTrack(1, AnimationProperty.Rotate, [animationKey(0, [0]), animationKey(2, [Math.PI / 2])], [5, 0, 0]),
        animationTrack(1, AnimationProperty.Scale, [animationKey(0, [1]), animationKey(2, [2])], [5, 0, 0]),
        animationTrack(1, AnimationProperty.Colour, [animationKey(0, [255, 0, 0]), animationKey(2, [0, 0, 255])]),
        animationTrack(1, AnimationProperty.Opacity, [animationKey(0, [1]), animationKey(2, [0])]),
      ];
      move.animation = animation;
    });
    const frames = clipFramesOf(opened, opened.source(), 'spin')!;
    // The zone is the drawing's square of 100 at the origin's middle: the page's x is the drawing's, and y is flipped from the page's height.
    const zone = { centre: { x: 50, y: 50 }, width: 100, height: 100, angle: 0 };
    const tracks = await frames.svgTracks(zone);
    expect(tracks.entities).toHaveLength(1);
    const kinds = tracks.entities[0].channels.map((c) => c.kind);
    expect(kinds).toEqual(['scale', 'rotate', 'move', 'colour', 'opacity']);
    const move = tracks.entities[0].channels.find((c) => c.kind === 'move')!;
    expect(move.keys[1].value[0]).toBeCloseTo(10);
    expect(move.keys[1].value[1]).toBeCloseTo(-4);
    expect(move.keys[0].easing).toBe('linear');
    expect(move.keys[1].easing).toBe('easeInOut');
    const rotate = tracks.entities[0].channels.find((c) => c.kind === 'rotate')!;
    expect(rotate.base[0]).toBeCloseTo(5);
    expect(rotate.base[1]).toBeCloseTo(100);
    // A counter-clockwise quarter turn is a clockwise one on a page whose y runs down.
    expect(rotate.keys[1].value).toBeCloseTo(-90);
    const colour = tracks.entities[0].channels.find((c) => c.kind === 'colour')!;
    expect(colour.keys.map((k) => k.value)).toEqual(['#ff0000', '#0000ff']);
  });

  it('turns the vector with the zone', () => {
    const turned = svgMappingOf({ centre: { x: 0, y: 0 }, width: 10, height: 10, angle: Math.PI / 2 });
    // A zone turned a quarter shows the drawing turned back: the drawing's +x runs down the page.
    const [dx, dy] = turned.vector(1, 0);
    expect(dx).toBeCloseTo(0);
    expect(Math.abs(dy)).toBeCloseTo(1);
  });
});
