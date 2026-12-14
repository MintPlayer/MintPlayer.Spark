import { signal } from '@angular/core';
import { cssMapper, worldAt, type ViewportView } from '@mintplayer/mercator-render';
import { VIEW_SCALES, type Modification, type SelectedEntity } from '@mintplayer/mercator-snap';
import type { ShownSketch, SketchElements, SketchView } from '../sketch-view';
import type { ViewRequest } from '../view.protocol';
import {
  anchorOf,
  cornersOf,
  distanceToFrame,
  gripPoints,
  insideBox,
  movedView,
  pannedView,
  RESIZE_GRIPS,
  resizedBox,
  resizedView,
  scaleChoices,
  scaleText,
  zoomedView,
  type GripId,
  type Pt,
} from './sheet-geometry';
import { mmPerUnitOf, type SheetInfo, type SheetViewInfo } from './sheet-info';

/** The millimetres a paper unit is on a sheet; 1 when there is none. */
const mmPerUnitOfSheet = (info: SheetInfo | null): number => (info?.sheet == null ? 1 : mmPerUnitOf(info.sheet));

// The views of a sheet by hand (annotation PRD D9, D10, D22; M5): select a view by its frame, move and resize it with grips, turn it,
// give it a scale, lock it; go into it to pan and zoom what it shows. A gesture shows its result at once on a copy of the sheet's data
// (a preview) and is stored as ONE command when it ends, so one gesture is one undo step. The sheet's own pan and zoom are the
// renderer's gestures: this takes a press only where it is a view's, and lets every other one through.

/** What the sheet's overlay draws, in CSS pixels of its pane. */
export interface SheetOverlay {
  frames: OverlayFrame[];
  grips: { id: GripId; x: number; y: number }[];
  /** The bar of the selected view: its place, and what it can do. */
  bar: OverlayBar | null;
}

export interface OverlayFrame {
  handle: string;
  path: string;
  plotted: boolean;
  selected: boolean;
  inside: boolean;
  locked: boolean;
  on: boolean;
}

export interface OverlayBar {
  x: number;
  y: number;
  handle: string;
  locked: boolean;
  inside: boolean;
  on: boolean;
  scale: number | null;
  scaleText: string;
  scales: number[];
}

/** What the controller asks of the viewer. */
export interface SheetViewsDeps {
  /** The sketch the user works in. */
  isActive(sketch: SketchView): boolean;
  /** No command or tool is waiting for a point or an object: a press is the sheet's. */
  idle(): boolean;
  /** The tab may change the drawing. */
  canEdit(): boolean;
  send(request: ViewRequest): void;
  schedule(sketch: SketchView): void;
  /** A change of views by the library's plans (lock), as a command does it. */
  modify(entities: readonly SelectedEntity[], change: Modification): void;
  /** A line for the command strip, by translation key. */
  say(key: string): void;
}

type DragKind = 'through' | 'grip' | 'move';

interface Drag {
  kind: DragKind;
  sketch: ShownSketch;
  pointerId: number;
  grip: GripId | null;
  base: SheetViewInfo;
  startPaper: [number, number];
  startCss: [number, number];
  moved: boolean;
}

/** How far a pointer may move before a press on a frame is a drag, in CSS pixels. */
const SLOP = 4;
/** How near a press must be to a frame or a grip, in CSS pixels: a mouse, then a finger. */
const NEAR_MOUSE = 7;
const NEAR_TOUCH = 18;
/** The smallest a view is made by hand, in millimetres of paper. */
const MIN_VIEW_MM = 5;
/** A wheel's gesture ends this long after its last click, in milliseconds: one undo step. */
const WHEEL_IDLE_MS = 450;
/** The wheel's zoom per pixel of its delta. */
const WHEEL_ZOOM = 0.0015;
/** A button's zoom step inside a view. */
const STEP_ZOOM = 1.5;

const qualified = (info: SheetViewInfo): info is SheetViewInfo & { view: ViewportView } => info.view !== null;

/** The sheet's views of every sketch, and the user's work on them. One of these for the viewer. */
export class SheetViews {
  /** The view selected, by its handle, and the one the user is inside (panning and zooming it). */
  readonly selected = signal<string | null>(null);
  readonly inside = signal<string | null>(null);
  private drag: Drag | null = null;
  // Where the last press went down, so a click that was a drag is not a click.
  private downAt: [number, number] | null = null;
  private wheel: { sketch: ShownSketch; handle: string; timer: ReturnType<typeof setTimeout> } | null = null;

  constructor(private readonly deps: SheetViewsDeps) {}

