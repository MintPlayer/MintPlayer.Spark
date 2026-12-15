import { boundaryLabels, coordinateTableKey, legendKey, type BoundaryLine, type CoordinateTableOptions, type LegendItem } from '@mintplayer/mercator-annotate';
import { BlockRecord, blockModelSpaceName, CadDocument, Layer, LwPolyline, LwPolylineVertex, XY } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { annotateOf, driveAnnotation } from './annotation-drive.testing';
import { cellOf, typed } from './command-drive.testing';
import { LEADER_COMMANDS, leaderStyleAtScale, defaultLeaderPaperSizes } from './leader-commands';
import { labelsOfForm, labelOptionsFromXData, labelOptionsToXData, planLabels, defaultLabelForm, type ExistingLabel } from './label-plans';
import { checkBoundaryPlan, LOOK_YOURSELF, planFactsOf, ringArea, type PlanData, type PlanParcel } from './plot-check';
import { TABLE_COMMANDS } from './table-commands';
import { coordinatesCsv, northForView, rowsOfBoundary, scaleBarForView, staleTables, tableOptionsFromXData, tableOptionsToXData } from './table-plans';

// Leaders, labels on a boundary, tables, legend, north arrow, scale bar and the check of a boundary plan (annotation PRD D7, D8,
// D12, M4, M11, M12). Invented drawings at 1:500, in metres.

const leader = (id: string) => LEADER_COMMANDS.find((c) => c.id === id)!.run;
const table = (id: string) => TABLE_COMMANDS.find((c) => c.id === id)!.run;

const square: BoundaryLine = {
  key: 'p1',
  closed: true,
  vertices: [
    { at: [0, 0], name: 'A' },
    { at: [20, 0], name: 'B' },
    { at: [20, 15], name: 'C' },
    { at: [0, 15], name: 'D' },
  ],
};

const ringContext = () => {
  const document = new CadDocument();
  const layer = new Layer('0');
  document.layers.add(layer);
  const model = new BlockRecord(blockModelSpaceName);
  document.blockRecords.add(model);
  const ring = new LwPolyline();
  ring.vertices = [[0, 0], [20, 0], [20, 15], [0, 15]].map(([x, y]) => new LwPolylineVertex(new XY(x, y)));
  ring.isClosed = true;
  ring.layer = layer;
  ring.owner = model;
  model.entities.push(ring);
  return cellOf(document, [['p1', ring]]);
};

describe('leaders (M12)', () => {
  it('LEADER: points until Enter, then the text; sizes are mm on paper at the drawing\'s scale', async () => {
    const { modified, asked } = await driveAnnotation(leader('leader'), [typed('0,0'), typed('5,5'), (s) => s.enter(), typed('Boundary stone')]);
    expect(asked).toEqual(['leaderFirstPoint', 'leaderNextPoint', 'leaderNextPoint', 'leaderText']);
    const op = annotateOf(modified[0].change);
    if (op.kind !== 'leader' || op.op.op !== 'create') throw new Error('not a leader');
    expect(op.op.input.points).toEqual([[0, 0, 0], [5, 5, 0]]);
    expect(op.op.input.text).toBe('Boundary stone');
    // 2.5 mm at 1:500 is 1.25 m.
    expect(op.op.input.style?.textHeight).toBeCloseTo(1.25, 12);
    expect(op.op.input.style?.arrowSize).toBeCloseTo(1.25, 12);
  });

  it('LEADER takes a point back with Undo, and ends with nothing when it has fewer than two', async () => {
    const { modified } = await driveAnnotation(leader('leader'), [typed('0,0'), typed('U'), typed('1,1'), typed('9,9'), (s) => s.enter(), typed('')]);
    const op = annotateOf(modified[0].change);
    if (op.kind !== 'leader' || op.op.op !== 'create') throw new Error('not a leader');
    expect(op.op.input.points).toEqual([[1, 1, 0], [9, 9, 0]]);
    expect(op.op.input.text).toBeUndefined();
  });

  it('MLEADER: more arrows with Add, then the content and its text', async () => {
    const { modified } = await driveAnnotation(leader('multileader'), [typed('0,0'), typed('A'), typed('4,0'), typed('10,6'), typed('Fence')]);
    const op = annotateOf(modified[0].change);
    if (op.kind !== 'leader' || op.op.op !== 'createMulti') throw new Error('not a multileader');
    expect(op.op.input.lines.map((l) => l.points[0])).toEqual([[0, 0, 0], [4, 0, 0]]);
    expect(op.op.input.contentAt).toEqual([10, 6, 0]);
    expect(op.op.input.text).toBe('Fence');
  });

  it('computes a style at a scale', () => {
    const style = leaderStyleAtScale(defaultLeaderPaperSizes, 250);
    expect(style.textHeight).toBeCloseTo(0.625, 12);
    expect(style.landing).toBeCloseTo(0.75, 12);
  });
});

