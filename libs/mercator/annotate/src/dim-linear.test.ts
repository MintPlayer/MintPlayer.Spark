import { arrowBlockName, arrowKindOf, type ArrowKind } from './arrows';
import { buildDimension } from './build-dimension';
import { dimensionData } from './dim-style';
import type { AnnotEntity, LineEntity, MTextEntity } from './types';
import { dumpResult, fakeContext, linearData, paperStyle } from './test-support';

const ctx = fakeContext();
const lines = (es: readonly AnnotEntity[], part: string): LineEntity[] => es.filter((e): e is LineEntity => e.kind === 'line' && e.part === part);
const text = (es: readonly AnnotEntity[]): MTextEntity => es.find((e): e is MTextEntity => e.kind === 'mtext') as MTextEntity;

describe('a linear dimension in metres at 1:50 (paper style, scale 50)', () => {
  // Text 2.5 mm x 50 = 0.125 m: a style in mm on paper, drawn in metres.
  const d = linearData({
    style: paperStyle(0.05, { dimdec: 2 }),
    firstPoint: [0, 0, 0],
    secondPoint: [12.34, 0, 0],
    definitionPoint: [12.34, 2, 0],
    textMiddlePoint: [6.17, 2, 0],
  });

  it('lays out two extension lines, the dimension line, two arrows, the text and three defpoints', () => {
    const r = buildDimension(d, ctx);
    expect(lines(r.entities, 'extension-line')).toHaveLength(2);
    expect(r.entities.filter((e) => e.kind === 'solid')).toHaveLength(2);
    expect(r.entities.filter((e) => e.kind === 'point')).toHaveLength(3);
    expect(text(r.entities).value).toBe('12.34');
    expect(text(r.entities).height).toBeCloseTo(0.125);
    expect(r.measurement).toBeCloseTo(12.34);
    expect(r.flags.approximateKind).toBe(false);
  });

  it('offsets the extension lines from the points and past the dimension line (DIMEXO, DIMEXE)', () => {
    const r = buildDimension(d, ctx);
    const [first] = lines(r.entities, 'extension-line');
    expect(first.a[1]).toBeCloseTo(0.05); // 1 mm on paper
    expect(first.b[1]).toBeCloseTo(2.075); // 2 m + 1.5 mm on paper
  });

  it('puts the text above the line (DIMTAD 1) and trims the line by the arrow', () => {
    const r = buildDimension(d, ctx);
    expect(text(r.entities).at[1]).toBeCloseTo(2 + 0.05 + 0.0625);
    const [dim] = lines(r.entities, 'dimension-line');
    expect(dim.a[0]).toBeCloseTo(0.125);
    expect(dim.b[0]).toBeCloseTo(12.34 - 0.125);
  });
});

describe('text and arrows that do not fit between the extension lines (DIMATFIT)', () => {
  const narrow = linearData({ style: paperStyle(1, { dimatfit: 3 }), secondPoint: [4, 0, 0], definitionPoint: [4, 3, 0], textMiddlePoint: [2, 3, 0] });

  it('best fit: the arrows go outside when the text fits', () => {
    const r = buildDimension({ ...narrow, text: '0.5' }, ctx);
    const arrows = r.entities.filter((e) => e.kind === 'solid');
    expect(arrows).toHaveLength(2);
    // An arrow outside points inwards from beyond the extension line: its body is outside [0, 4].
    const solid = arrows[0] as Extract<AnnotEntity, { kind: 'solid' }>;
    expect(Math.min(solid.corners[0][0], solid.corners[1][0])).toBeLessThan(0);
  });

  it('puts the text outside, beyond the second extension line, when only the arrows fit', () => {
    const r = buildDimension({ ...narrow, secondPoint: [3, 0, 0], definitionPoint: [3, 3, 0], text: 'a rather long typed text' }, ctx);
    expect(text(r.entities).at[0]).toBeGreaterThan(3);
  });

  it('keeps the text inside when DIMTIX says so', () => {
    const r = buildDimension({ ...narrow, style: paperStyle(1, { dimtix: true }), text: 'a rather long typed text' }, ctx);
    expect(text(r.entities).at[0]).toBeCloseTo(2);
  });
});

