import { boardKey, problemKey, problemSeverity, type BoardName, type CaseProblem } from '@mintplayer/mercator-enclosure';
import type { TreeNode } from '@mintplayer/ng-bootstrap/treeview';
import type { PcbMarker } from '../annotate/annotation.protocol';
import { markerId } from '../pcb/pcb-checks-state';
import type { AssembledUnit } from './assembly.protocol';

// The assembly's tree (docs/mercator_multi_board_PRD.md D50, §8.7): an assembly at the root, its boards with what their checks found under each, its
// enclosure with what is wrong with the case itself, and the physical conflicts in a branch of their own, each one once.

/** What a line of the tree is about: what its icon is, and what pressing it does. */
export type AssemblyLine =
  | { readonly kind: 'assembly'; readonly unit: string }
  | { readonly kind: 'board'; readonly designKey: string; readonly board: number }
  | { readonly kind: 'marker'; readonly designKey: string; readonly marker: PcbMarker }
  | { readonly kind: 'case'; readonly unit: string }
  | { readonly kind: 'physical'; readonly unit: string }
  | { readonly kind: 'problem'; readonly unit: string; readonly problem: CaseProblem };

export interface AssemblyMeta {
  readonly line: AssemblyLine;
  /** What is open under it, a line of its own included. */
  readonly errors: number;
  readonly warnings: number;
  /** Of a finding; null for a line that holds others. */
  readonly severity: 'error' | 'warning' | null;
  [key: string]: unknown;
}

export interface AssemblyNode extends TreeNode {
  meta: AssemblyMeta;
  children?: AssemblyNode[];
}

/** A board of the open design, which stands in no assembly the worker made. */
export interface OwnBoard {
  readonly id: number;
  readonly name: string;
}

/** A board as the tree names it. */
export interface BoardLabel {
  readonly designKey: string;
  readonly designName: string;
  readonly id: number;
  readonly name: string;
  readonly among?: readonly { readonly id: number }[];
}

export interface AssemblyTreeInput {
  /** What the assembly worker made; none while nothing is assembled. */
  readonly units: readonly AssembledUnit[];
  /** The open design, when the drawing is one: its boards that no unit holds are under its name. */
  readonly open: { readonly key: string; readonly name: string; readonly boards: readonly OwnBoard[] } | null;
  /** What each design's checks found, by its key and the board's id. A design that wasn't checked has none. */
  readonly markers: ReadonlyMap<string, ReadonlyMap<number, readonly PcbMarker[]>>;
  /** The name of a board as the tree says it; `among`, its design's boards, numbers one that has no name of its own. */
  readonly boardLabel: (board: BoardLabel) => string;
  readonly markerText: (marker: PcbMarker) => string;
  readonly problemText: (problem: CaseProblem, boardOf: (board: BoardName) => string) => string;
  /** "Physical conflicts" and "Case" in the page's language. */
  readonly physicalText: string;
  readonly caseText: string;
}

const node = (id: string, label: string, line: AssemblyLine, children: AssemblyNode[], severity: 'error' | 'warning' | null = null): AssemblyNode => {
  const errors = (severity === 'error' ? 1 : 0) + children.reduce((sum, { meta }) => sum + meta.errors, 0);
  const warnings = (severity === 'warning' ? 1 : 0) + children.reduce((sum, { meta }) => sum + meta.warnings, 0);
  return { id, label, meta: { line, errors, warnings, severity }, ...(children.length === 0 ? {} : { children }) };
};

/** Errors before warnings; otherwise as they came. */
const errorsFirst = <T>(items: readonly T[], severity: (item: T) => 'error' | 'warning'): T[] =>
  [...items].sort((a, b) => (severity(a) === severity(b) ? 0 : severity(a) === 'error' ? -1 : 1));

const isContact = ({ kind }: CaseProblem): boolean => kind.startsWith('touches-');

