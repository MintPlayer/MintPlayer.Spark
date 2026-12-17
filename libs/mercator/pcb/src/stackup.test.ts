import { describe, expect, it } from 'vitest';
import {
  genericStackup,
  microstripImpedance,
  striplineImpedance,
  striplineImpedanceAsymmetric,
  Stackup
} from './generated/stackup';
import { fabFiles, type FabBoard, type FabOptions, type FabVia } from './index';

// The stack-up and its impedance (docs/mercator_pcb_PRD.md §5.9 A4). The expected values are the IPC-2141A forms worked out here by
// hand (written out in the test, not asked of the code under test).

describe('impedance, IPC-2141A closed forms', () => {
  it('surface microstrip equals the formula for a known case', () => {
    const w = 0.35;
    const t = 0.035;
    const h = 0.2;
    const er = 4.2;
    const expected = (87 / Math.sqrt(er + 1.41)) * Math.log((5.98 * h) / (0.8 * w + t)); // 49.0 ohm
    expect(expected).toBeGreaterThan(48.5);
    expect(expected).toBeLessThan(49.5);
    expect(Math.abs(microstripImpedance(w, t, h, er) / expected - 1)).toBeLessThan(0.02);
  });

  it('symmetric stripline equals the formula, and the asymmetric one agrees when the trace is in the middle', () => {
    const w = 0.15;
    const t = 0.0175;
    const b = 0.5;
    const er = 4.5;
    const expected = (60 / Math.sqrt(er)) * Math.log((1.9 * b) / (0.8 * w + t));
    expect(Math.abs(striplineImpedance(w, t, b, er) / expected - 1)).toBeLessThan(0.02);
    const h = (b - t) / 2;
    const asym = striplineImpedanceAsymmetric(w, t, h, h, er);
    expect(Math.abs(asym / expected - 1)).toBeLessThan(0.02);
  });

  it('a wider trace has the lower impedance, a tighter pair the lower differential impedance', () => {
    const s = genericStackup(4, 1.6);
    expect(s.singleImpedance(0, 0.3)).toBeLessThan(s.singleImpedance(0, 0.2));
    expect(s.differentialImpedance(0, 0.2, 0.1)).toBeLessThan(s.differentialImpedance(0, 0.2, 0.4));
    expect(s.differentialImpedance(1, 0.12, 0.1)).toBeLessThan(s.differentialImpedance(1, 0.12, 0.4));
    // Two traces coupled never exceed twice a single one.
    expect(s.differentialImpedance(0, 0.2, 5)).toBeLessThan(2 * s.singleImpedance(0, 0.2) + 1e-9);
  });

  it('the width for 50 ohm on the 4-layer preset round-trips, on an outer and an inner layer, and the gap for 100 ohm differential too', () => {
    const s = genericStackup(4, 1.6);
    for (const k of [0, 1, 2, 3]) {
      const w = s.widthForImpedance(k, 50);
      expect(w).toBeGreaterThan(0);
      expect(Math.abs(s.singleImpedance(k, w) - 50)).toBeLessThan(0.01);
    }
    // The outer layer: a 50 ohm trace over 0.2 mm of FR-4 is about 0.35 mm wide.
    expect(s.widthForImpedance(0, 50)).toBeGreaterThan(0.3);
    expect(s.widthForImpedance(0, 50)).toBeLessThan(0.45);
    const gap = s.gapForDifferentialImpedance(0, 0.15, 100);
    expect(gap).toBeGreaterThan(0);
    expect(Math.abs(s.differentialImpedance(0, 0.15, gap) - 100)).toBeLessThan(0.01);
  });

  it('answers -1 for a target out of reach', () => {
    const s = genericStackup(4, 1.6);
    expect(s.widthForImpedance(0, 500)).toBe(-1);
    expect(s.gapForDifferentialImpedance(0, 0.15, 1)).toBe(-1);
  });
});

