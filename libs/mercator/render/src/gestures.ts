import { fitPoints, fitView } from './navigation';
import type { View } from './renderer';
import { deviceRectToWorldPolygon, deviceToWorld, dragToWorld, viewRotation, worldToDevice } from './view-math';

/** Where a canvas's view is kept: the renderer's, or a page's own. */
export interface ViewHolder {
  getView(): View;
  setView(view: View): void;
}

// What the gestures read of a canvas and its events. In these terms, not the DOM's, so the package still compiles in a
// worker, which imports it whole.
interface PointerLike {
  pointerId: number;
  /** `mouse`, `pen` or `touch`: only a touch aims (§5.29). */
  pointerType?: string;
  clientX: number;
  clientY: number;
  /** The mouse button: 0 the main one, 1 the middle one, which always pans, 2 the right one (§5.53). */
  button?: number;
  /** Shift held: a click or a window adds to the selection (§5.53). */
  shiftKey?: boolean;
  /** Ctrl held, or Cmd on a Mac: a click or a window toggles in the selection (§5.53). */
  ctrlKey?: boolean;
  metaKey?: boolean;
  /** Alt held: the point snaps the other way round from the linework mode (§5.42). */
  altKey?: boolean;
}

interface WheelLike {
  clientX: number;
  clientY: number;
  deltaY: number;
  preventDefault(): void;
}

interface MouseDownLike {
  /** 1 is the pressed wheel. */
  button: number;
  preventDefault(): void;
}

