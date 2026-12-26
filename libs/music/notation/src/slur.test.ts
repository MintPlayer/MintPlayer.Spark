import { routeSlur, type SlurNote } from './slur';

const note = (x: number, top: number, stem = -1): SlurNote => ({ x, headTop: top, headBottom: top + 10, top, bottom: top + 45, stem });

it('passes over a note that stands out between its ends', () => {
  const arc = routeSlur({ from: note(0, 100), to: note(200, 100), between: [note(100, 60)], left: 0, right: 200, staffTop: 80, side: -1 });
  // The curve's height halfway.
  expect((arc.y0 + arc.y1) / 2 - 0.75 * arc.height).toBeLessThan(60);
});

it('runs over the whole line when both ends are elsewhere', () => {
  const arc = routeSlur({ from: null, to: null, between: [note(100, 50)], left: 20, right: 300, staffTop: 80, side: -1 });
  expect([arc.x0, arc.x1]).toEqual([20, 300]);
  expect(arc.y0).toBeLessThan(50);
  expect(arc.y1).toBe(arc.y0);
});
