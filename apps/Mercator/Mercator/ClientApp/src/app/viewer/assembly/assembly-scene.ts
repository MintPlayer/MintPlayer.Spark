import { cableBand, type Box2, type CaseProblem } from '@mintplayer/mercator-enclosure';
import { box, mat4Identity, mat4Invert, mat4Multiply, mat4Translate, SceneNode, transformDirection, transformPoint, type Mat4, type Model3D, type Rgba } from '@mintplayer/mercator-view3d';
import type { Board3DFacts } from '../annotate/annotation.protocol';
import { boardScene } from '../pcb/board3d-scene';
import type { AssembledBoard, AssembledCable, AssembledUnit, Assembly } from './assembly.protocol';

// An assembly as a scene (docs/mercator_multi_board_PRD.md D23, D36): made once when what stands in it changes, and shown, hidden, moved and taken apart
// without making it again.

/** How the cases are shown. */
export type CaseLook = 'solid' | 'clear' | 'off';

export interface AssemblyLook {
  readonly case: CaseLook;
  readonly lid: boolean;
  /** The boards that are hidden, by `nameOfBoard`. */
  readonly hidden: ReadonlySet<string>;
  /** 0: as it is put together; 1: as far apart as it goes. */
  readonly apart: number;
}

/** Names a board of an assembly; a drawing can show the same one twice. */
export const nameOfBoard = ({ design, board, copy }: Pick<AssembledBoard, 'design' | 'board' | 'copy'>): string => `${design}/${board}/${copy ?? ''}`;

const CASE_COLOR = [0.78, 0.8, 0.84] as const;
const LID_COLOR = [0.62, 0.68, 0.78] as const;
/** How much of a see-through case is seen. */
const CLEAR = 0.3;
/** The plate that stands in for a board's own while it has no outline. */
const STAND_IN_COLOR: Rgba = [0.35, 0.65, 0.45, 0.35];
const CABLE_COLOR: Rgba = [0.66, 0.67, 0.7, 1];
const LIT_CABLE_COLOR: Rgba = [1, 0.82, 0.1, 1];
const PROBLEM_COLOR: Rgba = [0.95, 0.1, 0.1, 1];
/** Half the size of a problem's mark, in mm. */
const MARK = 1.2;
/** How far apart two levels go, in mm. */
const LEVEL = 35;

/** The same thing in another place: the meshes are shared. */
function copyOf(node: SceneNode): SceneNode {
  const copy = new SceneNode();
  const { name, matrix, mesh, lines, color, visible, sheet, tag } = node;
  Object.assign(copy, { name, matrix, mesh, lines, color, visible, sheet, tag });
  for (const child of node.children) copy.add(copyOf(child));
  return copy;
}

interface BoardNode {
  readonly board: AssembledBoard;
  readonly node: SceneNode;
}

interface UnitNodes {
  readonly unit: AssembledUnit;
  readonly node: SceneNode;
  readonly marks: SceneNode;
  readonly case: SceneNode | null;
  readonly lid: SceneNode | null;
  readonly boards: readonly BoardNode[];
}

export class AssemblyScene {
  /** What is shown. */
  readonly root = new SceneNode();
  /** Where something is wrong: beside it, so that it is in no file. */
  readonly marks = new SceneNode();
  private units: UnitNodes[] = [];
  private cables: { readonly cable: AssembledCable; readonly node: SceneNode }[] = [];
  private places: ReadonlyMap<string, Mat4> = new Map();
  private look: AssemblyLook = { case: 'clear', lid: true, hidden: new Set(), apart: 0 };

  /** Everything made again. `looks` gives how a board looks, `models` the parts' files that were read. */
  build({ units, cables }: Assembly, looks: (look: string) => Board3DFacts | undefined, models: (facts: Board3DFacts) => ReadonlyMap<string, Model3D>): void {
    for (const root of [this.root, this.marks]) for (const child of [...root.children]) root.remove(child);
    const made = new Map<string, SceneNode>();
    const boardNode = (board: AssembledBoard): SceneNode => {
      const before = made.get(board.look);
      const node = before === undefined ? new SceneNode() : copyOf(before);
      const facts = looks(board.look);
      if (before === undefined && facts?.board != null) {
        for (const layer of boardScene(facts.board, models(facts)).values()) node.add(layer);
        if (board.plate !== null) node.add(standIn(board.plate, facts.board.thickness));
        made.set(board.look, node);
      }
      if (board.lit.length > 0) {
        const copper = boardScene({ items: board.lit, min: [0, 0, 0], max: [0, 0, 0], thickness: 0 }, new Map()).get('copper');
        // It is left out of the copies: each has its own.
        for (const old of node.children.filter(({ tag }) => tag === 'lit')) node.remove(old);
        if (copper !== undefined) node.add(Object.assign(copper, { tag: 'lit' }));
      }
      return node;
    };
    this.units = units.map((unit): UnitNodes => {
      const node = this.root.add(new SceneNode());
      node.name = unit.name;
      node.tag = unit.key;
      const marks = this.marks.add(new SceneNode());
      const solid = (mesh: SceneNode['mesh'], name: string): SceneNode | null => (mesh === null ? null : node.add(Object.assign(new SceneNode(), { mesh, name })));
      for (const mark of unit.problems.flatMap(markOf)) marks.add(mark);
      return {
        unit,
        node,
        marks,
        case: solid(unit.enclosure?.case ?? null, 'case'),
        lid: solid(unit.enclosure?.lid ?? null, 'lid'),
        boards: unit.boards.map((board) => {
          const own = node.add(boardNode(board));
          own.name = board.name;
          own.tag = nameOfBoard(board);
          return { board, node: own };
        }),
      };
    });
    this.cables = cables.map((cable) => {
      const node = this.root.add(new SceneNode());
      node.name = cable.name;
      node.color = cable.lit ? LIT_CABLE_COLOR : CABLE_COLOR;
      return { cable, node };
    });
    this.arrange();
    this.show(this.look);
  }

