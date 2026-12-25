import { afterEach, describe, expect, it } from 'vitest';
import { SceneMarks } from './scene-marks';

// The layer of marks (docs/mercator_3d_views_PRD.md D35).

describe('SceneMarks', () => {
  afterEach(() => localStorage.clear());

  it('is on at first, and remembers what is off', () => {
    const marks = new SceneMarks();
    expect([marks.cameras(), marks.sections()]).toEqual([true, true]);
    marks.set('cameras', false);
    expect([marks.cameras(), marks.sections()]).toEqual([false, true]);
    const next = new SceneMarks();
    expect([next.cameras(), next.sections()]).toEqual([false, true]);
    next.set('on', false);
    expect([next.cameras(), next.sections()]).toEqual([false, false]);
    // The two under it stay as they were.
    next.set('on', true);
    expect([next.cameras(), next.sections()]).toEqual([false, true]);
  });

  it('shows everything when what was kept can not be read', () => {
    localStorage.setItem('mercator.view3d.marks', '{');
    expect(new SceneMarks().cameras()).toBe(true);
  });
});
