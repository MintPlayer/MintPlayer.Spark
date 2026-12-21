import { CaseFastening } from '@mintplayer/mercator-cad';

// What holds a screw in a printed case (docs/mercator_multi_board_PRD.md D20): a brass insert that is melted into a post, or the screw's own
// thread in the plastic. All in mm.

export interface Fastener {
  /** The screw's size: 3 for M3. */
  readonly screw: number;
  /** The hole in the post, and how deep it is. */
  readonly hole: number;
  readonly depth: number;
  /** How thick the post round it is. */
  readonly post: number;
}

interface Size {
  readonly screw: number;
  /** The smallest hole in a board that the screw goes through. */
  readonly board: number;
  /** An insert's hole, its length, and the plastic it needs round it: the figures ruthex gives for its inserts. */
  readonly insert: readonly [hole: number, length: number, wall: number];
  /** How deep a screw goes that cuts its own thread: about two and a half times its size. */
  readonly depth: number;
}

const SIZES: readonly Size[] = [
  { screw: 2, board: 2, insert: [3.2, 4, 1.3], depth: 5 },
  { screw: 2.5, board: 2.6, insert: [4, 5.7, 1.6], depth: 6.5 },
  { screw: 3, board: 3, insert: [4, 5.7, 1.6], depth: 8 },
  { screw: 4, board: 4.1, insert: [5.6, 8.1, 2.1], depth: 10 },
];

export const SCREW_SIZES: readonly number[] = SIZES.map(({ screw }) => screw);
/** How much wider than the screw the hole is that it goes through, and how much narrower the one it cuts its thread in. */
export const SCREW_PLAY = 0.25;

const fastener = ({ screw, insert: [hole, length, wall], depth }: Size, fastening: CaseFastening): Fastener =>
  fastening === CaseFastening.Insert
    ? { screw, hole, depth: length + 1, post: hole + 2 * wall }
    : { screw, hole: screw - SCREW_PLAY, depth, post: 2 * screw + 1 };

/** For a screw of this size; the nearest one Mercator knows. */
export const fastenerFor = (screw: number, fastening: CaseFastening): Fastener =>
  fastener(SIZES.reduce((best, size) => (Math.abs(size.screw - screw) < Math.abs(best.screw - screw) ? size : best)), fastening);

/** For the largest screw that goes through a board's hole; null when none does. */
export function fastenerForHole(diameter: number, fastening: CaseFastening): Fastener | null {
  const size = SIZES.filter(({ board }) => board <= diameter + 1e-6).at(-1);
  return size === undefined ? null : fastener(size, fastening);
}
