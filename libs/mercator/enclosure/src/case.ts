import { BoardStand, CaseOutline, CaseSide, type EnclosureCase } from '@mintplayer/mercator-cad';
import type { Prism } from '@mintplayer/mercator-view3d';
import { fastenerFor, fastenerForHole, SCREW_PLAY, type Fastener } from './fasteners';
import { openingsFor, REACH, waysOut, type Opening, type Walls } from './openings';
import type { PlanBoard, PlanPart } from './plan';
import { boardKey, type BoardName, type StandingBoard } from './poses';
import { boxOf, circle, distanceTo, edgesOf, fromEdge, holds, offset, pointsOf, roundedBox, type Box2, type Point2, type Ring } from './rings';

// The case of an enclosure (docs/mercator_multi_board_PRD.md D20): a floor with walls, posts for the boards and the lid's screws, and a lid with a lip that goes
// down into it. Both are upright blocks that are added and cut one after another, so prismSolid makes a closed solid of each.

/** What the user drew in the enclosure's drawing. */
export interface DrawnShapes {
  /** The closed shape that gives the outline; null when there is none. */
  readonly outline: Ring | null;
  /** Closed shapes that go through the lid, and through the floor. */
  readonly lid: readonly Ring[];
  readonly floor: readonly Ring[];
}

export type CaseProblemKind =
  /** The outline should come from a drawn shape, and there is none: the case is a box round the boards. */
  | 'shape'
  /** There is no room for one of the lid's screws. */
  | 'lid-screw'
  /** Something stands where a post should be, or the board is too low above the floor for what holds the screw. */
  | 'post-room'
  | 'post-low'
  /** A connector stays too far behind its opening. */
  | 'reach'
  /** Something touches the case, the lid, or another board; a post stands under a part. */
  | 'touches-case'
  | 'touches-lid'
  | 'touches-board'
  | 'touches-post';

/**
 * Whether a problem is an error or a warning (docs/mercator_multi_board_PRD.md D50): what can't be made or put together is an error; a case without the
 * shape it should take, which is a box meanwhile, and a connector that stays behind its opening are warnings.
 */
export const problemSeverity = (kind: CaseProblemKind): 'error' | 'warning' => (kind === 'shape' || kind === 'reach' ? 'warning' : 'error');

export interface CaseProblem {
  readonly kind: CaseProblemKind;
  readonly board?: BoardName;
  /** The part's designator; empty for the board itself. */
  readonly part?: string;
  readonly other?: BoardName & { readonly part: string };
  /** How much, in mm: how far a connector stays behind, or how deep two things are in each other. */
  readonly amount?: number;
  /** How many there are of it. */
  readonly count?: number;
  readonly at?: readonly [number, number, number];
}

export interface CasePost {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly z1: number;
  /** The board that rests on it; null for a post of the lid. */
  readonly board: BoardName | null;
}

export interface BuiltCase {
  readonly outside: Ring;
  readonly inside: Ring;
  /** The top of the floor, the underside of the lid and its top. */
  readonly floorTop: number;
  readonly lidBottom: number;
  readonly top: number;
  readonly case: readonly Prism[];
  readonly lid: readonly Prism[];
  readonly openings: readonly Opening[];
  readonly posts: readonly CasePost[];
  readonly problems: readonly CaseProblem[];
}

/** What stays of the floor under a hole that goes into it. */
const BOTTOM = 0.8;
/** How thick the lid's lip is. */
const LIP = 1.6;
/** Air between a post and what stands beside it, and over the highest part. */
const BESIDE = 0.3;
const ABOVE = 1;
/** What stays between a lid post's hole and the inside of the wall. */
const RIM = 0.4;
/** What an outline that was moved may be off: its points are on a grid. */
const CLOSE = 1e-3;
/** An empty case is this high inside. */
const EMPTY = 20;

const levelOnPosts = ({ stand, body }: StandingBoard): boolean => stand === BoardStand.Flat && body.holes.length > 0;

