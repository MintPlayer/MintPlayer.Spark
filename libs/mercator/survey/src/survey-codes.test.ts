import { describe, expect, it } from 'vitest';
import { codeFit, CodeReader, type CodeTable, type CodeWriting } from './survey-codes';

// Invented codes with the shapes of real ones (docs/mercator_surveying_PRD.md F2, F7).

const table = (writing: CodeWriting): CodeTable => ({
  writing,
  rows: [
    { code: 'GB', kind: 'Line' },
    { code: 'ML', kind: 'Line' },
    { code: 'KV', kind: 'Line' },
    { code: 'GBE', kind: 'Point' },
    { code: 'C', kind: 'Point' },
  ],
  words: [
    { word: 'S', action: 'Start' },
    { word: 'E', action: 'End' },
    { word: 'C', action: 'Close' },
    { word: 'B', action: 'ArcPoint' },
  ],
});
const glued = new CodeReader(table('Glued'));
const spaced = new CodeReader(table('Spaced'));
const said = (reader: CodeReader, code: string): unknown[] => {
  const { row, actions, parallels, text } = reader.read(code);
  return [row?.code ?? null, actions.join(' '), parallels, text];
};

describe('CodeReader', () => {
  it('reads a word behind a space', () => {
    expect(said(spaced, 'ml s')).toEqual(['ML', 'Start', [], '']);
    expect(said(spaced, ' Ml  E ')).toEqual(['ML', 'End', [], '']);
    expect(said(spaced, 'ml')).toEqual(['ML', '', [], '']);
    expect(said(spaced, 'ml b e')).toEqual(['ML', 'ArcPoint End', [], '']);
    expect(said(spaced, 'ml oak')).toEqual(['ML', '', [], 'oak']);
    expect(said(spaced, 'mls')).toEqual([null, '', [], '']);
  });

  it('reads a word against the code, unless the whole is a code', () => {
    expect(said(glued, 'mls')).toEqual(['ML', 'Start', [], '']);
    expect(said(glued, 'KVBE')).toEqual(['KV', 'ArcPoint End', [], '']);
    expect(said(glued, 'gbe')).toEqual(['GBE', '', [], '']);
    expect(said(glued, 'gbec')).toEqual(['GBE', 'Close', [], '']);
    expect(said(glued, 'mlx')).toEqual([null, '', [], '']);
    expect(said(glued, 'ml s')).toEqual(['ML', '', [], 's']);
    expect(said(glued, '')).toEqual([null, '', [], '']);
  });

  it('reads the numbers behind a start as parallel lines, and others as a text', () => {
    expect(said(glued, 'mls -20')).toEqual(['ML', 'Start', [-0.2], '']);
    expect(said(glued, 'mls 20')).toEqual(['ML', 'Start', [0.2], '']);
    expect(said(glued, 'mls -12-30')).toEqual(['ML', 'Start', [-0.12, -0.3], '']);
    expect(said(glued, 'mls +5 -7,5')).toEqual(['ML', 'Start', [0.05, -0.075], '']);
    expect(said(glued, 'mls -20 30')).toEqual(['ML', 'Start', [-0.2, 0.3], '']);
    expect(said(glued, 'mls - 20')).toEqual(['ML', 'Start', [-0.2], '']);
    expect(said(glued, 'mls 20 oak')).toEqual(['ML', 'Start', [], '20 oak']);
    expect(said(spaced, 'ml s 20')).toEqual(['ML', 'Start', [0.2], '']);
    expect(said(glued, 'mls 20x')).toEqual(['ML', 'Start', [], '20x']);
    expect(said(glued, 'ml 20')).toEqual(['ML', '', [], '20']);
    expect(said(glued, 'c 20')).toEqual(['C', '', [], '20']);
  });

  it('writes a code with other words, as it was typed', () => {
    expect(glued.withActions('mls', [])).toBe('ml');
    expect(glued.withActions('kvb', ['ArcPoint', 'End'])).toBe('kvbe');
    expect(glued.withActions('ML', ['Start'])).toBe('MLS');
    expect(spaced.withActions('ml oak', ['End'])).toBe('ml e oak');
    // The number of a parallel line stays with its start.
    expect(glued.withActions('mls -20', ['Start', 'ArcPoint'])).toBe('mlsb -20');
    expect(glued.withActions('mls -20', [])).toBe('ml');
    expect(glued.withActions('zz', ['End'])).toBeNull();
    expect(glued.withActions('ml', ['ArcStart'])).toBeNull();
  });

  it('says what an unknown code looks like', () => {
    const used = new Map([
      ['ml', 12],
      ['gb', 3],
    ]);
    // Written the other way, or one mistake away: the code the survey uses most comes first.
    expect(spaced.suggest('kve', used)).toEqual(['kv e']);
    expect(glued.suggest('kv e', used)).toEqual(['kve']);
    expect(glued.suggest('amls', used)).toEqual(['mls']);
    expect(glued.suggest('lms', used)).toEqual(['mls']);
    expect(glued.suggest('bml 3', used)).toEqual(['ml 3']);
    // Two letters are near everything: only what is in the survey.
    expect(glued.suggest('gv', used)).toEqual(['gb']);
    expect(glued.suggest('gv', new Map())).toEqual([]);
    // A word is no mistake.
    expect(glued.suggest('piket', used)).toEqual([]);
  });
});

describe('codeFit', () => {
  it('takes the way of writing that reads most', () => {
    expect(codeFit(['mls', 'ml', 'mle', '', 'piket'], table('Spaced'))).toEqual({ writing: 'Glued', coded: 4, known: 3, worded: 2 });
    expect(codeFit(['ml s', 'ml', 'ml e'], table('Glued'))).toEqual({ writing: 'Spaced', coded: 3, known: 3, worded: 2 });
    // Nothing tells them apart: the library's own.
    expect(codeFit(['ml'], table('Glued')).writing).toBe('Glued');
    expect(codeFit([], table('Spaced'))).toEqual({ writing: 'Spaced', coded: 0, known: 0, worded: 0 });
  });
});
