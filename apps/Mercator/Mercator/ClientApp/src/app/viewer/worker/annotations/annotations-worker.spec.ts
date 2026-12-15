import type { TextEngine } from '@mintplayer/mercator-text';
import { describe, expect, it } from 'vitest';
import { annotationContext } from './annotation-context';
import { LooksDifferentOnce } from './looks-different';

describe('annotationContext', () => {
  const engine = {} as TextEngine;
  const context = annotationContext(engine, [{ name: 'Standard', filename: 'simplex.shx', width: 0, obliqueAngle: 0, height: 0 }, { name: 'Big', filename: 'a.shx', bigFontFilename: 'b.shx', width: 0.8, obliqueAngle: 15, height: 2 }], new Set(['_ARCHTICK']));

  it('hands the worker\'s own engine to the builder', () => {
    expect(context.text).toBe(engine);
  });

  it('finds a style by name ignoring case, with width 1 for a style that has none', () => {
    expect(context.textStyle('STANDARD')?.info).toEqual({ font: { name: 'simplex.shx' }, width: 1, oblique: 0, backward: false, upsideDown: false });
    expect(context.textStyle('big')).toMatchObject({ height: 2, info: { font: { name: 'a.shx', bigFont: 'b.shx' }, width: 0.8, oblique: 15 } });
    expect(context.textStyle('none')).toBeUndefined();
  });

  it('knows a block by name ignoring case', () => {
    expect(context.hasBlock?.('_archtick')).toBe(true);
    expect(context.hasBlock?.('_Dot')).toBe(false);
  });
});

describe('LooksDifferentOnce (D28)', () => {
  it('says it once per drawing, and again after the drawing was closed', () => {
    const once = new LooksDifferentOnce();
    expect([once.take('a'), once.take('a'), once.take('b')]).toEqual([true, false, true]);
    once.forget('a');
    expect(once.take('a')).toBe(true);
  });
});