describe('decimal comma, suppression and fixed extension lines (patterns of the real drawings)', () => {
  it('writes the decimal comma of the style', () => {
    const r = buildDimension(linearData({ style: paperStyle(1, { dimdsep: ',', dimdec: 1 }) }), ctx);
    expect(text(r.entities).value).toBe('10,0');
  });

  it('draws no extension line that is suppressed, and no dimension line when both halves are', () => {
    const r = buildDimension(linearData({ style: paperStyle(1, { dimse1: true, dimsd1: true, dimsd2: true }) }), ctx);
    expect(lines(r.entities, 'extension-line')).toHaveLength(1);
    expect(lines(r.entities, 'dimension-line')).toHaveLength(0);
  });

  it('starts a fixed extension line at its length from the dimension line (DIMFXL)', () => {
    const r = buildDimension(linearData({ style: paperStyle(1, { dimfxlon: true, dimfxl: 2, dimexo: 0.5 }) }), ctx);
    const [first] = lines(r.entities, 'extension-line');
    expect(first.a[1]).toBeCloseTo(1);
    expect(first.b[1]).toBeCloseTo(3 + 1.5);
  });

  it('draws a dimension line through the point on its own side', () => {
    const d = linearData({ definitionPoint: [10, 0, 0], textMiddlePoint: [5, 0, 0] });
    const ext = lines(buildDimension(d, ctx).entities, 'extension-line');
    expect(ext).toHaveLength(2);
    expect(ext[0].a[1] - 0).toBeCloseTo(ext[0].a[1]);
    expect(Math.sign(ext[0].b[1])).toBe(Math.sign(ext[1].b[1]));
  });

  it('keeps a text that the user moved by hand where it is', () => {
    const d = linearData({ textUserDefined: true, textMiddlePoint: [20, 8, 0] });
    const r = buildDimension(d, ctx);
    expect(r.flags.textKept).toBe(true);
    expect(text(r.entities).at[0]).toBeCloseTo(20);
  });

  it('breaks the line round a text on it (DIMTAD 0) by the width of the text and two gaps', () => {
    const d = linearData({ style: paperStyle(1, { dimtad: 0 }), secondPoint: [20, 0, 0], definitionPoint: [20, 3, 0], textMiddlePoint: [10, 3, 0] });
    const dim = lines(buildDimension(d, ctx).entities, 'dimension-line');
    expect(dim).toHaveLength(2);
    const w = '10.00'.length * 2.5 * 0.6;
    expect(dim[1].a[0] - dim[0].b[0]).toBeCloseTo(w + 2);
  });

  it('draws ticks as strokes when DIMTSZ is set, and extends the line by DIMDLE', () => {
    const r = buildDimension(linearData({ style: paperStyle(1, { dimtsz: 1.5, dimdle: 1 }) }), ctx);
    expect(r.entities.filter((e) => e.kind === 'solid' || e.kind === 'insert')).toHaveLength(0);
    expect(lines(r.entities, 'arrow')).toHaveLength(2);
    const [dim] = lines(r.entities, 'dimension-line');
    expect(dim.a[0]).toBeCloseTo(-1);
  });

  it('does not build a dimension in another plane', () => {
    const r = buildDimension(linearData({ normal: [0, 1, 0] }), ctx);
    expect(r.entities).toHaveLength(0);
    expect(r.flags.unsupportedPlane).toBe(true);
  });
});

