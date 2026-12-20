import { effect, signal, untracked } from '@angular/core';
import { cssMapper, worldAt } from '@mintplayer/mercator-render';
import type { ImageSetupStore } from '../images/image-setup.store';
import type { ShownSketch, SketchElements, SketchView } from '../sketch-view';
import type { SheetInfo } from '../sheets/sheet-info';
import type { ViewRequest } from '../view.protocol';
import {
  beyond,
  cornerOf,
  CORNERS,
  cornersOfFrame,
  distanceToPolygon,
  movedFrame,
  scaledFrame,
  topMiddleOf,
  turnedFrame,
  viewEditOf,
  viewFrameOf,
  type CornerId,
  type PageFrame,
  type Pt,
} from './frame-geometry';

// The page frames on Model (docs/mercator_image_icon_export_PRD.md D10, M4): a frame for every plot sheet's view and every image
// zone, with its name. A drag moves it, the corner grips change its scale (a zone's width and height), the grip over the top turns it.
// A sheet's view is edited through the same `viewEdit` the sheet tab's hand-moved view sends (so the DXF layout stays the file's own
// and the edit is one step of the drawing's undo); a zone is edited in the image setup store, in the database. The pointer work is
// like `SheetViews`': capture-phase listeners on the pane, taking only the presses that are a frame's.

export type GripId = 'move' | 'turn' | CornerId;

/** A frame as the overlay draws it, in CSS pixels of the Model pane. */
export interface OverlayFrame {
  id: string;
  kind: 'view' | 'zone';
  name: string;
  path: string;
  labelX: number;
  labelY: number;
  selected: boolean;
  /** A locked view, or a drawing that cannot be edited here: it is shown without grips. */
  locked: boolean;
}

export interface FramesOverlay {
  frames: OverlayFrame[];
  grips: { id: GripId; x: number; y: number }[];
  /** The line from the top side to the turn grip. */
  stem: { x1: number; y1: number; x2: number; y2: number } | null;
  /** The bar of the selected zone: rename and delete. */
  bar: { x: number; y: number; id: string; name: string } | null;
}

export interface PageFramesDeps {
  /** A zone's change reaches the page's undo ledger through the store itself (`ImageSetupStore.onChange`). */
  readonly store: Pick<ImageSetupStore, 'zones' | 'addZone' | 'changeZone' | 'removeZone'>;
  /** The drawing's layouts: a sheet's frames are named after its layout. */
  layouts(): readonly { owner: string; name: string; model: boolean }[];
  /** Model space's sketch, which the frames lie over. */
  modelSketch(): SketchView;
  isActive(sketch: SketchView): boolean;
  /** No command or tool is waiting for a point or an object: a press is the frame's. */
  idle(): boolean;
  canEdit(): boolean;
  send(request: ViewRequest): void;
  redraw(): void;
  say(key: string): void;
}

export type Source = {
  id: string;
  kind: 'view' | 'zone';
  name: string;
  frame: PageFrame;
  editable: boolean;
  locked: boolean;
  /** A view's. */
  owner?: string;
  handle?: string;
  box?: [number, number, number, number];
};

interface Drag {
  grip: GripId;
  sketch: ShownSketch;
  pointerId: number;
  source: Source;
  startWorld: Pt;
  startCss: [number, number];
  moved: boolean;
}

/** How far a pointer may move before a press on a frame is a drag, in CSS pixels. */
const SLOP = 4;
const NEAR_MOUSE = 7;
const NEAR_TOUCH = 18;
/** How far over the top side the turn grip stands, in CSS pixels. */
const TURN_REACH = 26;
/** Shift turns in steps of this many radians (15 degrees). */
const TURN_STEP = Math.PI / 12;

const GRIP_CURSORS: Record<GripId, string> = { move: 'move', turn: 'grab', sw: 'nesw-resize', ne: 'nesw-resize', se: 'nwse-resize', nw: 'nwse-resize' };