describe('the stack-up', () => {
  it('the presets of 2, 4 and 6 layers add up to the board thickness, whatever it is', () => {
    for (const n of [2, 4, 6]) {
      for (const thickness of [0.8, 1.0, 1.6, 2.4]) {
        const s = genericStackup(n, thickness);
        expect(s.copperCount()).toBe(n);
        expect(Math.abs(s.totalHeight() - thickness)).toBeLessThan(1e-9);
      }
    }
  });

  it('has the usual order of dielectrics: core; prepreg, core, prepreg; prepreg, core, prepreg, core, prepreg', () => {
    const kinds = (n: number) =>
      genericStackup(n, 1.6)
        .layers.filter((l) => l.kind === 'core' || l.kind === 'prepreg')
        .map((l) => l.kind);
    expect(kinds(2)).toEqual(['core']);
    expect(kinds(4)).toEqual(['prepreg', 'core', 'prepreg']);
    expect(kinds(6)).toEqual(['prepreg', 'core', 'prepreg', 'core', 'prepreg']);
  });

  it('gives the heights of the reference planes and of a via span', () => {
    const s = genericStackup(4, 1.6);
    expect(s.heightAbove(0)).toBe(0);
    expect(s.heightBelow(0)).toBeCloseTo(s.layers.find((l) => l.kind === 'prepreg')!.thickness, 9);
    expect(s.heightAbove(1)).toBeCloseTo(s.heightBelow(0), 9);
    // The through via runs from the middle of the top copper to the middle of the bottom: the board less half of each outer copper.
    expect(s.heightBetween(0, 3)).toBeCloseTo(1.6 - 0.035, 6);
    expect(s.heightBetween(3, 0)).toBeCloseTo(s.heightBetween(0, 3), 9);
    expect(s.heightBetween(0, 1)).toBeCloseTo(0.035 / 2 + s.heightBelow(0) + 0.0175 / 2, 9);
  });

  it('builds a stack-up by hand', () => {
    const s = new Stackup();
    s.addLayer('copper', 'Top', 'Copper', 0.035, 0, 0);
    s.addLayer('core', 'Core', 'FR-4', 1.53, 4.4, 0.02);
    s.addLayer('copper', 'Bottom', 'Copper', 0.035, 0, 0);
    expect(s.copperCount()).toBe(2);
    expect(s.totalHeight()).toBeCloseTo(1.6, 9);
    expect(s.layers[2].copperIndex).toBe(1);
  });
});

// --- the job file's MaterialStackup, and the span drill files ------------------------------------------------------------------------

const options = (over: Partial<FabOptions> = {}): FabOptions => ({
  fab: 'generic',
  date: '2026-12-17T10:00:00+00:00',
  software: 'Mercator',
  version: '1.0',
  job: true,
  bom: false,
  cpl: false,
  ipcD356: false,
  gerberX3: false,
  ipc2581: false,
  rotationOffsets: {},
  ...over
});

function board(copperCount: number, vias: FabVia[]): FabBoard {
  return {
    name: 'Spans',
    copperCount,
    thickness: 1.6,
    outerCopperOz: 1,
    innerCopperOz: 0.5,
    finish: 'enig',
    clearance: 0.15,
    trackWidth: 0.15,
    outlines: [[0, 0, 20, 0, 20, 20, 0, 20]],
    pads: [],
    tracks: [],
    vias,
    regions: [],
    strokes: [],
    fills: [],
    parts: []
  };
}

const via = (x: number, from: number, to: number): FabVia => ({ net: 'N', x, y: 5, diameter: 0.45, drill: 0.2, from, to, tented: true });