describe('labels on a boundary (D7)', () => {
  const options = { scale: 500, textHeightMm: 2.5, decimals: 2 };

  it('LABELS: the lines picked, the form\'s choices, one make op per line', async () => {
    const c = ringContext();
    const { modified, dialogs } = await driveAnnotation(table('boundaryLabels'), [(s) => s.submit({ ...defaultLabelForm, decimals: 1, side: 'inside' })], {
      select: [[[10, 0], c]],
      host: { boundary: () => square },
    });
    expect(dialogs[0].dialog).toBe('boundaryLabels');
    const op = annotateOf(modified[0].change);
    if (op.kind !== 'label' || op.op.op !== 'make') throw new Error('not labels');
    expect(op.op.line.key).toBe('p1');
    expect(op.op.options).toMatchObject({ scale: 500, decimals: 1, side: 'inside', textHeightMm: 2.5, corners: true });
  });

  it('makes them again keeping the ones moved by hand, and removes the ones of gone sides', () => {
    const made = boundaryLabels(square, options);
    const existing: ExistingLabel[] = made.map((l) => ({ key: l.key, text: l.text, at: [l.entity.at[0], l.entity.at[1]], madeAt: [l.entity.at[0], l.entity.at[1]] }));
    // The user moved the first length label by 3 m, and the square became a triangle: the last corner and side are gone.
    existing[0] = { ...existing[0], at: [existing[0].at[0] + 3, existing[0].at[1]] };
    const triangle: BoundaryLine = { ...square, vertices: square.vertices.slice(0, 3) };
    const plan = planLabels(existing, triangle, options);
    expect(plan.byHand).toEqual([made[0].key]);
    expect(plan.update.find((u) => u.key === made[0].key)?.keepPlace).toBe(true);
    expect(plan.update.filter((u) => !u.keepPlace).length).toBe(plan.update.length - 1);
    expect(plan.remove.some((key) => key.endsWith(':corner:3'))).toBe(true);
    expect(plan.add).toEqual([]);
    // A label of another line, or one made by hand (no made place), is never touched.
    const other: ExistingLabel[] = [{ key: 'p9:seg:0', text: 'x', at: [0, 0], madeAt: null }];
    expect(planLabels(other, triangle, options).remove).toEqual([]);
  });

  it('can leave the lengths out and keep the corner names', () => {
    const corners = labelsOfForm(square, { ...defaultLabelForm, lengths: false }, 500);
    expect(corners.every((l) => l.kind === 'corner')).toBe(true);
    expect(corners).toHaveLength(4);
  });
});

