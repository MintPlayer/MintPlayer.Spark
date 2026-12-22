import { describe, expect, it } from 'vitest';
import { createCamera } from './camera';
import { type ControlHost, Controls } from './controls';

// The viewer's controls on a stand-in for its canvas: Node's own EventTarget, with what the controls read of a canvas.
class FakeCanvas extends EventTarget {
  readonly style = { touchAction: '' };

  getBoundingClientRect(): { left: number; top: number; width: number; height: number } {
    return { left: 0, top: 0, width: 800, height: 600 };
  }

  setPointerCapture(): void {
    // Nothing to capture on a stand-in.
  }

  releasePointerCapture(): void {
    // Nor to release.
  }
}

function attach() {
  const canvas = new FakeCanvas();
  const host: ControlHost = {
    canvas: canvas as unknown as HTMLCanvasElement,
    camera: createCamera(),
    invalidate: () => undefined,
    pick: () => null,
  };
  const controls = new Controls(host);
  const fire = (type: string, props: Record<string, unknown>, cancelable = true): Event => {
    const event = Object.assign(new Event(type, { cancelable }), props);
    canvas.dispatchEvent(event);
    return event;
  };
  const drag = (button: number, dx: number): void => {
    fire('pointerdown', { pointerId: 1, pointerType: 'mouse', button, clientX: 400, clientY: 300 });
    fire('pointermove', { pointerId: 1, pointerType: 'mouse', button: -1, clientX: 400 + dx, clientY: 300 });
    fire('pointerup', { pointerId: 1, pointerType: 'mouse', button, clientX: 400 + dx, clientY: 300 });
  };
  const wheel = (cancelable: boolean): Event => fire('wheel', { deltaY: -300, deltaMode: 0, clientX: 400, clientY: 300 }, cancelable);
  return { host, controls, fire, drag, wheel };
}

describe('the 3D view\'s mouse', () => {
  it('turns the view with the left button, and pans it with the right one and with the pressed wheel', () => {
    const v = attach();
    const start = v.host.camera;
    v.drag(0, 50);
    expect(v.host.camera.yaw).not.toBe(start.yaw);
    expect(v.host.camera.target).toEqual(start.target);

    for (const button of [2, 1]) {
      const before = v.host.camera;
      v.drag(button, 50);
      expect(v.host.camera.yaw).toBe(before.yaw);
      expect(v.host.camera.target).not.toEqual(before.target);
    }
  });

  it('keeps the browser from auto-scrolling the page from the pressed wheel, and leaves the other buttons alone', () => {
    const v = attach();
    expect(v.fire('mousedown', { button: 1 }).defaultPrevented).toBe(true);
    expect(v.fire('mousedown', { button: 0 }).defaultPrevented).toBe(false);
    expect(v.fire('mousedown', { button: 2 }).defaultPrevented).toBe(false);
  });

  it('zooms with a turn of the wheel, and leaves one the browser no longer lets it cancel to the page', () => {
    const v = attach();
    const start = v.host.camera;
    const scrolling = v.wheel(false);
    expect(v.host.camera).toBe(start);
    expect(scrolling.defaultPrevented).toBe(false);

    const turned = v.wheel(true);
    expect(turned.defaultPrevented).toBe(true);
    expect(v.host.camera.distance).toBeLessThan(start.distance);
  });

  it('lets go of the canvas when disposed', () => {
    const v = attach();
    v.controls.dispose();
    const start = v.host.camera;
    expect(v.fire('mousedown', { button: 1 }).defaultPrevented).toBe(false);
    expect(v.wheel(true).defaultPrevented).toBe(false);
    v.drag(2, 50);
    expect(v.host.camera).toBe(start);
  });
});
