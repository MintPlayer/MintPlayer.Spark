import { describe, expect, it } from 'vitest';
import { attachPointPicker, cssAt, worldAt, type GestureCanvas, type PickedPoint } from './gestures';
import type { View } from './renderer';

interface FakeEvent {
  pointerId: number;
  clientX: number;
  clientY: number;
}

/** A canvas of 200 × 100 pixels whose top left is at (10, 20) on the page. */
function fakeCanvas() {
  const listeners = new Map<string, ((e: FakeEvent) => void)[]>();
  const canvas = {
    width: 200,
    height: 100,
    getBoundingClientRect: () => ({ left: 10, top: 20 }),
    setPointerCapture: () => undefined,
    addEventListener: (type: string, listener: (e: FakeEvent) => void) => listeners.set(type, [...(listeners.get(type) ?? []), listener]),
    removeEventListener: (type: string, listener: (e: FakeEvent) => void) => listeners.set(type, (listeners.get(type) ?? []).filter((l) => l !== listener)),
  };
  const fire = (type: string, pointerId: number, clientX: number, clientY: number) => {
    for (const listener of listeners.get(type) ?? []) listener({ pointerId, clientX, clientY });
  };
  const count = () => [...listeners.values()].reduce((sum, list) => sum + list.length, 0);
  return { canvas: canvas as unknown as GestureCanvas, fire, count };
}

const view: View = { x: 1000, y: 2000, pixel: 0.5 };

describe('the point picker (PRD §5.24)', () => {
  it('turns CSS pixels into the drawing\'s coordinates and back', () => {
    const { canvas } = fakeCanvas();
    expect(worldAt(view, canvas, [100, 50])).toEqual([1000, 2000]);
    expect(worldAt(view, canvas, [0, 0])).toEqual([950, 2025]);
    expect(cssAt(view, canvas, [950, 2025])).toEqual([0, 0]);
  });

  it('picks on a click, not at the end of a drag, which pans; the cursor follows every move', () => {
    const { canvas, fire, count } = fakeCanvas();
    const picks: PickedPoint[] = [];
    const hovers: (PickedPoint | null)[] = [];
    const detach = attachPointPicker(canvas, { getView: () => view, setView: () => undefined }, { pick: (p) => picks.push(p), hover: (p) => hovers.push(p) });
    fire('pointerdown', 1, 60, 70);
    fire('pointerup', 1, 62, 71);
    expect(picks).toEqual([{ css: [52, 51], world: [976, 1999.5] }]);

    fire('pointerdown', 1, 60, 70);
    fire('pointermove', 1, 80, 70);
    fire('pointerup', 1, 80, 70);
    expect(picks).toHaveLength(1);
    expect(hovers.at(-1)).toEqual({ css: [70, 50], world: [985, 2000] });

    // A second finger makes it a pinch: neither finger picks.
    fire('pointerdown', 1, 60, 70);
    fire('pointerdown', 2, 90, 70);
    fire('pointerup', 1, 60, 70);
    fire('pointerup', 2, 90, 70);
    expect(picks).toHaveLength(1);

    fire('pointerleave', 1, 0, 0);
    expect(hovers.at(-1)).toBeNull();
    detach();
    expect(count()).toBe(0);
  });
});
