import { scaleBar } from '@mintplayer/mercator-annotate';
import { describe, expect, it } from 'vitest';
import { annotateOf, driveAnnotation } from './annotation-drive.testing';
import { dimensionFactorOnSheet, paperSizeIn, sheetUnitsPerMetre, sizingOf, viewAt, viewHolding, type AnnotationSpace, type SheetViewFacts } from './annotation-space';
import { typed } from './command-drive.testing';
import { TABLE_COMMANDS } from './table-commands';

// Where something is drawn, and how big n mm on paper is there (sheets round, 2026-12-15). Invented sheets: one in millimetres, one in metres.

const sheet = (mmPerUnit: number, viewScale: number | null = null): AnnotationSpace => ({ kind: 'sheet', mmPerUnit, viewScale });
const view = (handle: string, scale: number, box: [number, number, number, number], north = 0): SheetViewFacts => ({ handle, scale, north, box });
const table = (id: string) => TABLE_COMMANDS.find((c) => c.id === id)!.run;

describe('a size on paper, in the space it is drawn in', () => {
  it('is mm / mmPerUnit on a sheet, whatever the scale of the view', () => {
    for (const n of [1, 250, 500, 10000]) {
      expect(paperSizeIn(sheet(1, n), 2.5)).toBeCloseTo(2.5, 12);
      expect(paperSizeIn(sheet(1000, n), 2.5)).toBeCloseTo(0.0025, 12);
    }
  });

  it('is the drawing scale in model space: 2.5 mm at 1:500 is 1250 units in a drawing in millimetres', () => {
    expect(paperSizeIn({ kind: 'model', scale: 500, unitsPerMetre: 1000 }, 2.5)).toBeCloseTo(1250, 9);
    expect(paperSizeIn({ kind: 'model', scale: 500, unitsPerMetre: 1 }, 2.5)).toBeCloseTo(1.25, 12);
  });

  it('gives a scale bar of 20 m at 1:500 a length of 40 mm on paper, on a sheet in mm and one in metres', () => {
    for (const mmPerUnit of [1, 1000]) {
      const space = sheet(mmPerUnit, 500);
      const { scale, unitsPerMetre } = sizingOf(space);
      expect(unitsPerMetre).toBeCloseTo(sheetUnitsPerMetre(500, mmPerUnit), 12);
      const bar = scaleBar({ at: [0, 0, 0], scale, unitsPerMetre, paperLengthMm: 40, divisions: 4 });
      expect(bar.lengthMeters).toBe(20);
      const edges = bar.entities.filter((entity) => entity.part === 'scale-bar').flatMap((entity) => ('points' in entity ? entity.points.map((p) => p[0]) : []));
      const lengthOnPaperMm = (Math.max(...edges) - Math.min(...edges)) * mmPerUnit;
      expect(Math.abs(lengthOnPaperMm - 40)).toBeLessThan(0.01);
    }
  });
});

describe('the view a thing belongs to', () => {
  const plan = view('a', 250, [0, 0, 200, 200]);
  const overview = view('b', 10000, [150, 150, 190, 190]);

  it('is the smallest view that holds the point (a plan and its overview)', () => {
    expect(viewAt([plan, overview], [20, 20])?.handle).toBe('a');
    expect(viewAt([plan, overview], [160, 160])?.handle).toBe('b');
    expect(viewAt([plan, overview], [500, 500])).toBeNull();
  });

  it('holds every point of a dimension: points in two views, or on bare paper, are in none', () => {
    expect(viewHolding([plan, overview], [[10, 10], [20, 20]])?.handle).toBe('a');
    expect(viewHolding([plan, overview], [[160, 160], [170, 170]])?.handle).toBe('b');
    expect(viewHolding([plan, overview], [[10, 10], [500, 500]])).toBeNull();
  });

  it('gives the number of a dimension: the view\'s model units per paper unit, or the mm of bare paper', () => {
    expect(dimensionFactorOnSheet(1, 1000, { modelPerPaperUnit: 0.25 })).toBeCloseTo(0.25, 12);
    expect(dimensionFactorOnSheet(1, 1, null)).toBe(1);
    expect(dimensionFactorOnSheet(1, 1000, null)).toBe(1000);
  });
});

describe('NORTHARROW and SCALEBAR on a sheet with two views', () => {
  const views = [view('a', 250, [0, 0, 200, 200], 0.5), view('b', 10000, [150, 150, 190, 190])];
  const space = sheet(1, null);

  it('ask for a click in the view, and make the arrow for the one the click is in, with its turn', async () => {
    const run = await driveAnnotation(table('northArrow'), [typed('A'), typed('Y'), typed('20,20'), typed('30,30')], { host: { views: () => views }, space });
    const op = annotateOf(run.modified[0].change);
    if (op.kind !== 'table' || op.op.op !== 'north') throw new Error('not a north arrow');
    expect(op.op.followView).toBe('a');
    expect(op.op.options).toMatchObject({ scale: 250, rotation: 0.5 });
    expect(run.said).toContain('followViewChosen:250');
  });

  it('say so when the click is in no view, and ask again', async () => {
    const run = await driveAnnotation(table('scaleBar'), [typed('Y'), typed('500,500'), typed('160,160'), typed('30,30'), typed('40')], { host: { views: () => views }, space });
    expect(run.said[0]).toBe('followViewNone');
    const op = annotateOf(run.modified[0].change);
    if (op.kind !== 'table' || op.op.op !== 'scaleBar') throw new Error('not a scale bar');
    expect(op.op.followView).toBe('b');
    expect(op.op.options).toMatchObject({ scale: 10000, paperLengthMm: 40 });
  });
});