describe('the table of coordinates, its CSV and what follows the drawing (D8)', () => {
  const options: CoordinateTableOptions = {
    columns: ['name', 'x', 'y'],
    decimals: { x: 2, y: 2 },
    decimalSeparator: ',',
    order: 'input',
    origin: [0, 0, 0],
    minRowHeight: 2,
    id: 't1',
  };

  it('takes the corners of a boundary as rows and writes them as CSV with a semicolon beside a decimal comma', () => {
    const rows = rowsOfBoundary(square);
    expect(rows.map((r) => r.name)).toEqual(['A', 'B', 'C', 'D']);
    const csv = coordinatesCsv(rows, options);
    expect(csv.split('\r\n')[0]).toBe('Point;X;Y');
    expect(csv.split('\r\n')[2]).toBe('B;20,00;0,00');
    expect(csv.endsWith('\r\n')).toBe(true);
    // A decimal point goes with a comma, and a text with a separator in it is quoted.
    const point = coordinatesCsv([{ name: 'a,b', x: 1, y: 2 }], { ...options, decimalSeparator: '.' });
    expect(point.split('\r\n')[1]).toBe('"a,b",1.00,2.00');
  });

  it('COORDTABLE: the rows, the form, the corner; the op carries the source so the table can be made again', async () => {
    const c = ringContext();
    const answer = { columns: ['name', 'x', 'y'], decimals: { x: 2, y: 2 }, decimalSeparator: ',', order: 'input', title: 'Corners', textHeightMm: 2.5 };
    const { modified } = await driveAnnotation(table('coordinateTable'), [(s) => s.submit(answer), typed('50,50')], { select: [[[10, 0], c]], host: { boundary: () => square } });
    const op = annotateOf(modified[0].change);
    if (op.kind !== 'table' || op.op.op !== 'coordinates') throw new Error('not a table');
    expect(op.op.source).toEqual({ kind: 'boundary', handle: 'p1' });
    expect(op.op.rows).toHaveLength(4);
    expect(op.op.options.origin).toEqual([50, 50, 0]);
    expect(op.op.options.minRowHeight).toBeCloseTo(2.5, 12);
  });

  it('is made again when the corners change, and only then', () => {
    const rows = rowsOfBoundary(square);
    const stored = [{ kind: 'coordinates' as const, id: 't1', key: coordinateTableKey(rows, options), options, rows }];
    const sources = (r: typeof rows) => ({ rows: () => r, legend: [] as LegendItem[], view: () => null });
    expect(staleTables(stored, sources(rows))).toEqual([]);
    const moved = rows.map((r, i) => (i === 2 ? { ...r, x: 21 } : r));
    expect(staleTables(stored, sources(moved))).toEqual([{ kind: 'coordinates', id: 't1', rows: moved }]);
    // A source that is gone leaves the table as it is.
    expect(staleTables(stored, { rows: () => undefined, legend: [], view: () => null })).toEqual([]);
  });

  it('makes the legend, the north arrow and the scale bar again from the drawing and its view', () => {
    const items: LegendItem[] = [{ kind: 'symbol', name: 'Boundary stone', ref: 'STONE' }];
    const legend = { kind: 'legend' as const, id: 'legend', key: legendKey(items, { id: 'legend' }), items };
    const north = { kind: 'north' as const, id: 'n', options: { at: [0, 0, 0] as [number, number, number], sizeMm: 20, scale: 500, rotation: 0 }, followView: 'v1' };
    const bar = { kind: 'scaleBar' as const, id: 'b', options: { at: [0, 0, 0] as [number, number, number], scale: 500 }, followView: 'v1' };
    const same = { rows: () => undefined, legend: items, view: () => ({ scale: 500, north: 0 }) };
    expect(staleTables([legend, north, bar], same)).toEqual([]);
    const turned = { rows: () => undefined, legend: [...items, { kind: 'line' as const, name: 'Fence', ref: 'FENCE' }], view: () => ({ scale: 250, north: 0.3 }) };
    const refresh = staleTables([legend, north, bar], turned);
    expect(refresh.map((r) => r.kind)).toEqual(['legend', 'north', 'scaleBar']);
    expect(northForView(north.options, { scale: 250, north: 0.3 })).toMatchObject({ scale: 250, rotation: 0.3 });
    expect(scaleBarForView(bar.options, { scale: 250, north: 0.3 })).toMatchObject({ scale: 250 });
  });

  it('NORTHARROW and SCALEBAR take the view\'s turn and scale when asked to follow it', async () => {
    const view = { handle: 'v1', scale: 250, north: 0.5, box: [0, 0, 100, 100] as const };
    const north = await driveAnnotation(table('northArrow'), [typed('A'), typed('Y'), typed('10,10')], { host: { views: () => [view] }, space: { kind: 'sheet', mmPerUnit: 1, viewScale: null } });
    const nop = annotateOf(north.modified[0].change);
    if (nop.kind !== 'table' || nop.op.op !== 'north') throw new Error('not a north arrow');
    expect(nop.op.options).toMatchObject({ scale: 250, rotation: 0.5, form: 'arrow' });
    expect(nop.op.followView).toBe('v1');
    const bar = await driveAnnotation(table('scaleBar'), [typed('N'), typed('0,0'), typed('40')], { host: { views: () => [view] }, space: { kind: 'sheet', mmPerUnit: 1, viewScale: null } });
    const bop = annotateOf(bar.modified[0].change);
    if (bop.kind !== 'table' || bop.op.op !== 'scaleBar') throw new Error('not a scale bar');
    expect(bop.op.options).toMatchObject({ paperLengthMm: 40 });
    expect(bop.op.followView).toBeNull();
  });

  it('LEGEND: the items the drawing uses, ticked, then the corner', async () => {
    const items: LegendItem[] = [{ kind: 'symbol', name: 'Boundary stone', ref: 'STONE' }];
    const { modified, dialogs } = await driveAnnotation(table('legend'), [(s) => s.submit({ items, title: 'Legend', textHeightMm: 2.5 }), typed('5,5')], { host: { legendItems: () => items } });
    expect(dialogs[0].dialog).toBe('legend');
    const op = annotateOf(modified[0].change);
    if (op.kind !== 'table' || op.op.op !== 'legend') throw new Error('not a legend');
    expect(op.op.items).toEqual(items);
    expect(op.op.at).toEqual([5, 5]);
  });

  it('says when there is nothing to put in a legend', async () => {
    const { said, modified } = await driveAnnotation(table('legend'), [], { host: { legendItems: () => [] } });
    expect(said).toEqual(['legendNothingUsed']);
    expect(modified).toEqual([]);
  });
});

