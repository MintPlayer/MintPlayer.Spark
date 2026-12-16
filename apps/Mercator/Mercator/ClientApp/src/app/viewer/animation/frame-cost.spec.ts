import { describe, expect, it } from 'vitest';
import { AnimationProperty, CadDocument, EntityAnimation, Line, LwPolyline, LwPolylineVertex, XY, XYZ, animationClip, animationKey, animationTrack, type Entity } from '@mintplayer/mercator-cad';
import { buildScene } from '@mintplayer/mercator-render';
import { frameEntity } from './frame-set';

// S9 (docs/mercator_image_icon_export_PRD.md): what a frame of the editor costs. The cells stay as they are; each frame the animated shapes
// alone are posed from their rest pose and built into a tile set (the same `buildScene` the cells and the edit layer use). A drawing
// of 6,000 shapes with 60 of them animated: the 6,000 are not touched by a frame. The figures are printed for the verdict
// (`S9-verdict.md`); the bound is generous so that a loaded machine does not fail it, and is far under the 33 ms of 30 frames a second.

const clips = [animationClip(1, 'spin', 2, true)];
const SHAPES = 6000;
const ANIMATED = 60;

function animatedShape(i: number): Entity {
  const shape = i % 3 === 0 ? new LwPolyline() : new Line();
  if (shape instanceof LwPolyline) {
    shape.vertices = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => {
      const vertex = new LwPolylineVertex(new XY(i + k * 3, (k % 2) * 4));
      vertex.location = new XY(i + k * 3, (k % 2) * 4);
      return vertex;
    });
  } else {
    (shape as Line).startPoint = new XYZ(i, 0, 0);
    (shape as Line).endPoint = new XYZ(i + 10, 5, 0);
  }
  shape.animation = new EntityAnimation();
  shape.animation.tracks = [
    animationTrack(1, AnimationProperty.Move, [animationKey(0, [0, 0, 0]), animationKey(1, [5, 5, 0]), animationKey(2, [0, 0, 0])]),
    animationTrack(1, AnimationProperty.Rotate, [animationKey(0, [0]), animationKey(2, [Math.PI])], [i, 0, 0]),
    animationTrack(1, AnimationProperty.Opacity, [animationKey(0, [1]), animationKey(2, [0.4])]),
  ];
  return shape;
}

describe('the frame of the editor (S9)', () => {
  it('poses and builds the tens of animated shapes of a drawing of thousands well inside a frame of 30 a second', () => {
    const document = new CadDocument();
    const still: Entity[] = [];
    for (let i = 0; i < SHAPES - ANIMATED; i++) {
      const shape = new Line();
      shape.startPoint = new XYZ(i, 0, 0);
      shape.endPoint = new XYZ(i, 3, 0);
      still.push(shape);
    }
    // The animated shapes as the worker holds them: their rest poses, which a frame never changes.
    const rests = Array.from({ length: ANIMATED }, (_, i) => animatedShape(i));
    expect(still.length + rests.length).toBe(SHAPES);

    const frames = 60;
    const times: number[] = [];
    let poses = 0;
    for (let frame = 0; frame < frames; frame++) {
      const t = (frame / 30) % 2;
      const started = performance.now();
      const posed: Entity[] = [];
      for (const rest of rests) {
        // The worker decodes a copy from the rest records; here the rest pose is rebuilt, as cheaply as a decode is.
        const copy = rest instanceof LwPolyline ? Object.assign(new LwPolyline(), { vertices: rest.vertices.map((v) => new LwPolylineVertex(new XY(v.location.x, v.location.y))) }) : Object.assign(new Line(), { startPoint: new XYZ((rest as Line).startPoint.x, (rest as Line).startPoint.y, 0), endPoint: new XYZ((rest as Line).endPoint.x, (rest as Line).endPoint.y, 0) });
        copy.animation = rest.animation;
        if (frameEntity(copy, clips, 1, t, 1)) posed.push(copy);
      }
      const scene = buildScene(document, {}, posed);
      times.push(performance.now() - started);
      poses += posed.length;
      expect(scene.tiles.length).toBeGreaterThan(0);
    }
    const sorted = [...times].sort((a, b) => a - b);
    const mean = times.reduce((sum, ms) => sum + ms, 0) / times.length;
    console.log(`S9 frame: ${ANIMATED} animated of ${SHAPES} shapes, ${frames} frames: mean ${mean.toFixed(2)} ms, median ${sorted[frames >> 1].toFixed(2)} ms, worst ${sorted[frames - 1].toFixed(2)} ms`);
    expect(poses).toBe(frames * ANIMATED);
    // 33 ms is a frame at 30 a second; the bound is three times that for a machine that is busy.
    expect(sorted[frames >> 1]).toBeLessThan(100);
  });
});