/** The tree: an enclosure's assembly at a root each, then each design's boards that stand in none. */
export function assemblyTree(input: AssemblyTreeInput): AssemblyNode[] {
  const { units, open, markers } = input;
  const roots: AssemblyNode[] = [];
  const boardsIn = new Set(units.flatMap(({ boards }) => boards.map((board) => `${board.designKey}|${board.board}`)));

  const boardLine = (root: string, board: BoardLabel): AssemblyNode => {
    const found = errorsFirst(
      (markers.get(board.designKey)?.get(board.id) ?? []).filter(({ excluded }) => excluded === null),
      ({ severity }) => severity,
    );
    const lines = found.map((marker) =>
      node(`${root}|${board.designKey}|${board.id}|${markerId(marker)}`, input.markerText(marker), { kind: 'marker', designKey: board.designKey, marker }, [], marker.severity),
    );
    return node(`${root}|${board.designKey}|${board.id}`, input.boardLabel(board), { kind: 'board', designKey: board.designKey, board: board.id }, lines);
  };

  const physicalLines = (root: string, unitsOf: readonly AssembledUnit[], contacts: boolean): AssemblyNode[] => {
    const seen = new Set<string>();
    const lines: AssemblyNode[] = [];
    for (const unit of unitsOf) {
      const nameOf = (name: BoardName): string => {
        const board = unit.boards.find((one) => boardKey({ design: one.design, board: one.board }) === boardKey(name));
        return board === undefined ? '' : input.boardLabel({ designKey: board.designKey, designName: board.designName, id: board.board, name: board.name, among: board.among });
      };
      for (const problem of errorsFirst(unit.problems.filter((one) => isContact(one) === contacts), ({ kind }) => problemSeverity(kind))) {
        const key = `${root}|${unit.key}|${problemKey(problem)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        lines.push(node(key, input.problemText(problem, nameOf), { kind: 'problem', unit: unit.key, problem }, [], problemSeverity(problem.kind)));
      }
    }
    return lines;
  };

  const boardsOf = (root: string, unitsOf: readonly AssembledUnit[]): AssemblyNode[] => {
    const seen = new Set<string>();
    return unitsOf.flatMap(({ boards }) =>
      boards.flatMap((board) => {
        // A board made more than once is one board to check.
        const key = `${board.designKey}|${board.board}`;
        if (seen.has(key)) return [];
        seen.add(key);
        return [boardLine(root, { designKey: board.designKey, designName: board.designName, id: board.board, name: board.name, among: board.among })];
      }),
    );
  };

  for (const unit of units.filter(({ enclosure }) => enclosure !== null)) {
    const root = `unit|${unit.key}`;
    const physical = physicalLines(root, [unit], true);
    roots.push(
      node(root, unit.name, { kind: 'assembly', unit: unit.key }, [
        ...boardsOf(root, [unit]),
        node(`${root}|case`, input.caseText, { kind: 'case', unit: unit.key }, physicalLines(root, [unit], false)),
        ...(physical.length === 0 ? [] : [node(`${root}|physical`, input.physicalText, { kind: 'physical', unit: unit.key }, physical)]),
      ]),
    );
  }

  // The boards that stand in no enclosure: those of one design under its name, with what of them is in each other.
  const loose = units.filter(({ enclosure }) => enclosure === null);
  const designs = [...new Set([...(open === null ? [] : [open.key]), ...loose.flatMap(({ boards }) => boards.map(({ designKey }) => designKey))])];
  for (const designKey of designs) {
    const unitsOf = loose.filter(({ boards }) => boards.some((board) => board.designKey === designKey));
    const name = designKey === open?.key ? open.name : (unitsOf[0]?.boards.find((board) => board.designKey === designKey)?.designName ?? '');
    const root = `design|${designKey}`;
    const own =
      designKey === open?.key
        ? open.boards.filter(({ id }) => !boardsIn.has(`${designKey}|${id}`)).map((board) => boardLine(root, { designKey, designName: open.name, id: board.id, name: board.name }))
        : [];
    const boards = [...boardsOf(root, unitsOf), ...own];
    if (boards.length === 0) continue;
    const physical = physicalLines(root, unitsOf, true);
    roots.push(
      node(root, name, { kind: 'assembly', unit: unitsOf[0]?.key ?? root }, [
        ...boards,
        ...(physical.length === 0 ? [] : [node(`${root}|physical`, input.physicalText, { kind: 'physical', unit: unitsOf[0]!.key }, physical)]),
      ]),
    );
  }
  return roots;
}

/** The lines that hold something wrong, to be open at first: the roots and the boards with findings. */
export function openLines(roots: readonly AssemblyNode[]): string[] {
  const open: string[] = [];
  const walk = (nodes: readonly AssemblyNode[]): void => {
    for (const one of nodes) {
      if (one.children === undefined) continue;
      if (one.meta.line.kind === 'assembly' || one.meta.errors + one.meta.warnings > 0) open.push(one.id);
      walk(one.children);
    }
  };
  walk(roots);
  return open;
}
