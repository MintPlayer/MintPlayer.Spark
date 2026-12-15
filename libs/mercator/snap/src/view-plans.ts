import {
  addViewport,
  Circle,
  LwPolyline,
  LwPolylineFlags,
  LwPolylineVertex,
  setViewportClip,
  Viewport,
  ViewportStatusFlags,
  XY,
  XYZ,
  type BlockRecord,
  type CadDocument,
  type Command,
  type Entity,
  type Layout,
} from '@mintplayer/mercator-cad';
import { sheetOf, VIEW_APP, viewportCorrection } from '@mintplayer/mercator-render';
import { editDocument, entityByKey, keyOf, setKeyValues, type PlanRefusal } from './document-edit';
import { sheetByName } from './sheet-plans';
import { paperUnitOfDocument } from './drawing-units';
import { METRES_PER_MM, setViewportScale, viewportScaleOf } from './viewport-scale';
import { carryBoundary, mmPerUnitOf, moveBoundary, paperToModel, paperVectorToModel, setViewCentre, viewCentreOf } from './view-geometry';

// Views on a sheet (annotation PRD D9, D10, D22): a viewport added by two points or over the whole sheet, what it shows, its scale,
// its turn, its lock, its own frozen layers, on and off, its boundary, and its correction factor; pan and zoom inside it.
//
// A plan needs the document's head (layers, app ids), the sheet's layout and the entities of its paper block. Model space is never
// read: what a view is to show is given as numbers (a window picked in model space, the drawing's extents, the current view).

export const VIEW_NEEDS = 'head, the layout, and the entities of its paper block (model space is not needed)';

/** The scales a view offers (1:n); a typed one is any positive number. */
export const VIEW_SCALES: readonly number[] = [50, 100, 200, 250, 500, 1000, 1250, 2000, 2500, 5000];

/** The offered scale nearest to n (by its ratio), for showing an arbitrary view as a choice. */
export const nearestViewScale = (n: number): number => VIEW_SCALES.reduce((best, s) => (Math.abs(Math.log(s / n)) < Math.abs(Math.log(best / n)) ? s : best));

/** What a view shows of model space: a window, the drawing's extents, or the current view, each with the scale to show it at (null: the scale that fits it). */
export type ViewShows =
  | { readonly kind: 'window'; readonly min: readonly [number, number]; readonly max: readonly [number, number]; readonly scale: number | null }
  | { readonly kind: 'all'; readonly min: readonly [number, number]; readonly max: readonly [number, number]; readonly scale: number | null }
  | { readonly kind: 'current'; readonly center: readonly [number, number]; readonly height: number; readonly scale: number | null };

/** A view's turn (D10): the north up as the drawing has it, along a picked line, or any angle (radians, counter-clockwise). */
export type ViewTurn = { readonly kind: 'north' } | { readonly kind: 'line'; readonly from: readonly [number, number]; readonly to: readonly [number, number] } | { readonly kind: 'angle'; readonly angle: number };

/** Where a new view stands on the paper: two corners picked, or the whole sheet inside its margins. */
export type ViewPlace = { readonly kind: 'corners'; readonly a: readonly [number, number]; readonly b: readonly [number, number] } | { readonly kind: 'sheet' };

/** The twist for the turn: the paper's x axis then runs along that direction of the model, so a line at the angle is level. `north` is the direction of north in the drawing, radians (a quarter turn when the drawing has north up). */
export function twistOf(turn: ViewTurn, north = Math.PI / 2): number {
  const wrap = (angle: number): number => {
    let a = angle % (2 * Math.PI);
    if (a > Math.PI) a -= 2 * Math.PI;
    if (a <= -Math.PI) a += 2 * Math.PI;
    return Math.abs(a) < 1e-12 ? 0 : a;
  };
  if (turn.kind === 'north') return wrap(north - Math.PI / 2);
  if (turn.kind === 'angle') return wrap(turn.angle);
  const [dx, dy] = [turn.to[0] - turn.from[0], turn.to[1] - turn.from[1]];
  return Math.hypot(dx, dy) < 1e-12 ? 0 : wrap(Math.atan2(dy, dx));
}

