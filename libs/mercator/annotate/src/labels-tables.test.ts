import { boundaryLabels, diffLabels, labelXData, lengthText, paperToDrawing, readableAngle, type BoundaryLine } from './boundary-labels';
import { buildCoordinateTable, buildLegend, collectLegendItems, coordinateTableKey, coordinateTableMatches, legendMatches, type CoordinateTableOptions } from './coordinate-table';
import { buildDimension } from './build-dimension';
import { inferStyleFromStored, withStyle } from './infer';
import { matchesStored } from './match';
import { niceLength, northArrow, scaleBar } from './north-scale';
import { dump, fakeContext, linearData, paperStyle } from './test-support';
import type { AnnotEntity, MTextEntity } from './types';

const ctx = fakeContext();

describe('labels of a boundary (D7)', () => {
  const square: BoundaryLine = {
    key: 'L1',
    closed: true,
    vertices: [
      { at: [0, 0], name: 'A' },
      { at: [20, 0], name: 'B' },
      { at: [20, 15], name: 'C' },
      { at: [0, 15], name: 'D' },
    ],
  };

  it('sizes a text on paper at the drawing scale', () => {
    expect(paperToDrawing(2.5, 500)).toBeCloseTo(1.25);
    expect(paperToDrawing(2.5, 500, 1000)).toBeCloseTo(1250);
  });

  it('gives each segment its length and each corner its name, with stable keys', async () => {
    const labels = boundaryLabels(square, { scale: 100, decimals: 2 });
    expect(labels.filter((l) => l.kind === 'length').map((l) => l.text)).toEqual(['20.00', '15.00', '20.00', '15.00']);
    expect(labels.filter((l) => l.kind === 'corner').map((l) => l.text)).toEqual(['A', 'B', 'C', 'D']);
    expect(labels.map((l) => l.key)).toContain('L1:seg:0');
    expect(labels.map((l) => l.key)).toContain('L1:corner:3');
    expect(labels.every((l) => !l.crowded)).toBe(true);
    expect(labels[0].entity.height).toBeCloseTo(0.25);
    await expect(dump(labels.map((l) => l.entity))).toMatchFileSnapshot('golden/boundary-labels.txt');
  });

  it('reads from below or the right and puts the lengths outside the area', () => {
    const labels = boundaryLabels(square, { scale: 100 });
    const bottom = labels.find((l) => l.key === 'L1:seg:0')?.entity as MTextEntity;
    const top = labels.find((l) => l.key === 'L1:seg:2')?.entity as MTextEntity;
    expect(bottom.at[1]).toBeLessThan(0);
    expect(top.at[1]).toBeGreaterThan(15);
    for (const l of labels) {
      const a = l.entity.rotation;
      expect(a <= Math.PI / 2 + 1e-9 || a > (3 * Math.PI) / 2 + 1e-9).toBe(true);
    }
    const inside = boundaryLabels(square, { scale: 100, side: 'inside' }).find((l) => l.key === 'L1:seg:0')?.entity as MTextEntity;
    expect(inside.at[1]).toBeGreaterThan(0);
    expect(readableAngle(Math.PI)).toBeCloseTo(0);
  });

  it('writes an arc with its length and its radius, and the decimal comma', () => {
    const arc: BoundaryLine = { key: 'A', closed: false, vertices: [{ at: [0, 0], bulge: 1 }, { at: [10, 0] }] };
    const labels = boundaryLabels(arc, { scale: 100, decimalSeparator: ',', corners: false });
    expect(labels).toHaveLength(1);
    expect(labels[0].text).toBe('15,71 (R 5,00)');
    expect(lengthText({ length: 12.345, radius: 0 }, 2, '.', 1)).toBe('12.35');
  });

  it('keeps labels from lying over each other: a short segment between two long ones', () => {
    const tight: BoundaryLine = { key: 'T', closed: false, vertices: [{ at: [0, 0] }, { at: [0.3, 0] }, { at: [0.6, 0] }] };
    const labels = boundaryLabels(tight, { scale: 100, corners: false });
    const [a, b] = labels.map((l) => l.entity);
    const apart = Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1]);
    expect(apart).toBeGreaterThan(0.25 * 0.6 * 4 * 0.5);
  });

  it('says what to add, update and remove when the line changes', () => {
    const before = boundaryLabels(square, { scale: 100 });
    const moved: BoundaryLine = { ...square, vertices: square.vertices.slice(0, 3) };
    const diff = diffLabels(before.map((l) => ({ key: l.key, text: l.text })), boundaryLabels(moved, { scale: 100 }));
    expect(diff.remove).toEqual(['L1:seg:3', 'L1:corner:3']);
    expect(diff.add).toHaveLength(0);
    expect(diff.update.length).toBeGreaterThan(0);
    expect(labelXData(moved, before[0])).toEqual({ labelOf: 'L1', labelKey: 'L1:seg:0' });
  });
});