describe('fab files: stack-up and via spans', () => {
  it('writes the 4-layer stack-up into the job file, top to bottom', () => {
    const s = genericStackup(4, 1.6);
    const files = fabFiles(board(4, [via(5, 0, 3)]), options({ stackup: s }));
    const job = JSON.parse(files.find((f) => f.name === 'Spans.gbrjob')!.text);
    const stack = job.MaterialStackup as { Type: string; Thickness?: number; Material?: string; DielectricConstant?: string; LossTangent?: string; Name: string }[];
    expect(stack.map((l) => l.Type)).toEqual([
      'Legend',
      'SolderMask',
      'Copper',
      'Dielectric',
      'Copper',
      'Dielectric',
      'Copper',
      'Dielectric',
      'Copper',
      'SolderMask',
      'Legend'
    ]);
    const copper = stack.filter((l) => l.Type === 'Copper');
    expect(copper.map((l) => l.Thickness)).toEqual([0.035, 0.0175, 0.0175, 0.035]);
    const dielectrics = stack.filter((l) => l.Type === 'Dielectric');
    expect(dielectrics.reduce((a, l) => a + l.Thickness!, 0) + 0.035 * 2 + 0.0175 * 2).toBeCloseTo(1.6, 5);
    expect(dielectrics[1].DielectricConstant).toBe('4.5');
    expect(dielectrics[0].LossTangent).toBe('0.02');
    expect(dielectrics[0].Material).toContain('FR-4');
    // The job's other parts are still there, with the files after the design rules.
    expect(job.FilesAttributes.length).toBeGreaterThan(0);
    expect(job.GeneralSpecs.LayerNumber).toBe(4);
  });

  it('writes no MaterialStackup without a stack-up', () => {
    const files = fabFiles(board(4, [via(5, 0, 3)]), options());
    const job = JSON.parse(files.find((f) => f.name === 'Spans.gbrjob')!.text);
    expect(job.MaterialStackup).toBeUndefined();
  });

  it('writes one drill file per blind and buried span, with its file function', () => {
    const b = board(4, [via(5, 0, 3), via(6, 0, 1), via(7, 0, 1), via(8, 1, 2)]);
    const files = fabFiles(b, options());
    const names = files.map((f) => f.name);
    expect(names).toContain('Spans-PTH.drl');
    expect(names).toContain('Spans-1-2.drl');
    expect(names).toContain('Spans-2-3.drl');
    expect(names).not.toContain('Spans-NPTH.drl');
    const blind = files.find((f) => f.name === 'Spans-1-2.drl')!.text;
    const buried = files.find((f) => f.name === 'Spans-2-3.drl')!.text;
    expect(blind).toContain('TF.FileFunction,Plated,1,2,Blind');
    expect(buried).toContain('TF.FileFunction,Plated,2,3,Buried');
    expect(blind.match(/^X/gm)!.length).toBe(2);
    expect(buried.match(/^X/gm)!.length).toBe(1);
    // The through via is only in the PTH file.
    const pth = files.find((f) => f.name === 'Spans-PTH.drl')!.text;
    expect(pth.match(/^X/gm)!.length).toBe(1);
    expect(pth).toContain('TF.FileFunction,Plated,1,4,PTH');
    const job = JSON.parse(files.find((f) => f.name === 'Spans.gbrjob')!.text);
    const roles = Object.fromEntries(job.FilesAttributes.map((f: { Path: string; FileFunction: string }) => [f.Path, f.FileFunction]));
    expect(roles['Spans-1-2.drl']).toBe('Plated,1,2,Blind');
    expect(roles['Spans-2-3.drl']).toBe('Plated,2,3,Buried');
    expect(roles['Spans-PTH.drl']).toBe('Plated,1,4,PTH');
  });

  it('a board with only blind vias has no PTH file, and a reversed span is the same span', () => {
    const files = fabFiles(board(4, [via(5, 1, 0), via(6, 0, 1)]), options());
    const names = files.map((f) => f.name);
    expect(names).not.toContain('Spans-PTH.drl');
    expect(files.find((f) => f.name === 'Spans-1-2.drl')!.text.match(/^X/gm)!.length).toBe(2);
  });

  it('a board with only through vias makes the same drill files as before', () => {
    const files = fabFiles(board(4, [via(5, 0, 3), via(6, 0, 3)]), options());
    expect(files.filter((f) => /\.drl$/.test(f.name)).map((f) => f.name)).toEqual(['Spans-PTH.drl']);
  });
});