/** The place a view's centre in model space and its model height, for a way of showing, in a frame `width` by `height` of paper millimetres; null when it shows nothing. */
export function viewFit(shows: ViewShows, width: number, height: number, unit = METRES_PER_MM, mmPerUnit = 1): { center: [number, number]; viewHeight: number } | null {
  if (!(width > 0) || !(height > 0)) return null;
  if (shows.kind === 'current') {
    const viewHeight = shows.scale === null ? shows.height : height * mmPerUnit * shows.scale * unit;
    return viewHeight > 0 ? { center: [shows.center[0], shows.center[1]], viewHeight } : null;
  }
  const [w, h] = [shows.max[0] - shows.min[0], shows.max[1] - shows.min[1]];
  const center: [number, number] = [(shows.min[0] + shows.max[0]) / 2, (shows.min[1] + shows.max[1]) / 2];
  if (shows.scale !== null) return shows.scale > 0 ? { center, viewHeight: height * mmPerUnit * shows.scale * unit } : null;
  // The window fits when both its sides fit: the larger of the heights it needs.
  const viewHeight = Math.max(h, (w * height) / width);
  return viewHeight > 0 ? { center, viewHeight } : null;
}

function layoutOf(document: CadDocument, sheet: string): Layout | PlanRefusal {
  return sheetByName(document, sheet) ?? { refused: 'unknown' };
}

const paperOf = (layout: Layout): BlockRecord | null => layout.associatedBlock;

/** The viewports of a sheet, its own (the paper's) viewport first; the views are the others. */
export function viewsOf(layout: Layout): Viewport[] {
  const views = (paperOf(layout)?.entities ?? []).filter((e): e is Viewport => e instanceof Viewport);
  return views.slice(1);
}

function viewOf(document: CadDocument, sheet: string, handle: string): { layout: Layout; view: Viewport } | PlanRefusal {
  const layout = layoutOf(document, sheet);
  if ('refused' in layout) return layout;
  const found = entityByKey(document, handle);
  if (found === null || !(found.entity instanceof Viewport) || found.block !== paperOf(layout)) return { refused: 'unknownView' };
  // The paper's own viewport is no view of the model.
  if (viewsOf(layout).indexOf(found.entity) < 0) return { refused: 'unknownView' };
  return { layout, view: found.entity };
}

/** A new view: its frame, what it shows, its turn. The first view of a sheet is on the layer 0 of the sheet; the layer is the viewport's own. */
export function addViewPlan(document: CadDocument, sheet: string, place: ViewPlace, shows: ViewShows, turn: ViewTurn = { kind: 'north' }, unitGiven?: number): Command | PlanRefusal {
  // Drawing units in 1 mm of paper at 1:1: the document's own unit unless the caller says (a drawing in millimetres: 1).
  const unit = unitGiven ?? paperUnitOfDocument(document);
  const layout = layoutOf(document, sheet);
  if ('refused' in layout) return layout;
  let frame: [number, number, number, number];
  if (place.kind === 'sheet') {
    const printable = sheetOf(layout)?.printable;
    if (printable === undefined) return { refused: 'size' };
    frame = [...printable];
  } else {
    frame = [Math.min(place.a[0], place.b[0]), Math.min(place.a[1], place.b[1]), Math.max(place.a[0], place.b[0]), Math.max(place.a[1], place.b[1])];
  }
  const [width, height] = [frame[2] - frame[0], frame[3] - frame[1]];
  if (!(width > 0.01) || !(height > 0.01)) return { refused: 'small' };
  const fit = viewFit(shows, width, height, unit, mmPerUnitOf(layout));
  if (fit === null) return { refused: 'nothingToShow' };
  return editDocument('AddView', document, () => {
    const added = addViewport(document, layout, new XY(frame[0] + width / 2, frame[1] + height / 2), width, height, new XY(fit.center[0], fit.center[1]), fit.viewHeight);
    if (added === null) return { refused: 'unknown' };
    added.twistAngle = twistOf(turn);
    return null;
  });
}