export interface GestureCanvas {
  width: number;
  height: number;
  getBoundingClientRect(): { left: number; top: number };
  setPointerCapture(pointerId: number): void;
  addEventListener(type: 'wheel', listener: (e: WheelLike) => void, options?: { passive: boolean }): void;
  addEventListener(type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel' | 'pointerleave', listener: (e: PointerLike) => void): void;
  addEventListener(type: 'contextmenu', listener: (e: { preventDefault(): void }) => void): void;
  addEventListener(type: 'mousedown', listener: (e: MouseDownLike) => void): void;
  removeEventListener(type: 'wheel', listener: (e: WheelLike) => void): void;
  removeEventListener(type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel' | 'pointerleave', listener: (e: PointerLike) => void): void;
  removeEventListener(type: 'contextmenu', listener: (e: { preventDefault(): void }) => void): void;
  removeEventListener(type: 'mousedown', listener: (e: MouseDownLike) => void): void;
}

/** A canvas's size in device pixels: what turns its CSS pixels into the drawing's coordinates. */
type CanvasSize = Pick<GestureCanvas, 'width' | 'height'>;

const pixelRatio = (): number => (globalThis as { devicePixelRatio?: number }).devicePixelRatio ?? 1;

/** The drawing's point under a CSS pixel of the canvas, from its top left, under the view's rotation (styles PRD D9). */
export function worldAt(view: View, canvas: CanvasSize, css: readonly [number, number]): [number, number] {
  const ratio = pixelRatio();
  return deviceToWorld(view, canvas.width, canvas.height, [css[0] * ratio, css[1] * ratio]);
}

/** Where a point of the drawing is on the canvas, in CSS pixels from its top left. */
export function cssAt(view: View, canvas: CanvasSize, world: readonly [number, number]): [number, number] {
  const ratio = pixelRatio();
  const [x, y] = worldToDevice(view, canvas.width, canvas.height, world);
  return [x / ratio, y / ratio];
}

/**
 * `cssAt` for the many points of one frame (a selection's outlines, styles PRD S7): the pixel ratio and the canvas's size
 * are read once. Read per point they cost a selection of 80,000 outlines about 60 ms a frame: they are the browser's.
 */
export function cssMapper(view: View, canvas: CanvasSize): (world: readonly [number, number]) => [number, number] {
  const ratio = pixelRatio();
  const { width, height } = canvas;
  return (world) => {
    const [x, y] = worldToDevice(view, width, height, world);
    return [x / ratio, y / ratio];
  };
}

/** A point on the canvas: in CSS pixels from its top left, and in the drawing. */
export interface PickedPoint {
  css: [number, number];
  world: [number, number];
  /** A click with Shift held (§5.53); absent otherwise. */
  shift?: true;
  /** A click with Ctrl or Cmd held (§5.53); absent otherwise. */
  ctrl?: true;
  /** A click with Alt held (§5.42); absent otherwise. */
  alt?: true;
  /** A finger's press or tap, which selects as a phone does (§5.53); absent for a mouse or a pen. */
  touch?: true;
}

/**
 * What a press of the main button or of one finger does once it leaves its slop (§5.53): it pans the view, draws a
 * window, or grabs what is under it (a node, to move it). A click still picks, whatever the press would have done.
 */
export type PressKind = 'pan' | 'window' | 'grab';

/**
 * A window or a grab as it goes: where it started (with the keys then), where it is (with the keys now), and whether
 * it ended. A cancelled one ends with `to` null: a second finger came, or the browser took the pointer.
 */
export type DragCallback = (from: PickedPoint, to: PickedPoint | null, done: boolean) => void;

/** A mouse or pen press that moves further than this, in CSS pixels, is a drag: it pans, and picks nothing (§5.24). */
export const PICK_SLOP = 4;

/** A finger's slop, in CSS pixels: about Android's touch slop (8 dp), since a fingertip drifts more (§5.29). */
export const TOUCH_SLOP = 10;

/** A finger held still this long, in milliseconds, aims: iOS's default long press (§5.29). */
export const HOLD_MS = 500;

export interface GestureOptions {
  /** The closest and the farthest a view goes, in units per device pixel. */
  minPixel?: number;
  maxPixel?: number;
  /** A click or a tap: one pointer, pressed and released within its slop. And the end of an aim. */
  pick?(point: PickedPoint): void;
  /** The cursor at every move, in the view as that move left it; null once it leaves the canvas. */
  hover?(point: PickedPoint | null): void;
  /**
   * A finger held still aims (§5.29): the aimed point when the aim starts and as the finger moves, and null when it
   * ends. Lifting the finger also picks the point. Without this callback, a held finger is a press like any other.
   */
  aim?(point: PickedPoint | null): void;
  /**
   * A finger held still, asked before it aims (§5.54): true when the hold was taken (a shape's menu opened), and then the
   * press neither aims nor picks where it lifts. Without this callback, or on false, the hold aims.
   */
  held?(point: PickedPoint): boolean;
  /**
   * What a press of the main button or of a lone finger does past its slop, asked as it goes down with its point and
   * keys (§5.53). Without this callback, every press pans. The middle button always pans, and asks nothing.
   */
  press?(point: PickedPoint): PressKind;
  /** The window a `window` press draws. */
  window?: DragCallback;
  /** The grab a `grab` press makes. */
  grab?: DragCallback;
}

interface Press {
  /** Where it went down, where it last panned from, and where it is: CSS pixels from the canvas's top left. */
  start: { x: number; y: number };
  last: { x: number; y: number };
  at: { x: number; y: number };
  touch: boolean;
  /** Whether it left its slop: then it pans, draws or grabs, and is neither a click nor a hold. */
  far: boolean;
  /** What it does past its slop, and the point it went down at, with its keys then. */
  kind: PressKind;
  from: PickedPoint;
  /** A press of the main button or a finger: only it clicks. */
  main: boolean;
  /** A hold `held` took: the press is done, and lifting it picks nothing. */
  taken?: boolean;
}

/** The keys a pointer event had held, and whether it is a finger's, as a picked point carries them. */
function keysOf(e: PointerLike): Pick<PickedPoint, 'shift' | 'ctrl' | 'alt' | 'touch'> {
  return {
    ...(e.shiftKey === true ? { shift: true as const } : {}),
    ...(e.ctrlKey === true || e.metaKey === true ? { ctrl: true as const } : {}),
    ...(e.altKey === true ? { alt: true as const } : {}),
    ...(e.pointerType === 'touch' ? { touch: true as const } : {}),
  };
}

/**
 * The canvas's one pointer path (PRD §5.24, §5.29, §5.53; D28): the wheel zooms about the cursor; one pointer pans
 * once it leaves its slop, or draws a window or grabs where `press` says so; the middle button always pans; two
 * fingers pan and zoom together, keeping the drawing's point under their midpoint, and cancel a window or a grab; a
 * click of the main button picks; a finger held still aims, and picks where it lifts. `changed` follows every change
 * of the view. Returns what takes the gestures off again.
 */
export function attachViewGestures(canvas: GestureCanvas, holder: ViewHolder, changed: () => void, options: GestureOptions = {}): () => void {
  const minPixel = options.minPixel ?? 1e-5;
  const maxPixel = options.maxPixel ?? 1000;
  const presses = new Map<number, Press>();
  // The two fingers' gesture since the count of fingers last changed: the drawing's point under their midpoint, their
  // distance, and the zoom then.
  let pinch: { world: [number, number]; distance: number; pixel: number } | null = null;
  // Whether this gesture has had two pointers at once: then nothing it ends picks.
  let pinched = false;
  let aiming: number | null = null;
  let hold: ReturnType<typeof setTimeout> | undefined;

  const clamp = (pixel: number): number => Math.min(maxPixel, Math.max(minPixel, pixel));
  const local = (e: PointerLike | WheelLike): { x: number; y: number } => {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  const pointAt = (p: { x: number; y: number }): PickedPoint => ({ css: [p.x, p.y], world: worldAt(holder.getView(), canvas, [p.x, p.y]) });
  // `view` at `pixel` units per device pixel, with the drawing's `world` point under the CSS pixel `p`.
  const viewWith = (view: View, world: readonly [number, number], p: { x: number; y: number }, pixel: number): View => {
    const ratio = pixelRatio();
    const [dx, dy] = dragToWorld({ ...view, pixel }, p.x * ratio - canvas.width / 2, p.y * ratio - canvas.height / 2);
    return { ...view, x: world[0] - dx, y: world[1] - dy, pixel };
  };
  const beyond = (press: Press, p: { x: number; y: number }): boolean =>
    Math.max(Math.abs(p.x - press.start.x), Math.abs(p.y - press.start.y)) > (press.touch ? TOUCH_SLOP : PICK_SLOP);
  const cancelHold = (): void => {
    if (hold === undefined) return;
    clearTimeout(hold);
    hold = undefined;
  };
  const endAim = (): void => {
    if (aiming === null) return;
    aiming = null;
    options.aim?.(null);
  };
  // A window or a grab that had started ends with nothing; every press then pans, as a pinch's do.
  const cancelDrags = (): void => {
    for (const press of presses.values()) {
      if (press.far && press.kind !== 'pan') (press.kind === 'window' ? options.window : options.grab)?.(press.from, null, true);
      press.kind = 'pan';
    }
  };
  const startPinch = (): void => {
    const [a, b] = [...presses.values()].map((press) => press.at);
    const view = holder.getView();
    pinch = { world: worldAt(view, canvas, [(a.x + b.x) / 2, (a.y + b.y) / 2]), distance: Math.hypot(a.x - b.x, a.y - b.y), pixel: view.pixel };
  };
  // The count of pointers changed: two start a new pinch from where they are, and one left after a pinch pans on from
  // where it is.
  const regroup = (): void => {
    pinch = null;
    if (presses.size === 2) startPinch();
    else if (presses.size === 1) {
      const [press] = presses.values();
      press.last = press.at;
      press.far = true;
    }
  };

  const wheel = (e: WheelLike): void => {
    e.preventDefault();
    const p = local(e);
    const view = holder.getView();
    holder.setView(viewWith(view, worldAt(view, canvas, [p.x, p.y]), p, clamp(view.pixel * Math.exp(e.deltaY * 0.0015))));
    changed();
  };
  const down = (e: PointerLike): void => {
    canvas.setPointerCapture(e.pointerId);
    const p = local(e);
    const from: PickedPoint = { ...pointAt(p), ...keysOf(e) };
    const middle = e.button === 1;
    const main = !middle && e.button !== 2;
    // A second pointer pinches: only the first asks what it does.
    const kind: PressKind = main && presses.size === 0 ? (options.press?.(from) ?? 'pan') : 'pan';
    presses.set(e.pointerId, { start: p, last: p, at: p, touch: e.pointerType === 'touch', far: false, kind, from, main });
    cancelHold();
    if (presses.size === 1) {
      pinched = false;
      const aim = options.aim;
      if ((aim !== undefined || options.held !== undefined) && e.pointerType === 'touch') {
        hold = setTimeout(() => {
          hold = undefined;
          const press = presses.get(e.pointerId);
          if (press === undefined || presses.size !== 1 || press.far) return;
          if (options.held?.(pointAt(press.at)) === true) {
            press.taken = true;
            return;
          }
          if (aim === undefined) return;
          aiming = e.pointerId;
          aim(pointAt(press.at));
        }, HOLD_MS);
      }
      return;
    }
    // A second finger turns whatever started into a pinch; a third holds the view until one lifts.
    pinched = true;
    endAim();
    cancelDrags();
    regroup();
  };
  const move = (e: PointerLike): void => {
    const next = local(e);
    const press = presses.get(e.pointerId);
    // A hold that opened a menu moves nothing until the finger lifts.
    if (press !== undefined && press.taken !== true) {
      press.at = next;
      if (aiming === e.pointerId) options.aim?.(pointAt(next));
      else if (presses.size === 1) {
        if (!press.far && beyond(press, next)) {
          press.far = true;
          cancelHold();
        }
        if (press.far && press.kind !== 'pan') {
          (press.kind === 'window' ? options.window : options.grab)?.(press.from, { ...pointAt(next), ...keysOf(e) }, false);
        } else if (press.far) {
          const view = holder.getView();
          const ratio = pixelRatio();
          // The finger drags the drawing: the centre moves against it, along the turned screen's axes.
          const [dx, dy] = dragToWorld(view, (next.x - press.last.x) * ratio, (next.y - press.last.y) * ratio);
          holder.setView({ ...view, x: view.x - dx, y: view.y - dy });
          press.last = next;
          changed();
        }
      } else if (pinch !== null) {
        const [a, b] = [...presses.values()].map((p) => p.at);
        const distance = Math.hypot(a.x - b.x, a.y - b.y);
        const pixel = distance > 0 ? clamp((pinch.pixel * pinch.distance) / distance) : pinch.pixel;
        holder.setView(viewWith(holder.getView(), pinch.world, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, pixel));
        changed();
      }
    }
    options.hover?.(pointAt(next));
  };
  const up = (e: PointerLike): void => {
    const press = presses.get(e.pointerId);
    if (press === undefined) return;
    presses.delete(e.pointerId);
    cancelHold();
    const p = local(e);
    const picked = (): PickedPoint => ({ ...pointAt(p), ...keysOf(e) });
    if (aiming === e.pointerId) {
      endAim();
      options.pick?.(picked());
    } else if (press.far && press.kind !== 'pan') {
      (press.kind === 'window' ? options.window : options.grab)?.(press.from, picked(), true);
    } else if (presses.size === 0 && !pinched && press.main && !press.far && press.taken !== true && !beyond(press, p)) options.pick?.(picked());
    regroup();
  };
  const cancel = (e: PointerLike): void => {
    const press = presses.get(e.pointerId);
    if (press === undefined) return;
    presses.delete(e.pointerId);
    cancelHold();
    if (aiming === e.pointerId) endAim();
    if (press.far && press.kind !== 'pan') (press.kind === 'window' ? options.window : options.grab)?.(press.from, null, true);
    regroup();
  };
  const leave = (): void => options.hover?.(null);
  // A finger held down opens the browser's menu on a phone, which cancels the touch: never on the canvas. A mouse's
  // right click keeps its menu.
  const menu = (e: { preventDefault(): void }): void => {
    if ([...presses.values()].some((press) => press.touch)) e.preventDefault();
  };
  // The pressed wheel pans. On a page that scrolls, Chrome and Firefox on Windows would start their own auto-scroll from its
  // `mousedown` too, and keep scrolling the page while it pans.
  const noAutoScroll = (e: MouseDownLike): void => {
    if (e.button === 1) e.preventDefault();
  };
  canvas.addEventListener('wheel', wheel, { passive: false });
  canvas.addEventListener('mousedown', noAutoScroll);
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', cancel);
  canvas.addEventListener('pointerleave', leave);
  canvas.addEventListener('contextmenu', menu);
  return () => {
    cancelHold();
    endAim();
    cancelDrags();
    presses.clear();
    canvas.removeEventListener('wheel', wheel);
    canvas.removeEventListener('mousedown', noAutoScroll);
    canvas.removeEventListener('pointerdown', down);
    canvas.removeEventListener('pointermove', move);
    canvas.removeEventListener('pointerup', up);
    canvas.removeEventListener('pointercancel', cancel);
    canvas.removeEventListener('pointerleave', leave);
    canvas.removeEventListener('contextmenu', menu);
  };
}

/** The loupe's diameter in CSS pixels, how much it magnifies, and its distance from the finger (§5.29). */
export const LOUPE_SIZE = 120;
export const LOUPE_ZOOM = 2;
export const LOUPE_GAP = 30;

/**
 * Where the loupe goes for a finger at `at` on a canvas of `area` CSS pixels, as its top left: above the finger, and
 * beside it, on the side with room, where there is no room above. Always inside the canvas.
 */
export function loupeBox(at: readonly [number, number], area: readonly [number, number]): { left: number; top: number } {
  const within = (value: number, extent: number): number => Math.min(Math.max(value, 0), Math.max(0, extent - LOUPE_SIZE));
  const above = at[1] - LOUPE_GAP - LOUPE_SIZE;
  if (above >= 0) return { left: within(at[0] - LOUPE_SIZE / 2, area[0]), top: above };
  const right = at[0] + LOUPE_GAP;
  const left = right + LOUPE_SIZE <= area[0] ? right : at[0] - LOUPE_GAP - LOUPE_SIZE;
  return { left: within(left, area[0]), top: within(at[1] - LOUPE_SIZE / 2, area[1]) };
}

/** A zoom window's rectangle in CSS pixels from the canvas's top left, as dragged: [x0, y0, x1, y1]. */
export type ZoomWindowRectangle = readonly [x0: number, y0: number, x1: number, y1: number];

export interface ZoomWindowCallbacks {
  /** The window while it is dragged, for the page to draw; null once it ends. */
  rectangle(rectangle: ZoomWindowRectangle | null): void;
  /** The window ended: fitted, too small, or cancelled. Its listeners are gone by then. */
  done(): void;
}

/** A drag shorter than this, in CSS pixels, is no window (§5.22). */
export const ZOOM_WINDOW_MIN_DRAG = 4;

/**
 * Zoom window, as AutoCAD's `ZOOM W` (PRD §5.22): the next drag draws a window, and releasing it fits the view to the
 * window. One window per call; the page turns its view gestures off meanwhile. Returns what cancels it.
 */
export function attachZoomWindow(canvas: GestureCanvas, holder: ViewHolder, callbacks: ZoomWindowCallbacks): () => void {
  const devicePixelRatio = (globalThis as { devicePixelRatio?: number }).devicePixelRatio ?? 1;
  let start: { x: number; y: number; pointerId: number } | null = null;
  let attached = true;
  const local = (e: PointerLike): { x: number; y: number } => {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  const end = (window: [{ x: number; y: number }, { x: number; y: number }] | null): void => {
    if (!attached) return;
    attached = false;
    canvas.removeEventListener('pointerdown', down);
    canvas.removeEventListener('pointermove', move);
    canvas.removeEventListener('pointerup', up);
    canvas.removeEventListener('pointercancel', cancel);
    if (window !== null) {
      const view = holder.getView();
      const rotation = viewRotation(view);
      // A turned view's window is a rectangle of the screen, so a polygon of the world: it is fitted as one.
      const polygon = deviceRectToWorldPolygon(view, canvas.width, canvas.height, [
        window[0].x * devicePixelRatio,
        window[0].y * devicePixelRatio,
        window[1].x * devicePixelRatio,
        window[1].y * devicePixelRatio,
      ]);
      holder.setView(
        rotation === 0 && view.mirror !== true
          ? fitView([polygon[0][0], polygon[0][1], polygon[2][0], polygon[2][1]], canvas.width, canvas.height)
          : { ...fitPoints(polygon, canvas.width, canvas.height, rotation), ...(view.mirror === true ? { mirror: true } : {}) },
      );
    }
    callbacks.rectangle(null);
    callbacks.done();
  };
  const down = (e: PointerLike): void => {
    if (start !== null) return;
    canvas.setPointerCapture(e.pointerId);
    const p = local(e);
    start = { ...p, pointerId: e.pointerId };
    callbacks.rectangle([p.x, p.y, p.x, p.y]);
  };
  const move = (e: PointerLike): void => {
    if (start === null || e.pointerId !== start.pointerId) return;
    const p = local(e);
    callbacks.rectangle([start.x, start.y, p.x, p.y]);
  };
  const up = (e: PointerLike): void => {
    if (start === null || e.pointerId !== start.pointerId) return;
    const p = local(e);
    const far = Math.max(Math.abs(p.x - start.x), Math.abs(p.y - start.y)) >= ZOOM_WINDOW_MIN_DRAG;
    end(far ? [start, p] : null);
  };
  const cancel = (): void => end(null);
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', cancel);
  return cancel;
}
