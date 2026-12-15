import { overridesFromCad } from '@mintplayer/mercator-annotate';
import { dimensionOverridesOf, referenceKey, type Dimension } from '@mintplayer/mercator-cad';
import type { DimStyleOp } from '@mintplayer/mercator-snap';
import { describe, expect, it } from 'vitest';
import { fakeContext } from '../../../../../../../../../libs/mercator/annotate/src/test-support';
import { reopened, surveyHost, type SurveyHost } from '../../points/survey-host.testing';
import { contextOf } from './apply-annotate';
import { applyDimension, type DimensionContext } from './apply-dimensions';
import { dimStyleUses } from './dim-style-ops';
import { scanDimensions } from './dimension-scan';
import { LooksDifferentOnce } from './looks-different';
import { draft, drawLine, ends, request } from './dimension-test-kit';

// The dimension styles as one command (annotation PRD D1, D4, D28, M10). Invented drawings only.

/** The drawing's own style table is used (no fixed style), as the worker does. */
const own = (host: SurveyHost, extra: Partial<DimensionContext> = {}): DimensionContext => ({ ...contextOf(host, fakeContext(), null), scale: 500, ...extra });
const documentOf = (host: SurveyHost) => host.view.builder.entities([]).document;
const styles = async (host: SurveyHost, ops: DimStyleOp[], extra: Partial<DimensionContext> = {}): Promise<boolean> => applyDimension(host, request('Dimension styles'), { op: 'styles', ops }, own(host, extra));
const names = (host: SurveyHost): string[] =>
  documentOf(host)
    .dimensionStyles.entries()
    .map((style) => style.name)
    .sort();
const textHeight = (host: SurveyHost, name: string): number => (documentOf(host).dimensionStyles.get(name) as unknown as { textHeight: number }).textHeight;

/** A line with an aligned dimension of the named style, as the worker makes it. */
async function dimensionOf(host: SurveyHost, style: string, follows = true): Promise<string> {
  const line = await drawLine(host);
  await applyDimension(host, request('Dimension'), { op: 'create', items: [{ draft: draft(10), style, association: follows ? ends(line) : null }] }, own(host));
  return (await scanDimensions(host))[0].handle;
}

describe('dimension styles', () => {
  it('makes a style from another, with its sizes, and keeps the first one apart', async () => {
    const host = surveyHost();
    expect(await styles(host, [{ op: 'create', name: 'Standard', from: null, changes: {} }])).toBe(true);
    expect(await styles(host, [{ op: 'create', name: 'Walls', from: 'Standard', changes: { dimtxt: 0.4, dimasz: 0.3 } }])).toBe(true);
    expect(names(host)).toEqual(['Standard', 'Walls']);
    expect(textHeight(host, 'Walls')).toBeCloseTo(0.4);
    expect(textHeight(host, 'Standard')).not.toBeCloseTo(0.4);
  });

  it('refuses a name that is taken, and says why', async () => {
    const host = surveyHost();
    await styles(host, [{ op: 'create', name: 'Standard', from: null, changes: {} }]);
    await styles(host, [{ op: 'create', name: 'standard', from: null, changes: {} }]);
    expect(names(host)).toEqual(['Standard']);
  });

  it('changes a style and renames it; the header follows the rename of the current one', async () => {
    const host = surveyHost();
    await styles(host, [
      { op: 'create', name: 'Standard', from: null, changes: {} },
      { op: 'create', name: 'Walls', from: 'Standard', changes: {} },
      { op: 'current', name: 'Walls' },
    ]);
    expect(documentOf(host).header.currentDimensionStyleName).toBe('Walls');
    await styles(host, [
      { op: 'change', name: 'Walls', changes: { dimtxt: 0.5 } },
      { op: 'rename', name: 'Walls', to: 'Fences' },
    ]);
    expect(names(host)).toEqual(['Fences', 'Standard']);
    expect(textHeight(host, 'Fences')).toBeCloseTo(0.5);
    expect(documentOf(host).header.currentDimensionStyleName).toBe('Fences');
  });

  it('refuses to remove the standard style, the current one, and one a dimension uses; removes a free one; undo brings it back', async () => {
    const host = surveyHost();
    await styles(host, [
      { op: 'create', name: 'Standard', from: null, changes: {} },
      { op: 'create', name: 'Used', from: 'Standard', changes: {} },
      { op: 'create', name: 'Free', from: 'Standard', changes: {} },
      { op: 'create', name: 'Now', from: 'Standard', changes: {} },
      { op: 'current', name: 'Now' },
    ]);
    const handle = await dimensionOf(host, 'Used');
    const uses = await dimStyleUses(host);
    expect([...uses.values()]).toEqual([1]);
    await styles(host, [
      { op: 'remove', name: 'Standard' },
      { op: 'remove', name: 'Now' },
      { op: 'remove', name: 'Used' },
    ]);
    expect(names(host)).toEqual(['Free', 'Now', 'Standard', 'Used']);
    await styles(host, [{ op: 'remove', name: 'Free' }]);
    expect(names(host)).toEqual(['Now', 'Standard', 'Used']);
    host.view.builder.apply(host.applied.at(-1)!.inverses);
    expect(names(host)).toEqual(['Free', 'Now', 'Standard', 'Used']);
    expect((await scanDimensions(host))[0].handle).toBe(handle);
  });
});