describe('the check of a boundary plan (D12)', () => {
  const corner = (x: number, y: number, name: string | null, over: Partial<PlanParcel['corners'][number]> = {}): PlanParcel['corners'][number] => ({
    at: [x, y],
    name,
    labelled: true,
    bulge: 0,
    sideLabelled: true,
    ...over,
  });
  const whole: PlanData = {
    facts: { scale: 'present', north: 'present', municipality: 'present', cadastralDescription: 'present', date: 'present', coordinateSystem: 'present', authorName: 'present', authorSignature: 'present', authorNumber: 'present', titleBlock: ['tb'] },
    parcels: [
      {
        id: 'p1',
        isNew: true,
        name: 'Lot 1',
        shownArea: 300,
        closed: true,
        corners: [corner(0, 0, 'A'), corner(20, 0, 'B'), corner(20, 15, 'C'), corner(0, 15, 'D')],
        sourceNamed: true,
        existing: false,
      },
    ],
    coordinateTable: { id: 't1', matches: true },
    unsettledTyped: [],
  };
  // What the plan lacks; the points only a person can see are listed apart (`LOOK_YOURSELF`).
  const codes = (plan: PlanData): string[] => checkBoundaryPlan(plan).filter((f) => !LOOK_YOURSELF.includes(f.code)).map((f) => f.code);

  it('has no findings for a plan that has everything but the four points a person looks at', () => {
    expect(codes(whole)).toEqual([]);
    expect(checkBoundaryPlan(whole).map((f) => [f.code, f.status])).toEqual(LOOK_YOURSELF.map((code) => [code, 'look']));
    expect(ringArea(whole.parcels[0].corners)).toBeCloseTo(300, 9);
  });

  it('lists what is missing as codes with the shapes and the place, never as text', () => {
    const poor: PlanData = {
      ...whole,
      facts: { ...whole.facts, north: 'missing', authorSignature: 'look' },
      parcels: [
        {
          ...whole.parcels[0],
          shownArea: 310,
          corners: [corner(0, 0, 'A'), corner(20, 0, 'A', { labelled: false }), corner(20, 15, null), corner(0, 15, 'D', { sideLabelled: false })],
        },
      ],
      coordinateTable: { id: 't1', matches: false },
      unsettledTyped: ['d7'],
    };
    const found = checkBoundaryPlan(poor);
    expect(found.map((f) => f.code)).toEqual([
      'noNorth',
      'noAuthorSignature',
      'areaDiffers',
      'cornerNameNotShown',
      'cornerWithoutName',
      'sideWithoutLength',
      'cornerNameTwice',
      'coordinateTableStale',
      'typedNumberUnsettled',
      ...LOOK_YOURSELF,
    ]);
    expect(found.find((f) => f.code === 'cornerWithoutName')).toMatchObject({ code: 'cornerWithoutName', shapes: ['p1'], at: [20, 15], textKey: 'app.plotCheckCornerWithoutName' });
    expect(found.find((f) => f.code === 'typedNumberUnsettled')?.shapes).toEqual(['d7']);
    expect(Object.keys(found[0]).sort()).toEqual(['at', 'code', 'shapes', 'sheet', 'status', 'textKey']);
    // The signature cannot be seen by the check: it is "look yourself", with the title block to zoom to.
    expect(found.find((f) => f.code === 'noAuthorSignature')).toMatchObject({ status: 'look', textKey: 'app.plotCheckNoAuthorSignatureLook', shapes: ['tb'] });
    expect(found.find((f) => f.code === 'noNorth')).toMatchObject({ status: 'missing', textKey: 'app.plotCheckNoNorth' });
  });

  it('counts the area of a ring with an arc side, and takes a square metre as its unit', () => {
    // A half circle of radius 10 closed by its diameter: bulge 1 on the first side.
    const half = [{ at: [-10, 0] as [number, number], bulge: 1 }, { at: [10, 0] as [number, number], bulge: 0 }];
    expect(ringArea(half)).toBeCloseTo((Math.PI * 100) / 2, 6);
    const off = { ...whole, parcels: [{ ...whole.parcels[0], shownArea: 300.4 }] };
    expect(codes(off)).toEqual([]);
    const far = { ...whole, parcels: [{ ...whole.parcels[0], shownArea: 301 }] };
    expect(codes(far)).toEqual(['areaDiffers']);
  });

  it('asks for the table and the name and area of a new parcel, and the source of an existing boundary', () => {
    const bare: PlanData = {
      ...whole,
      coordinateTable: null,
      parcels: [{ ...whole.parcels[0], name: null, shownArea: null, closed: false }, { ...whole.parcels[0], id: 'p2', isNew: false, existing: true, sourceNamed: false }],
    };
    expect(codes(bare)).toEqual(['parcelNotClosed', 'parcelWithoutName', 'newParcelWithoutArea', 'sourceNotNamed', 'noCoordinateTable']);
  });
});

