import type { BoardName, CaseProblem } from '@mintplayer/mercator-enclosure';
import { describe, expect, it } from 'vitest';
import type { PcbMarker } from '../annotate/annotation.protocol';
import type { AssembledBoard, AssembledCase, AssembledUnit } from './assembly.protocol';
import { assemblyTree, openLines, type AssemblyNode, type AssemblyTreeInput } from './assembly-tree';

// The assembly's tree (docs/mercator_multi_board_PRD.md D50): the owner's shape, an assembly with its boards, what their checks found under each, and the
// physical conflicts once each in a branch of their own.

const boardOf = (designKey: string, board: number, name: string, copy: string | null = null): AssembledBoard =>
  ({ design: `id-${designKey}`, board, designKey, designName: designKey.toUpperCase(), name, copy }) as unknown as AssembledBoard;
const enclosure = {} as AssembledCase;
const marker = (board: number, key: string, severity: 'error' | 'warning', excluded: string | null = null): PcbMarker => ({
  code: key,
  severity,
  sheet: '',
  board,
  owner: null,
  x: 0,
  y: 0,
  args: [],
  handles: [],
  key,
  excluded,
});
const touches = (a: BoardName, b: BoardName): CaseProblem => ({ kind: 'touches-board', board: a, part: 'U1', other: { ...b, part: 'J2' }, amount: 1.2, count: 3 });
const name = (designKey: string, board: number): BoardName => ({ design: `id-${designKey}`, board });

const input = (over: Partial<AssemblyTreeInput>): AssemblyTreeInput => ({
  units: [],
  open: null,
  markers: new Map(),
  boardLabel: ({ designName, name: own }) => `${designName}: ${own}`,
  markerText: ({ key }) => key,
  problemText: (problem, boardOf) => `${problem.kind} ${problem.board === undefined ? '' : boardOf(problem.board)}`.trim(),
  physicalText: 'Physical conflicts',
  caseText: 'Case',
  ...over,
});

/** The tree as lines of text: each a level deeper by two spaces, with its counts. */
const said = (nodes: readonly AssemblyNode[], depth = 0): string[] =>
  nodes.flatMap(({ label, meta, children }) => [`${'  '.repeat(depth)}${label} [${meta.errors}/${meta.warnings}]`, ...said(children ?? [], depth + 1)]);

describe('the assembly tree', () => {
  it('is the owner\'s shape: the boards with their findings, and each collision once under "Physical conflicts"', () => {
    const unit: AssembledUnit = {
      key: 'drawings/box',
      name: 'Box',
      box: [0, 0, 1, 1],
      enclosure,
      boards: [boardOf('drawings/amp', 1, 'Main'), boardOf('drawings/amp', 2, 'Front'), boardOf('drawings/amp', 2, 'Front', 'B')],
      problems: [touches(name('drawings/amp', 1), name('drawings/amp', 2)), { kind: 'reach', board: name('drawings/amp', 2), part: 'J1', amount: 2 }],
    };
    const markers = new Map([['drawings/amp', new Map([[1, [marker(1, 'trackClearance', 'warning'), marker(1, 'padOverlap', 'error'), marker(1, 'old', 'error', 'meant so')]]])]]);
    expect(said(assemblyTree(input({ units: [unit], markers })))).toEqual([
      'Box [2/2]',
      '  DRAWINGS/AMP: Main [1/1]',
      '    padOverlap [1/0]',
      '    trackClearance [0/1]',
      '  DRAWINGS/AMP: Front [0/0]',
      '  Case [0/1]',
      '    reach DRAWINGS/AMP: Front [0/1]',
      '  Physical conflicts [1/0]',
      '    touches-board DRAWINGS/AMP: Main [1/0]',
    ]);
  });

  it('lists the open design\'s boards under its name when nothing is assembled, and leaves out an empty "Physical conflicts"', () => {
    const open = { key: 'drawings/amp', name: 'Amp', boards: [{ id: 1, name: 'Main' }, { id: 2, name: 'Front' }] };
    const markers = new Map([['drawings/amp', new Map([[2, [marker(2, 'outlineOpen', 'error')]]])]]);
    const tree = assemblyTree(input({ open, markers }));
    expect(said(tree)).toEqual(['Amp [1/0]', '  Amp: Main [0/0]', '  Amp: Front [1/0]', '    outlineOpen [1/0]']);
    // The root and the board with a finding are open at first; a board with nothing under it has nothing to open.
    expect(openLines(tree)).toEqual(['design|drawings/amp', 'design|drawings/amp|drawings/amp|2']);
  });

  it('puts the boards of a design that are plugged together without an enclosure under the design, with what of them is in each other', () => {
    const open = { key: 'drawings/amp', name: 'Amp', boards: [{ id: 1, name: 'Main' }, { id: 2, name: 'Front' }, { id: 3, name: 'Spare' }] };
    const stack: AssembledUnit = {
      key: 'drawings/amp/1',
      name: 'Amp',
      box: [0, 0, 1, 1],
      enclosure: null,
      boards: [boardOf('drawings/amp', 1, 'Main'), boardOf('drawings/amp', 2, 'Front')],
      problems: [touches(name('drawings/amp', 1), name('drawings/amp', 2))],
    };
    const tree = assemblyTree(input({ units: [stack], open }));
    expect(said(tree)).toEqual([
      'Amp [1/0]',
      '  DRAWINGS/AMP: Main [0/0]',
      '  DRAWINGS/AMP: Front [0/0]',
      '  Amp: Spare [0/0]',
      '  Physical conflicts [1/0]',
      '    touches-board DRAWINGS/AMP: Main [1/0]',
    ]);
    // Pressing a collision knows its unit, for the 3D window.
    expect(tree[0].children!.at(-1)!.children![0].meta.line).toMatchObject({ kind: 'problem', unit: 'drawings/amp/1' });
  });
});
