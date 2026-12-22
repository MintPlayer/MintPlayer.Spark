import { type OrbitCamera, orbitBy, panBy, zoomAt } from './camera';
import type { Vec3 } from './math';

// Mouse, pen and touch controls for the viewer (docs/mercator_pcb_PRD.md §5.10 T1): plain pointer events on the canvas. The camera
// maths is in camera.ts; this file only turns events into calls of it.

export interface ControlHost {
  readonly canvas: HTMLCanvasElement;
  camera: OrbitCamera;
  /** Ask for a frame. */
  invalidate(): void;
  /** The world point under a pixel (canvas coordinates, CSS pixels), or null when no mesh is there. */
  pick(x: number, y: number): Vec3 | null;
  /** What a press there takes hold of, to move it instead of turning the view; null for nothing. */
  hold?(x: number, y: number): Held | null;
  /** A press that didn't move is over. */
  tap?(x: number, y: number): void;
}

/** Something that follows a pointer, in canvas coordinates. */
export interface Held {
  to(x: number, y: number): void;
  end(): void;
}

interface Pt {
  x: number;
  y: number;
}

const DOUBLE_TAP_MS = 350;
const DOUBLE_TAP_PX = 30;

export class Controls {
  private readonly pointers = new Map<number, Pt>();
  private mode: 'orbit' | 'pan' = 'orbit';
  /** More than one finger was down since the first. */
  private several = false;
  private lastTap: { t: number; x: number; y: number } | null = null;
  private moved = 0;
  private held: { readonly pointer: number; readonly what: Held } | null = null;

  constructor(private readonly host: ControlHost) {
    const c = host.canvas;
    c.style.touchAction = 'none';
    c.addEventListener('pointerdown', this.down);
    c.addEventListener('mousedown', this.noAutoScroll);
    c.addEventListener('pointermove', this.move);
    c.addEventListener('pointerup', this.up);
    c.addEventListener('pointercancel', this.up);
    c.addEventListener('wheel', this.wheel, { passive: false });
    c.addEventListener('dblclick', this.dblclick);
    c.addEventListener('contextmenu', this.contextMenu);
  }

  dispose(): void {
    const c = this.host.canvas;
    c.removeEventListener('pointerdown', this.down);
    c.removeEventListener('mousedown', this.noAutoScroll);
    c.removeEventListener('pointermove', this.move);
    c.removeEventListener('pointerup', this.up);
    c.removeEventListener('pointercancel', this.up);
    c.removeEventListener('wheel', this.wheel);
    c.removeEventListener('dblclick', this.dblclick);
    c.removeEventListener('contextmenu', this.contextMenu);
    this.pointers.clear();
    this.letGo();
  }

  /** A second finger turns and zooms the view again. */
  private letGo(): void {
    this.held?.what.end();
    this.held = null;
  }