  /** What the worker read of a sheet: kept, with what a gesture in progress had changed gone. */
  receive(sketch: SketchView, info: SheetInfo): void {
    this.wheel = null;
    sketch.sheet = info;
    sketch.viewports = info.views.flatMap((view) => (view.view === null ? [] : [view.view]));
    const known = new Set(info.views.map((view) => view.handle));
    if (this.selected() !== null && !known.has(this.selected()!)) this.selected.set(null);
    if (this.inside() !== null && !known.has(this.inside()!)) this.inside.set(null);
    this.deps.schedule(sketch);
  }

  /** Asks for the sheet of a paper layout. */
  request(sketch: SketchView): void {
    if (sketch.layout !== null && !sketch.model) this.deps.send({ type: 'sheetInfo', owner: sketch.layout.owner });
  }

  // ---- What the sheet shows, as the overlay draws it ----

  /** The frames, grips and bar of a sketch's views in CSS pixels; null for a pane that shows no sheet. */
  updateOverlay(sketch: SketchView): void {
    const info = sketch.sheet;
    if (sketch.model || info === null || !sketch.isShown()) {
      if (sketch.sheetOverlay() !== null) sketch.sheetOverlay.set(null);
      return;
    }
    const selected = this.selected();
    const inside = this.inside();
    const toCss = cssMapper(sketch.getView(), sketch.elements.canvas);
    const path = (flat: readonly number[]): string => {
      let d = '';
      for (let i = 0; i < flat.length; i += 2) {
        const [x, y] = toCss([flat[i], flat[i + 1]]);
        d += `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`;
      }
      return `${d}Z`;
    };
    const frames: OverlayFrame[] = [];
    for (const view of info.views) {
      const isSelected = view.handle === selected;
      const isInside = view.handle === inside;
      // A frame the sheet draws itself (its layer is plotted) needs none of ours until the user works with it.
      if (view.plotted && view.on && !isSelected && !isInside) continue;
      frames.push({ handle: view.handle, path: path(view.view?.clip ?? cornersOf(view.box)), plotted: view.plotted, selected: isSelected, inside: isInside, locked: view.locked, on: view.on });
    }
    const chosen = info.views.find((view) => view.handle === selected);
    let grips: SheetOverlay['grips'] = [];
    let bar: OverlayBar | null = null;
    if (chosen !== undefined) {
      const points = gripPoints(chosen.box);
      // A clipped view is moved, not resized; one inside is worked in, not moved.
      const ids: GripId[] = inside === chosen.handle ? [] : (chosen.view?.clip ?? null) !== null ? ['move'] : [...RESIZE_GRIPS, 'move'];
      grips = ids.map((id) => {
        const [x, y] = toCss(points[id]);
        return { id, x, y };
      });
      const canvas = sketch.elements.canvas;
      const [left, bottom] = toCss([chosen.box[0], chosen.box[1]]);
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      const own = chosen.scale;
      const scales = scaleChoices(VIEW_SCALES, own);
      bar = {
        x: Math.max(4, Math.min(left, width - 260)),
        y: Math.max(4, Math.min(bottom + 10, height - 48)),
        handle: chosen.handle,
        locked: chosen.locked,
        inside: inside === chosen.handle,
        on: chosen.on,
        // The entry of the list that stands for the view's own scale (a typed one is listed rounded).
        scale: own === null ? null : (scales.find((n) => Math.abs(n - own) <= 0.005 + 1e-6 * n) ?? own),
        scaleText: scaleText(own),
        scales,
      };
    }
    sketch.sheetOverlay.set({ frames, grips, bar });
  }

  // ---- The pane's pointer and keys ----

  /** Takes the presses, the wheel, the double click and Escape of a paper layout's pane that are a view's. It must come before the viewer's own listeners. */
  attach(sketch: SketchView, { host }: SketchElements): () => void {
    const stop = new AbortController();
    const { signal: until } = stop;
    host.addEventListener('pointerdown', (e) => this.down(sketch, e), { capture: true, signal: until });
    host.addEventListener('pointermove', (e) => this.move(sketch, e), { capture: true, signal: until });
    host.addEventListener('pointerup', (e) => this.up(sketch, e), { capture: true, signal: until });
    host.addEventListener('pointercancel', (e) => this.cancel(sketch, e), { capture: true, signal: until });
    host.addEventListener('click', (e) => this.click(sketch, e), { capture: true, signal: until });
    host.addEventListener('dblclick', (e) => this.double(sketch, e), { capture: true, signal: until });
    host.addEventListener('wheel', (e) => this.turnWheel(sketch, e), { capture: true, passive: false, signal: until });
    host.addEventListener('keydown', (e) => this.key(sketch, e), { capture: true, signal: until });
    return () => {
      stop.abort();
      if (this.drag?.sketch === sketch) this.drag = null;
    };
  }

