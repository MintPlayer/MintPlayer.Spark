import { isConnectorDesignator, type Board3D, type FabBoard } from '@mintplayer/mercator-pcb';
import { boxOf, counterClockwise, edgesOf, facedEdges, pointsOf, type Box2, type Edge, type Point2, type Ring } from './rings';

// A board as a case needs it (docs/mercator_multi_board_PRD.md §8.4): its plate, the holes it is screwed on with, and its parts as upright
// prisms, all in the board's own frame in mm: x and y as on the board seen from the top, its lower side at z = 0.

/** An upright block of a part, as a board's 3D has it: exact for the bodies that Mercator makes, a box for a part with a model of its own. */
export interface PartPrism {
  readonly designator: string;
  /** A pin of a part that goes through the board. */
  readonly lead?: boolean;
  readonly ring: Ring;
  readonly z0: number;
  readonly z1: number;
}

export interface BoardHole {
  readonly x: number;
  readonly y: number;
  readonly diameter: number;
  /** What it is recognised by after a change of the board: never its number, which another hole gets when one goes. */
  readonly key?: string;
}

/** A connector that could come out of the case: the box round its body, on the board. */
export interface BoardConnectorBody {
  readonly designator: string;
  readonly box: Box2;
  readonly z0: number;
  readonly z1: number;
  /** Plugged into another board, or a cable's plug: it never comes out by itself. */
  readonly inside: boolean;
  /** The ways it looks out over the edge of its board, the likeliest first; none for one that stands further in. */
  readonly faces: readonly Point2[];
}

export interface BoardBody {
  /** The edge first, then what is cut out. */
  readonly outlines: readonly Ring[];
  readonly thickness: number;
  readonly holes: readonly BoardHole[];
  readonly parts: readonly PartPrism[];
  readonly connectors: readonly BoardConnectorBody[];
}

/** How far behind the edge of its board a connector may stay and still look out over it. */
const AT_EDGE = 1.5;

/** The screws Mercator knows, and the hole in a board they go through. */
const HOLE_LEAST = 2;
const HOLE_MOST = 5.2;

/**
 * The holes a board is screwed on with: loose ones, and those of a part that is nothing but holes. The pegs of a connector are as large, but it has
 * pads beside them.
 */
export function mountingHoles({ pads }: Pick<FabBoard, 'pads'>): BoardHole[] {
  const large = (pad: FabBoard['pads'][number]): boolean => pad.drill >= HOLE_LEAST && pad.drill <= HOLE_MOST;
  const others = new Set(pads.filter((pad) => pad.designator !== '' && !large(pad) && !/^(H|MH)\d/i.test(pad.designator)).map((pad) => pad.designator));
  return pads.filter((pad) => large(pad) && !others.has(pad.designator)).map(({ x, y, drill }) => ({ x, y, diameter: drill }));
}

/** A board's plate, holes and parts, from what its files and its 3D are made of. `inside` are the designators of the plugs to other boards. */
export function boardBody(fab: Pick<FabBoard, 'outlines' | 'pads'>, { items, thickness }: Pick<Board3D, 'items' | 'thickness'>, inside: ReadonlySet<string> = new Set()): BoardBody {
  const parts: PartPrism[] = [];
  for (const item of items) {
    if (item.layer !== 'parts') continue;
    if (item.kind === 'body') {
      for (const [ring] of item.pieces) parts.push({ designator: item.designator, ring, z0: item.z0, z1: item.z1 });
    } else if (item.kind === 'tube') {
      const r = item.outer;
      parts.push({ designator: item.designator ?? '', lead: true, ring: [item.x - r, item.y - r, item.x + r, item.y - r, item.x + r, item.y + r, item.x - r, item.y + r], z0: item.z0, z1: item.z1 });
    }
  }
  const bodies = new Map<string, PartPrism[]>();
  for (const part of parts) if (part.lead !== true && isConnectorDesignator(part.designator)) bodies.set(part.designator, [...(bodies.get(part.designator) ?? []), part]);
  const outlines = fab.outlines.filter((ring) => ring.length >= 6);
  const edges = outlines.length === 0 ? [] : edgesOf(counterClockwise(outlines[0]));
  const connectors = [...bodies].map(([designator, prisms]): BoardConnectorBody => {
    const box = boxOf(prisms.map(({ ring }) => ring))!;
    return {
      designator,
      box,
      z0: Math.min(...prisms.map(({ z0 }) => z0)),
      z1: Math.max(...prisms.map(({ z1 }) => z1)),
      inside: inside.has(designator),
      faces: facingOut(edges, box),
    };
  });
  return { outlines, thickness, holes: mountingHoles(fab), parts, connectors };
}

/** The ways a connector looks out over the edge of its board. */
export const facingOut = (edges: readonly Edge[], [x0, y0, x1, y1]: Box2): Point2[] =>
  facedEdges(edges, [x0, y0, x1, y0, x1, y1, x0, y1])
    .filter(({ gap }) => gap <= AT_EDGE)
    .map(({ edge }) => edge.out);

/** The edge of a board; the box round its parts while it has none, so that a board that was just begun stands somewhere too. */
export function plateRing({ outlines, parts }: Pick<BoardBody, 'outlines' | 'parts'>): Ring {
  if (outlines.length > 0) return outlines[0];
  const [x0, y0, x1, y1] = boxOf(parts.map(({ ring }) => ring)) ?? [0, 0, 0, 0];
  return [x0, y0, x1, y0, x1, y1, x0, y1];
}

/** The corners of everything on the board, its plate too: what a case must have room for. */
export function bodyCorners({ outlines, thickness, parts }: Pick<BoardBody, 'outlines' | 'thickness' | 'parts'>): [number, number, number][] {
  const prisms = [{ ring: plateRing({ outlines, parts }), z0: 0, z1: thickness }, ...parts];
  return prisms.flatMap(({ ring, z0, z1 }) => pointsOf(ring).flatMap(([x, y]): [number, number, number][] => [[x, y, z0], [x, y, z1]]));
}