  private local(e: { clientX: number; clientY: number }): Pt {
    const r = this.host.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private size(): { w: number; h: number } {
    const r = this.host.canvas.getBoundingClientRect();
    return { w: Math.max(1, r.width), h: Math.max(1, r.height) };
  }

  private readonly contextMenu = (e: Event): void => e.preventDefault();

  /**
   * The pressed wheel pans the view. On a page that scrolls, Chrome and Firefox on Windows would start their own auto-scroll from
   * its `mousedown` too, and the page would keep scrolling for as long as the mouse is away from where it was pressed.
   */
  private readonly noAutoScroll = (e: MouseEvent): void => {
    if (e.button === 1) e.preventDefault();
  };

  private readonly down = (e: PointerEvent): void => {
    const c = this.host.canvas;
    try {
      c.setPointerCapture(e.pointerId);
    } catch {
      // A pointer that is already gone cannot be captured; nothing to do.
    }
    this.pointers.set(e.pointerId, this.local(e));
    if (this.pointers.size === 1) {
      this.mode = e.pointerType === 'mouse' && e.button !== 0 ? 'pan' : 'orbit';
      this.moved = 0;
      this.several = false;
      const { x, y } = this.local(e);
      const what = this.mode === 'orbit' ? (this.host.hold?.(x, y) ?? null) : null;
      this.held = what === null ? null : { pointer: e.pointerId, what };
    } else {
      this.several = true;
      this.letGo();
    }
  };

  private readonly move = (e: PointerEvent): void => {
    const prev = this.pointers.get(e.pointerId);
    if (!prev) return;
    const now = this.local(e);
    const { w, h } = this.size();
    if (this.held?.pointer === e.pointerId) {
      this.moved += Math.abs(now.x - prev.x) + Math.abs(now.y - prev.y);
      this.pointers.set(e.pointerId, now);
      this.held.what.to(now.x, now.y);
      this.host.invalidate();
      return;
    }
    if (this.pointers.size === 1) {
      const dx = now.x - prev.x;
      const dy = now.y - prev.y;
      this.moved += Math.abs(dx) + Math.abs(dy);
      this.host.camera = this.mode === 'pan' ? panBy(this.host.camera, dx, dy, h) : orbitBy(this.host.camera, dx, dy);
    } else if (this.pointers.size === 2) {
      // Two fingers: the midpoint pans, the change of the distance between them zooms.
      const other = [...this.pointers.entries()].find(([id]) => id !== e.pointerId)?.[1];
      if (!other) return;
      const before = Math.hypot(prev.x - other.x, prev.y - other.y);
      const after = Math.hypot(now.x - other.x, now.y - other.y);
      const dx = (now.x - prev.x) / 2;
      const dy = (now.y - prev.y) / 2;
      this.moved += Math.abs(dx) + Math.abs(dy);
      let cam = panBy(this.host.camera, dx, dy, h);
      if (before > 1 && after > 1) {
        const mx = (now.x + other.x) / 2;
        const my = (now.y + other.y) / 2;
        cam = zoomAt(cam, before / after, (mx / w) * 2 - 1, 1 - (my / h) * 2, w / h);
      }
      this.host.camera = cam;
    }
    this.pointers.set(e.pointerId, now);
    this.host.invalidate();
  };

  private readonly up = (e: PointerEvent): void => {
    const was = this.pointers.size;
    this.pointers.delete(e.pointerId);
    if (this.held?.pointer === e.pointerId) this.letGo();
    try {
      this.host.canvas.releasePointerCapture(e.pointerId);
    } catch {
      // Already released.
    }
    if (e.type === 'pointerup' && was === 1 && this.mode === 'orbit' && !this.several && this.moved < 8) {
      const { x, y } = this.local(e);
      this.host.tap?.(x, y);
    }
    // A double tap: a touch that did not drag, close in time and place to the one before.
    if (e.type === 'pointerup' && e.pointerType === 'touch' && was === 1 && this.moved < 8) {
      const p = this.local(e);
      const t = e.timeStamp;
      const last = this.lastTap;
      if (last && t - last.t < DOUBLE_TAP_MS && Math.hypot(p.x - last.x, p.y - last.y) < DOUBLE_TAP_PX) {
        this.lastTap = null;
        this.centreOn(p.x, p.y);
      } else {
        this.lastTap = { t, x: p.x, y: p.y };
      }
    }
  };

  private readonly wheel = (e: WheelEvent): void => {
    // A turn of the wheel that began scrolling the page goes on scrolling it once the canvas comes under the mouse: the browser
    // no longer lets it be cancelled. It stays the page's, so the page and the view never move together; the next turn zooms.
    if (!e.cancelable) return;
    e.preventDefault();
    const p = this.local(e);
    const { w, h } = this.size();
    // Lines and pages count for more than pixels.
    const delta = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1);
    const factor = Math.exp(delta * 0.0015);
    this.host.camera = zoomAt(this.host.camera, factor, (p.x / w) * 2 - 1, 1 - (p.y / h) * 2, w / h);
    this.host.invalidate();
  };

  private readonly dblclick = (e: MouseEvent): void => {
    const p = this.local(e);
    this.centreOn(p.x, p.y);
  };

  /** Moves the target to the point of the scene under the pixel, keeping the distance. */
  private centreOn(x: number, y: number): void {
    const hit = this.host.pick(x, y);
    if (!hit) return;
    this.host.camera = { ...this.host.camera, target: hit };
    this.host.invalidate();
  }
}
