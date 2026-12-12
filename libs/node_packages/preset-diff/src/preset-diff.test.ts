import { describe, expect, it } from 'vitest';
import { diffTree, isNodeChanged, resetNode, resolveTree, type PresetNode, type TreeChange } from './index';

interface Data {
  readonly label: string;
  readonly tags?: readonly string[];
}
type Node = PresetNode<Data>;
type Change = TreeChange<Data>;

const n = (id: string, ...children: Node[]): Node => (children.length > 0 ? { id, data: { label: id }, children } : { id, data: { label: id } });

/** A tree as text: `draw(line arc) modify(trim)`, with a label that isn't the id after a colon. */
const text = (tree: readonly Node[]): string =>
  tree
    .map(({ id, data, children = [] }) => `${id}${data.label === id ? '' : `:${data.label}`}${children.length > 0 ? `(${text(children)})` : ''}`)
    .join(' ');

const PRESET: readonly Node[] = [
  n('draw', n('lines', n('line'), n('polyline'), n('ray')), n('circles', n('circle'), n('arc'))),
  n('modify', n('edges', n('offset'), n('trim'), n('extend'), n('break')), n('erasers', n('erase'))),
  n('annotate', n('texts', n('text'))),
];

const resolved = (changes: readonly Change[], preset: readonly Node[] = PRESET): string => text(resolveTree(preset, changes).tree);

/** The preset with one list of children replaced. */
const withChildren = (tree: readonly Node[], id: string, change: (children: readonly Node[]) => readonly Node[]): Node[] =>
  tree.map((node) => (node.id === id ? { ...node, children: change(node.children ?? []) } : node.children ? { ...node, children: withChildren(node.children, id, change) } : node));

const walk = (tree: readonly Node[]): Node[] => tree.flatMap((node) => [node, ...walk(node.children ?? [])]);
const find = (tree: readonly Node[], id: string): Node | undefined => walk(tree).find((node) => node.id === id);

// ---------------------------------------------------------------------------------------------------------------------
// Generated trees, the same on every run.

function random(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % below;
  };
}

interface Loose {
  id: string;
  data: Data;
  children: Loose[];
}
const loose = (tree: readonly Node[]): Loose[] => tree.map(({ id, data, children = [] }) => ({ id, data, children: loose(children) }));
const strict = (tree: readonly Loose[]): Node[] => tree.map(({ id, data, children }) => (children.length > 0 ? { id, data, children: strict(children) } : { id, data }));

function generated(next: (below: number) => number): Node[] {
  let count = 0;
  const level = (depth: number): Node[] =>
    Array.from({ length: next(depth === 0 ? 5 : 6) }, () => {
      const id = `p${count++}`;
      const children = depth < 3 ? level(depth + 1) : [];
      return n(id, ...children);
    });
  return level(0);
}

/** The tree after a number of moves, removals, additions and renames, as a user makes them. */
function edited(tree: readonly Node[], next: (below: number) => number, steps: number): Node[] {
  const roots = loose(tree);
  const lists = (inside: Loose[] = roots): Loose[][] => [inside, ...inside.flatMap((node) => lists(node.children))];
  for (let step = 0; step < steps; step++) {
    const filled = lists().filter((list) => list.length > 0);
    const list = filled[next(Math.max(1, filled.length))];
    const at = list === undefined ? 0 : next(list.length);
    const kind = next(4);
    if (kind === 0 || list === undefined) {
      const target = lists()[next(lists().length)];
      const id = `u${step}`;
      target.splice(next(target.length + 1), 0, { id, data: { label: id, tags: [id] }, children: [] });
    } else if (kind === 1) {
      list.splice(at, 1);
    } else if (kind === 2) {
      list[at] = { ...list[at], data: { ...list[at].data, label: `renamed ${step}` } };
    } else {
      const [node] = list.splice(at, 1);
      const target = lists()[next(lists().length)];
      target.splice(next(target.length + 1), 0, node);
    }
  }
  return strict(roots);
}

// ---------------------------------------------------------------------------------------------------------------------

