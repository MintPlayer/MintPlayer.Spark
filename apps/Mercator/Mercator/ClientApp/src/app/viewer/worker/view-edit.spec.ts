import { describe, expect, it } from 'vitest';
import { Circle, LwPolyline, LwPolylineFlags, LwPolylineVertex, Viewport, XY, XYZ } from '@mintplayer/mercator-cad';
import { viewportViewOf } from '@mintplayer/mercator-render';
import { applyViewEdit } from './view-edit';

/** A view 100 x 60 at (60, 50) on the paper, showing a window of the model 200 x 120 around (1000, 2000), turned by `twist`. */
function viewport(twist = 0): Viewport {
  const v = new Viewport();
  v.activeStatus = 1;
  v.width = 100;
  v.height = 60;
  v.center = new XYZ(60, 50, 0);
  v.viewHeight = 120;
  v.viewTarget = new XYZ(0, 0, 0);
  v.twistAngle = twist;
  const [c, s] = [Math.cos(twist), Math.sin(twist)];
  // The view centre is in the turned system: the model point (1000, 2000) as `viewportViewOf` reads it back.
  v.viewCenter = new XY(c * 1000 - s * 2000, s * 1000 + c * 2000);
  return v;
}

describe('a view edited by hand', () => {
  it('reads back as it was left, turned or not', () => {
    for (const twist of [0, 0.5, -1.3]) {
      const v = viewport(twist);
      const before = viewportViewOf(v)!;
      expect(before.centre[0]).toBeCloseTo(1000, 9);
      expect(before.centre[1]).toBeCloseTo(2000, 9);
      const refused = applyViewEdit(v, { box: [20, 10, 140, 90], centre: [1500, 2500], scale: 3, show: true });
      expect(refused).toBeNull();
      const after = viewportViewOf(v)!;
      expect(after.box).toEqual([20, 10, 140, 90]);
      expect(after.centre[0]).toBeCloseTo(1500, 9);
      expect(after.centre[1]).toBeCloseTo(2500, 9);
      expect(after.scale).toBeCloseTo(3, 12);
      expect(after.twist).toBe(twist);
    }
  });

  it('refuses a change of what a locked view shows, and takes its new frame', () => {
    const v = viewport();
    v.status = 16384;
    expect(applyViewEdit(v, { box: [10, 20, 110, 80], centre: [1, 1], scale: 2, show: true })).toEqual({ refused: 'locked' });
    expect(v.width).toBe(100);
    expect(applyViewEdit(v, { box: [0, 0, 100, 60], centre: [1000, 2000], scale: 2, show: false })).toBeNull();
    expect(v.center.x).toBe(50);
  });

  it('refuses a frame with no size and a scale that is no positive number', () => {
    const v = viewport();
    expect(applyViewEdit(v, { box: [0, 0, 0, 10], centre: [0, 0], scale: 1, show: false })).toEqual({ refused: 'small' });
    expect(applyViewEdit(v, { box: [0, 0, 10, 10], centre: [0, 0], scale: 0, show: true })).toEqual({ refused: 'scale' });
    expect(applyViewEdit(v, { box: [0, 0, 10, 10], centre: [Number.NaN, 0], scale: 1, show: true })).toEqual({ refused: 'scale' });
  });

  it('takes the clip along when a clipped view moves, and refuses to resize it', () => {
    const v = viewport();
    const clip = new LwPolyline();
    clip.flags = LwPolylineFlags.Closed;
    clip.vertices = [[10, 20], [110, 20], [60, 80]].map(([x, y]) => new LwPolylineVertex(new XY(x, y)));
    v.boundary = clip;
    expect(applyViewEdit(v, { box: [20, 5, 120, 65], centre: [1000, 2000], scale: 2, show: false })).toBeNull();
    expect(clip.vertices.map((vertex) => [vertex.location.x, vertex.location.y])).toEqual([[20, 5], [120, 5], [70, 65]]);
    expect(applyViewEdit(v, { box: [0, 0, 50, 60], centre: [1000, 2000], scale: 2, show: false })).toEqual({ refused: 'boundary' });
  });

  it('moves a round clip by its centre', () => {
    const v = viewport();
    const round = new Circle();
    round.center = new XYZ(60, 50, 0);
    round.radius = 20;
    v.boundary = round;
    expect(applyViewEdit(v, { box: [30, 40, 130, 100], centre: [1000, 2000], scale: 2, show: false })).toBeNull();
    expect([round.center.x, round.center.y]).toEqual([80, 70]);
  });

  it('turns a view about the model point at its middle, which stays', () => {
    const v = viewport(0.3);
    const before = viewportViewOf(v)!;
    expect(applyViewEdit(v, { box: before.box, centre: before.centre, scale: before.scale, show: true, twist: 1.1 })).toBeNull();
    const after = viewportViewOf(v)!;
    expect(after.twist).toBe(1.1);
    expect(after.centre[0]).toBeCloseTo(before.centre[0], 9);
    expect(after.centre[1]).toBeCloseTo(before.centre[1], 9);
  });
});