const viewId = (owner: string, handle: string): string => `view:${owner}:${handle}`;
const zoneId = (id: string): string => `zone:${id}`;

export class PageFrames {
  /** Whether the frames are shown: the toggle. */
  readonly visible = signal(false);
  readonly selected = signal<string | null>(null);
  readonly overlay = signal<FramesOverlay | null>(null);

  private readonly sheets = new Map<string, SheetInfo>();
  /** The frames a gesture in progress, or a stored edit not yet answered, shows. */
  private readonly previews = new Map<string, PageFrame>();
  private drag: Drag | null = null;
  private downAt: [number, number] | null = null;

  constructor(private readonly deps: PageFramesDeps) {
    // The zones, the toggle and the selection redraw the overlay; the toggle also reads the sheets.
    effect(() => {
      const on = this.visible();
      this.deps.store.zones();
      this.selected();
      untracked(() => {
        if (on) this.requestSheets();
        this.deps.redraw();
      });
    });
  }

  setVisible(on: boolean): void {
    if (this.visible() === on) return;
    this.visible.set(on);
    if (!on) {
      this.selected.set(null);
      this.overlay.set(null);
    }
  }

  // ---- The sheets' views ----

  /** Asks every paper layout for its views; the answers come to `receive`. */
  requestSheets(): void {
    if (!this.visible()) return;
    for (const layout of this.deps.layouts()) if (!layout.model) this.deps.send({ type: 'sheetInfo', owner: layout.owner });
  }

  /** What the worker read of a paper layout's sheet. A stored edit's preview gives way to it. */
  receive(owner: string, info: SheetInfo): void {
    this.sheets.set(owner, info);
    if (this.drag === null) for (const key of [...this.previews.keys()]) if (key.startsWith(`view:${owner}:`)) this.previews.delete(key);
    if (this.visible()) this.deps.redraw();
  }

  // ---- What is there ----

  /** The frames, the sheets' first and then the zones, the last drawn on top. */
  sources(): Source[] {
    const editing = this.deps.canEdit();
    const out: Source[] = [];
    for (const layout of this.deps.layouts()) {
      const info = this.sheets.get(layout.owner);
      if (layout.model || info === undefined) continue;
      const views = info.views.filter((own) => own.view !== null);
      views.forEach((own, i) => {
        const id = viewId(layout.owner, own.handle);
        out.push({
          id,
          kind: 'view',
          name: views.length > 1 ? `${layout.name} · ${i + 1}` : layout.name,
          frame: this.previews.get(id) ?? viewFrameOf(own.view!),
          editable: editing && !own.locked,
          locked: own.locked,
          owner: layout.owner,
          handle: own.handle,
          box: own.box,
        });
      });
    }
    for (const zone of this.deps.store.zones()) {
      const id = zoneId(zone.id);
      out.push({
        id,
        kind: 'zone',
        name: zone.name,
        frame: this.previews.get(id) ?? { centre: [zone.centre.x, zone.centre.y], width: zone.width, height: zone.height, angle: zone.angle },
        editable: editing,
        locked: false,
      });
    }
    return out;
  }

  // ---- The zones ----

  /** "Zone N", the first number no zone has. */
  newZoneName(base = 'Zone'): string {
    const names = new Set(this.deps.store.zones().map((zone) => zone.name));
    let n = this.deps.store.zones().length + 1;
    while (names.has(`${base} ${n}`)) n++;
    return `${base} ${n}`;
  }

  /** The command's result: a zone over the window the user picked, selected, with the frames shown. */
  addZoneFromBox(box: readonly [number, number, number, number], base?: string): boolean {
    const width = box[2] - box[0];
    const height = box[3] - box[1];
    if (!(width > 0) || !(height > 0)) return false;
    const added = this.deps.store.addZone({ name: this.newZoneName(base), centre: { x: (box[0] + box[2]) / 2, y: (box[1] + box[3]) / 2 }, width, height, angle: 0 });
    if (typeof added === 'string') {
      this.deps.say('app.imageZoneRefused');
      return false;
    }
    this.visible.set(true);
    this.selected.set(zoneId(added.id));
    return true;
  }