  private usable(sketch: SketchView): sketch is ShownSketch {
    return !sketch.model && sketch.sheet !== null && sketch.isShown() && this.deps.isActive(sketch) && this.deps.idle();
  }

  private pointOf(sketch: ShownSketch, e: { clientX: number; clientY: number }): { css: [number, number]; paper: [number, number] } {
    const canvas = sketch.elements.canvas;
    const rect = canvas.getBoundingClientRect();
    const css: [number, number] = [e.clientX - rect.left, e.clientY - rect.top];
    return { css, paper: worldAt(sketch.getView(), canvas, css) };
  }

  /** CSS pixels as paper units at this sketch's zoom. */
  private near(sketch: ShownSketch, pixels: number): number {
    const canvas = sketch.elements.canvas;
    const ratio = canvas.clientWidth === 0 ? 1 : canvas.width / canvas.clientWidth;
    return pixels * ratio * sketch.getView().pixel;
  }

  private infoOf(sketch: SketchView, handle: string | null): SheetViewInfo | undefined {
    return handle === null ? undefined : sketch.sheet?.views.find((view) => view.handle === handle);
  }

  private down(sketch: SketchView, e: PointerEvent): void {
    if (!e.isPrimary || e.button !== 0 || e.target !== sketch.elements?.canvas || !this.usable(sketch)) return;
    this.flushWheel();
    const { css, paper } = this.pointOf(sketch, e);
    this.downAt = css;
    const tolerance = this.near(sketch, e.pointerType === 'touch' ? NEAR_TOUCH : NEAR_MOUSE);
    const info = sketch.sheet!;
    const inside = this.infoOf(sketch, this.inside());
    // Inside a view a press pans what it shows, if it is not locked: a locked one lets the press through to the sheet.
    if (inside !== undefined && insideBox(inside.box, paper)) {
      if (qualified(inside) && !inside.locked) this.begin(sketch, e, 'through', null, inside, paper, css);
      return;
    }
    // A grip of the selected view, then the middle one that moves it.
    const chosen = this.infoOf(sketch, this.selected());
    if (chosen !== undefined && qualified(chosen) && inside === undefined) {
      const points = gripPoints(chosen.box);
      const ids: GripId[] = chosen.view.clip !== null ? ['move'] : [...RESIZE_GRIPS, 'move'];
      const grip = ids.find((id) => Math.hypot(points[id][0] - paper[0], points[id][1] - paper[1]) <= tolerance);
      if (grip !== undefined) {
        this.begin(sketch, e, grip === 'move' ? 'move' : 'grip', grip === 'move' ? null : grip, chosen, paper, css);
        return;
      }
    }
    // A frame: the nearest to the press, the last drawn on top. The inside of a view is the sheet's own (a drag pans it); a tap
    // there selects the view (`click`).
    const hit = [...info.views].reverse().find((view) => distanceToFrame(view.box, paper) <= tolerance);
    if (hit === undefined) return;
    this.selected.set(hit.handle);
    this.deps.schedule(sketch);
    if (qualified(hit)) this.begin(sketch, e, 'move', null, hit, paper, css);
    else e.stopImmediatePropagation();
  }

  /** A click that did not drag: on a view's inside with a finger, it selects the view; on nothing, it selects none (the user is not in one). */
  private click(sketch: SketchView, e: MouseEvent): void {
    if (e.target !== sketch.elements?.canvas || !this.usable(sketch) || this.drag !== null || this.inside() !== null) return;
    const at = this.downAt;
    this.downAt = null;
    if (at === null) return;
    const { css, paper } = this.pointOf(sketch, e);
    if (Math.hypot(css[0] - at[0], css[1] - at[1]) > SLOP) return;
    const touch = (e as PointerEvent).pointerType === 'touch';
    const hit = [...sketch.sheet!.views].reverse().find((view) => (touch && view.on && insideBox(view.box, paper)) || distanceToFrame(view.box, paper) <= this.near(sketch, NEAR_MOUSE));
    const next = hit?.handle ?? null;
    if (next !== this.selected()) {
      this.selected.set(next);
      this.deps.schedule(sketch);
    }
  }

  /** Takes the press: nothing else sees it; the pointer stays with the pane until it ends. */
  private begin(sketch: ShownSketch, e: PointerEvent, kind: DragKind, grip: GripId | null, base: SheetViewInfo, paper: [number, number], css: [number, number]): void {
    e.stopImmediatePropagation();
    e.preventDefault();
    // The key presses (Escape) go to the pane, as they would after any press on it.
    sketch.elements.canvas.focus({ preventScroll: true });
    sketch.elements.canvas.setPointerCapture(e.pointerId);
    this.drag = { kind, sketch, pointerId: e.pointerId, grip, base, startPaper: paper, startCss: css, moved: false };
  }