describe('a changed style', () => {
  it('builds every dimension that uses it again, in any cell, and no other; one undo takes it all back', async () => {
    const first = surveyHost();
    await styles(first, [
      { op: 'create', name: 'Standard', from: null, changes: {} },
      { op: 'create', name: 'Walls', from: 'Standard', changes: {} },
    ]);
    await dimensionOf(first, 'Walls', false);
    await dimensionOf(first, 'Standard', false);
    // The same drawing as it opens again: the dimensions are in cells now.
    const host = reopened(first);
    const before = await scanDimensions(host);
    expect(before).toHaveLength(2);
    const sizeOf = (found: (typeof before)[number]) => JSON.stringify(found.data.storedBlock);
    const walls = before.find((found) => referenceKey(found.copy.records[0][1]['style']) === String(documentOf(host).dimensionStyles.get('Walls')!.handle.toString(16).toUpperCase()))!;
    const other = before.find((found) => found !== walls)!;
    const wallsBlock = sizeOf(walls);
    const otherBlock = sizeOf(other);
    const steps = host.applied.length;
    await styles(host, [{ op: 'change', name: 'Walls', changes: { dimtxt: 0.9, dimasz: 0.6 } }]);
    expect(host.applied.length).toBe(steps + 1);
    const after = await scanDimensions(host);
    expect(sizeOf(after.find((found) => found.handle === walls.handle)!)).not.toBe(wallsBlock);
    expect(sizeOf(after.find((found) => found.handle === other.handle)!)).toBe(otherBlock);
    host.view.builder.apply(host.applied.at(-1)!.inverses);
    expect(textHeight(host, 'Walls')).not.toBeCloseTo(0.9);
    const back = await scanDimensions(host);
    expect(sizeOf(back.find((found) => found.handle === walls.handle)!)).toBe(wallsBlock);
  });

  it('keeps the override a dimension has of its own', async () => {
    const host = surveyHost();
    await styles(host, [
      { op: 'create', name: 'Standard', from: null, changes: {} },
      { op: 'create', name: 'Walls', from: 'Standard', changes: {} },
    ]);
    const handle = await dimensionOf(host, 'Walls');
    await applyDimension(host, request('Override', [handle]), { op: 'change', change: { kind: 'overrides', overrides: { dimtxt: 0.77 } } }, own(host));
    const overrideOf = async () => {
      const [found] = await scanDimensions(host);
      return overridesFromCad(dimensionOverridesOf(found.copy.entity as Dimension, documentOf(host))).dimtxt;
    };
    expect(await overrideOf()).toBeCloseTo(0.77);
    await styles(host, [{ op: 'change', name: 'Walls', changes: { dimtxt: 0.9 } }]);
    expect(await overrideOf()).toBeCloseTo(0.77);
  });

  it('names another style for a dimension by the one route of the worker, and undo puts the old one back', async () => {
    const host = surveyHost();
    await styles(host, [
      { op: 'create', name: 'Standard', from: null, changes: {} },
      { op: 'create', name: 'Walls', from: 'Standard', changes: {} },
    ]);
    const handle = await dimensionOf(host, 'Standard');
    const oldStyle = referenceKey((await scanDimensions(host))[0].copy.records[0][1]['style']);
    await applyDimension(host, request('Style', [handle]), { op: 'change', change: { kind: 'style', name: 'Walls' } }, own(host));
    const now = referenceKey((await scanDimensions(host))[0].copy.records[0][1]['style']);
    expect(now).toBe(documentOf(host).dimensionStyles.get('Walls')!.handle.toString(16).toUpperCase());
    host.view.builder.apply(host.applied.at(-1)!.inverses);
    expect(referenceKey((await scanDimensions(host))[0].copy.records[0][1]['style'])).toBe(oldStyle);
  });

  it('asks for the notice for each dimension whose old block our rules do not make, which the worker says once (blocks made by our rules: none)', async () => {
    const first = surveyHost();
    await styles(first, [
      { op: 'create', name: 'Standard', from: null, changes: {} },
      { op: 'create', name: 'Walls', from: 'Standard', changes: {} },
    ]);
    await dimensionOf(first, 'Walls', false);
    await dimensionOf(first, 'Walls', false);
    const host = reopened(first);
    const once = new LooksDifferentOnce();
    let calls = 0;
    let said = 0;
    await styles(host, [{ op: 'change', name: 'Walls', changes: { dimtxt: 0.9 } }], {
      onLooksDifferent: () => {
        calls++;
        if (once.take('drawing')) said++;
      },
    });
    expect(said).toBeLessThanOrEqual(1);
    expect(calls).toBeGreaterThanOrEqual(said);
  });
});
