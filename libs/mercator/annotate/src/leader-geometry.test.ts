import { changeLeader, buildLeader, buildMultiLeader, layoutMultiLeader, leaderGeometry, multiLeaderGeometry, styleOfGeometry, type MultiLeaderGeometry } from './leader';
import { fakeContext } from './test-support';

const ctx = fakeContext();

// A leader is geometry first (annotation PRD D29, M12): the roots, the lines with the tip first, the connection point, the landing and the text's place.
describe('the geometry of a leader', () => {
  const made = (): MultiLeaderGeometry => leaderGeometry({ points: [[0, 0, 0], [10, 10, 0]], text: 'Fence', style: { landing: 3, textGap: 1, textHeight: 2.5 } }, ctx).geometry as MultiLeaderGeometry;

  it('has one root: the line holds its tip, the root the end of the line and the landing', () => {
    const g = made();
    expect(g.roots).toHaveLength(1);
    expect(g.roots[0].lines[0].points).toEqual([[0, 0]]);
    expect(g.roots[0].connection).toEqual([10, 10]);
    expect(g.roots[0].direction).toEqual([1, 0]);
    expect(g.roots[0].landing).toBe(3);
  });

  it('places the text past the landing and the gap, at the middle of its top line', () => {
    const t = made().text!;
    expect(t.at[0]).toBeCloseTo(14, 9);
    expect(t.at[1]).toBeCloseTo(11.25, 9);
    expect(t.attachment).toBe(1);
  });

  it('cuts the line by its arrow and draws a filled arrow with the landing', () => {
    const parts = layoutMultiLeader(made());
    expect(parts.map((p) => p.kind)).toEqual(['arrow', 'line', 'line', 'text']);
    const line = parts[1] as { points: readonly (readonly [number, number])[] };
    // The closed filled arrow of 2.5 cuts 2.5 off the line along its way.
    expect(Math.hypot(line.points[0][0], line.points[0][1])).toBeCloseTo(2.5, 9);
  });

  it('a tick or no arrow cuts nothing off', () => {
    const g = leaderGeometry({ points: [[0, 0, 0], [10, 0, 0]], text: 'x', style: { arrow: '_Oblique' } }, ctx).geometry as MultiLeaderGeometry;
    const line = layoutMultiLeader(g).find((p) => p.kind === 'line') as { points: readonly (readonly [number, number])[] };
    expect(line.points[0]).toEqual([0, 0]);
  });

  it('puts a left leader\'s text on the left, attached by its right edge', () => {
    const g = leaderGeometry({ points: [[0, 0, 0], [-10, 10, 0]], text: 'Hedge' }, ctx).geometry as MultiLeaderGeometry;
    expect(g.roots[0].direction).toEqual([-1, 0]);
    expect(g.text!.attachment).toBe(3);
    expect(g.text!.at[0]).toBeCloseTo(-14, 9);
  });

  it('a multileader keeps every line on one root', () => {
    const g = multiLeaderGeometry({ lines: [{ points: [[0, 0, 0], [20, 5, 0]] }, { points: [[0, 10, 0], [20, 5, 0]] }], contentAt: [30, 5, 0], text: 'Two' }, ctx).geometry as MultiLeaderGeometry;
    expect(g.roots).toHaveLength(1);
    expect(g.roots[0].lines).toHaveLength(2);
    expect(g.roots[0].connection).toEqual([20, 5]);
    expect(layoutMultiLeader(g).filter((p) => p.kind === 'arrow')).toHaveLength(2);
  });

  it('an invisible path draws no lines and no arrows', () => {
    const g = { ...made(), path: 'invisible' as const };
    expect(layoutMultiLeader(g).map((p) => p.kind)).toEqual(['line', 'text']);
  });
});

describe('changing a leader', () => {
  const two = (): MultiLeaderGeometry =>
    multiLeaderGeometry({ lines: [{ points: [[0, 0, 0], [20, 5, 0]] }, { points: [[0, 10, 0], [20, 5, 0]] }], contentAt: [30, 5, 0], text: 'Two' }, ctx).geometry as MultiLeaderGeometry;

  it('changes the text and keeps its place', () => {
    const g = two();
    const next = changeLeader(g, { kind: 'text', text: 'Three' }, ctx);
    expect(next.text!.value).toBe('Three');
    expect(next.text!.at).toEqual(g.text!.at);
  });

  it('an empty text takes the text away', () => {
    expect(changeLeader(two(), { kind: 'text', text: '' }, ctx).text).toBeNull();
  });

  it('a style change places the text again: a longer landing pushes it away', () => {
    const g = two();
    const next = changeLeader(g, { kind: 'landing', distance: 8 }, ctx);
    expect(next.roots[0].landing).toBe(8);
    expect(next.text!.at[0] - g.text!.at[0]).toBeCloseTo(5, 9);
    expect(styleOfGeometry(next).landing).toBe(8);
  });

  it('another arrow and size reach every line', () => {
    const next = changeLeader(two(), { kind: 'style', style: { arrow: '_Dot', arrowSize: 4 } }, ctx);
    const arrows = layoutMultiLeader(next).filter((p) => p.kind === 'arrow') as { name: string; size: number }[];
    expect(arrows.map((a) => [a.name, a.size])).toEqual([['_Dot', 4], ['_Dot', 4]]);
  });

  it('adds a line to the nearest root and removes the one nearest to a point, never the last', () => {
    const g = two();
    const more = changeLeader(g, { kind: 'addLine', to: [0, 20] }, ctx);
    expect(more.roots[0].lines).toHaveLength(3);
    const fewer = changeLeader(more, { kind: 'removeLine', near: [0, 19] }, ctx);
    expect(fewer.roots[0].lines.map((l) => l.points[0])).toEqual([[0, 0], [0, 10]]);
    const one = changeLeader(changeLeader(fewer, { kind: 'removeLine', near: [0, 0] }, ctx), { kind: 'removeLine', near: [0, 10] }, ctx);
    expect(one.roots[0].lines).toHaveLength(1);
  });

  it('moves a tip, and moves the text with its landing while the lines stay at their tips', () => {
    const g = two();
    const tipped = changeLeader(g, { kind: 'moveTip', root: 0, line: 1, to: [3, 12] }, ctx);
    expect(tipped.roots[0].lines[1].points[0]).toEqual([3, 12]);
    const moved = changeLeader(g, { kind: 'moveText', to: [g.text!.at[0] + 5, g.text!.at[1] + 2] }, ctx);
    expect(moved.roots[0].connection).toEqual([25, 7]);
    expect(moved.roots[0].lines[0].points[0]).toEqual([0, 0]);
  });

  it('the entities of a preview come from the same geometry', () => {
    const r = buildLeader({ points: [[0, 0, 0], [10, 10, 0]], text: 'Fence' }, ctx);
    expect(r.geometry).not.toBeNull();
    expect(buildMultiLeader({ lines: [], contentAt: [0, 0, 0] }, ctx).geometry).toBeNull();
  });
});