  /** The unit that a node belongs to: what a press took hold of. */
  unitOf(node: SceneNode): string | null {
    for (let at: SceneNode | null = node; at !== null; at = at.parent) if (this.units.some(({ node: own }) => own === at)) return at.tag;
    return null;
  }

  /** Where each unit stands; a unit that is not named stays where its drawing has it. The cables go along. */
  place(places: ReadonlyMap<string, Mat4>): void {
    this.places = places;
    this.arrange();
  }

  show(look: AssemblyLook): void {
    const moved = look.apart !== this.look.apart;
    this.look = look;
    for (const { case: body, lid, boards } of this.units) {
      const alpha = look.case === 'clear' ? CLEAR : 1;
      if (body !== null) Object.assign(body, { visible: look.case !== 'off', color: [...CASE_COLOR, alpha] });
      if (lid !== null) Object.assign(lid, { visible: look.case !== 'off' && look.lid, color: [...LID_COLOR, alpha] });
      for (const { board, node } of boards) node.visible = !look.hidden.has(nameOfBoard(board));
    }
    if (moved) this.arrange();
    this.showCables();
  }

  /** How far a board is lifted out of its case. */
  private liftOf({ level }: Pick<AssembledBoard, 'level'>): number {
    return this.look.apart * LEVEL * (level + 1);
  }

  private arrange(): void {
    for (const { unit, node, marks, lid, boards } of this.units) {
      node.matrix = this.places.get(unit.key) ?? mat4Identity();
      marks.matrix = node.matrix;
      marks.visible = this.look.apart === 0;
      for (const { board, node: own } of boards) own.matrix = mat4Multiply(mat4Translate(0, 0, this.liftOf(board)), Float64Array.from(board.matrix));
      if (lid !== null) lid.matrix = mat4Translate(0, 0, this.liftOf({ level: Math.max(0, ...boards.map(({ board }) => board.level)) + 1 }));
    }
    for (const { cable, node } of this.cables) {
      const ends = cable.ends.map((end) => {
        const place = this.places.get(end.unit) ?? mat4Identity();
        const board = this.units.find(({ unit }) => unit.key === end.unit)?.boards.find((one) => `${one.board.design}/${one.board.board}` === end.board);
        const [x, y, z] = end.at;
        return { ...end, at: transformPoint(place, [x, y, z + (board === undefined ? 0 : this.liftOf(board.board))]), up: transformDirection(place, end.up), along: transformDirection(place, end.along) };
      });
      for (const old of [...node.children]) node.remove(old);
      for (let at = 1; at < ends.length; at++) node.add(Object.assign(new SceneNode(), { mesh: cableBand(ends[at - 1], ends[at], cable.width, cable.length, cable.thickness), color: node.color }));
    }
    this.showCables();
  }

  /** A cable is there while the boards at its ends are. */
  private showCables(): void {
    const shown = new Set(this.units.flatMap(({ unit, boards }) => boards.filter(({ node }) => node.visible).map(({ board }) => `${unit.key}|${board.design}/${board.board}`)));
    for (const { cable, node } of this.cables) node.visible = cable.ends.every(({ unit, board }) => shown.has(`${unit}|${board}`));
  }
}

/**
 * The case that a board stands in, see-through and from where that board is: for a picture of the board alone. `stands`: whether it stands in an
 * enclosure at all, also one without a case yet.
 */
export function caseRound({ units }: Assembly, designKey: string, board: number): { readonly stands: boolean; readonly case: SceneNode | null } {
  const places = units.flatMap(({ enclosure, boards }) => {
    const own = boards.find((one) => one.designKey === designKey && one.board === board);
    return enclosure === null || own === undefined ? [] : [{ enclosure, back: mat4Invert(Float64Array.from(own.matrix)) }];
  });
  for (const { enclosure, back } of places) {
    if (enclosure.case === null || back === null) continue;
    const node = Object.assign(new SceneNode(), { name: 'enclosure', matrix: back });
    node.add(Object.assign(new SceneNode(), { name: 'case', mesh: enclosure.case, color: [...CASE_COLOR, CLEAR] }));
    if (enclosure.lid !== null) node.add(Object.assign(new SceneNode(), { name: 'lid', mesh: enclosure.lid, color: [...LID_COLOR, CLEAR] }));
    return { stands: true, case: node };
  }
  return { stands: places.length > 0, case: null };
}

const standIn = ([x0, y0, x1, y1]: Box2, thickness: number): SceneNode =>
  Object.assign(new SceneNode(), { name: 'plate', mesh: box([x0, y0, 0], [x1, y1, thickness]), color: STAND_IN_COLOR });

function markOf({ at }: CaseProblem): SceneNode[] {
  if (at === undefined) return [];
  const [x, y, z] = at;
  return [Object.assign(new SceneNode(), { mesh: box([x - MARK, y - MARK, z - MARK], [x + MARK, y + MARK, z + MARK]), color: PROBLEM_COLOR })];
}