describe('a diff over a preset', () => {
  it('R1: gives the tree again, for any tree', () => {
    for (let seed = 0; seed < 400; seed++) {
      const next = random(seed);
      const preset = generated(next);
      const tree = edited(preset, next, next(12));
      const changes = diffTree(preset, tree);
      // Through storage and back.
      const { tree: again, unused } = resolveTree(preset, JSON.parse(JSON.stringify(changes)) as Change[]);
      expect(again, `seed ${seed}`).toEqual(tree);
      expect(unused, `seed ${seed}`).toEqual([]);
      // And the diff of that is the same diff.
      expect(diffTree(preset, again), `seed ${seed}`).toEqual(changes);
    }
  });

  it('R2: is empty for the preset itself, and for a change that was taken back', () => {
    expect(diffTree(PRESET, PRESET)).toEqual([]);
    expect(diffTree(PRESET, JSON.parse(JSON.stringify(PRESET)) as Node[])).toEqual([]);
  });

  it('R2: writes one change for one moved node, however many siblings it passed', () => {
    const last = withChildren(PRESET, 'edges', ([first, ...rest]) => [...rest, first]);
    expect(diffTree(PRESET, last)).toEqual([{ op: 'place', id: 'offset', parent: 'edges', after: 'break', before: null }]);
    const first = withChildren(PRESET, 'edges', (children) => [children[3], ...children.slice(0, 3)]);
    expect(diffTree(PRESET, first)).toEqual([{ op: 'place', id: 'break', parent: 'edges', after: null, before: 'offset' }]);
  });

  it('R2: writes a removed parent once, not its children', () => {
    expect(diffTree(PRESET, PRESET.slice(0, 2))).toEqual([{ op: 'remove', id: 'annotate' }]);
  });

  it('R2: writes only the fields that changed, and compares them as JSON', () => {
    const preset: Node[] = [{ id: 'a', data: { label: 'A', tags: ['x'] } }];
    expect(diffTree(preset, [{ id: 'a', data: { label: 'B', tags: ['x'] } }])).toEqual([{ op: 'set', id: 'a', data: { label: 'B' } }]);
    expect(diffTree(preset, [{ id: 'a', data: { label: 'A', tags: ['x', 'y'] } }])).toEqual([{ op: 'set', id: 'a', data: { tags: ['x', 'y'] } }]);
  });

  it('refuses a tree that uses an id twice', () => {
    expect(() => diffTree(PRESET, [...PRESET, n('line')])).toThrow("'line' twice");
    expect(() => resolveTree([n('a'), n('a')], [])).toThrow("'a' twice");
  });
});

