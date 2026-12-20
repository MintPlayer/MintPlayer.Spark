import { CaseSide, type CaseOpening, type EnclosureCase } from '@mintplayer/mercator-cad';
import type { PlanBoard, PlanConnector } from './plan';
import type { BoardName } from './poses';
import { boxOf, edgesOf, facedEdges, facing, fromEdge, offset, type Edge, type Facing, type Ring } from './rings';

// The openings of a case follow the connectors (docs/mercator_multi_board_PRD.md D22): a connector that looks out over the edge of its board gets one by
// itself, with room round it: in the wall there, or in the lid or the floor when the board stands. Nothing is kept but what the user changes.

export interface Opening extends BoardName {
  readonly connector: string;
  /** Where it is in the end: a wall, by the drawing's directions, the lid or the floor. */
  readonly side: CaseSide;
  /** Whether Mercator found the side itself. */
  readonly found: boolean;
  readonly width: number;
  readonly height: number;
  /** How far the connector stays behind the inside of the wall, the lid or the floor; negative when it goes through. */
  readonly gap: number;
  /** What is taken out: this outline, between these heights. */
  readonly ring: Ring;
  readonly z0: number;
  readonly z1: number;
}

/** A wall further away than this is not the one a connector comes out of. */
const FAR = 10;
/** How far behind the wall a connector may stay: a plug still goes in. */
export const REACH = 2;

/** The wall of a case and the room in it, as far as an opening needs them. */
export interface Walls {
  readonly cavity: Ring;
  readonly wall: number;
  /** How far in from the wall an opening must be free: the lid's lip is there. */
  readonly inwards: number;
  readonly floorTop: number;
  readonly lidBottom: number;
}

interface Way {
  readonly side: CaseSide;
  /** The wall; null for the lid and the floor. */
  readonly wall: Facing | null;
}

/** Where a connector comes out by itself: the first way it looks in which the case is near. */
function ownWay(edges: readonly Edge[], { ring, z0, z1, faces }: PlanConnector, { floorTop, lidBottom }: Walls): Way | null {
  for (const [x, y, z] of faces) {
    if (z > 0.7 && lidBottom - z1 <= FAR) return { side: CaseSide.Lid, wall: null };
    if (z < -0.7 && z0 - floorTop <= FAR) return { side: CaseSide.Floor, wall: null };
    if (Math.abs(z) > 0.7) continue;
    const wall = facedEdges(edges, ring).find(({ edge: { out }, gap }) => out[0] * x + out[1] * y > 0.7 && gap <= FAR);
    if (wall !== undefined) return { side: sideOf(wall.edge.out), wall };
  }
  return null;
}

const DIRECTIONS: Readonly<Partial<Record<CaseSide, readonly [number, number]>>> = {
  [CaseSide.Right]: [1, 0],
  [CaseSide.Back]: [0, 1],
  [CaseSide.Left]: [-1, 0],
  [CaseSide.Front]: [0, -1],
};

/** The wall on the side that the user chose: of those that look that way the nearest to the connector. */
function chosenWall(edges: readonly Edge[], ring: Ring, side: CaseSide): Facing | null {
  const direction = DIRECTIONS[side];
  const box = boxOf([ring]);
  if (direction === undefined || box === null) return null;
  const middle = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2] as const;
  const walls = edges.filter(({ out }) => out[0] * direction[0] + out[1] * direction[1] > 0.7);
  const nearest = walls.sort((a, b) => fromEdge(a, middle).distance - fromEdge(b, middle).distance)[0];
  return nearest === undefined ? null : facing(nearest, ring);
}

/** The side of the drawing that a direction looks to. */
function sideOf([x, y]: readonly [number, number]): CaseSide {
  if (Math.abs(x) >= Math.abs(y)) return x > 0 ? CaseSide.Right : CaseSide.Left;
  return y > 0 ? CaseSide.Back : CaseSide.Front;
}

/** A strip of plastic thinner than this over an opening is left out: the lid closes it. */
const BRIDGE = 1;