/** How far above the floor a board must be at least, so its posts hold the screws: the hole may go into the floor. */
export function leastUnder(settings: EnclosureCase, boards: readonly StandingBoard[]): number {
  if (!settings.posts || settings.model !== null) return 0;
  const depths = boards.filter(levelOnPosts).flatMap(({ body }) => body.holes.map(({ diameter }) => fastenerForHole(diameter, settings.fastening)?.depth ?? 0));
  return Math.max(0, ...depths.map((depth) => depth - Math.max(0, settings.floor - BOTTOM)));
}

const insetOf = ({ hole }: Fastener): number => hole / 2 + RIM;

/** A place for a screw, by the name of that place: a number would go to another screw when one has no room. */
interface LidPlace {
  readonly at: Point2;
  readonly name: string;
}

/** Where the lid's screws go: in the corners of the room in the case, or in the middle of its two ends. */
function lidScrewPlaces(cavity: Ring, screws: number, fastener: Fastener): LidPlace[] {
  const line = screws >= 2 ? offset(cavity, -insetOf(fastener)) : null;
  const box = line === null ? null : boxOf([line]);
  if (line === null || box === null) return [];
  const [x0, y0, x1, y1] = box;
  const [mx, my] = [(x0 + x1) / 2, (y0 + y1) / 2];
  const wanted: readonly (readonly [string, Point2])[] =
    screws >= 4
      ? [['front left', [x0, y0]], ['front right', [x1, y0]], ['back right', [x1, y1]], ['back left', [x0, y1]]]
      : x1 - x0 >= y1 - y0
        ? [['left', [x0, my]], ['right', [x1, my]]]
        : [['front', [mx, y0]], ['back', [mx, y1]]];
  const edges = edgesOf(line);
  return wanted.map(([name, place]) => {
    let best = { distance: Infinity, at: place };
    for (const edge of edges) {
      const { distance, at } = fromEdge(edge, place);
      if (distance < best.distance) best = { distance, at: [edge.from[0] + edge.along[0] * at, edge.from[1] + edge.along[1] * at] };
    }
    return { at: best.at, name };
  });
}

const everything = (boards: readonly PlanBoard[]): PlanPart[] => boards.flatMap(({ plate, parts }) => [plate, ...parts]);

/** Whether something stands within a distance of a place. */
const taken = (things: readonly PlanPart[], [x, y]: Point2, room: number): boolean => things.some(({ ring }) => distanceTo(ring, x, y) < room - CLOSE);

/** What of an outline stays within a box in these ways. */
const heldIn = (ring: Ring, [x0, y0, x1, y1]: Box2, ways: readonly Point2[]): Ring => {
  const on = (along: 0 | 1, sign: 1 | -1): boolean => ways.some((way) => way[along] * sign > 0.7);
  const between = (value: number, least: number, most: number): number => Math.max(least, Math.min(most, value));
  const [left, right] = [on(0, -1) ? x0 : -Infinity, on(0, 1) ? x1 : Infinity];
  const [front, back] = [on(1, -1) ? y0 : -Infinity, on(1, 1) ? y1 : Infinity];
  return ring.map((value, at) => (at % 2 === 0 ? between(value, left, right) : between(value, front, back)));
};

/**
 * The room in a box round the boards. A part that sticks out makes it larger; a connector doesn't in the way it comes out. Its leads always do: of a board
 * that stands on its edge they stick out at the back.
 */