/** Everything about a view that can be changed on its own. */
export type ViewChange =
  | { readonly kind: 'scale'; readonly scale: number }
  | { readonly kind: 'turn'; readonly turn: ViewTurn }
  | { readonly kind: 'lock'; readonly locked: boolean }
  | { readonly kind: 'on'; readonly on: boolean }
  | { readonly kind: 'freeze'; readonly layers: readonly string[]; readonly frozen: boolean }
  | { readonly kind: 'correction'; readonly factor: number | null }
  | { readonly kind: 'show'; readonly shows: ViewShows }
  | { readonly kind: 'boundary'; readonly boundary: { readonly handle: string } | { readonly points: readonly (readonly [number, number])[] } | null };

const flag = (status: number, bit: number, on: boolean): number => (on ? status | bit : status & ~bit);

/** The state of a view as a panel shows it. */
export interface ViewState {
  readonly handle: string;
  readonly scale: number | null;
  readonly twist: number;
  readonly locked: boolean;
  readonly on: boolean;
  readonly frozen: readonly string[];
  readonly correction: number;
  readonly clipped: boolean;
}

export function viewStateOf(view: Viewport, unit = METRES_PER_MM, mmPerUnit = 1): ViewState {
  return {
    handle: keyOf(view),
    scale: viewportScaleOf(view, unit, mmPerUnit),
    twist: view.twistAngle,
    locked: (view.status & ViewportStatusFlags.ViewportZoomLocking) !== 0,
    on: (view.status & ViewportStatusFlags.ViewportOff) === 0,
    frozen: view.frozenLayers.map((l) => l.name),
    correction: viewportCorrection(view),
    clipped: view.boundary !== null,
  };
}

/** A closed polyline on the paper, owned by the sheet's block, for a boundary made from points. */
function paperPolyline(document: CadDocument, paper: BlockRecord, points: readonly (readonly [number, number])[]): LwPolyline {
  const polyline = new LwPolyline();
  polyline.handle = document.header.handleSeed;
  document.header.handleSeed = polyline.handle + 1;
  polyline.vertices = points.map(([x, y]) => new LwPolylineVertex(new XY(x, y)));
  polyline.flags = polyline.flags | LwPolylineFlags.Closed;
  polyline.layer = document.layers.get('0');
  polyline.owner = paper;
  return polyline;
}

/** A closed shape that can bound a view: a closed polyline or a circle (with at least three corners, for a polyline). */
export const canBoundView = (shape: Entity): boolean => (shape instanceof LwPolyline && (shape.flags & LwPolylineFlags.Closed) !== 0 && shape.vertices.length >= 3) || shape instanceof Circle;