describe('a later preset', () => {
  // The user moved `trim` to the front, put `line` behind it, and removed `break`.
  const user = withChildren(
    withChildren(PRESET, 'lines', (children) => children.slice(1)),
    'edges',
    ([offset, trim, extend]) => [trim, n('line'), offset, extend],
  );
  const changes = diffTree(PRESET, user);

  it('R3: shows a new node where the preset has it', () => {
    const later = withChildren(PRESET, 'edges', ([offset, trim, extend, broken]) => [offset, trim, extend, n('split'), broken]);
    expect(resolved(changes, later)).toBe('draw(lines(polyline ray) circles(circle arc)) modify(edges(trim line offset extend split) erasers(erase)) annotate(texts(text))');
  });

  it('R3: keeps the order of what the user never touched as the preset changes it', () => {
    const later = withChildren(PRESET, 'circles', (children) => [...children].reverse());
    expect(resolved(changes, later)).toContain('circles(arc circle)');
  });

  it('R4: leaves a new node out of what the user removed, but not what they moved out of it', () => {
    const moved = withChildren(PRESET.slice(0, 2), 'erasers', (children) => [...children, n('text')]);
    const later = withChildren(PRESET, 'annotate', (children) => [...children, n('dimensions', n('linear'))]);
    const tree = resolved(diffTree(PRESET, moved), later);
    expect(tree).toContain('erasers(erase text)');
    expect(tree).not.toContain('annotate');
    expect(tree).not.toContain('linear');
  });

  it('places a node by its other neighbour when the first is gone, and at the end when both are', () => {
    const place: Change = { op: 'place', id: 'u', parent: 'edges', after: 'gone', before: 'trim', data: { label: 'u' } };
    expect(resolved([place])).toContain('edges(offset u trim extend break)');
    expect(resolved([{ ...place, before: 'gone too' }])).toContain('edges(offset trim extend break u)');
    expect(resolved([{ ...place, after: null, before: 'gone too' }])).toContain('edges(u offset trim extend break)');
  });

  it('R5: keeps what it cannot use, and writes it back', () => {
    // A newer version's window and a command in it, and a rename of a group this version lacks.
    const newer: Change[] = [
      { op: 'place', id: 'line', parent: 'sketch', after: null, before: null },
      { op: 'set', id: 'sketch', data: { label: 'My sketch' } },
      { op: 'remove', id: 'dimensions' },
    ];
    const { tree, unused } = resolveTree(PRESET, [...changes.filter((c) => c.id !== 'line'), ...newer]);
    expect(unused).toEqual(newer);
    expect(text(tree)).toContain('lines(line polyline ray)');
    // Another change is saved, and all three are still there.
    const saved = diffTree(PRESET, tree.slice(0, 2), { unused });
    expect(saved).toEqual(expect.arrayContaining(newer));
    expect(saved).toContainEqual({ op: 'remove', id: 'annotate' });
  });

  it('R5: drops what it could not use once the user changes the same node', () => {
    const unused: Change[] = [{ op: 'place', id: 'line', parent: 'sketch', after: null, before: null }];
    const without = withChildren(PRESET, 'lines', (children) => children.slice(1));
    expect(diffTree(PRESET, without, { unused })).toEqual([{ op: 'remove', id: 'line' }]);
  });
});

