import { reconcileDockLayout, type DockLayoutNode, type DockLayoutSnapshot } from '@mintplayer/ng-bootstrap/dock';
import { describe, expect, it } from 'vitest';
import {
  foldSketches,
  KeptWindows,
  keepSketches,
  keptSketches,
  openingPane,
  sketchesOf,
  sketchPaneOptions,
  sketchTree,
  unfoldSketches,
  withoutGoneSketches,
  withoutSketch,
  withSketchBeside,
  withWindowsKept,
  withSketchInPlace,
} from './sketch-panes';
import { DRAWING_PANE } from './tool-windows';

const PAPER = 'sketch:1B';
const SECOND = 'sketch:2C';
const SKETCHES = sketchesOf(
  [
    { owner: '17', name: 'Model', model: true },
    { owner: '1B', name: 'Layout1', model: false },
    { owner: '2C', name: 'Layout2', model: false },
  ],
  ({ name, model }) => (model ? 'Modèle' : name),
);
const ALL = new Set(SKETCHES.map(({ pane }) => pane));

const stack = (...panes: string[]): DockLayoutNode => ({ kind: 'stack', panes, activePane: panes[0] });
const split = (direction: 'horizontal' | 'vertical', sizes: number[], ...children: DockLayoutNode[]): DockLayoutNode => ({ kind: 'split', direction, children, sizes });
const layoutOf = (root: DockLayoutNode | null, closed: string[] = []): DockLayoutSnapshot => ({ root, floating: [], closed: closed.map((pane) => ({ pane, at: [] })) });

describe('the drawing’s sketches (PRD §5.56, D80)', () => {
  it('gives model space the drawing’s pane, and a paper layout one by its handle', () => {
    expect(SKETCHES).toEqual([
      { pane: DRAWING_PANE, owner: '17', title: 'Modèle', sheet: false },
      { pane: PAPER, owner: '1B', title: 'Layout1', sheet: true },
      { pane: SECOND, owner: '2C', title: 'Layout2', sheet: true },
    ]);
  });

  it('gives a board in a layout of its own a pane by its handle, and opens a design on its first sheet (multi-board PRD D2)', () => {
    const design = sketchesOf(
      [
        { owner: '17', name: 'Model', model: true },
        { owner: '3D', name: 'Display', model: true },
        { owner: '1B', name: 'Sheet 1', model: false },
      ],
      ({ name }) => name,
    );
    expect(design.map(({ pane, sheet }) => [pane, sheet])).toEqual([[DRAWING_PANE, false], ['sketch:3D', false], [PAPER, true]]);
    expect([openingPane(design, true), openingPane(design, false)]).toEqual([PAPER, DRAWING_PANE]);
  });

  it('leaves the only one open bare and fixed, and gives two their tabs, never floating (D82)', () => {
    const alone = sketchPaneOptions(SKETCHES, new Set([PAPER, 'draw']));
    expect(alone[PAPER]).toEqual({ title: 'Layout1', chrome: 'none', closable: false, movable: false, floatable: false });
    expect(alone[DRAWING_PANE]).toEqual({ title: 'Modèle', floatable: false });

    const both = sketchPaneOptions(SKETCHES, new Set([PAPER, DRAWING_PANE]));
    expect(both[PAPER]).toEqual({ title: 'Layout1', floatable: false });
    expect(both[DRAWING_PANE]).toEqual({ title: 'Modèle', floatable: false });
  });

  it('never makes one a tool, so that the windows docked beside them wrap their tools (D93)', () => {
    for (const open of [[DRAWING_PANE], [PAPER], [DRAWING_PANE, PAPER], [DRAWING_PANE, PAPER, SECOND]]) {
      for (const options of Object.values(sketchPaneOptions(SKETCHES, new Set(open)))) expect(options?.kind ?? 'document').toBe('document');
    }
  });
});