describe('the table of coordinates and the legend (D8)', () => {
  const options: CoordinateTableOptions = {
    id: 'CT1',
    columns: ['name', 'x', 'y', 'code'],
    decimals: { x: 3, y: 3 },
    decimalSeparator: ',',
    order: 'name',
    origin: [0, 0, 0],
    minRowHeight: 6,
    title: 'Coordinates',
  };
  const rows = [
    { name: 'P10', x: 100.5, y: 200.25, code: 'HK' },
    { name: 'P2', x: 101, y: 202, code: 'G' },
  ];

  it('orders by the number in a name, with the chosen columns and decimals', async () => {
    const r = buildCoordinateTable(rows, options, ctx);
    const texts = r.built.entities.filter((e): e is MTextEntity => e.kind === 'mtext').map((e) => e.value);
    expect(texts.slice(0, 5)).toEqual(['Coordinates', 'Point', 'X', 'Y', 'Code']);
    expect(texts.slice(5, 9)).toEqual(['P2', '101,000', '202,000', 'G']);
    await expect(dump(r.built.entities)).toMatchFileSnapshot('golden/coordinate-table.txt');
  });

  it('has a key that says whether a stored table still matches the points', () => {
    const key = coordinateTableKey(rows, options);
    expect(coordinateTableMatches(key, rows, options)).toBe(true);
    expect(coordinateTableMatches(key, [...rows].reverse(), options)).toBe(true);
    expect(coordinateTableMatches(key, [{ ...rows[0], x: 100.6 }, rows[1]], options)).toBe(false);
    expect(coordinateTableMatches(key, rows, { ...options, decimals: { x: 2, y: 3 } })).toBe(false);
  });

  it('lists the symbols, line styles and hatches the drawing uses, once each', async () => {
    const items = collectLegendItems([
      { kind: 'hatch', name: 'Garden', ref: 'GRASS' },
      { kind: 'symbol', name: 'Tree', ref: 'TREE' },
      { kind: 'line', name: 'Fence', ref: 'FENCE' },
      { kind: 'symbol', name: 'Tree', ref: 'TREE' },
      { kind: 'symbol', name: '', ref: 'NONAME' },
    ]);
    expect(items.map((i) => i.name)).toEqual(['Tree', 'Fence', 'Garden']);
    const legend = buildLegend(items, { id: 'LG', origin: [0, 0, 0], swatch: 5, rowGap: 2, textHeight: 2.5, title: 'Legend' });
    expect(legend.entities.filter((e) => e.part === 'legend-text')).toHaveLength(3);
    expect(legendMatches(legend.key, items, { id: 'LG' })).toBe(true);
    expect(legendMatches(legend.key, items.slice(1), { id: 'LG' })).toBe(false);
    await expect(dump(legend.entities)).toMatchFileSnapshot('golden/legend.txt');
  });

  it('fits a symbol of any size in its swatch, its middle on the swatch\'s middle', () => {
    // A north arrow of a sheet: 30 by 60 mm, drawn up and right of its point. The swatch is 5 units.
    const items = [{ kind: 'symbol' as const, name: 'North', ref: 'NORTH', box: [0, 0, 30, 60] as const }];
    const legend = buildLegend(items, { id: 'LG', origin: [0, 0, 0], swatch: 5, rowGap: 2, textHeight: 2.5 });
    const swatch = legend.entities.find((e) => e.part === 'legend-swatch') as Extract<AnnotEntity, { kind: 'insert' }>;
    // Its larger side is the swatch's: 60 x scale = 5.
    expect(swatch.scale).toBeCloseTo(5 / 60, 12);
    // The middle of its box, (15, 30) through the insert, is the swatch's middle: (2.5, -2.5).
    expect(swatch.at[0] + 15 * swatch.scale).toBeCloseTo(2.5, 12);
    expect(swatch.at[1] + 30 * swatch.scale).toBeCloseTo(-2.5, 12);
    // The key is what the legend shows, not how large a symbol is: a legend made before keeps matching.
    expect(legendMatches(legend.key, items.map((item) => ({ kind: item.kind, name: item.name, ref: item.ref })), { id: 'LG' })).toBe(true);
  });
});