/** Changes one view. A locked view refuses a change of what it shows, and of its scale and turn (as AutoCAD does); its lock and its on/off state it always takes. */
export function changeViewPlan(document: CadDocument, sheet: string, handle: string, change: ViewChange, unitGiven?: number): Command | PlanRefusal {
  const unit = unitGiven ?? paperUnitOfDocument(document);
  const found = viewOf(document, sheet, handle);
  if ('refused' in found) return found;
  const { layout, view } = found;
  const locked = (view.status & ViewportStatusFlags.ViewportZoomLocking) !== 0;
  if (locked && (change.kind === 'scale' || change.kind === 'turn' || change.kind === 'show')) return { refused: 'locked' };
  const paper = paperOf(layout)!;
  return editDocument('ChangeView', document, () => {
    switch (change.kind) {
      case 'scale':
        return setViewportScale(view, change.scale, unit, mmPerUnitOf(layout)) ? null : { refused: 'scale' };
      case 'turn': {
        // The middle of the view stays on the same spot of the drawing: the centre is counted in the turned system.
        const middle = viewCentreOf(view);
        view.twistAngle = twistOf(change.turn);
        setViewCentre(view, middle);
        return null;
      }
      case 'lock':
        view.status = flag(view.status, ViewportStatusFlags.ViewportZoomLocking, change.locked);
        return null;
      case 'on':
        view.status = flag(view.status, ViewportStatusFlags.ViewportOff, !change.on);
        return null;
      case 'freeze': {
        for (const name of change.layers) {
          const layer = document.layers.get(name);
          if (layer === null) return { refused: 'unknownLayer' };
          const at = view.frozenLayers.indexOf(layer);
          if (change.frozen && at < 0) view.frozenLayers = [...view.frozenLayers, layer];
          if (!change.frozen && at >= 0) view.frozenLayers = view.frozenLayers.filter((l) => l !== layer);
        }
        return null;
      }
      case 'correction':
        if (change.factor !== null && !(change.factor > 0 && Number.isFinite(change.factor))) return { refused: 'correction' };
        setKeyValues(document, view, VIEW_APP, { correction: change.factor });
        return null;
      case 'show': {
        const fit = viewFit(change.shows, view.width, view.height, unit, mmPerUnitOf(layout));
        if (fit === null) return { refused: 'nothingToShow' };
        // Keeping the scale unless the way of showing gives one: a window fits, a scale sets it.
        setViewCentre(view, fit.center);
        view.viewHeight = fit.viewHeight;
        return null;
      }
      case 'boundary': {
        if (change.boundary === null) {
          setViewportClip(view, null);
          return null;
        }
        let shape: Entity | undefined;
        if ('handle' in change.boundary) {
          const picked = entityByKey(document, change.boundary.handle);
          if (picked === null || picked.block !== paper || !canBoundView(picked.entity)) return { refused: 'boundary' };
          shape = picked.entity;
        } else {
          if (change.boundary.points.length < 3) return { refused: 'boundary' };
          shape = paperPolyline(document, paper, change.boundary.points);
        }
        setViewportClip(view, shape);
        return null;
      }
    }
  });
}

/** Deletes a view (its boundary shape goes with it). */
export function deleteViewPlan(document: CadDocument, sheet: string, handle: string): Command | PlanRefusal {
  const found = viewOf(document, sheet, handle);
  if ('refused' in found) return found;
  const { layout, view } = found;
  return editDocument('DeleteView', document, () => {
    const paper = paperOf(layout)!;
    const gone = new Set<Entity>([view]);
    if (view.boundary !== null) gone.add(view.boundary);
    paper.entities = paper.entities.filter((e) => !gone.has(e));
    return null;
  });
}

/** Moves a view on the paper by a vector; what it shows stays. */
export function moveViewPlan(document: CadDocument, sheet: string, handle: string, by: readonly [number, number]): Command | PlanRefusal {
  const found = viewOf(document, sheet, handle);
  if ('refused' in found) return found;
  return editDocument('MoveView', document, () => {
    const { view } = found;
    view.center = new XYZ(view.center.x + by[0], view.center.y + by[1], view.center.z);
    // The clip shape goes with the frame (D9).
    if (view.boundary !== null) moveBoundary(view.boundary, by);
    return null;
  });
}

// ---- The frame of a view, by its corners: resizing shows more or less, never another scale ----

/**
 * Resizes a view to a new frame (its corner dragged: `box` is the new rectangle on the paper) keeping its scale and the model point under
 * the corner that stays (`anchor`, a paper point on the frame), so the drawing does not slide under it. Pure over the view's own
 * members; returns false for a frame with no size.
 */