describe('the facts of the list from what the drawing says of itself (D12, F3)', () => {
  const sources = { attributes: [], northArrows: [], scaleBars: [], scale: null, coordinateSystem: null };

  it('never guesses: with no title block the fields are "look yourself", and the north is missing', () => {
    const facts = planFactsOf(sources);
    expect(facts).toMatchObject({ scale: 'look', north: 'missing', date: 'look', coordinateSystem: 'look', municipality: 'look', authorName: 'look' });
  });

  it('reads the title block\'s fields, and the objects that carry Mercator\'s keys', () => {
    const facts = planFactsOf({
      attributes: [
        { insert: 'tb', tag: 'SCALE', value: '1:500', field: 'scale' },
        { insert: 'tb', tag: 'DATE', value: '', field: 'date' },
        { insert: 'tb', tag: 'OWNER', value: 'x', field: null },
      ],
      northArrows: ['n1'],
      scaleBars: [],
      scale: null,
      coordinateSystem: 'EPSG:31370',
    });
    expect(facts).toMatchObject({ scale: 'present', north: 'present', date: 'missing', coordinateSystem: 'present', municipality: 'look', titleBlock: ['tb'] });
    // A scale bar or a view's scale is a scale too.
    expect(planFactsOf({ ...sources, scaleBars: ['b'] }).scale).toBe('present');
    expect(planFactsOf({ ...sources, scale: 500 }).scale).toBe('present');
  });
});

describe('the options kept with a line, a table and a legend (round 3)', () => {
  it('keeps the label options on the line as JSON, and gives the same labels after a refresh', () => {
    const options = { scale: 500, textHeightMm: 3, decimals: 1, side: 'inside' as const, corners: false, lengths: true, decimalSeparator: ',' };
    const kept = labelOptionsFromXData(labelOptionsToXData(options));
    expect(kept).toEqual(options);
    expect(boundaryLabels(square, kept!).map((l) => l.text)).toEqual(boundaryLabels(square, options).map((l) => l.text));
    expect(labelOptionsFromXData(undefined)).toBeNull();
    expect(labelOptionsFromXData('not json')).toBeNull();
    expect(labelOptionsFromXData('{"scale":0}')).toBeNull();
  });

  it('LABELSREFRESH takes each line\'s kept options, and the default form for one that kept none', async () => {
    const c = ringContext();
    const kept = { scale: 500, decimals: 3, side: 'inside' as const };
    const run = table('labelsRefresh');
    const withKept = await driveAnnotation(run, [], { select: [[[10, 0], c]], host: { boundary: () => square, labelOptions: () => kept } });
    const a = annotateOf(withKept.modified[0].change);
    if (a.kind !== 'label' || a.op.op !== 'refresh') throw new Error('not a refresh');
    expect(a.op.lines[0].options).toEqual(kept);
    const without = await driveAnnotation(run, [], { select: [[[10, 0], c]], host: { boundary: () => square } });
    const b = annotateOf(without.modified[0].change);
    if (b.kind !== 'label' || b.op.op !== 'refresh') throw new Error('not a refresh');
    expect(b.op.lines[0].options).toMatchObject({ decimals: 2, side: 'outside' });
  });

  it('keeps what a table, a legend, a north arrow and a scale bar were made from', () => {
    const kept = {
      kind: 'coordinates' as const,
      options: { columns: ['name', 'x'] as ['name', 'x'], decimals: { x: 2, y: 2 }, order: 'input' as const, origin: [1, 2, 0] as [number, number, number], minRowHeight: 2, id: 't1' },
      source: { kind: 'boundary' as const, handle: 'p1' },
    };
    expect(tableOptionsFromXData(tableOptionsToXData(kept))).toEqual(kept);
    const legend = { kind: 'legend' as const, id: 'legend', at: [5, 5] as [number, number], textHeightMm: 2.5, title: 'Legend' };
    expect(tableOptionsFromXData(tableOptionsToXData(legend))).toEqual(legend);
    expect(tableOptionsFromXData('{"kind":"other"}')).toBeNull();
    expect(tableOptionsFromXData('')).toBeNull();
  });
});

