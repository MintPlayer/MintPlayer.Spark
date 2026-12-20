import { CaseOutline, type EnclosureCase } from '@mintplayer/mercator-cad';
import { mat4Multiply, mat4RotateX, mat4Translate, prismSolid, type Mat4, type MeshData } from '@mintplayer/mercator-view3d';
import type { BoughtCase } from './bought';
import { buildCase, leastUnder, outlineShape, type BuiltCase, type CaseProblem } from './case';
import { contacts } from './contacts';
import { planOf, type PlanBoard } from './plan';
import { poseBoards, type PosedBoard, type Stacked, type StandingBoard } from './poses';
import type { Ring } from './rings';

// An enclosure as a whole (docs/mercator_multi_board_PRD.md §8.4): where its boards stand, the case round them, and what is wrong with the two together.

export interface EnclosureInput {
  readonly settings: EnclosureCase;
  readonly boards: readonly StandingBoard[];
  readonly stacks: readonly Stacked[];
  /** The closed shapes of the drawing, in mm: one of them can be the case's outline. */
  readonly shapes: readonly { readonly handle: string; readonly ring: Ring }[];
  /** The closed shapes on the layers for what goes through the lid, and through the floor. */
  readonly lidShapes: readonly Ring[];
  readonly floorShapes: readonly Ring[];
  /** The bought case that the settings name, once its file is read. */
  readonly bought?: BoughtCase | null;
}

export interface EnclosureSolid {
  readonly boards: readonly PosedBoard[];
  /** Null for a bought case, and while there is nothing to make a case round. */
  readonly made: BuiltCase | null;
  readonly case: MeshData | null;
  readonly lid: MeshData | null;
  /** The shape of the drawing that gives the outline, by its handle; null for a box round the boards. */
  readonly shape: string | null;
  readonly problems: readonly CaseProblem[];
}

export function enclosureSolid({ settings, boards: standing, stacks, shapes, lidShapes, floorShapes, bought: read = null }: EnclosureInput): EnclosureSolid {
  const bought = settings.model;
  const boards = poseBoards(standing, stacks, { floor: bought === null ? settings.floor : bought.floor, least: leastUnder(settings, standing) });
  if (bought !== null) {
    const [body, lid] = [read?.case ?? null, read?.lid ?? null];
    return { boards, made: null, case: body, lid, shape: null, problems: contacts({ boards, case: body, lid, posts: [] }) };
  }
  const plans = boards.map(planOf).filter((plan): plan is PlanBoard => plan !== null);
  const shape = settings.outline === CaseOutline.Boards ? null : outlineShape(shapes, settings.shape, plans);
  const made = buildCase(settings, plans, { outline: shape?.ring ?? null, lid: lidShapes, floor: floorShapes });
  if (made === null) return { boards, made, case: null, lid: null, shape: null, problems: contacts({ boards, case: null, lid: null, posts: [] }) };
  const [body, lid] = [prismSolid(made.case), prismSolid(made.lid)];
  return {
    boards,
    made,
    case: body,
    lid,
    shape: shape?.handle ?? null,
    problems: [...made.problems, ...contacts({ boards, case: body, lid, posts: made.posts })],
  };
}

/** The lid as it is printed: on its outer face, its lip up, with that face at z = 0. */
export const lidForPrint = ({ top }: Pick<BuiltCase, 'top'>): Mat4 => mat4Multiply(mat4Translate(0, 0, top), mat4RotateX(Math.PI));