describe('a layout\'s button and the menu beside them (D81)', () => {
  it('shows a closed sketch in the active one’s place, its tabs and its split as they were', () => {
    const layout = layoutOf(split('horizontal', [2, 1], stack(DRAWING_PANE, 'draw'), stack('styles')), [PAPER, 'measure']);
    const shown = withSketchInPlace(layout, PAPER, DRAWING_PANE);
    expect(shown.root).toEqual(split('horizontal', [2, 1], stack(PAPER, 'draw'), stack('styles')));
    expect(shown.closed?.map(({ pane }) => pane)).toEqual(['measure']);
  });

  it('opens one beside the active one in half of its pane, and of no other', () => {
    const alone = withSketchBeside(layoutOf(stack(DRAWING_PANE)), PAPER, DRAWING_PANE, 'horizontal');
    expect(alone.root).toEqual(split('horizontal', [1, 1], stack(DRAWING_PANE), stack(PAPER)));

    // In a split that runs the same way too, the two are a split of their own (library update PRD D23).
    const third = withSketchBeside(alone, SECOND, DRAWING_PANE, 'horizontal');
    expect(third.root).toEqual(split('horizontal', [1, 1], split('horizontal', [1, 1], stack(DRAWING_PANE), stack(SECOND)), stack(PAPER)));

    const below = withSketchBeside(alone, SECOND, PAPER, 'vertical');
    expect(below.root).toEqual(split('horizontal', [1, 1], stack(DRAWING_PANE), split('vertical', [1, 1], stack(PAPER), stack(SECOND))));
  });

  it('closes one, and the others take its place', () => {
    const layout = layoutOf(split('horizontal', [1, 1], stack(DRAWING_PANE), split('vertical', [1, 1], stack(PAPER), stack(SECOND))));
    expect(withoutSketch(layout, PAPER).root).toEqual(split('horizontal', [1, 1], stack(DRAWING_PANE), stack(SECOND)));
    expect(withoutSketch(withoutSketch(layout, PAPER), SECOND).root).toEqual(stack(DRAWING_PANE));
    // In tabs, the one in front stays in front.
    expect(withoutSketch(layoutOf({ kind: 'stack', panes: [DRAWING_PANE, PAPER], activePane: PAPER }), DRAWING_PANE).root).toEqual(stack(PAPER));
  });
});

describe('the room of a sketch that closes (D81)', () => {
  it('goes back to the sketch it came from, and the windows docked beside them keep theirs', () => {
    for (const docked of [split('horizontal', [2, 1], stack(DRAWING_PANE), stack('draw')), split('horizontal', [1, 2], stack('draw'), stack(DRAWING_PANE))]) {
      const beside = withSketchBeside(layoutOf(docked), PAPER, DRAWING_PANE, 'horizontal');
      expect(withoutSketch(beside, PAPER).root).toEqual(docked);
      const below = withSketchBeside(layoutOf(docked), PAPER, DRAWING_PANE, 'vertical');
      expect(withoutSketch(below, PAPER).root).toEqual(docked);
    }
  });

  it('goes to the next one when the first closes, and to the windows only without a sketch beside it', () => {
    const beside = layoutOf(split('horizontal', [1, 1, 1], stack(DRAWING_PANE), stack(PAPER), stack('draw')));
    expect(withoutSketch(beside, DRAWING_PANE).root).toEqual(split('horizontal', [2, 1], stack(PAPER), stack('draw')));
    const apart = layoutOf(split('vertical', [1, 1], stack(DRAWING_PANE), split('horizontal', [1, 3, 1], stack('draw'), stack(PAPER), stack('modify'))));
    expect(withoutSketch(apart, PAPER).root).toEqual(split('vertical', [1, 1], stack(DRAWING_PANE), split('horizontal', [1, 1], stack('draw'), stack('modify'))));
  });

  it('forgets where it stood: its button chooses that', () => {
    expect(withoutSketch(layoutOf(stack(DRAWING_PANE), [PAPER, 'draw']), PAPER).closed?.map(({ pane }) => pane)).toEqual(['draw']);
  });
});