describe('a drawing in millimetres (D1, D8)', () => {
  const mm = { host: { unitsPerMetre: () => 1000 } };

  it('makes leader sizes in drawing units: 2.5 mm at 1:500 is 1250', async () => {
    const { modified } = await driveAnnotation(leader('leader'), [typed('0,0'), typed('5000,5000'), (s) => s.enter(), typed('Stone')], mm);
    const op = annotateOf(modified[0].change);
    if (op.kind !== 'leader' || op.op.op !== 'create') throw new Error('not a leader');
    expect(op.op.input.style?.textHeight).toBeCloseTo(1250, 9);
    expect(leaderStyleAtScale(defaultLeaderPaperSizes, 500, {}, 1000).arrowSize).toBeCloseTo(1250, 9);
  });

  it('sizes the table row, the north arrow and the label options by the drawing unit', async () => {
    const c = ringContext();
    const answer = { columns: ['name', 'x', 'y'], decimals: { x: 2, y: 2 }, decimalSeparator: ',', order: 'input', title: 'Corners', textHeightMm: 2.5 };
    const t = await driveAnnotation(table('coordinateTable'), [(s) => s.submit(answer), typed('50,50')], { select: [[[10, 0], c]], host: { boundary: () => square, unitsPerMetre: () => 1000 } });
    const op = annotateOf(t.modified[0].change);
    if (op.kind !== 'table' || op.op.op !== 'coordinates') throw new Error('not a table');
    expect(op.op.options.minRowHeight).toBeCloseTo(2500, 9);
    const n = await driveAnnotation(table('northArrow'), [typed('A'), typed('10,10')], mm);
    const nop = annotateOf(n.modified[0].change);
    if (nop.kind !== 'table' || nop.op.op !== 'north') throw new Error('not a north arrow');
    expect(nop.op.options.unitsPerMetre).toBe(1000);
    const l = await driveAnnotation(table('boundaryLabels'), [(s) => s.submit(defaultLabelForm)], { select: [[[10, 0], c]], host: { boundary: () => square, unitsPerMetre: () => 1000 } });
    const lop = annotateOf(l.modified[0].change);
    if (lop.kind !== 'label' || lop.op.op !== 'make') throw new Error('not labels');
    expect(lop.op.options.unitsPerMetre).toBe(1000);
  });
});

describe('the headers of a table of coordinates (round 4)', () => {
  it('come with the answer into the options, and are kept with the table so a refresh keeps them', async () => {
    const c = ringContext();
    const headers = { name: 'Punt', x: 'X (m)', y: 'Y (m)' };
    const answer = { columns: ['name', 'x', 'y'], decimals: { x: 2, y: 2 }, decimalSeparator: ',', order: 'input', title: 'Hoekpunten', textHeightMm: 2.5, headers };
    const { modified } = await driveAnnotation(table('coordinateTable'), [(s) => s.submit(answer), typed('50,50')], { select: [[[10, 0], c]], host: { boundary: () => square } });
    const op = annotateOf(modified[0].change);
    if (op.kind !== 'table' || op.op.op !== 'coordinates') throw new Error('not a table');
    expect(op.op.options.headers).toEqual(headers);
    const kept = tableOptionsFromXData(tableOptionsToXData({ kind: 'coordinates', options: op.op.options, source: { kind: 'boundary', handle: 'p1' } }));
    expect(kept?.kind === 'coordinates' ? kept.options.headers : null).toEqual(headers);
  });
});
