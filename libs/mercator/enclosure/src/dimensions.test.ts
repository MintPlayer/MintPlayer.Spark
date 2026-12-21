import { CaseSide, EnclosureCase } from '@mintplayer/mercator-cad';
import { NamedBody, measured, viewLines, type Anchor, type Facing, type Measure, type NamedPrism, type ViewLine } from '@mintplayer/mercator-project3d';
import { prismSolid } from '@mintplayer/mercator-view3d';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PartPrism } from './boards';
import { enclosureSolid, type EnclosureSolid } from './enclosure';
import { boxOf, circle, type Ring } from './rings';
import { withOpening } from './settings';
import { part, plate, rect, stands } from './testing';

// Dimensions on views of a board in its case (docs/mercator_3d_views_PRD.md D17, S6). They are put on lines of the drawn view, as a user
// does. Then something changes, and each dimension measures the same thing again or says that it is lost: never something else. What it
// has to measure is worked out here from the numbers of the case and the board, which know nothing of the names in the solid.

interface Hole {
  readonly key: string;
  readonly x: number;
  readonly y: number;
  readonly diameter: number;
}

interface Model {
  readonly settings: EnclosureCase;
  readonly outline: Ring;
  readonly holes: readonly Hole[];
  readonly parts: readonly PartPrism[];
  readonly placed: readonly [number, number, number, number, number, number];
  /** Where the section goes through, from the front. */
  readonly cut: number;
}

const MODEL: Model = {
  settings: new EnclosureCase(),
  outline: rect(0, 0, 80, 50),
  holes: [
    { key: 'h1', x: 4, y: 4, diameter: 3.2 },
    { key: 'h2', x: 76, y: 4, diameter: 3.2 },
    { key: 'h3', x: 76, y: 46, diameter: 3.2 },
    { key: 'h4', x: 4, y: 46, diameter: 3.2 },
  ],
  parts: [part('J1', rect(-1, 20, 6, 29), 1.65, 4.9), part('U1', rect(30, 20, 40, 30), 1.65, 3), part('C1', rect(50, 20, 58, 28), 1.65, 12)],
  placed: [1, 0, 0, 1, 0, 0],
  cut: 25,
};
const BOARD = { design: 'drawings/a', board: 1 };

const FRONT: Facing = { right: [1, 0, 0], up: [0, 0, 1], forward: [0, 1, 0], origin: [0, 0, 0] };
const TOP: Facing = { right: [1, 0, 0], up: [0, 1, 0], forward: [0, 0, -1], origin: [0, 0, 0] };

interface Scene {
  readonly model: Model;
  readonly solid: EnclosureSolid;
  readonly bodies: ReadonlyMap<string, NamedBody>;
}

function sceneOf(model: Model, cut: boolean): Scene {
  const body = { ...plate(80, 50, model.parts), outlines: [model.outline], holes: model.holes };
  const solid = enclosureSolid({ settings: model.settings, boards: [stands(1, body, model.placed)], stacks: [], shapes: [], lidShapes: [], floorShapes: [] });
  const bodies = new Map<string, NamedBody>();
  const add = (key: string, prisms: readonly (NamedPrism & { readonly cut?: boolean })[], place?: Float64Array): void => {
    const { positions, indices } = prismSolid(prisms);
    if (indices.length > 0) bodies.set(key, new NamedBody(key, { name: key, positions, indices, ...(place ? { place } : {}) }, prisms));
  };
  const section: NamedPrism & { cut: true } = { name: 'section', ring: rect(-500, -500, 500, model.cut), z0: -500, z1: 500, cut: true };
  add('case', [...solid.made!.case, ...(cut ? [section] : [])]);
  if (!cut) add('lid', solid.made!.lid);
  const place = Float64Array.from(solid.boards[0].matrix);
  add('board', [{ name: 'plate', ring: model.outline, z0: 0, z1: 1.6 }, ...model.holes.map(({ key, x, y, diameter }) => ({ name: key, ring: circle(x, y, diameter / 2), z0: 0, z1: 1.6, cut: true }))], place);
  for (const { designator, ring, z0, z1 } of model.parts) add(designator, [{ name: 'body', ring, z0, z1 }], place);
  return { model, solid, bodies };
}