export function resizeView(view: Viewport, box: readonly [number, number, number, number], anchor: readonly [number, number]): boolean {
  const [width, height] = [box[2] - box[0], box[3] - box[1]];
  if (!(width > 1e-6) || !(height > 1e-6) || !(view.height > 0) || !(view.viewHeight > 0)) return false;
  const scale = view.viewHeight / view.height;
  const was = paperToModel(view, anchor);
  const from: [number, number, number, number] = [view.center.x - view.width / 2, view.center.y - view.height / 2, view.center.x + view.width / 2, view.center.y + view.height / 2];
  const centre: [number, number] = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
  const [mx, my] = paperVectorToModel(view.twistAngle, scale, anchor[0] - centre[0], anchor[1] - centre[1]);
  // The new view centre puts `was` under the anchor again.
  const viewCentre: [number, number] = [was[0] - mx, was[1] - my];
  // The clip shape is scaled with the frame.
  if (view.boundary !== null) carryBoundary(view.boundary, from, [box[0], box[1], box[2], box[3]]);
  view.width = width;
  view.height = height;
  view.center = new XYZ(centre[0], centre[1], view.center.z);
  view.viewHeight = height * scale;
  setViewCentre(view, viewCentre);
  return true;
}

/** The plan of a resize, for the worker (grips apply `resizeView` to the entity in the drag; this stores it). */
export function resizeViewPlan(document: CadDocument, sheet: string, handle: string, box: readonly [number, number, number, number], anchor: readonly [number, number]): Command | PlanRefusal {
  const found = viewOf(document, sheet, handle);
  if ('refused' in found) return found;
  return editDocument('ResizeView', document, () => (resizeView(found.view, box, anchor) ? null : { refused: 'small' }));
}

// ---- Working inside a view: model space through it ----

/** Pans what a view shows by a vector on the paper (the way the cursor moves); false for a locked view. */
export function panThroughView(view: Viewport, dx: number, dy: number): boolean {
  if ((view.status & ViewportStatusFlags.ViewportZoomLocking) !== 0 || !(view.height > 0)) return false;
  // Dragging the drawing one way moves the part shown the other way.
  const [mx, my] = paperVectorToModel(view.twistAngle, view.viewHeight / view.height, dx, dy);
  const [cx, cy] = viewCentreOf(view);
  setViewCentre(view, [cx - mx, cy - my]);
  return true;
}

/** Zooms what a view shows by a factor (above 1 shows less) about a point of the paper that stays where it is; false for a locked view. */
export function zoomThroughView(view: Viewport, factor: number, about: readonly [number, number]): boolean {
  if ((view.status & ViewportStatusFlags.ViewportZoomLocking) !== 0 || !(factor > 0) || !Number.isFinite(factor) || !(view.height > 0)) return false;
  // The model point under `about` stays: the centre moves by what the change of scale shifts it.
  const [mx, my] = paperVectorToModel(view.twistAngle, view.viewHeight / view.height, about[0] - view.center.x, about[1] - view.center.y);
  const [cx, cy] = viewCentreOf(view);
  setViewCentre(view, [cx + mx * (1 - 1 / factor), cy + my * (1 - 1 / factor)]);
  view.viewHeight /= factor;
  return true;
}

/** Stores a pan or zoom done through a view as one command (the app does them while the user works, and stores them at the end). */
export function viewThroughPlan(document: CadDocument, sheet: string, handle: string, op: { readonly kind: 'pan'; readonly dx: number; readonly dy: number } | { readonly kind: 'zoom'; readonly factor: number; readonly about: readonly [number, number] }): Command | PlanRefusal {
  const found = viewOf(document, sheet, handle);
  if ('refused' in found) return found;
  return editDocument('ViewThrough', document, () => {
    const done = op.kind === 'pan' ? panThroughView(found.view, op.dx, op.dy) : zoomThroughView(found.view, op.factor, op.about);
    return done ? null : { refused: 'locked' };
  });
}

/**
 * The scale n of 1:n of a sheet's first view (annotation PRD D11): what the title block's scale field says. Null for a sheet with no view.
 * Rounded to thousandths, so a view made at 1:250 says 250 whatever the float arithmetic left.
 */
export function sheetScaleOf(document: CadDocument, layout: Layout): number | null {
  const view = viewsOf(layout)[0];
  const n = view === undefined ? null : viewportScaleOf(view, paperUnitOfDocument(document), mmPerUnitOf(layout));
  return n === null ? null : Math.round(n * 1000) / 1000;
}
