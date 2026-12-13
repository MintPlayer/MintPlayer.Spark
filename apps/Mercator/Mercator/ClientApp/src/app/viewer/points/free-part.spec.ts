import { describe, expect, it } from 'vitest';
import { freePart, type ScreenBox } from './free-part';

describe('freePart (surveying PRD D4)', () => {
  const drawing = { left: 100, top: 100, right: 1100, bottom: 800 };

  it('is the whole drawing when no window covers it', () => {
    expect(freePart(drawing, null)).toBe(drawing);
    expect(freePart(drawing, { left: 1100, top: 100, right: 1500, bottom: 800 })).toBe(drawing);
  });

  it('is the widest strip the window leaves', () => {
    expect(freePart(drawing, { left: 600, top: 100, right: 1100, bottom: 500 })).toEqual({ ...drawing, right: 600 });
    expect(freePart(drawing, { left: 50, top: 150, right: 500, bottom: 700 })).toEqual({ ...drawing, left: 500 });
    expect(freePart(drawing, { left: 120, top: 90, right: 1080, bottom: 300 })).toEqual({ ...drawing, top: 300 });
    expect(freePart(drawing, { left: 120, top: 600, right: 1080, bottom: 900 })).toEqual({ ...drawing, bottom: 600 });
  });

  it('takes a box as the browser measures it, whose sides are getters', () => {
    const measured = Object.create({ get left() { return 100; }, get top() { return 100; }, get right() { return 1100; }, get bottom() { return 800; } }) as ScreenBox;
    expect(freePart(measured, { left: 600, top: 100, right: 1100, bottom: 500 })).toEqual({ ...drawing, right: 600 });
  });

  it('is the whole drawing when the window leaves only its edges', () => {
    expect(freePart(drawing, { left: 120, top: 120, right: 1080, bottom: 780 })).toBe(drawing);
  });
});