  private move(sketch: SketchView, e: PointerEvent): void {
    const drag = this.drag;
    if (drag === null || drag.sketch !== sketch || e.pointerId !== drag.pointerId) return;
    const { css, paper } = this.pointOf(drag.sketch, e);
    if (!drag.moved && Math.hypot(css[0] - drag.startCss[0], css[1] - drag.startCss[1]) <= SLOP) return;
    drag.moved = true;
    e.stopImmediatePropagation();
    const base = drag.base.view!;
    const by: Pt = [paper[0] - drag.startPaper[0], paper[1] - drag.startPaper[1]];
    let next: ViewportView;
    if (drag.kind === 'through') next = pannedView(base, by);
    else if (drag.kind === 'move') next = movedView(base, by);
    else {
      const min = MIN_VIEW_MM / (mmPerUnitOfSheet(drag.sketch.sheet));
      const grip = drag.grip as Exclude<GripId, 'move'>;
      next = resizedView(base, resizedBox(base.box, grip, paper, min), anchorOf(base.box, grip));
    }
    this.preview(drag.sketch, drag.base.handle, next);
  }

  private up(sketch: SketchView, e: PointerEvent): void {
    const drag = this.drag;
    if (drag === null || drag.sketch !== sketch || e.pointerId !== drag.pointerId) return;
    this.drag = null;
    e.stopImmediatePropagation();
    if (drag.sketch.elements.canvas.hasPointerCapture(e.pointerId)) drag.sketch.elements.canvas.releasePointerCapture(e.pointerId);
    if (!drag.moved) return;
    const now = this.infoOf(sketch, drag.base.handle);
    if (now?.view != null) this.commit(drag.sketch, now.handle, now.view, drag.kind === 'through', undefined);
  }

  private cancel(sketch: SketchView, e: PointerEvent): void {
    const drag = this.drag;
    if (drag === null || drag.sketch !== sketch || e.pointerId !== drag.pointerId) return;
    this.drag = null;
    this.preview(drag.sketch, drag.base.handle, drag.base.view!);
  }

  /** A double click on a view goes into it; one outside the view the user is in comes out of it. Elsewhere it is the sheet's (the whole sheet). */
  private double(sketch: SketchView, e: MouseEvent): void {
    if (e.target !== sketch.elements?.canvas || !this.usable(sketch)) return;
    const { paper } = this.pointOf(sketch, e);
    const info = sketch.sheet!;
    const inside = this.inside();
    const hit = [...info.views].reverse().find((view) => insideBox(view.box, paper) && view.on);
    if (inside !== null) {
      // In the view: its own area keeps its double click (nothing); anywhere else leaves it.
      e.stopImmediatePropagation();
      e.preventDefault();
      if (hit?.handle !== inside) this.leave(sketch);
      return;
    }
    if (hit === undefined) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    this.enter(sketch, hit.handle);
  }

  private key(sketch: SketchView, e: KeyboardEvent): void {
    if (e.key !== 'Escape' || !this.deps.isActive(sketch) || !this.deps.idle()) return;
    if (this.inside() !== null) this.leave(sketch);
    else if (this.selected() !== null) {
      this.selected.set(null);
      this.deps.schedule(sketch);
    } else return;
    e.stopImmediatePropagation();
    e.preventDefault();
  }