/** The scene whole, for the front and the top view, and cut for the section. */
interface Scenes {
  readonly whole: Scene;
  readonly cut: Scene;
}
const scenesOf = (model: Model): Scenes => ({ whole: sceneOf(model, false), cut: sceneOf(model, true) });

type Look = 'front' | 'top' | 'section';
const facingOf = (look: Look): Facing => (look === 'top' ? TOP : FRONT);
const sceneFor = (scenes: Scenes, look: Look): Scene => (look === 'section' ? scenes.cut : scenes.whole);

const drawn = new Map<string, readonly ViewLine[]>();
/** The line of a body at a place on the sheet, and what holds on to it. */
function pick(scenes: Scenes, look: Look, body: string, x: number, y: number): Anchor {
  const { bodies } = sceneFor(scenes, look);
  const facing = facingOf(look);
  // The case is in the way of the board on the front view, so a body is drawn by itself, as when the others are off.
  const key = `${look} ${body}`;
  const named = bodies.get(body)!;
  const lines = drawn.get(key) ?? viewLines([named.body], facing);
  drawn.set(key, lines);
  const near = lines
    .map((line) => {
      const [dx, dy] = [line.bx - line.ax, line.by - line.ay];
      const t = Math.max(0, Math.min(1, ((x - line.ax) * dx + (y - line.ay) * dy) / (dx * dx + dy * dy)));
      return { line, far: Math.hypot(line.ax + t * dx - x, line.ay + t * dy - y) };
    })
    .filter(({ far }) => far < 0.05)
    .sort((p, q) => Number(p.line.hidden) - Number(q.line.hidden) || p.far - q.far);
  for (const { line } of near) {
    const anchor = named.line(line, facing);
    if (anchor !== null) return anchor;
  }
  throw new Error(`Nothing to hold on to at ${x}, ${y} of ${body} in the ${look} view; ${near.length} lines there.`);
}

interface Dimension {
  readonly what: string;
  readonly look: Look;
  readonly how: Measure['how'];
  /** Where the user picks: a body, and a place on the sheet. */
  readonly picks: (scene: Scene) => readonly (readonly [string, number, number])[];
  /** What it has to be; null when the thing isn't there. */
  readonly truth: (scene: Scene) => number | null;
}

const outside = ({ solid }: Scene) => boxOf([solid.made!.outside])!;
const inside = ({ solid }: Scene) => boxOf([solid.made!.inside])!;
const opening = ({ solid }: Scene, connector: string) => solid.made!.openings.find((one) => one.connector === connector) ?? null;
const holeOf = ({ model }: Scene, key: string) => model.holes.find((hole) => hole.key === key) ?? null;
const partOf = ({ model }: Scene, designator: string) => model.parts.find((one) => one.designator === designator) ?? null;
/** A place on the board, in the case. */
const onBoard = ({ solid }: Scene, x: number, y: number, z: number): readonly [number, number, number] => {
  const m = solid.boards[0].matrix;
  return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
};
/** Whether the board still lies as it was: a dimension across its width isn't one when it is turned. */
const straight = ({ model }: Scene): boolean => model.placed[1] === 0;
const lidPost = (scene: Scene, right: boolean, back: boolean) => {
  const [x0, y0, x1, y1] = outside(scene);
  const near = scene.solid.made!.posts.filter(({ board }) => board === null).filter(({ x, y }) => Math.abs(x - (right ? x1 : x0)) < 12 && Math.abs(y - (back ? y1 : y0)) < 12);
  return near[0] ?? null;
};
const boardPost = (scene: Scene, key: string) => {
  const hole = holeOf(scene, key);
  if (hole === null) return null;
  const [x, y] = onBoard(scene, hole.x, hole.y, 0);
  return scene.solid.made!.posts.find((post) => post.board !== null && Math.hypot(post.x - x, post.y - y) < 1e-6) ?? null;
};