describe('a layout that is deleted', () => {
  const left = new Set([DRAWING_PANE, SECOND]);

  it('leaves its place to the one the page shows next', () => {
    const layout = layoutOf(split('horizontal', [3, 1], stack(PAPER), stack('draw')));
    expect(withoutGoneSketches(layout, left, SECOND).root).toEqual(split('horizontal', [3, 1], stack(SECOND), stack('draw')));
  });

  it('gives its room to the sketches that are open beside it', () => {
    const layout = layoutOf(split('horizontal', [1, 1, 1], stack(DRAWING_PANE), stack(PAPER), stack('draw')));
    expect(withoutGoneSketches(layout, left, SECOND).root).toEqual(split('horizontal', [2, 1], stack(DRAWING_PANE), stack('draw')));
  });

  it('takes the place of the first of several that are open', () => {
    const layout = layoutOf(split('horizontal', [1, 1, 1], stack(PAPER), stack(SECOND), stack('draw')));
    expect(withoutGoneSketches(layout, new Set([DRAWING_PANE]), DRAWING_PANE).root).toEqual(split('horizontal', [2, 1], stack(DRAWING_PANE), stack('draw')));
  });

  it('changes nothing while every one is there', () => {
    const layout = layoutOf(split('horizontal', [3, 1], stack(PAPER), stack('draw')));
    expect(withoutGoneSketches(layout, ALL, DRAWING_PANE)).toBe(layout);
  });
});

describe('a sketch the user moves in the dock (D81)', () => {
  const tools = split('vertical', [1, 1], stack('properties', 'ucs'), stack('draw'));
  const before = layoutOf(split('horizontal', [3, 5, 2], stack(DRAWING_PANE), stack(PAPER), tools));
  const sizesOf = (layout: DockLayoutSnapshot) => (layout.root?.kind === 'split' ? layout.root.sizes?.map((size) => Number(size.toFixed(6))) : undefined);

  it('leaves the windows docked beside the sketches as large as they were', () => {
    // Below the other: the dock has shared its room with the windows.
    const below = layoutOf(split('horizontal', [5.5, 4.5], split('vertical', [1, 1], stack(DRAWING_PANE), stack(PAPER)), tools));
    expect(sizesOf(withWindowsKept(before, below))).toEqual([0.8, 0.2]);
    // Into its tabs, and then out again to its left, where the two keep how they stand to each other.
    const tabs = layoutOf(split('horizontal', [5.5, 4.5], stack(DRAWING_PANE, PAPER), tools));
    expect(sizesOf(withWindowsKept(before, tabs))).toEqual([0.8, 0.2]);
    const left = layoutOf(split('horizontal', [1, 3, 4], stack(PAPER), stack(DRAWING_PANE), tools));
    expect(sizesOf(withWindowsKept(withWindowsKept(before, tabs), left))).toEqual([0.2, 0.6, 0.2]);
  });

  it('keeps them so across every layout the dock tells of one move, until the sizes have gone back', () => {
    const below = layoutOf(split('horizontal', [5.5, 4.5], split('vertical', [1, 1], stack(DRAWING_PANE), stack(PAPER)), tools));
    // The dropped pane's fit, a frame later: the same shape, its weights committed again. Measured against the drop's own layout
    // it kept nothing, and the windows kept the room the dock had shared with them (CI, 2026-12-16).
    const fitted = layoutOf(split('horizontal', [0.55, 0.45], split('vertical', [0.5, 0.5], stack(DRAWING_PANE), stack(PAPER)), tools));
    expect(withWindowsKept(below, fitted)).toBe(fitted);
    const kept = new KeptWindows();
    expect(sizesOf(kept.told(before, below)!)).toEqual([0.8, 0.2]);
    expect(sizesOf(kept.told(below, fitted)!)).toEqual([0.8, 0.2]);
    // Given back, the dock echoes them: nothing more to keep, and the next move starts from there.
    kept.given();
    const echoed = kept.told(fitted, layoutOf(split('horizontal', [0.8, 0.2], fitted.root!.kind === 'split' ? fitted.root!.children[0] : stack(), tools)));
    expect(echoed).toBeNull();
    const dragged = layoutOf(split('horizontal', [0.6, 0.4], split('vertical', [0.5, 0.5], stack(DRAWING_PANE), stack(PAPER)), tools));
    expect(kept.told(fitted, dragged)).toBeNull();
    // A layout the editor set in between (a sketch opened by its button) starts another move from there.
    const other = new KeptWindows();
    other.told(before, below);
    expect(other.told(layoutOf(below.root), fitted)).toBeNull();
  });

  it('gives the room of one closed by its tab’s × to the other (D82)', () => {
    const closed = layoutOf(split('horizontal', [6, 4], stack(DRAWING_PANE), tools), [PAPER]);
    expect(sizesOf(withWindowsKept(before, closed))).toEqual([0.8, 0.2]);
  });

  it('leaves a divider, a tab and a window the user moved as the dock has them', () => {
    const dragged = layoutOf(split('horizontal', [3, 3, 4], stack(DRAWING_PANE), stack(PAPER), tools));
    expect(withWindowsKept(before, dragged)).toBe(dragged);
    const closed = layoutOf(split('horizontal', [3, 3, 4], stack(DRAWING_PANE), stack(PAPER), stack('draw')));
    expect(withWindowsKept(before, closed)).toBe(closed);
    const apart = layoutOf(split('horizontal', [1, 1, 1, 1], stack('draw'), stack(DRAWING_PANE), stack(PAPER), stack('properties', 'ucs')));
    expect(withWindowsKept(before, apart)).toBe(apart);
  });
});