function inWall({ edge, gap, low, high }: Facing, z0: number, z1: number, room: number, set: CaseOpening | null, walls: Walls): Pick<Opening, 'width' | 'height' | 'gap' | 'ring' | 'z0' | 'z1'> | null {
  const width = (set?.width ?? 0) > 0 ? set!.width : high - low + 2 * room;
  const height = (set?.height ?? 0) > 0 ? set!.height : z1 - z0 + 2 * room;
  const middle = (low + high) / 2 + (set?.along ?? 0);
  const up = (z0 + z1) / 2 + (set?.up ?? 0);
  const bottom = Math.max(walls.floorTop, up - height / 2);
  const top = up + height / 2 > walls.lidBottom - BRIDGE ? walls.lidBottom : up + height / 2;
  if (top <= bottom) return null;
  const at = (along: number, out: number): number[] => [
    edge.from[0] + edge.along[0] * along + edge.out[0] * out,
    edge.from[1] + edge.along[1] * along + edge.out[1] * out,
  ];
  const [from, to] = [middle - width / 2, middle + width / 2];
  // Past the wall, also where it bends away.
  const past = walls.wall + 1 + width / 4;
  return { width, height, gap, ring: [...at(from, -walls.inwards), ...at(from, past), ...at(to, past), ...at(to, -walls.inwards)], z0: bottom, z1: top };
}

function inPlate(ring: Ring, gap: number, room: number, set: CaseOpening | null, z0: number, z1: number): Pick<Opening, 'width' | 'height' | 'gap' | 'ring' | 'z0' | 'z1'> | null {
  const box = boxOf([ring]);
  if (box === null) return null;
  const [x, y] = [(box[0] + box[2]) / 2 + (set?.along ?? 0), (box[1] + box[3]) / 2 + (set?.up ?? 0)];
  const [width, height] = [(set?.width ?? 0) > 0 ? set!.width : box[2] - box[0] + 2 * room, (set?.height ?? 0) > 0 ? set!.height : box[3] - box[1] + 2 * room];
  const own = (set?.width ?? 0) > 0 || (set?.height ?? 0) > 0 ? null : offset(ring, room);
  const cut =
    own === null
      ? [x - width / 2, y - height / 2, x + width / 2, y - height / 2, x + width / 2, y + height / 2, x - width / 2, y + height / 2]
      : own.map((value, at) => value + ((at % 2 === 0 ? set?.along : set?.up) ?? 0));
  return { width, height, gap, ring: cut, z0, z1 };
}

const setFor = (openings: readonly CaseOpening[], { design, board }: BoardName, connector: string): CaseOpening | null =>
  openings.find((one) => one.design === design && one.board === board && one.connector === connector) ?? null;

/** The level ways in which a connector may come out of its case. */
export function waysOut(openings: readonly CaseOpening[], board: BoardName, { designator, inside, faces }: PlanConnector): (readonly [number, number])[] {
  const asked = setFor(openings, board, designator)?.side ?? CaseSide.Auto;
  if (asked !== CaseSide.Auto) return [DIRECTIONS[asked]].filter((way) => way !== undefined);
  return inside ? [] : faces.map(([x, y]): readonly [number, number] => [x, y]);
}

/** The openings for the connectors of the boards: those Mercator finds itself, as the user changed them, and those the user asked for. */
export function openingsFor(settings: Pick<EnclosureCase, 'openings' | 'openingRoom' | 'floor' | 'lid'>, boards: readonly PlanBoard[], walls: Walls): Opening[] {
  const edges = edgesOf(walls.cavity);
  return boards.flatMap(({ board: { design, board }, connectors }) =>
    connectors.flatMap((connector): Opening[] => {
      const set = setFor(settings.openings, { design, board }, connector.designator);
      const asked = set?.side ?? CaseSide.Auto;
      if (asked === CaseSide.None || (asked === CaseSide.Auto && connector.inside)) return [];
      const { ring, z0, z1 } = connector;
      const room = settings.openingRoom;
      const way = asked === CaseSide.Auto ? ownWay(edges, connector, walls) : { side: asked, wall: chosenWall(edges, ring, asked) };
      if (way === null) return [];
      const cut =
        way.side === CaseSide.Lid
          ? inPlate(ring, walls.lidBottom - z1, room, set, walls.lidBottom, walls.lidBottom + settings.lid)
          : way.side === CaseSide.Floor
            ? inPlate(ring, z0 - walls.floorTop, room, set, 0, walls.floorTop)
            : way.wall === null
              ? null
              : inWall(way.wall, z0, z1, room, set, walls);
      return cut === null ? [] : [{ design, board, connector: connector.designator, found: asked === CaseSide.Auto, side: way.side, ...cut }];
    }),
  );
}