const DIMENSIONS: readonly Dimension[] = [
  { what: 'the width of the case', look: 'front', how: 'across', picks: (s) => [['case', outside(s)[0], 10], ['case', outside(s)[2], 10]], truth: (s) => outside(s)[2] - outside(s)[0] },
  { what: 'the height of the case', look: 'front', how: 'up', picks: (s) => [['case', 40, 0], ['case', 40, s.solid.made!.lidBottom]], truth: (s) => s.solid.made!.lidBottom },
  { what: 'the height with the lid', look: 'front', how: 'up', picks: (s) => [['case', 40, 0], ['lid', 40, s.solid.made!.top]], truth: (s) => s.solid.made!.top },
  { what: 'the depth of the case', look: 'top', how: 'up', picks: (s) => [['case', 40, outside(s)[1]], ['case', 40, outside(s)[3]]], truth: (s) => outside(s)[3] - outside(s)[1] },
  { what: 'the thickness of the left wall', look: 'section', how: 'across', picks: (s) => [['case', outside(s)[0], 3], ['case', inside(s)[0], 3]], truth: (s) => inside(s)[0] - outside(s)[0] },
  { what: 'the thickness of the floor', look: 'section', how: 'up', picks: () => [['case', 40, 0], ['case', 40, 2]], truth: (s) => s.model.settings.floor },
  {
    what: 'the height of the opening of J1',
    look: 'section',
    how: 'up',
    picks: (s) => [['case', outside(s)[0] + 1, opening(s, 'J1')!.z0], ['case', outside(s)[0] + 1, opening(s, 'J1')!.z1]],
    // The section goes through it only at its side.
    truth: (s) => {
      const own = opening(s, 'J1');
      return own === null || own.side !== CaseSide.Left ? null : own.z1 - own.z0;
    },
  },
  { what: 'how high the opening of J1 begins', look: 'section', how: 'up', picks: (s) => [['case', 40, 0], ['case', outside(s)[0] + 1, opening(s, 'J1')!.z0]], truth: (s) => opening(s, 'J1')?.z0 ?? null },
  {
    what: 'the air between the wall and the board',
    look: 'section',
    how: 'across',
    picks: (s) => [['case', inside(s)[0], 3], ['board', onBoard(s, 0, 0, 0)[0], onBoard(s, 0, 0, 0.8)[2]]],
    truth: (s) => (straight(s) ? onBoard(s, 0, 25, 0)[0] - inside(s)[0] : null),
  },
  { what: 'the width of the board', look: 'top', how: 'across', picks: () => [['board', 0, 25], ['board', 80, 25]], truth: (s) => (straight(s) ? boxOf([s.model.outline])![2] - boxOf([s.model.outline])![0] : null) },
  { what: 'the thickness of the board', look: 'front', how: 'up', picks: (s) => [['board', 40, onBoard(s, 0, 0, 0)[2]], ['board', 40, onBoard(s, 0, 0, 1.6)[2]]], truth: () => 1.6 },
  { what: 'the diameter of h1', look: 'top', how: 'diameter', picks: () => [['board', 5.6, 4]], truth: (s) => holeOf(s, 'h1')?.diameter ?? null },
  { what: 'the diameter of h2', look: 'top', how: 'diameter', picks: () => [['board', 77.6, 4]], truth: (s) => holeOf(s, 'h2')?.diameter ?? null },
  { what: 'from the edge of the board to h1', look: 'top', how: 'across', picks: () => [['board', 0, 25], ['board', 5.6, 4]], truth: (s) => (straight(s) && holeOf(s, 'h1') ? holeOf(s, 'h1')!.x - boxOf([s.model.outline])![0] : null) },
  {
    what: 'from h1 to h3',
    look: 'top',
    how: 'up',
    picks: () => [['board', 5.6, 4], ['board', 77.6, 46]],
    truth: (s) => {
      const [one, other] = [holeOf(s, 'h1'), holeOf(s, 'h3')];
      return one === null || other === null ? null : Math.abs(onBoard(s, other.x, other.y, 0)[1] - onBoard(s, one.x, one.y, 0)[1]);
    },
  },
  {
    what: 'the post under h2',
    look: 'top',
    how: 'diameter',
    picks: (s) => [['case', 76 + boardPost(s, 'h2')!.radius, 4]],
    truth: (s) => (boardPost(s, 'h2') === null ? null : boardPost(s, 'h2')!.radius * 2),
  },
  {
    what: 'between the two front screws of the lid',
    look: 'top',
    how: 'across',
    picks: (s) => [false, true].map((right) => ['case', lidPost(s, right, false)!.x, lidPost(s, right, false)!.y + 2] as const),
    truth: (s) => (lidPost(s, false, false) && lidPost(s, true, false) ? lidPost(s, true, false)!.x - lidPost(s, false, false)!.x : null),
  },
  {
    what: 'between the two right screws of the lid',
    look: 'top',
    how: 'up',
    picks: (s) => [false, true].map((back) => ['case', lidPost(s, true, back)!.x, lidPost(s, true, back)!.y + 2] as const),
    truth: (s) => (lidPost(s, true, false) && lidPost(s, true, true) ? lidPost(s, true, true)!.y - lidPost(s, true, false)!.y : null),
  },
  { what: 'how high C1 is over the board', look: 'front', how: 'up', picks: (s) => [['board', 40, onBoard(s, 0, 0, 1.6)[2]], ['C1', 54, onBoard(s, 0, 0, 12)[2]]], truth: (s) => (partOf(s, 'C1') ? partOf(s, 'C1')!.z1 - 1.6 : null) },
  { what: 'from J1 to U1', look: 'top', how: 'across', picks: () => [['J1', 6, 24], ['U1', 30, 24]], truth: (s) => (straight(s) && partOf(s, 'J1') && partOf(s, 'U1') ? Math.abs(boxOf([partOf(s, 'U1')!.ring])![0] - boxOf([partOf(s, 'J1')!.ring])![2]) : null) },
  { what: 'the width of C1', look: 'top', how: 'across', picks: () => [['C1', 50, 24], ['C1', 58, 24]], truth: (s) => (straight(s) && partOf(s, 'C1') ? 8 : null) },
];