describe('north arrow and scale bar', () => {
  it('makes a north arrow in paper millimetres at the scale, turned to north', () => {
    const plain = northArrow({ at: [10, 10, 0], sizeMm: 15, scale: 500 });
    const tip = (plain.find((e) => e.kind === 'fill') as Extract<AnnotEntity, { kind: 'fill' }>).points[0];
    expect(tip[1] - 10).toBeCloseTo(7.5);
    const turned = northArrow({ at: [10, 10, 0], sizeMm: 15, scale: 500, rotation: Math.PI / 2 });
    const t2 = (turned.find((e) => e.kind === 'fill') as Extract<AnnotEntity, { kind: 'fill' }>).points[0];
    expect(t2[0] - 10).toBeCloseTo(-7.5);
  });

  it('has four plain forms', async () => {
    for (const form of ['arrow', 'half', 'compass', 'circle'] as const) {
      const es = northArrow({ at: [0, 0, 0], sizeMm: 10, scale: 100, form });
      expect(es.length).toBeGreaterThan(1);
      await expect(dump(es)).toMatchFileSnapshot(`golden/north-${form}.txt`);
    }
  });

  it('takes the bar\'s length from the scale: a round length at or below the wanted paper length', async () => {
    expect(niceLength(25)).toBe(20);
    expect(niceLength(26)).toBe(20);
    expect(niceLength(0.7)).toBe(0.5);
    const bar = scaleBar({ at: [0, 0, 0], scale: 500, paperLengthMm: 50, divisions: 4 });
    expect(bar.lengthMeters).toBe(20);
    expect(bar.paperLengthMm).toBeCloseTo(40);
    const labels = bar.entities.filter((e): e is MTextEntity => e.kind === 'mtext').map((e) => e.value);
    expect(labels).toEqual(['0', '5', '10', '15', '20 m']);
    // The numbers hang below the bar, clear of it: from their top, under its lower edge (D37).
    const numbers = bar.entities.filter((e): e is MTextEntity => e.kind === 'mtext');
    expect(numbers.every((e) => e.attachment === 2 && e.at[1] < 0)).toBe(true);
    await expect(dump(bar.entities)).toMatchFileSnapshot('golden/scale-bar.txt');
  });
});

describe('a stored block against what the builder makes (D28)', () => {
  const base = linearData({ style: paperStyle(1, { dimblk: '' }) });

  it('is the same when the block is the builder\'s own, and null when there is none', () => {
    expect(matchesStored(base, ctx)).toBeNull();
    const stored = buildDimension(base, ctx).entities;
    const same = matchesStored({ ...base, storedBlock: stored }, ctx);
    expect(same?.same).toBe(true);
  });

  it('says which part differs: an arrow of another size, a text that moved', () => {
    const stored = buildDimension(base, ctx).entities;
    const moved = stored.map((e) => (e.kind === 'mtext' ? { ...e, at: [e.at[0] + 5, e.at[1], e.at[2]] as const } : e));
    const r = matchesStored({ ...base, storedBlock: moved }, ctx);
    expect(r?.textPlace).toBe(false);
    expect(r?.extensionLines).toBe(true);
    expect(r?.same).toBe(false);
    const shorter = stored.filter((e) => !(e.kind === 'line' && e.part === 'extension-line'));
    expect(matchesStored({ ...base, storedBlock: shorter }, ctx)?.extensionLines).toBe(false);
  });

  it('reads the scale and a fixed extension length off a block that the style does not explain (S4: files of other programs)', () => {
    // A block made at scale 50 and fixed extension lines of 2.5 x 50 either side of the dimension line.
    const far = { ...base, secondPoint: [600, 0, 0] as const, definitionPoint: [600, 400, 0] as const, textMiddlePoint: [300, 400, 0] as const };
    const made = withStyle(far, paperStyle(50, { dimfxlon: true, dimfxl: 2.5, dimexe: 2.5, dimexo: 0 }));
    const stored = buildDimension(made, ctx).entities;
    const plain = { ...far, style: paperStyle(1, { dimexo: 0, dimexe: 0.75 }), storedBlock: stored };
    expect(matchesStored(plain, ctx)?.same).toBe(false);
    const inferred = inferStyleFromStored(plain, ctx);
    expect(inferred.dimscale).toBeCloseTo(50);
    expect(inferred.dimfxlon).toBe(true);
    expect(inferred.dimfxl).toBeCloseTo(2.5);
    expect(matchesStored(withStyle(plain, inferred), ctx)?.same).toBe(true);
  });
});

describe('a drawing in millimetres', () => {
  it('draws a scale bar in drawing units but still says metres', () => {
    const bar = scaleBar({ at: [0, 0, 0], scale: 500, unitsPerMetre: 1000, paperLengthMm: 40 });
    // 40 mm at 1:500 is 20 m, and the round length at or below it is 20 m: 20000 drawing units long.
    expect(bar.lengthMeters).toBe(20);
    const xs = bar.entities.flatMap((e) => (e.kind === 'polyline' ? e.points.map((p) => p[0]) : []));
    expect(Math.max(...xs)).toBeCloseTo(20000, 6);
    const texts = bar.entities.filter((e): e is MTextEntity => e.kind === 'mtext').map((e) => e.value);
    expect(texts[texts.length - 1]).toBe('20 m');
    // A text of 2 mm on paper at 1:500 is 1 m: 1000 units.
    const first = bar.entities.find((e): e is MTextEntity => e.kind === 'mtext');
    expect(first?.height).toBeCloseTo(1000, 6);
  });
});