  /** The wheel inside a view zooms it about the pointer; the gestures come together as one command when the wheel rests. */
  private turnWheel(sketch: SketchView, e: WheelEvent): void {
    if (e.target !== sketch.elements?.canvas || !this.usable(sketch) || this.drag !== null) return;
    const inside = this.infoOf(sketch, this.inside());
    if (inside === undefined || !qualified(inside) || inside.locked) return;
    const { paper } = this.pointOf(sketch, e);
    if (!insideBox(inside.box, paper)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const factor = Math.exp(-e.deltaY * WHEEL_ZOOM);
    this.preview(sketch, inside.handle, zoomedView(inside.view, factor, paper));
    if (this.wheel !== null) clearTimeout(this.wheel.timer);
    const handle = inside.handle;
    this.wheel = { sketch, handle, timer: setTimeout(() => this.flushWheel(), WHEEL_IDLE_MS) };
  }

  private flushWheel(): void {
    const wheel = this.wheel;
    if (wheel === null) return;
    clearTimeout(wheel.timer);
    this.wheel = null;
    const now = this.infoOf(wheel.sketch, wheel.handle);
    if (now?.view != null) this.commit(wheel.sketch, now.handle, now.view, true, undefined);
  }

  // ---- What the buttons do ----

  /** Goes into a view to pan and zoom what it shows. */
  enter(sketch: SketchView, handle: string): void {
    const info = this.infoOf(sketch, handle);
    if (info === undefined || !info.on) return;
    this.selected.set(handle);
    this.inside.set(handle);
    this.deps.schedule(sketch);
  }

  leave(sketch: SketchView): void {
    this.flushWheel();
    this.inside.set(null);
    this.deps.schedule(sketch);
  }

  toggleInside(sketch: SketchView, handle: string): void {
    if (this.inside() === handle) this.leave(sketch);
    else this.enter(sketch, handle);
  }

  /** Locks or unlocks a view's display: it neither zooms nor pans while locked. */
  toggleLock(sketch: SketchView, handle: string): void {
    const info = this.infoOf(sketch, handle);
    if (info === undefined) return;
    this.deps.modify([{ handle, cell: null }], { kind: 'view', op: { op: 'change', change: { kind: 'lock', locked: !info.locked } } });
  }

  /** Turns a view by a quarter turn, counter-clockwise for a positive count: what it shows stays at its middle. */
  turn(sketch: SketchView, handle: string, quarters: number): void {
    const info = this.infoOf(sketch, handle);
    if (info === undefined || !qualified(info)) return;
    if (info.locked) return this.deps.say('app.messageViewLocked');
    let twist = info.view.twist + (quarters * Math.PI) / 2;
    // Within one turn, so the stored angle stays small; a whole turn is none.
    twist = ((((twist + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI;
    if (twist <= -Math.PI) twist += 2 * Math.PI;
    if (Math.abs(twist) < 1e-9) twist = 0;
    const next: ViewportView = { ...info.view, twist, twisted: twist !== 0 };
    this.preview(sketch, handle, next);
    this.commit(sketch, handle, next, true, twist);
  }

  /** Gives a view the scale 1:n, whatever its sheet's units are. */
  setScale(sketch: SketchView, handle: string, n: number): void {
    const info = this.infoOf(sketch, handle);
    const mmPerUnit = mmPerUnitOfSheet(sketch.sheet);
    if (info === undefined || !qualified(info) || !(n > 0) || !Number.isFinite(n)) return;
    if (info.locked) return this.deps.say('app.messageViewLocked');
    const next: ViewportView = { ...info.view, scale: n * 0.001 * (sketch.sheet?.unitsPerMetre ?? 1) * mmPerUnit };
    this.preview(sketch, handle, next);
    this.commit(sketch, handle, next, true, undefined);
  }

  /** Zooms a view in or out about its middle, for a screen with no wheel. */
  step(sketch: SketchView, handle: string, direction: 1 | -1): void {
    const info = this.infoOf(sketch, handle);
    if (info === undefined || !qualified(info)) return;
    if (info.locked) return this.deps.say('app.messageViewLocked');
    const centre: Pt = [(info.box[0] + info.box[2]) / 2, (info.box[1] + info.box[3]) / 2];
    const next = zoomedView(info.view, direction === 1 ? STEP_ZOOM : 1 / STEP_ZOOM, centre);
    this.preview(sketch, handle, next);
    this.commit(sketch, handle, next, true, undefined);
  }

  // ---- The preview and the one command ----

  /** The sheet's data with one view as the gesture has it so far: drawn at once, replaced by the worker's when the command is stored. */
  private preview(sketch: SketchView, handle: string, view: ViewportView): void {
    const info = sketch.sheet;
    if (info === null) return;
    const views = info.views.map((own) => (own.handle === handle ? { ...own, view, box: view.box } : own));
    sketch.sheet = { ...info, views };
    sketch.viewports = views.flatMap((own) => (own.view === null ? [] : [own.view]));
    this.deps.schedule(sketch);
  }

  private commit(sketch: SketchView, handle: string, view: ViewportView, show: boolean, twist: number | undefined): void {
    const owner = sketch.layout?.owner;
    if (owner === undefined) return;
    if (!this.deps.canEdit()) {
      // The preview goes: the drawing is as it was.
      this.deps.say('app.editElsewhere');
      this.deps.send({ type: 'sheetInfo', owner });
      return;
    }
    this.deps.send({ type: 'viewEdit', owner, name: 'ViewByHand', handle, edit: { box: view.box, centre: view.centre, scale: view.scale, show, ...(twist === undefined ? {} : { twist }) } });
  }
}
