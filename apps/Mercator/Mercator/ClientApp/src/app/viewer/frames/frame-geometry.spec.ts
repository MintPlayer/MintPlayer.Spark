import { viewportMatrix } from '@mintplayer/mercator-plot';
import { describe, expect, it } from 'vitest';
import {
  beyond,
  cornerOf,
  cornersOfFrame,
  distanceToPolygon,
  movedFrame,
  normalisedAngle,
  scaledFrame,
  steppedAngle,
  turnedFrame,
  viewEditOf,
  viewFrameOf,
  type PageFrame,
} from './frame-geometry';

type View = Parameters<typeof viewFrameOf>[0] & { box: [number, number, number, number] };

const near = (a: readonly number[], b: readonly number[], digits = 9): void => {
  expect(a.length).toBe(b.length);
  a.forEach((value, i) => expect(value).toBeCloseTo(b[i], digits));
};

/** Maps a model point to the paper through the plot's own matrix (libs/mercator/plot, sheet.ts). */
const toPaper = (view: View, p: readonly [number, number]): [number, number] => {
  const m = viewportMatrix({ ...view, frozenLayers: [], twisted: view.twist !== 0, clip: null, correction: 1 });
  return [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
};

describe('a sheet view\'s frame on Model (S7)', () => {
  const views: [string, View][] = [
    ['plain', { box: [10, 20, 110, 90], centre: [500, 300], scale: 2, twist: 0 }],
    ['scaled', { box: [0, 0, 297, 210], centre: [-40.5, 12.25], scale: 0.125, twist: 0 }],
    ['twisted', { box: [10, 20, 110, 90], centre: [500, 300], scale: 2, twist: Math.PI / 6 }],
    ['twisted and scaled', { box: [-5, -5, 95, 55], centre: [1234.5, -987.25], scale: 7.5, twist: -2.1 }],
  ];

  it.each(views)('%s: the plot maps the frame\'s corners exactly onto the view\'s box corners', (_name, view) => {
    const frame = viewFrameOf(view);
    // Counter-clockwise from the south-west one, as the box's own corners are.
    const box = [
      [view.box[0], view.box[1]],
      [view.box[2], view.box[1]],
      [view.box[2], view.box[3]],
      [view.box[0], view.box[3]],
    ];
    cornersOfFrame(frame).forEach((corner, i) => near(toPaper(view, corner), box[i]));
  });

  it('puts the frame\'s middle on the middle of the box', () => {
    const view = views[3][1];
    near(toPaper(view, viewFrameOf(view).centre), [(view.box[0] + view.box[2]) / 2, (view.box[1] + view.box[3]) / 2]);
  });

  it('keeps what the frame covered after a move, a scale and a turn, as the plot maps it', () => {
    const view = views[2][1];
    const frame = viewFrameOf(view);
    for (const next of [movedFrame(frame, [37, -12]), scaledFrame(frame, 'ne', [900, 700], true), turnedFrame(frame, [0, 900], null)]) {
      const edit = viewEditOf(view.box, next, true);
      const edited: View = { box: edit.box, centre: edit.centre, scale: edit.scale, twist: edit.twist ?? view.twist };
      cornersOfFrame(next).forEach((corner, i) => near(toPaper(edited, corner), [[view.box[0], view.box[1]], [view.box[2], view.box[1]], [view.box[2], view.box[3]], [view.box[0], view.box[3]]][i], 7));
    }
  });

  it('two views of one sheet give two frames that move on their own', () => {
    const plan: View = { box: [10, 10, 110, 110], centre: [0, 0], scale: 1, twist: 0 };
    const detail: View = { box: [120, 10, 200, 90], centre: [300, 300], scale: 0.25, twist: 0 };
    const [a, b] = [viewFrameOf(plan), viewFrameOf(detail)];
    const movedPlan = movedFrame(a, [50, 50]);
    expect(viewFrameOf(detail)).toEqual(b);
    expect(viewEditOf(plan.box, movedPlan, false).centre).toEqual([50, 50]);
    expect(viewEditOf(detail.box, b, false).centre).toEqual([300, 300]);
    expect(b.width).toBeCloseTo(20);
  });

  it('gives an edit that shows what changed, with the scale of the frame', () => {
    const frame = scaledFrame(viewFrameOf(views[0][1]), 'sw', [440, 240], true);
    const edit = viewEditOf(views[0][1].box, frame, false);
    expect(edit.show).toBe(true);
    expect(edit.twist).toBeUndefined();
    expect(edit.scale).toBeCloseTo(frame.width / 100, 12);
  });

  it('does not set the twist unless the edit turns the view', () => {
    const frame = viewFrameOf(views[2][1]);
    expect(viewEditOf(views[2][1].box, frame, false).twist).toBeUndefined();
    expect(viewEditOf(views[2][1].box, frame, true).twist).toBeCloseTo(Math.PI / 6, 12);
  });
});

describe('page frame gestures', () => {
  const frame: PageFrame = { centre: [100, 50], width: 40, height: 20, angle: 0 };

  it('moves by a vector', () => {
    expect(movedFrame(frame, [5, -5]).centre).toEqual([105, 45]);
  });

  it('keeps the opposite corner where it is when a corner is dragged, with or without the shape', () => {
    const free = scaledFrame(frame, 'ne', [150, 80], false);
    near(cornerOf(free, 'sw'), cornerOf(frame, 'sw'));
    near(cornerOf(free, 'ne'), [150, 80]);
    const kept = scaledFrame(frame, 'ne', [140, 70], true);
    near(cornerOf(kept, 'sw'), cornerOf(frame, 'sw'));
    expect(kept.width / kept.height).toBeCloseTo(2, 9);
  });

  it('keeps the opposite corner on a turned frame too', () => {
    const turned: PageFrame = { ...frame, angle: Math.PI / 5 };
    const scaled = scaledFrame(turned, 'nw', cornerOf(turned, 'nw').map((v, i) => v + [3, -4][i]) as [number, number], false);
    near(cornerOf(scaled, 'se'), cornerOf(turned, 'se'));
    expect(scaled.angle).toBe(turned.angle);
  });

  it('stops at a small frame when a corner is dragged past the opposite one', () => {
    const past = scaledFrame(frame, 'ne', [0, 0], false);
    expect(past.width).toBeGreaterThan(0);
    expect(past.height).toBeGreaterThan(0);
    const kept = scaledFrame(frame, 'ne', [0, 0], true);
    expect(kept.width).toBeGreaterThan(0);
  });

  it('turns so that the top side faces the pointer, in steps with Shift', () => {
    expect(turnedFrame(frame, [100, 200], null).angle).toBeCloseTo(0, 12);
    expect(turnedFrame(frame, [0, 50], null).angle).toBeCloseTo(Math.PI / 2, 12);
    const stepped = turnedFrame(frame, [200, 90], Math.PI / 12).angle;
    expect(stepped / (Math.PI / 12)).toBeCloseTo(Math.round(stepped / (Math.PI / 12)), 9);
    expect(turnedFrame(frame, frame.centre, null)).toBe(frame);
  });

  it('keeps angles within one turn and steps them', () => {
    expect(normalisedAngle(3 * Math.PI)).toBeCloseTo(Math.PI, 12);
    expect(normalisedAngle(2 * Math.PI)).toBe(0);
    expect(steppedAngle(0.3, Math.PI / 12)).toBeCloseTo(Math.PI / 12, 12);
  });

  it('measures how far a point is from an outline', () => {
    const square = [0, 0, 10, 0, 10, 10, 0, 10];
    expect(distanceToPolygon(square, [5, 0])).toBe(0);
    expect(distanceToPolygon(square, [5, 3])).toBe(3);
    expect(distanceToPolygon(square, [13, 14])).toBe(5);
    expect(beyond([0, 0], [0, 10], 5)).toEqual([0, 15]);
  });
});
