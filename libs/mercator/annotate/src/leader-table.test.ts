import { buildLeader, buildMultiLeader, splinePoints } from './leader';
import { buildTable, defaultTableStyle } from './table';
import { makeTableEntity } from './table-make';
import { dump, fakeContext } from './test-support';
import type { LineEntity, MTextEntity } from './types';

const ctx = fakeContext();

describe('leaders', () => {
  it('draws the arrow, the line, the landing and the text on the right', async () => {
    const r = buildLeader({ points: [[0, 0, 0], [10, 10, 0]], text: 'Fence' }, ctx);
    expect(r.entities.filter((e) => e.kind === 'solid')).toHaveLength(1);
    const lines = r.entities.filter((e): e is LineEntity => e.kind === 'line');
    expect(lines.map((l) => l.part)).toEqual(['leader', 'landing']);
    const t = r.entities.find((e): e is MTextEntity => e.kind === 'mtext') as MTextEntity;
    expect(t.attachment).toBe(1);
    expect(t.at[0]).toBeGreaterThan(13);
    await expect(dump(r.entities, r.blocks)).toMatchFileSnapshot('golden/leader-straight.txt');
  });

  it('puts the text on the left, above, or takes block content', () => {
    const left = buildLeader({ points: [[0, 0, 0], [-10, 10, 0]], text: 'Hedge' }, ctx);
    expect((left.entities.find((e) => e.kind === 'mtext') as MTextEntity).attachment).toBe(3);
    const above = buildLeader({ points: [[0, 0, 0], [10, 10, 0]], text: 'Wall', side: 'above' }, ctx);
    expect((above.entities.find((e) => e.kind === 'mtext') as MTextEntity).attachment).toBe(1);
    const block = buildLeader({ points: [[0, 0, 0], [10, 10, 0]], block: { name: 'Marker', scale: 2, rotation: 0 } }, ctx);
    expect(block.entities.some((e) => e.kind === 'insert' && e.block === 'Marker')).toBe(true);
  });

  it('draws a spline through its points', async () => {
    const pts = splinePoints([[0, 0], [5, 5], [10, 0]]);
    expect(pts.length).toBeGreaterThan(3);
    expect(pts[0]).toEqual([0, 0]);
    expect(pts[pts.length - 1]).toEqual([10, 0]);
    const r = buildLeader({ points: [[0, 0, 0], [5, 5, 0], [10, 0, 0]], text: 'x', style: { spline: true, arrow: '_None' } }, ctx);
    expect(r.entities.filter((e) => e.part === 'leader').length).toBeGreaterThan(5);
  });

  it('joins several leader lines to one content', async () => {
    const r = buildMultiLeader(
      {
        lines: [{ points: [[0, 0, 0], [8, 6, 0]] }, { points: [[0, 12, 0], [8, 6, 0]] }],
        contentAt: [12, 6, 0],
        text: 'Two points',
      },
      ctx,
    );
    expect(r.entities.filter((e) => e.kind === 'solid')).toHaveLength(2);
    expect(r.entities.filter((e) => e.kind === 'mtext')).toHaveLength(1);
    await expect(dump(r.entities, r.blocks)).toMatchFileSnapshot('golden/multileader.txt');
  });
});

describe('tables', () => {
  const input = {
    origin: [0, 0, 0] as const,
    columnWidths: [20, 30, 50],
    minRowHeight: 6,
    title: 'Points',
    header: ['No', 'Code', 'Remark'],
    rows: [['1', 'A', 'short'], ['2', 'B', { text: 'a remark that is much longer than the column is wide', alignment: 1 }]],
  };

  it('lays out title, header and data rows, with the borders and the cell texts', async () => {
    const r = buildTable(input, ctx);
    expect(r.width).toBe(100);
    expect(r.rowHeights).toHaveLength(4);
    expect(r.entities.filter((e) => e.kind === 'mtext')).toHaveLength(1 + 3 + 6);
    await expect(dump(r.entities)).toMatchFileSnapshot('golden/table.txt');
  });

  it('grows a row with the text wrapped in its column', () => {
    const r = buildTable(input, ctx);
    expect(r.rowHeights[3]).toBeGreaterThan(r.rowHeights[2]);
    expect(r.height).toBeCloseTo(r.rowHeights.reduce((a, b) => a + b, 0));
  });

  it('merges cells: a title across the table, a cell across two columns', () => {
    const r = buildTable({ ...input, rows: [[{ text: 'wide', spanColumns: 2 }, 'x']] }, ctx);
    const wide = r.entities.find((e): e is MTextEntity => e.kind === 'mtext' && e.value === 'wide') as MTextEntity;
    expect(wide.width).toBeCloseTo(50 - 3);
    const title = r.entities.find((e): e is MTextEntity => e.kind === 'mtext' && e.value === 'Points') as MTextEntity;
    expect(title.width).toBeCloseTo(100 - 3);
  });

  it('leaves out the title and the header the style suppresses', () => {
    const r = buildTable({ ...input, style: { ...defaultTableStyle, suppressTitle: true, suppressHeader: true } }, ctx);
    expect(r.rowHeights).toHaveLength(2);
  });

  it('makes a TABLE entity with its style from rows of strings', () => {
    const t = makeTableEntity([['No', 'Code'], ['1', 'A']], { columnWidth: 20, rowHeight: 6, title: 'Points', header: true });
    expect(t.content.rows).toHaveLength(3);
    expect(t.content.columns).toHaveLength(2);
    expect(t.content.mergedCellRanges).toHaveLength(1);
    expect(t.content.rows[2].cells[1].contents[0].cadValue.formattedValue).toBe('A');
    expect(t.content.style.suppressTitle).toBe(false);
  });
});