describe('the arrow blocks (a golden file for each)', () => {
  const kinds: Array<Exclude<ArrowKind, 'user'>> = [
    'closed-filled',
    'dot',
    'dot-small',
    'dot-blank',
    'origin',
    'origin2',
    'open',
    'open90',
    'open30',
    'closed',
    'closed-blank',
    'small',
    'none',
    'oblique',
    'arch-tick',
    'box-filled',
    'box-blank',
    'datum-filled',
    'datum-blank',
    'integral',
  ];
  for (const kind of kinds) {
    it(`arrow ${kind}`, async () => {
      const r = buildDimension(linearData({ style: paperStyle(1, { dimblk: arrowBlockName(kind) }) }), ctx);
      expect(arrowKindOf(arrowBlockName(kind))).toBe(kind);
      await expect(dumpResult(r)).toMatchFileSnapshot(`golden/arrow-${kind}.txt`);
    });
  }

  it('makes the block when the drawing lacks it and leaves it when the drawing has it', () => {
    const style = paperStyle(1, { dimblk: '_Oblique' });
    expect(buildDimension(linearData({ style }), fakeContext({ hasBlock: () => false })).blocks.has('_Oblique')).toBe(true);
    expect(buildDimension(linearData({ style }), fakeContext({ hasBlock: () => true })).blocks.size).toBe(0);
  });

  it('inserts a user block by its own name, scaled by the arrow size', () => {
    const r = buildDimension(linearData({ style: paperStyle(1, { dimblk: 'MyArrow' }) }), ctx);
    const inserts = r.entities.filter((e) => e.kind === 'insert');
    expect(inserts).toHaveLength(2);
    expect((inserts[0] as Extract<AnnotEntity, { kind: 'insert' }>).block).toBe('MyArrow');
    expect(r.blocks.size).toBe(0);
  });

  it('uses separate blocks for the two ends (DIMSAH)', () => {
    const r = buildDimension(linearData({ style: paperStyle(1, { dimsah: true, dimblk1: 'Left', dimblk2: 'Right' }) }), ctx);
    const names = r.entities.filter((e): e is Extract<AnnotEntity, { kind: 'insert' }> => e.kind === 'insert').map((e) => e.block);
    expect(names).toEqual(['Left', 'Right']);
  });
});

describe('each kind of dimension (a golden file for each)', () => {
  const cases: Record<string, ReturnType<typeof dimensionData>> = {
    linear: linearData(),
    aligned: dimensionData({
      kind: 'aligned',
      style: paperStyle(1),
      firstPoint: [0, 0, 0],
      secondPoint: [6, 8, 0],
      definitionPoint: [3, 10, 0],
      textMiddlePoint: [3, 10, 0],
    }),
    radius: dimensionData({ kind: 'radius', style: paperStyle(1), definitionPoint: [0, 0, 0], angleVertex: [20, 0, 0], textMiddlePoint: [10, 0, 0] }),
    diameter: dimensionData({ kind: 'diameter', style: paperStyle(1), definitionPoint: [-20, 0, 0], angleVertex: [20, 0, 0], textMiddlePoint: [0, 0, 0] }),
    angular2: dimensionData({
      kind: 'angular2',
      style: paperStyle(1, { dimadec: 1 }),
      firstPoint: [0, 0, 0],
      secondPoint: [10, 0, 0],
      definitionPoint: [0, 0, 0],
      angleVertex: [0, 10, 0],
      dimensionArc: [7, 7, 0],
      textMiddlePoint: [7, 7, 0],
    }),
    angular3: dimensionData({
      kind: 'angular3',
      style: paperStyle(1, { dimadec: 1 }),
      angleVertex: [0, 0, 0],
      firstPoint: [10, 0, 0],
      secondPoint: [0, 10, 0],
      definitionPoint: [7, 7, 0],
      textMiddlePoint: [7, 7, 0],
    }),
    ordinate: dimensionData({
      kind: 'ordinate',
      style: paperStyle(1),
      definitionPoint: [0, 0, 0],
      featureLocation: [14, 5, 0],
      leaderEndpoint: [14, 12, 0],
      ordinateX: true,
    }),
    arc: dimensionData({
      kind: 'arc',
      style: paperStyle(1, { dimdec: 1 }),
      center: [0, 0, 0],
      firstPoint: [10, 0, 0],
      secondPoint: [0, 10, 0],
      definitionPoint: [14, 0, 0],
    }),
  };
  for (const [name, data] of Object.entries(cases)) {
    it(name, async () => {
      const r = buildDimension(data, ctx);
      expect(r.entities.length).toBeGreaterThan(0);
      expect(text(r.entities)).toBeDefined();
      expect(r.flags.approximateKind).toBe(name !== 'linear' && name !== 'aligned');
      await expect(dumpResult(r)).toMatchFileSnapshot(`golden/kind-${name}.txt`);
    });
  }

  it('writes R before a radius, a diameter sign before a diameter and degrees on an angle', () => {
    expect(text(buildDimension(cases['radius'], ctx).entities).value).toBe('R20.00');
    expect(text(buildDimension(cases['diameter'], ctx).entities).value).toBe('Ø40.00');
    expect(text(buildDimension(cases['angular3'], ctx).entities).value).toBe('90.0°');
    expect(text(buildDimension(cases['arc'], ctx).entities).value).toBe('⌒15.7');
  });
});