describe('the sketches apart from the windows (D88)', () => {
  const sideBySide = layoutOf(split('vertical', [3, 1], split('horizontal', [1, 2], stack(DRAWING_PANE), stack(PAPER)), stack('draw', 'modify')), [SECOND, 'measure']);

  it('folds them into the drawing’s one pane, with the room of them all', () => {
    const folded = foldSketches(sideBySide);
    expect(folded.root).toEqual(split('vertical', [3, 1], stack(DRAWING_PANE), stack('draw', 'modify')));
    expect(folded.closed?.map(({ pane }) => pane)).toEqual(['measure']);
    // A paper layout alone folds into the same.
    expect(foldSketches(withoutSketch(sideBySide, DRAWING_PANE)).root).toEqual(folded.root);
    // One that stands elsewhere gives its room to the first.
    const apart = layoutOf(split('horizontal', [2, 1, 1], stack(DRAWING_PANE), stack('draw'), stack(PAPER)));
    expect(foldSketches(apart).root).toEqual(split('horizontal', [3, 1], stack(DRAWING_PANE), stack('draw')));
  });

  it('keeps a window docked among the sketches’ tabs', () => {
    const folded = foldSketches(layoutOf({ kind: 'stack', panes: ['draw', PAPER, DRAWING_PANE], activePane: PAPER }));
    expect(folded.root).toEqual({ kind: 'stack', panes: ['draw', DRAWING_PANE], activePane: DRAWING_PANE });
  });

  it('reads how they stand to each other, and puts them back where the one pane is', () => {
    const tree = sketchTree(sideBySide);
    expect(tree).toEqual(split('horizontal', [1, 2], stack(DRAWING_PANE), stack(PAPER)));
    expect(unfoldSketches(foldSketches(sideBySide), tree, ALL).root).toEqual(sideBySide.root);

    // The windows among the drawing's tabs go with the first sketch.
    const tabbed = unfoldSketches(layoutOf({ kind: 'stack', panes: [DRAWING_PANE, 'draw'], activePane: 'draw' }), tree, ALL);
    expect(tabbed.root).toEqual(split('horizontal', [1, 2], { kind: 'stack', panes: [DRAWING_PANE, 'draw'], activePane: 'draw' }, stack(PAPER)));
  });

  it('leaves out a sketch the drawing no longer has, and leaves the drawing’s pane alone without any', () => {
    const tree = split('horizontal', [1, 2], stack('sketch:FF'), stack(PAPER));
    const folded = layoutOf(stack(DRAWING_PANE));
    expect(unfoldSketches(folded, tree, ALL).root).toEqual(stack(PAPER));
    expect(unfoldSketches(folded, stack('sketch:FF'), ALL)).toEqual(folded);
    expect(unfoldSketches(folded, null, ALL)).toEqual(folded);
  });

  it('gives the dock layouts it takes as they are', () => {
    const open = new Set([DRAWING_PANE, PAPER, SECOND]);
    const layout = withSketchBeside(withSketchBeside(layoutOf(stack(DRAWING_PANE)), PAPER, DRAWING_PANE, 'horizontal'), SECOND, PAPER, 'vertical');
    const taken = reconcileDockLayout(layout, { panes: [...open], paneOptions: sketchPaneOptions(SKETCHES, open) });
    expect(taken.dropped).toEqual([]);
    expect(taken.added).toEqual([]);
    // The same panes in the same proportions: the dock makes a split's sizes one in total.
    expect(sketchTree(taken.layout)).toEqual(
      split('horizontal', [0.5, 0.5], stack(DRAWING_PANE), split('vertical', [0.5, 0.5], stack(PAPER), stack(SECOND))),
    );
  });
});

