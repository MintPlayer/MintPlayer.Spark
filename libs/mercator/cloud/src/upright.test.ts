import { mat4Identity, stripBox, stripFrame, type Vec3 } from '@mintplayer/mercator-view3d';
import { describe, expect, it } from 'vitest';
import { random } from './testing';
import { UprightPoints } from './upright';

const FAR: Vec3 = [150_000, 170_000, 20];

describe('UprightPoints', () => {
  it('has the places of a wall, and none of the floor and the ceiling before it', () => {
    const next = random(7);
    const positions = new Float32Array(3 * 60_000);
    for (let i = 0; i < 60_000; i++) {
      // A wall along x of 4 by 3 m; before it a floor and a ceiling.
      const [x, other] = [4 * next(), next()];
      positions.set(i % 3 === 0 ? [x, 0, 3 * other] : [x, -0.3 * other, i % 3 === 1 ? 0.01 : 2.99], 3 * i);
    }
    const box = stripBox({ from: [FAR[0], FAR[1]], to: [FAR[0] + 4, FAR[1]], front: 0.3, back: 0.3, low: FAR[2], high: FAR[2] + 3 });
    const upright = new UprightPoints(stripFrame(box, true), 0.02);
    upright.add({ origin: FAR, positions }, mat4Identity());
    const { x, y } = upright.places();
    expect(x.length).toBeGreaterThan(190);
    // The wall is 0.3 from the frame's corner.
    for (const one of y) expect(Math.abs(one - 0.3)).toBeLessThan(0.02);
  });
});