function roomRound(settings: EnclosureCase, boards: readonly PlanBoard[]): Box2 | null {
  const rings = boards.flatMap(({ board, plate, parts, connectors }) => {
    const own = boxOf([plate.ring])!;
    const ways = new Map(connectors.map((connector) => [connector.designator, waysOut(settings.openings, board, connector)] as const));
    return [plate.ring, ...parts.map(({ designator, lead, ring }) => (lead ? ring : heldIn(ring, own, ways.get(designator) ?? [])))];
  });
  const box = boxOf(rings);
  if (box === null) return null;
  const { clearance, wall, radius, lidScrews } = settings;
  const room: [number, number, number, number] = [box[0] - clearance, box[1] - clearance, box[2] + clearance, box[3] + clearance];
  const ringOf = (): Ring => roundedBox(room, Math.max(0, radius - wall));
  const fastener = fastenerFor(settings.lidScrew, settings.fastening);
  const around = fastener.post / 2 + BESIDE;
  const things = everything(boards);
  if (lidScrews < 2 || lidScrewPlaces(ringOf(), lidScrews, fastener).every(({ at }) => !taken(things, at, around))) return room;

  // The posts of the lid need room beside the boards. The sides that a connector comes out of stay where they are.
  const grow = insetOf(fastener) + around - clearance;
  const walls: Walls = { cavity: ringOf(), wall, inwards: 0, floorTop: settings.floor, lidBottom: Infinity };
  const used = new Set(openingsFor(settings, boards, walls).map(({ side }) => side));
  const sideways = [CaseSide.Left, CaseSide.Right];
  const lengthways = [CaseSide.Front, CaseSide.Back];
  const wide = room[2] - room[0] >= room[3] - room[1];
  const ways = lidScrews < 4 ? [wide ? sideways : lengthways] : wide ? [sideways, lengthways] : [lengthways, sideways];
  const free = ways.find((sides) => !sides.some((side) => used.has(side))) ?? ways.flat().filter((side) => !used.has(side));
  if (free.includes(CaseSide.Left)) room[0] -= grow;
  if (free.includes(CaseSide.Front)) room[1] -= grow;
  if (free.includes(CaseSide.Right)) room[2] += grow;
  if (free.includes(CaseSide.Back)) room[3] += grow;
  return room;
}

/** The outside and the inside of the walls. */
function wallsOf(settings: EnclosureCase, boards: readonly PlanBoard[], drawn: Ring | null): { readonly outside: Ring; readonly inside: Ring } | null {
  const { wall, clearance, radius } = settings;
  if (settings.outline !== CaseOutline.Boards && drawn !== null) {
    const inside = settings.outline === CaseOutline.Inside ? offset(drawn, 0) : offset(drawn, settings.outline === CaseOutline.Edge ? clearance : -wall);
    const outside = settings.outline === CaseOutline.Outside ? offset(drawn, 0) : inside === null ? null : offset(inside, wall);
    if (inside !== null && outside !== null) return { outside, inside };
  }
  const room = roomRound(settings, boards);
  if (room === null) return null;
  const [x0, y0, x1, y1] = room;
  return { inside: roundedBox(room, Math.max(0, radius - wall)), outside: roundedBox([x0 - wall, y0 - wall, x1 + wall, y1 + wall], radius) };
}

/** Of the closed shapes of a drawing the one that gives a case its outline: the one that was picked, or else the largest that holds the middle of every board. */
export function outlineShape(shapes: readonly { readonly handle: string; readonly ring: Ring }[], picked: string, boards: readonly PlanBoard[]): { readonly handle: string; readonly ring: Ring } | null {
  const chosen = picked === '' ? undefined : shapes.find(({ handle }) => handle === picked);
  if (chosen !== undefined) return chosen;
  const middles = boards.flatMap(({ plate }) => {
    const box = boxOf([plate.ring]);
    return box === null ? [] : [[(box[0] + box[2]) / 2, (box[1] + box[3]) / 2] as const];
  });
  const size = (ring: Ring): number => {
    const box = boxOf([ring]);
    return box === null ? 0 : (box[2] - box[0]) * (box[3] - box[1]);
  };
  return shapes.filter(({ ring }) => middles.every(([x, y]) => holds(ring, x, y))).sort((a, b) => size(b.ring) - size(a.ring))[0] ?? null;
}