describe('a split without weights (library update PRD D23, ng-bootstrap#498)', () => {
  const vertical = (...children: DockLayoutNode[]): DockLayoutNode => ({ kind: 'split', direction: 'vertical', children });
  // A phone's: the drawing over its tools, a split the dock fits to the tools.
  const phone = layoutOf(vertical(stack(DRAWING_PANE), stack('draw', 'modify')));

  it('stays without them while its parts stay even, so that the dock fits it', () => {
    expect(foldSketches(phone).root).toEqual(phone.root);
    const tree = split('horizontal', [1, 2], stack(DRAWING_PANE), stack(PAPER));
    const unfolded = unfoldSketches(phone, tree, ALL);
    expect(unfolded.root).toEqual(vertical(tree, stack('draw', 'modify')));
    expect(foldSketches(unfolded).root).toEqual(phone.root);
    expect(withSketchInPlace(phone, PAPER, DRAWING_PANE).root).toEqual(vertical(stack(PAPER), stack('draw', 'modify')));
    // A sketch beside the drawing splits the drawing's pane alone.
    expect(withSketchBeside(phone, PAPER, DRAWING_PANE, 'horizontal').root).toEqual(vertical(split('horizontal', [1, 1], stack(DRAWING_PANE), stack(PAPER)), stack('draw', 'modify')));
    expect(withoutSketch(unfolded, PAPER).root).toEqual(phone.root);
  });

  it('stays without them when a sketch moves or closes by its tab, so that the dock fits it still', () => {
    // Two sketches side by side over the tools, as the dock has not fitted them yet.
    const before = layoutOf(vertical(split('horizontal', [1, 1], stack(DRAWING_PANE), stack(PAPER)), stack('draw', 'modify')));
    // The second closed by its tab's ×: the tools took half the screen again, as [0.5, 0.5].
    const closed = layoutOf(vertical(stack(DRAWING_PANE), stack('draw', 'modify')), [PAPER]);
    expect(withWindowsKept(before, closed)).toBe(closed);
    // Moved among the drawing's tabs.
    const tabs = layoutOf(vertical(stack(DRAWING_PANE, PAPER), stack('draw', 'modify')));
    expect(withWindowsKept(before, tabs)).toBe(tabs);
  });

  it('stays without them when a sketch opens below the drawing: the two are a split of their own, which the dock keeps', () => {
    const below = withSketchBeside(phone, PAPER, DRAWING_PANE, 'vertical');
    // Spliced in as one more child, the two gave the split [0.5, 0.5, 1], and the tools half the screen.
    expect(below.root).toEqual(vertical(split('vertical', [1, 1], stack(DRAWING_PANE), stack(PAPER)), stack('draw', 'modify')));
    // The dock merged the nest into its split, and wrote weights it had not, until ng-bootstrap#504.
    const open = new Set([DRAWING_PANE, PAPER]);
    const tool = { kind: 'tool' as const, size: 'auto' as const };
    const taken = reconcileDockLayout(below, { panes: [...open, 'draw', 'modify'], paneOptions: { ...sketchPaneOptions(SKETCHES, open), draw: tool, modify: tool } });
    expect(taken.layout.root).toEqual(vertical(split('vertical', [0.5, 0.5], stack(DRAWING_PANE), stack(PAPER)), stack('draw', 'modify')));
  });

  it('gets them once its parts differ: the room of a sketch elsewhere goes to the drawing', () => {
    expect(foldSketches(layoutOf(vertical(stack(DRAWING_PANE), stack('draw'), stack(PAPER)))).root).toEqual(split('vertical', [2, 1], stack(DRAWING_PANE), stack('draw')));
  });
});