  rename(id: string, name: string): void {
    const zone = this.zoneOf(id);
    const trimmed = name.trim();
    if (zone === undefined || trimmed === zone.name) return;
    if (this.deps.store.changeZone(zone.id, { name: trimmed }) !== null) this.deps.redraw();
  }

  remove(id: string): void {
    const zone = this.zoneOf(id);
    if (zone === undefined) return;
    this.deps.store.removeZone(zone.id);
    this.selected.set(null);
  }

  private zoneOf(id: string): { id: string; name: string } | undefined {
    return this.deps.store.zones().find((zone) => zoneId(zone.id) === id);
  }

  // ---- What the overlay draws ----

  updateOverlay(sketch: SketchView): void {
    // Model space alone: a board in a layout of its own is drawn as model space is, and no view of a sheet shows it.
    if (sketch.kind !== 'model' || !this.visible() || !sketch.isShown()) {
      if (sketch.kind === 'model' && this.overlay() !== null) this.overlay.set(null);
      return;
    }
    const toCss = cssMapper(sketch.getView(), sketch.elements.canvas);
    const sources = this.sources();
    if (this.selected() !== null && !sources.some((source) => source.id === this.selected())) {
      this.selected.set(null);
    }
    const chosen = sources.find((source) => source.id === this.selected());
    const frames = sources.map((source): OverlayFrame => {
      const polygon = cornersOfFrame(source.frame).map((p) => toCss(p));
      // The name reads from the frame's top left corner: the turn grip's stem rises from the top edge's middle, and a name centred
      // there was crossed by it (M11, 2026-12-16).
      const corner = toCss(cornerOf(source.frame, 'nw'));
      return {
        id: source.id,
        kind: source.kind,
        name: source.name,
        path: `${polygon.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`).join('')}Z`,
        labelX: corner[0],
        labelY: corner[1],
        selected: source.id === chosen?.id,
        locked: !source.editable,
      };
    });
    let grips: FramesOverlay['grips'] = [];
    let stem: FramesOverlay['stem'] = null;
    let bar: FramesOverlay['bar'] = null;
    if (chosen !== undefined) {
      if (chosen.editable) {
        const centre = toCss(chosen.frame.centre);
        const top = toCss(topMiddleOf(chosen.frame));
        const turn = beyond(centre, top, TURN_REACH);
        grips = [
          ...CORNERS.map((id) => ({ id, ...pointOf(toCss(cornerOf(chosen.frame, id))) })),
          { id: 'turn', x: turn[0], y: turn[1] },
          { id: 'move', x: centre[0], y: centre[1] },
        ];
        stem = { x1: top[0], y1: top[1], x2: turn[0], y2: turn[1] };
      }
      if (chosen.kind === 'zone') {
        const canvas = sketch.elements.canvas;
        const lowest = cornersOfFrame(chosen.frame).map((p) => toCss(p)).reduce((a, b) => (b[1] > a[1] ? b : a));
        bar = {
          x: Math.max(4, Math.min(lowest[0] - 40, canvas.clientWidth - 280)),
          y: Math.max(4, Math.min(lowest[1] + 12, canvas.clientHeight - 48)),
          id: chosen.id,
          name: chosen.name,
        };
      }
    }
    this.overlay.set({ frames, grips, stem, bar });
  }

  // ---- The pane's pointer ----

  /** Takes the presses of Model's pane that are a frame's. It must come before the viewer's own listeners. */
  attach(sketch: SketchView, { host }: SketchElements): () => void {
    const stop = new AbortController();
    const { signal: until } = stop;
    host.addEventListener('pointerdown', (e) => this.down(sketch, e), { capture: true, signal: until });
    host.addEventListener('pointermove', (e) => this.move(sketch, e), { capture: true, signal: until });
    host.addEventListener('pointerup', (e) => this.up(sketch, e), { capture: true, signal: until });
    host.addEventListener('pointercancel', (e) => this.cancel(sketch, e), { capture: true, signal: until });
    host.addEventListener('click', (e) => this.click(sketch, e), { capture: true, signal: until });
    host.addEventListener('keydown', (e) => this.key(sketch, e), { capture: true, signal: until });
    return () => {
      stop.abort();
      if (this.drag?.sketch === sketch) this.drag = null;
    };
  }

  private usable(sketch: SketchView): sketch is ShownSketch {
    return sketch.kind === 'model' && this.visible() && sketch.isShown() && this.deps.isActive(sketch) && this.deps.idle();
  }

  private pointOf(sketch: ShownSketch, e: { clientX: number; clientY: number }): { css: [number, number]; world: [number, number] } {
    const canvas = sketch.elements.canvas;
    const rect = canvas.getBoundingClientRect();
    const css: [number, number] = [e.clientX - rect.left, e.clientY - rect.top];
    return { css, world: worldAt(sketch.getView(), canvas, css) };
  }

  /** The grip of the selected frame under a press, then the frame whose outline is nearest. */
  private hit(sketch: ShownSketch, css: [number, number], tolerance: number): { source: Source; grip: GripId | null } | null {
    const toCss = cssMapper(sketch.getView(), sketch.elements.canvas);
    const sources = this.sources();
    const chosen = sources.find((source) => source.id === this.selected());
    if (chosen?.editable) {
      const centre = toCss(chosen.frame.centre);
      const turn = beyond(centre, toCss(topMiddleOf(chosen.frame)), TURN_REACH);
      const grips: [GripId, Pt][] = [['turn', turn], ...CORNERS.map((id): [GripId, Pt] => [id, toCss(cornerOf(chosen.frame, id))]), ['move', centre]];
      const grip = grips.find(([, at]) => Math.hypot(at[0] - css[0], at[1] - css[1]) <= tolerance);
      if (grip !== undefined) return { source: chosen, grip: grip[0] };
    }
    for (const source of [...sources].reverse()) {
      const polygon = cornersOfFrame(source.frame).flatMap((p) => toCss(p));
      if (distanceToPolygon(polygon, css) <= tolerance) return { source, grip: null };
    }
    return null;
  }

  private down(sketch: SketchView, e: PointerEvent): void {
    if (!e.isPrimary || e.button !== 0 || e.target !== sketch.elements?.canvas || !this.usable(sketch)) return;
    const { css, world } = this.pointOf(sketch, e);
    this.downAt = css;
    const found = this.hit(sketch, css, e.pointerType === 'touch' ? NEAR_TOUCH : NEAR_MOUSE);
    if (found === null) return;
    this.selected.set(found.source.id);
    if (!found.source.editable) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    sketch.elements.canvas.focus({ preventScroll: true });
    sketch.elements.canvas.setPointerCapture(e.pointerId);
    this.drag = { grip: found.grip ?? 'move', sketch, pointerId: e.pointerId, source: found.source, startWorld: world, startCss: css, moved: false };
  }

  private move(sketch: SketchView, e: PointerEvent): void {
    const drag = this.drag;
    if (drag === null) return this.hover(sketch, e);
    if (drag.sketch !== sketch || e.pointerId !== drag.pointerId) return;
    const { css, world } = this.pointOf(drag.sketch, e);
    if (!drag.moved && Math.hypot(css[0] - drag.startCss[0], css[1] - drag.startCss[1]) <= SLOP) return;
    drag.moved = true;
    e.stopImmediatePropagation();
    this.previews.set(drag.source.id, this.dragged(drag, world, e.shiftKey));
    this.deps.redraw();
  }

  /** A cursor for what is under the pointer: a grip's own, or a move cursor over a frame's outline. */
  private hover(sketch: SketchView, e: PointerEvent): void {
    const canvas = sketch.elements?.canvas;
    if (canvas === undefined || e.target !== canvas) return;
    const found = this.usable(sketch) && e.pointerType !== 'touch' ? this.hit(sketch, this.pointOf(sketch, e).css, NEAR_MOUSE) : null;
    canvas.style.cursor = found === null || !found.source.editable ? '' : found.grip === null ? 'move' : GRIP_CURSORS[found.grip];
  }

  /** The frame the drag has made so far. Shift steps a turn by 15 degrees, and keeps a zone's shape in a scale (a view always does). */
  private dragged(drag: Drag, world: Pt, shift: boolean): PageFrame {
    const base = drag.source.frame;
    if (drag.grip === 'move') return movedFrame(base, [world[0] - drag.startWorld[0], world[1] - drag.startWorld[1]]);
    if (drag.grip === 'turn') return turnedFrame(base, world, shift ? TURN_STEP : null);
    return scaledFrame(base, drag.grip, world, drag.source.kind === 'view' || shift);
  }

  private up(sketch: SketchView, e: PointerEvent): void {
    const drag = this.drag;
    if (drag === null || drag.sketch !== sketch || e.pointerId !== drag.pointerId) return;
    this.drag = null;
    e.stopImmediatePropagation();
    if (drag.sketch.elements.canvas.hasPointerCapture(e.pointerId)) drag.sketch.elements.canvas.releasePointerCapture(e.pointerId);
    const frame = this.previews.get(drag.source.id);
    if (!drag.moved || frame === undefined) {
      this.previews.delete(drag.source.id);
      return;
    }
    this.commit(drag.source, frame, drag.grip === 'turn');
  }

  private cancel(sketch: SketchView, e: PointerEvent): void {
    const drag = this.drag;
    if (drag === null || drag.sketch !== sketch || e.pointerId !== drag.pointerId) return;
    this.drag = null;
    this.previews.delete(drag.source.id);
    this.deps.redraw();
  }

  /** One gesture is one step of a history: a zone's in the store, a view's in the drawing's. */
  private commit(source: Source, frame: PageFrame, turned: boolean): void {
    if (source.kind === 'zone') {
      const id = source.id.slice('zone:'.length);
      this.previews.delete(source.id);
      const refused = this.deps.store.changeZone(id, { centre: { x: frame.centre[0], y: frame.centre[1] }, width: frame.width, height: frame.height, angle: frame.angle });
      if (refused !== null) this.deps.say('app.imageZoneRefused');
      this.deps.redraw();
      return;
    }
    // The view's preview stays until the worker's answer replaces it (`receive`).
    this.deps.send({ type: 'viewEdit', owner: source.owner!, name: 'ViewByHand', handle: source.handle!, edit: viewEditOf(source.box!, frame, turned) });
  }

  /** A click that was no drag, on no frame, selects none. */
  private click(sketch: SketchView, e: MouseEvent): void {
    if (e.target !== sketch.elements?.canvas || !this.usable(sketch) || this.drag !== null) return;
    const at = this.downAt;
    this.downAt = null;
    if (at === null || this.selected() === null) return;
    const { css } = this.pointOf(sketch, e);
    if (Math.hypot(css[0] - at[0], css[1] - at[1]) > SLOP) return;
    if (this.hit(sketch, css, NEAR_MOUSE) === null) this.selected.set(null);
  }

  private key(sketch: SketchView, e: KeyboardEvent): void {
    if (e.key !== 'Escape' || !this.deps.isActive(sketch) || !this.deps.idle()) return;
    if (this.drag !== null) {
      this.previews.delete(this.drag.source.id);
      this.drag.sketch.elements.canvas.releasePointerCapture?.(this.drag.pointerId);
      this.drag = null;
      this.deps.redraw();
    } else if (this.selected() !== null && this.visible()) this.selected.set(null);
    else return;
    e.stopImmediatePropagation();
    e.preventDefault();
  }
}

const pointOf = (p: readonly [number, number]): { x: number; y: number } => ({ x: p[0], y: p[1] });