const settings = (change: Partial<EnclosureCase>) => (model: Model): Model => ({ ...model, settings: Object.assign(new EnclosureCase(), model.settings, change) });
const moved = (designator: string, ring: Ring) => (model: Model): Model => ({ ...model, parts: model.parts.map((one) => (one.designator === designator ? { ...one, ring } : one)) });
const holes = (change: (all: readonly Hole[]) => readonly Hole[]) => (model: Model): Model => ({ ...model, holes: change(model.holes) });
const without = (designator: string) => (model: Model): Model => ({ ...model, parts: model.parts.filter((one) => one.designator !== designator) });
const both = (...changes: readonly ((model: Model) => Model)[]) => (model: Model): Model => changes.reduce((now, change) => change(now), model);

const CHANGES: readonly (readonly [string, (model: Model) => Model])[] = [
  ['nothing', (model) => model],
  ['J1 moves along its edge', moved('J1', rect(-1, 23, 6, 32))],
  ['J1 moves to the front', moved('J1', rect(20, -1, 29, 6))],
  ['J1 goes', without('J1')],
  ['another connector comes before J1', (model) => ({ ...model, parts: [part('J0', rect(-1, 34, 6, 43), 1.65, 4.9), ...model.parts] })],
  ['h1 gets larger', holes((all) => all.map((hole) => (hole.key === 'h1' ? { ...hole, diameter: 4.3 } : hole)))],
  ['h1 goes', holes((all) => all.slice(1))],
  ['h1 goes and another comes at the end', holes((all) => [...all.slice(1), { key: 'h5', x: 40, y: 45, diameter: 2.7 }])],
  ['the holes come in another order', holes((all) => [...all].reverse())],
  ['h1 and h3 change places', holes((all) => all.map((hole) => (hole.key === 'h1' ? { ...hole, x: 76, y: 46 } : hole.key === 'h3' ? { ...hole, x: 4, y: 4 } : hole)))],
  ['C1 goes', without('C1')],
  ['the parts come in another order', (model) => ({ ...model, parts: [...model.parts].reverse() })],
  ['U1 moves past J1', moved('U1', rect(8, 40, 18, 48))],
  ['the walls get thicker', settings({ wall: 3.2 })],
  ['the floor gets thicker', settings({ floor: 3.5 })],
  ['the lid gets thicker', settings({ lid: 4 })],
  ['the case gets a height', settings({ height: 34 })],
  ['the corners become sharp', settings({ radius: 0 })],
  ['the corners become rounder', settings({ radius: 8 })],
  ['the lid gets two screws', settings({ lidScrews: 2 })],
  ['the lid gets no screws', settings({ lidScrews: 0 })],
  ['the board gets no posts', settings({ posts: false })],
  ['the opening of J1 gets a size', (model) => ({ ...model, settings: withOpening(model.settings, { ...BOARD, connector: 'J1' }, { width: 16, height: 8 }) })],
  ['the board gets larger', (model) => ({ ...model, outline: rect(0, 0, 100, 60) })],
  ['the board gets deeper than wide', (model) => ({ ...model, outline: rect(0, 0, 80, 120) })],
  ['the board starts at another corner', (model) => ({ ...model, outline: [80, 0, 80, 50, 0, 50, 0, 0] })],
  ['the board is drawn the other way round', (model) => ({ ...model, outline: [0, 0, 0, 50, 80, 50, 80, 0] })],
  ['the board gets a notch', (model) => ({ ...model, outline: [0, 0, 80, 0, 80, 50, 45, 50, 45, 45, 35, 45, 35, 50, 0, 50] })],
  ['the board is turned in the case', (model) => ({ ...model, placed: [0, 1, -1, 0, 60, 0] })],
  ['the section goes elsewhere', (model) => ({ ...model, cut: 27 })],
  ['the section misses J1', (model) => ({ ...model, cut: 38 })],
  ['a part takes the place of a screw of the lid', both(settings({ radius: 3 }), (model) => ({ ...model, parts: [...model.parts, part('U9', rect(74, -9, 90, 8), 1.65, 6)] }))],
  ['much at once', both(moved('J1', rect(-1, 22, 6, 31)), holes((all) => all.slice(1)), without('U1'), settings({ wall: 2.6, lidScrews: 2, height: 30 }))],
];

describe('dimensions on views of a board in its case', () => {
  let measures: (Measure & { readonly of: Dimension })[];
  beforeAll(() => {
    const first = scenesOf(MODEL);
    measures = DIMENSIONS.map((of) => {
      const [from, to] = of.picks(sceneFor(first, of.look)).map((at) => pick(first, of.look, ...at));
      return { how: of.how, from, ...(to ? { to } : {}), of };
    });
  });

  it.each(CHANGES)('measure the same thing or are lost when %s', (_name, change) => {
    const scenes = scenesOf(change(MODEL));
    const lost: string[] = [];
    for (const { of, ...measure } of measures) {
      const scene = sceneFor(scenes, of.look);
      // A dimension is stored with the drawing, so what holds on has to survive that.
      const value = measured(JSON.parse(JSON.stringify(measure)) as Measure, scene.bodies, facingOf(of.look));
      const truth = of.truth(scene);
      if (value === null) {
        if (truth !== null) lost.push(of.what);
      } else expect(`${of.what}: ${value.toFixed(3)}`).toBe(`${of.what}: ${truth?.toFixed(3) ?? 'nothing'}`);
    }
    expect(lost).toMatchSnapshot();
  });
});