describe('changes nobody checked', () => {
  it('R6: a node in itself, or two in each other, stay where the preset has them', () => {
    const inItself: Change = { op: 'place', id: 'draw', parent: 'lines', after: null, before: null };
    expect(resolveTree(PRESET, [inItself])).toEqual({ tree: PRESET, unused: [inItself] });

    const first: Change = { op: 'place', id: 'draw', parent: 'edges', after: null, before: null };
    const second: Change = { op: 'place', id: 'modify', parent: 'lines', after: null, before: null };
    const { tree, unused } = resolveTree(PRESET, [first, second]);
    // The first can't be made while the second takes its target away. The second can, once the first is out of the way.
    expect(unused).toEqual([first]);
    expect(walk(tree)).toHaveLength(walk(PRESET).length);
  });

  it('reads null as absent, as a server may send it, and the other way round', () => {
    const stored = [
      { op: 'remove', id: 'ray', parent: null, after: null, before: null, data: null },
      { op: 'place', id: 'trim', parent: 'edges', before: 'offset', data: null },
      { op: 'place', id: 'u', after: 'draw', data: { label: 'u' } },
    ] as unknown as Change[];
    const { tree, unused } = resolveTree(PRESET, stored);
    expect(unused).toEqual([]);
    expect(text(tree)).toBe('draw(lines(line polyline) circles(circle arc)) u modify(edges(trim offset extend break) erasers(erase)) annotate(texts(text))');
  });

  it('R6: the first of two changes to one node counts', () => {
    const changes: Change[] = [
      { op: 'remove', id: 'line' },
      { op: 'place', id: 'line', parent: 'edges', after: null, before: null },
      { op: 'set', id: 'arc', data: { label: 'one' } },
      { op: 'set', id: 'arc', data: { label: 'two' } },
      { op: 'place', id: 'ray', parent: null, after: null, before: 'draw', data: { label: 'not the preset' } },
    ];
    const { tree, unused } = resolveTree(PRESET, changes);
    expect(unused).toEqual([changes[1], changes[3], changes[4]]);
    expect(text(tree)).toContain('lines(polyline ray) circles(circle arc:one)');
  });

  it('R6: never throws, never loses a change and never shows a node twice', () => {
    const ids = [...walk(PRESET).map((node) => node.id), 'u1', 'u2', 'u3', 'gone'];
    const nonsense: unknown[] = [null, 7, {}, { op: 'remove' }, { op: 'place', id: 'line' }, { op: 'spin', id: 'line' }, { op: 'set', id: 'line', data: 'x' }, { op: 'place', id: 'u1', data: [] }];
    for (let seed = 0; seed < 400; seed++) {
      const next = random(seed);
      const pick = <T,>(list: readonly T[]): T => list[next(list.length)];
      const changes = Array.from({ length: next(20) }, (): unknown => {
        const id = pick(ids);
        switch (next(5)) {
          case 0:
            return pick(nonsense);
          case 1:
            return { op: 'remove', id };
          case 2:
            return { op: 'set', id, data: { label: 'x' } };
          default:
            return { op: 'place', id, parent: next(4) === 0 ? null : pick(ids), after: pick([null, ...ids]), before: pick([null, ...ids]), ...(id.startsWith('u') ? { data: { label: id } } : {}) };
        }
      }) as Change[];
      const { tree, unused } = resolveTree(PRESET, changes);
      const shown = walk(tree).map((node) => node.id);
      expect(new Set(shown).size, `seed ${seed}`).toBe(shown.length);
      expect(changes, `seed ${seed}`).toEqual(expect.arrayContaining(unused as Change[]));
      // What was used is a diff like any other.
      expect(resolveTree(PRESET, diffTree(PRESET, tree)).tree, `seed ${seed}`).toEqual(tree);
    }
  });

  it('R6: takes a chain of any length', () => {
    const chain = Array.from({ length: 20_000 }, (_, i): Change => ({ op: 'place', id: `u${i}`, parent: i === 0 ? null : `u${i - 1}`, after: null, before: null, data: { label: '' } }));
    const { tree, unused } = resolveTree<Data>([], chain);
    expect(unused).toEqual([]);
    expect(tree).toHaveLength(1);
    expect(diffTree([], tree)).toHaveLength(20_000);
  });

  it('R7: touches neither input, and gives the preset own objects where nothing changed', () => {
    const changes: Change[] = [
      { op: 'set', id: 'line', data: { label: 'Straight' } },
      { op: 'place', id: 'trim', parent: 'edges', after: null, before: 'offset' },
    ];
    const before = JSON.stringify([PRESET, changes]);
    const { tree } = resolveTree(PRESET, changes);
    expect(JSON.stringify([PRESET, changes])).toBe(before);
    expect(tree[2]).toBe(PRESET[2]);
    expect(find(tree, 'circles')).toBe(find(PRESET, 'circles'));
    expect(find(tree, 'erasers')).toBe(find(PRESET, 'erasers'));
    expect(find(tree, 'lines')).not.toBe(find(PRESET, 'lines'));
  });
});

describe('resetting one node', () => {
  // Draw: renamed and behind Modify, `arc` gone, `line` moved to Modify, `erase` moved in, and a group of the user's own.
  const user: Node[] = (() => {
    const [draw, modify, annotate] = withChildren(
      withChildren(PRESET, 'edges', (children) => [...children, n('line')]),
      'erasers',
      () => [],
    );
    const inside = [n('lines', n('polyline'), n('ray'), n('erase')), n('circles', n('circle')), n('u-mine', n('u-1'))];
    return [modify, { id: 'draw', data: { label: 'Sketch' }, children: inside }, annotate];
  })();

  it('brings back its inside, and sends home what was moved into it', () => {
    expect(text(resetNode(PRESET, user, 'draw'))).toBe(
      'modify(edges(offset trim extend break) erasers(erase)) draw:Sketch(lines(line polyline ray) circles(circle arc)) annotate(texts(text))',
    );
  });

  it('says whether there is anything to reset', () => {
    expect(isNodeChanged(PRESET, user, 'draw')).toBe(true);
    expect(isNodeChanged(PRESET, user, 'annotate')).toBe(false);
    // Its name and its place are not its inside.
    expect(isNodeChanged(PRESET, resetNode(PRESET, user, 'draw'), 'draw')).toBe(false);
  });

  it('leaves everything else as the user has it', () => {
    const other = withChildren(user, 'texts', (children) => [...children, n('u-note')]);
    expect(text(resetNode(PRESET, other, 'draw'))).toContain('texts(text u-note)');
  });
});