describe('the sketches a browser keeps (D88)', () => {
  const root = split('horizontal', [1, 1], stack(DRAWING_PANE), stack(PAPER));

  it('keeps them per drawing, the last one first, and nothing for one that shows model space alone', () => {
    const one = keepSketches(null, 'drawings/1', { root, active: PAPER });
    expect(keptSketches(one, 'drawings/1')).toMatchObject({ root, active: PAPER });
    expect(keptSketches(one, 'drawings/2')).toBeNull();

    const two = keepSketches(one, 'drawings/2', { root: stack(PAPER), active: PAPER });
    expect(two.map(({ drawing }) => drawing)).toEqual(['drawings/2', 'drawings/1']);
    expect(keepSketches(two, 'drawings/1', { root: stack(DRAWING_PANE), active: DRAWING_PANE }).map(({ drawing }) => drawing)).toEqual(['drawings/2']);
  });

  it('opens a PCB design on its first sheet, and one without a sheet and every other drawing on model space (command UI PRD D1)', () => {
    expect(openingPane(SKETCHES, true)).toBe(PAPER);
    expect(openingPane(SKETCHES, false)).toBe(DRAWING_PANE);
    expect(openingPane(SKETCHES.slice(0, 1), true)).toBe(DRAWING_PANE);
    expect(openingPane([], true)).toBe(DRAWING_PANE);
  });

  it("keeps a design's board alone, and nothing for its first sheet alone, on which it opens (command UI PRD D4)", () => {
    const board = keepSketches(null, 'drawings/1', { root: stack(DRAWING_PANE), active: DRAWING_PANE }, PAPER);
    expect(keptSketches(board, 'drawings/1')).toMatchObject({ root: stack(DRAWING_PANE), active: DRAWING_PANE });
    expect(unfoldSketches(layoutOf(stack(DRAWING_PANE)), keptSketches(board, 'drawings/1')!.root, ALL).root).toEqual(stack(DRAWING_PANE));
    expect(keepSketches(board, 'drawings/1', { root: stack(PAPER), active: PAPER }, PAPER)).toEqual([]);
    expect(keepSketches(null, 'drawings/1', { root: stack(SECOND), active: SECOND }, PAPER)).toHaveLength(1);
  });

  it('keeps which board a design was about while its sheet was in view', () => {
    const sheet = { root: stack(PAPER), active: PAPER };
    const about = keepSketches(null, 'drawings/1', { ...sheet, board: 8 }, PAPER);
    expect(keptSketches(about, 'drawings/1')).toMatchObject({ ...sheet, board: 8 });
    expect(keepSketches(about, 'drawings/1', sheet, PAPER)).toEqual([]);
  });

  it('keeps fifty', () => {
    let store: unknown = null;
    for (let i = 0; i < 55; i++) store = keepSketches(store, `drawings/${i}`, { root, active: PAPER });
    expect((store as { drawing: string }[]).map(({ drawing }) => drawing)).toEqual(Array.from({ length: 50 }, (_, i) => `drawings/${54 - i}`));
  });

  it('reads nothing from what is not its own', () => {
    const kept = (change: object) => [{ drawing: 'drawings/1', root, active: PAPER, ...change }];
    expect(keptSketches(kept({}), 'drawings/1')).not.toBeNull();
    for (const store of [
      'text',
      [null],
      kept({ active: 3 }),
      kept({ board: '8' }),
      kept({ root: { kind: 'stack', panes: [] } }),
      kept({ root: { kind: 'stack', panes: [1] } }),
      kept({ root: { kind: 'split', direction: 'diagonal', children: [stack(PAPER)] } }),
      kept({ root: split('horizontal', [1, 0], stack(DRAWING_PANE), stack(PAPER)) }),
      // The dock shows a pane once.
      kept({ root: split('horizontal', [1, 1], stack(PAPER), stack(PAPER)) }),
    ]) {
      expect(keptSketches(store, 'drawings/1')).toBeNull();
    }
  });
});
