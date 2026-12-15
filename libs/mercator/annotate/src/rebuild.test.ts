import { buildDimension } from './build-dimension';
import { dstyleCodec, effectiveStyle } from './dim-style';
import { withStyle } from './infer';
import { hasOwnArrowMarks, overrideRecordsOf, rebuildDimension } from './rebuild';
import { fakeContext, linearData, paperStyle } from './test-support';
import type { AnnotEntity } from './types';

const ctx = fakeContext();
const far = linearData({ secondPoint: [600, 0, 0], definitionPoint: [600, 400, 0], textMiddlePoint: [300, 400, 0] });

describe('rebuildDimension (D28)', () => {
  it('keeps the look of an old block and returns the patch to store, which gives the same look next time', () => {
    const made = withStyle(far, paperStyle(50, { dimfxlon: true, dimfxl: 2.5, dimexe: 2.5, dimexo: 0 }));
    const stored = buildDimension(made, ctx).entities;
    // The file's style says scale 1 and no fixed length: it does not explain the block.
    const plain = { ...far, style: paperStyle(1, { dimexo: 0, dimexe: 0.75 }) };
    const first = rebuildDimension(plain, stored, ctx);
    expect(first.basis).toBe('stored');
    expect(first.reason).toBe('readBack');
    expect(first.looksDifferent).toBe(false);
    expect(first.overrides.dimscale).toBeCloseTo(50);
    expect(first.overrides.dimfxlon).toBe(true);
    // Stored as DSTYLE pairs, the overrides are what effectiveStyle reads back.
    const again = effectiveStyle({ ...plain, styleOverrides: first.overrideRecords }, dstyleCodec);
    expect(again.dimscale).toBeCloseTo(50);
    expect(again.dimfxl).toBeCloseTo(2.5);
    expect(rebuildDimension({ ...plain, styleOverrides: first.overrideRecords }, stored, ctx).looksDifferent).toBe(false);
  });

  it('uses our own rules, and says it looks different, when the arrows are a program own marks', () => {
    const made = buildDimension(withStyle(far, paperStyle(50)), ctx).entities;
    const exploded: AnnotEntity[] = made.map((e): AnnotEntity => (e.kind === 'solid' ? { kind: 'circle', center: [e.corners[2][0], e.corners[2][1], 0], radius: 1 } : e));
    expect(hasOwnArrowMarks(exploded, paperStyle(50))).toBe(true);
    const r = rebuildDimension({ ...far, style: paperStyle(50) }, exploded, ctx);
    expect(r.basis).toBe('style');
    expect(r.reason).toBe('ownMarks');
    expect(r.looksDifferent).toBe(true);
    expect(r.overrideRecords).toEqual([]);
  });

  it('has nothing to differ from without an old block', () => {
    const r = rebuildDimension({ ...far, style: paperStyle(50) }, undefined, ctx);
    expect(r.reason).toBe('noBlock');
    expect(r.looksDifferent).toBe(false);
    expect(r.result.entities.length).toBeGreaterThan(0);
    expect(r.result.measurement).toBeCloseTo(600);
  });

  it('writes numbers, flags and nothing for names', () => {
    expect(overrideRecordsOf({ dimscale: 50, dimfxlon: true })).toEqual([
      [1070, 40],
      [1040, 50],
      [1070, 290],
      [1070, 1],
    ]);
  });
});