/** The case that the numbers give round the boards as they stand; null when there is nothing to make one round. */
export function buildCase(settings: EnclosureCase, boards: readonly PlanBoard[], drawn: DrawnShapes): BuiltCase | null {
  const made = wallsOf(settings, boards, drawn.outline);
  if (made === null) return null;
  const { outside, inside } = made;
  const problems: CaseProblem[] = [];
  if (settings.outline !== CaseOutline.Boards && drawn.outline === null) problems.push({ kind: 'shape' });

  const things = everything(boards);
  const floorTop = settings.floor;
  const highest = Math.max(floorTop, ...things.map(({ z1 }) => z1));
  // The lip stays above the boards that lie; it makes way for one that stands, as for any high part.
  const highestPlate = Math.max(floorTop, ...boards.filter(({ board }) => board.stand === BoardStand.Flat).map(({ plate }) => plate.z1));
  const lidBottom = settings.height > 0 ? floorTop + settings.height : boards.length === 0 ? floorTop + EMPTY : Math.max(highest + ABOVE, highestPlate + settings.lip + BESIDE);
  const top = lidBottom + settings.lid;
  // A lid that was set lower than its lip needs has a shorter one: it doesn't reach down to a board.
  const lip = Math.max(0, Math.min(settings.lip, lidBottom - highestPlate - BESIDE));
  const walls: Walls = { cavity: inside, wall: settings.wall, inwards: settings.slack + LIP + BESIDE, floorTop, lidBottom };
  const openings = openingsFor(settings, boards, walls);
  for (const { design, board, connector, gap } of openings) if (gap > REACH) problems.push({ kind: 'reach', board: { design, board }, part: connector, amount: gap });

  // The lid's screws.
  const lidScrew = fastenerFor(settings.lidScrew, settings.fastening);
  const wanted = lidScrewPlaces(inside, settings.lidScrews, lidScrew);
  const lidPosts = wanted.filter(({ at }) => !taken(things, at, lidScrew.post / 2 + BESIDE));
  if (wanted.length > lidPosts.length || (settings.lidScrews >= 2 && wanted.length === 0)) problems.push({ kind: 'lid-screw', count: Math.max(1, wanted.length - lidPosts.length) });

  // The boards' screws: under the lowest board of each group.
  const boardPosts: (CasePost & { readonly fastener: Fastener; readonly name?: string })[] = [];
  for (const { board, plate, holes } of settings.posts ? boards : []) {
    if (board.level !== 0) continue;
    const name = { design: board.design, board: board.board };
    let [blocked, low] = [0, 0];
    for (const { x, y, diameter, key } of holes) {
      const fastener = fastenerForHole(diameter, settings.fastening);
      if (fastener === null) continue;
      const under = things.filter(({ z1 }) => z1 <= plate.z0 + 1e-6);
      const own = boards.find((one) => one.board === board)!.parts;
      if (taken(under.filter((thing) => !own.includes(thing)), [x, y], fastener.post / 2)) {
        blocked++;
        continue;
      }
      if (plate.z0 - BOTTOM < fastener.depth - 1 - 1e-6) low++;
      boardPosts.push({ x, y, radius: fastener.post / 2, z1: plate.z0, board: name, fastener, ...(key === undefined ? {} : { name: `${boardKey(board)} ${key}` }) });
    }
    if (blocked > 0) problems.push({ kind: 'post-room', board: name, count: blocked });
    if (low > 0) problems.push({ kind: 'post-low', board: name, count: low });
  }

  const named = (what: string, name: string | undefined): Pick<Prism, 'name'> => (name === undefined ? {} : { name: `${what} ${name}` });
  const hole = (x: number, y: number, z1: number, { hole: width, depth }: Fastener): Prism => ({ ring: circle(x, y, width / 2), z0: Math.max(BOTTOM, z1 - depth), z1, cut: true });
  const inWalls = openings.filter(({ side }) => side !== CaseSide.Lid && side !== CaseSide.Floor);
  const through = (side: CaseSide): Ring[] => openings.filter((opening) => opening.side === side).map(({ ring }) => ring);
  const body: Prism[] = [
    { ring: outside, z0: 0, z1: lidBottom, name: 'outside' },
    { ring: inside, z0: floorTop, z1: lidBottom, cut: true, name: 'inside' },
    ...inWalls.map((opening): Prism => ({ ring: opening.ring, z0: opening.z0, z1: opening.z1, cut: true, ...named('opening', `${boardKey(opening)} ${opening.connector}`) })),
    ...boardPosts.map(({ x, y, radius, z1, name }): Prism => ({ ring: circle(x, y, radius), z0: 0, z1, ...named('post', name) })),
    ...lidPosts.map(({ at: [x, y], name }): Prism => ({ ring: circle(x, y, lidScrew.post / 2), z0: 0, z1: lidBottom, ...named('lid post', name) })),
    ...boardPosts.map(({ x, y, z1, fastener, name }): Prism => ({ ...hole(x, y, z1, fastener), ...named('hole in post', name) })),
    ...lidPosts.map(({ at: [x, y], name }): Prism => ({ ...hole(x, y, lidBottom, lidScrew), ...named('hole in lid post', name) })),
    ...[...drawn.floor, ...through(CaseSide.Floor)].map((ring): Prism => ({ ring, z0: 0, z1: floorTop, cut: true })),
  ];

  const cover: Prism[] = [{ ring: outside, z0: lidBottom, z1: top, name: 'lid' }];
  const lipBottom = lidBottom - lip;
  const lipOutside = lip < BESIDE ? null : offset(inside, -settings.slack);
  const lipInside = lipOutside === null ? null : offset(inside, -settings.slack - LIP);
  if (lipOutside !== null) {
    const free = (ring: Ring): Prism => ({ ring, z0: lipBottom, z1: lidBottom, cut: true });
    cover.push({ ring: lipOutside, z0: lipBottom, z1: lidBottom, name: 'lip' });
    if (lipInside !== null) cover.push(free(lipInside));
    // The lip makes way for the posts, for the openings that come up to it, and for what stands high beside the wall.
    const clear = lipInside === null ? null : offset(lipInside, -BESIDE);
    const high = things.filter(({ ring, z1 }) => z1 > lipBottom - BESIDE && (clear === null || pointsOf(ring).some(([x, y]) => !holds(clear, x, y))));
    cover.push(
      ...lidPosts.map(({ at: [x, y] }) => free(circle(x, y, lidScrew.post / 2 + settings.slack))),
      ...inWalls.filter(({ z1 }) => z1 > lipBottom).map(({ ring }) => free(ring)),
      ...high.flatMap(({ ring }): Prism[] => {
        const round = offset(ring, BESIDE + settings.slack);
        return round === null ? [] : [free(round)];
      }),
    );
  }
  cover.push(
    ...lidPosts.map(({ at: [x, y], name }): Prism => ({ ring: circle(x, y, (lidScrew.screw + SCREW_PLAY) / 2), z0: lipBottom, z1: top, cut: true, ...named('screw', name) })),
    ...[...drawn.lid, ...through(CaseSide.Lid)].map((ring): Prism => ({ ring, z0: lipBottom, z1: top, cut: true })),
  );

  const posts: CasePost[] = [
    ...boardPosts.map(({ x, y, radius, z1, board }) => ({ x, y, radius, z1, board })),
    ...lidPosts.map(({ at: [x, y] }) => ({ x, y, radius: lidScrew.post / 2, z1: lidBottom, board: null })),
  ];
  return { outside, inside, floorTop, lidBottom, top, case: body, lid: cover, openings, posts, problems };
}

/** Whether two names are of the same board. */
export const sameBoard = (one: BoardName, other: BoardName): boolean => boardKey(one) === boardKey(other);
