import { Circle, LwPolyline, LwPolylineFlags, PlotFlags, PlotType, VIEW_APP, ViewportStatusFlags, implementationOf, readKeyValues, type BlockRecord, type Entity, type Layout, type PcbDesign, type Viewport } from '@mintplayer/mercator-cad';
import { paperSizeOf } from './paper-size';
import type { TiledPass, View } from './renderer';
import type { ViewRect } from './view-tiles';

/** A board of a PCB design, as its tab shows it (docs/mercator_multi_board_PRD.md D2, D42). */
export interface BoardTab {
  /** PcbBoard.id, and the id of the implementation it is of. */
  id: number;
  implementation: number;
  /** The board's own name; empty: the page numbers it. */
  name: string;
}

/** A layout's tab (PRD §5.23): its name, and its block record's handle, as the server names its cells and rasters. */
export interface LayoutTab {
  name: string;
  owner: string;
  /** Drawn as model space is, dark and without paper: model space, and a layout a board stands in. */
  model: boolean;
  /** The board whose space it is; null for none. */
  board: BoardTab | null;
}

/**
 * The layouts as AutoCAD's tabs: model space first, then a PCB design's boards in layouts of their own, then the paper layouts by their
 * tab order. A layout's block is its `associatedBlock`, or else the block record whose `layoutHandle` names it: a DXF's layouts keep
 * none (§5.23, measured on the kept DXF). A layout with neither has no tab.
 */
export function layoutTabsOf(layouts: readonly Layout[], blocks: readonly BlockRecord[], design: PcbDesign | null = null): LayoutTab[] {
  const byLayout = new Map(blocks.filter((block) => block.layoutHandle !== 0).map((block) => [block.layoutHandle, block]));
  const boards = design?.kind === 'Design' ? design.boards : [];
  return layouts
    .map((layout) => {
      const paper = layout.isPaperSpace();
      const name = paper ? layout.name.toUpperCase() : '';
      const board = boards.find((candidate) => candidate.layout.toUpperCase() === name) ?? null;
      return { layout, block: layout.associatedBlock ?? byLayout.get(layout.handle) ?? null, paper, board };
    })
    .filter((tab): tab is typeof tab & { block: BlockRecord } => tab.block !== null)
    .sort((a, b) => Number(a.paper) - Number(b.paper) || Number(a.board === null) - Number(b.board === null) || (a.board !== null && b.board !== null ? a.board.id - b.board.id : a.layout.tabOrder - b.layout.tabOrder))
    .map(({ layout, block, paper, board }) => ({
      name: layout.name,
      owner: block.handle.toString(16).toUpperCase(),
      model: !paper || board !== null,
      board: board === null ? null : { id: board.id, implementation: implementationOf(design!, board)?.id ?? 0, name: board.name },
    }));
}

/** What a viewport shows (§5.23): its rectangle on paper, and the model view in it. */
export interface ViewportView {
  /** The rectangle in paper units: [minX, minY, maxX, maxY]. */
  box: [number, number, number, number];
  /**
   * The model point at the rectangle's centre, in world coordinates: the view target plus the view center turned back by the
   * twist (the center, DXF 12/22, is in the turned system, as ezdxf reads it; proved on the corpus, annotation PRD D9).
   */
  centre: [number, number];
  /** Model units per paper unit. */
  scale: number;
  /** The layers it freezes (VPFREEZE), by name. */
  frozenLayers: string[];
  /** It has a twist: the view is turned by `twist` (annotation PRD D9). */
  twisted: boolean;
  /**
   * The twist as the file has it (DXF 51, in radians): the content turns COUNTER-clockwise by it on the sheet, so the view's own
   * rotation (view-math: the world direction at that angle points right) is minus the twist.
   */
  twist: number;
  /** Its clip boundary when it is not the rectangle, as flat x, y pairs in paper units; null for the rectangle (D9). */
  clip: number[] | null;
  /** The factor by which its texts and line weights are corrected (D22), 1 for none: {@link viewportCorrection}. */
  correction: number;
}

/**
 * The application id of Mercator's own data on a viewport (annotation PRD D22): key/value pairs, today `correction`, a real
 * above 0. It is the CAD library's (mercator-xdata.ts), where the export registers it.
 */
export { VIEW_APP };

/**
 * A viewport's correction factor for texts and line weights (D22), kept as the real `correction` under {@link VIEW_APP} in
 * its extended data, where a DWG has no place for it. 1 leaves them as the file says; 2 draws them at half the size, as
 * Pythagoras' scale factor does for a 1:500 drawing in a 1:250 view. Anything that is not a positive number is 1.
 */
export function viewportCorrection(viewport: Viewport): number {
  const value = readKeyValues(viewport, VIEW_APP).get('correction');
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 1;
}

/** The paper space's own viewport (ID 1), which shows the sheet, not model space. */
const PAPER_VIEWPORT_ID = 1;

/**
 * A viewport's view of model space, or null for one the viewer does not show (§5.23): the paper space's own, one that
 * is off, one without size, and one that looks other than straight down. Its centre is in its display coordinates,
 * whose origin is its target.
 */
export function viewportViewOf(viewport: Viewport): ViewportView | null {
  if (viewport.id() === PAPER_VIEWPORT_ID) return null;
  if (viewport.activeStatus <= 0 || (viewport.status & ViewportStatusFlags.ViewportOff) !== 0) return null;
  if (!(viewport.width > 0 && viewport.height > 0 && viewport.viewHeight > 0)) return null;
  const { x, y, z } = viewport.viewDirection;
  if (x !== 0 || y !== 0 || z < 0) return null;
  const halfW = viewport.width / 2;
  const halfH = viewport.height / 2;
  // DXF's display coordinates: d = R(twist) (p - target), so the point at the view center is p = target + R(-twist) center.
  const twist = viewport.twistAngle;
  const [c, s] = twist === 0 ? [1, 0] : [Math.cos(twist), Math.sin(twist)];
  const { x: vx, y: vy } = viewport.viewCenter;
  return {
    box: [viewport.center.x - halfW, viewport.center.y - halfH, viewport.center.x + halfW, viewport.center.y + halfH],
    centre: [viewport.viewTarget.x + c * vx + s * vy, viewport.viewTarget.y - s * vx + c * vy],
    scale: viewport.viewHeight / viewport.height,
    frozenLayers: viewport.frozenLayers.map((layer) => layer.name),
    twisted: viewport.twistAngle !== 0,
    twist: viewport.twistAngle,
    clip: viewportClipOf(viewport),
    correction: viewportCorrection(viewport),
  };
}

/** How many chords a bulge's arc, and a circle, is cut into when it is a viewport's clip. */
const CLIP_ARC_CHORDS = 24;

/**
 * A viewport's clip boundary as flat x, y pairs, when it is not just its rectangle: a closed polyline (its bulges as
 * chords) or a circle, which AutoCAD's non-rectangular viewports are made from. Null for the rectangle, and for a
 * boundary of another kind, which the viewport's rectangle then stands in for.
 */
export function viewportClipOf(viewport: Viewport): number[] | null {
  const polygon = boundaryPolygon(viewport.boundary);
  if (polygon === null || polygon.length < 6) return null;
  return isRectangle(polygon) ? null : polygon;
}

function boundaryPolygon(boundary: Entity | null): number[] | null {
  if (boundary instanceof LwPolyline) {
    const v = boundary.vertices;
    const closed = (boundary.flags & LwPolylineFlags.Closed) !== 0;
    const out: number[] = [];
    for (let i = 0; i < v.length; i++) {
      const a = v[i];
      const b = v[(i + 1) % v.length];
      out.push(a.location.x, a.location.y);
      if (a.bulge !== 0 && (closed || i < v.length - 1)) {
        const sweep = 4 * Math.atan(a.bulge);
        const chord = Math.hypot(b.location.x - a.location.x, b.location.y - a.location.y);
        if (chord === 0) continue;
        const radius = chord / (2 * Math.abs(Math.sin(sweep / 2)));
        const toCenter = radius * Math.cos(sweep / 2) * Math.sign(a.bulge);
        const cx = (a.location.x + b.location.x) / 2 - ((b.location.y - a.location.y) / chord) * toCenter;
        const cy = (a.location.y + b.location.y) / 2 + ((b.location.x - a.location.x) / chord) * toCenter;
        const start = Math.atan2(a.location.y - cy, a.location.x - cx);
        for (let k = 1; k < CLIP_ARC_CHORDS; k++) out.push(cx + radius * Math.cos(start + (sweep * k) / CLIP_ARC_CHORDS), cy + radius * Math.sin(start + (sweep * k) / CLIP_ARC_CHORDS));
      }
    }
    return out;
  }
  if (boundary instanceof Circle) {
    const out: number[] = [];
    const n = CLIP_ARC_CHORDS * 4;
    for (let k = 0; k < n; k++) out.push(boundary.center.x + boundary.radius * Math.cos((2 * Math.PI * k) / n), boundary.center.y + boundary.radius * Math.sin((2 * Math.PI * k) / n));
    return out;
  }
  return null;
}

/** Four corners, or five with the first repeated, on an axis-aligned box. */
function isRectangle(p: readonly number[]): boolean {
  const n = p.length / 2;
  const count = n === 5 && p[0] === p[8] && p[1] === p[9] ? 4 : n;
  if (count !== 4) return false;
  const xs = new Set([p[0], p[2], p[4], p[6]]);
  const ys = new Set([p[1], p[3], p[5], p[7]]);
  return xs.size === 2 && ys.size === 2;
}

/**
 * How model space is drawn through a viewport, at a paper view on a canvas of `width` × `height` device pixels (§5.23):
 * the part of the viewport on screen to plan, and the pass, whose view is for the whole canvas and whose scissor is that
 * part. Null when the viewport is off screen. The canvas's own viewport is never resized, so a viewport larger than the
 * GPU's largest viewport still draws.
 *
 * A twisted viewport turns the pass's view by its twist (D9), and the plan is the box of the turned part. A clip that is not
 * the rectangle comes as `pass.clip`, in device pixels from the bottom left, and the scissor is the clip's own box.
 *
 * `whole` (annotation PRD D47, AROUND): the viewport draws the model on the whole canvas, around its rectangle too, as
 * Pythagoras shows a page over its drawing; the plan is the whole canvas, there is no clip, and one off screen still draws.
 */
export function viewportPass(viewport: ViewportView, paper: View, width: number, height: number, whole = false): { plan: ViewRect; pass: TiledPass } | null {
  const toDevice = (x: number, y: number): [number, number] => [(x - paper.x) / paper.pixel + width / 2, (y - paper.y) / paper.pixel + height / 2];
  // The rectangle in device pixels from the bottom left, as the scissor counts: the clip's box when it has one.
  let [left, bottom] = toDevice(viewport.box[0], viewport.box[1]);
  let [right, top] = toDevice(viewport.box[2], viewport.box[3]);
  let clip: number[] | undefined;
  if (viewport.clip !== null) {
    clip = [];
    for (let i = 0; i < viewport.clip.length; i += 2) clip.push(...toDevice(viewport.clip[i], viewport.clip[i + 1]));
    const xs = clip.filter((_, i) => i % 2 === 0);
    const ys = clip.filter((_, i) => i % 2 === 1);
    left = Math.min(...xs);
    right = Math.max(...xs);
    bottom = Math.min(...ys);
    top = Math.max(...ys);
  }
  const x0 = whole ? 0 : Math.max(0, Math.floor(left));
  const y0 = whole ? 0 : Math.max(0, Math.floor(bottom));
  const x1 = whole ? width : Math.min(width, Math.ceil(right));
  const y1 = whole ? height : Math.min(height, Math.ceil(top));
  if (x1 <= x0 || y1 <= y0) return null;
  const pixel = paper.pixel * viewport.scale;
  // The content turns counter-clockwise by the twist, so the view turns by minus the twist.
  const rotation = viewport.twist === 0 ? 0 : -viewport.twist;
  // The model view of the whole canvas that puts the viewport's centre at its rectangle's centre. The rectangle's centre
  // is a screen offset from the canvas's; a turned view takes it to the world by its own axes (view-math.ts).
  const [c, s] = rotation === 0 ? [1, 0] : [Math.cos(rotation), Math.sin(rotation)];
  const centre = toDevice((viewport.box[0] + viewport.box[2]) / 2, (viewport.box[1] + viewport.box[3]) / 2);
  const toWorld = (du: number, dv: number): [number, number] => [(c * du - s * dv) * pixel, (s * du + c * dv) * pixel];
  const [ox, oy] = toWorld(centre[0] - width / 2, centre[1] - height / 2);
  const view: View = { x: viewport.centre[0] - ox, y: viewport.centre[1] - oy, pixel };
  if (rotation !== 0) view.rotation = rotation;
  // The part drawn: its centre in the model, and the box that holds it when it is turned.
  const [px, py] = toWorld((x0 + x1) / 2 - width / 2, (y0 + y1) / 2 - height / 2);
  const w = x1 - x0;
  const h = y1 - y0;
  const plan: ViewRect = {
    x: view.x + px,
    y: view.y + py,
    pixel,
    width: rotation === 0 ? w : Math.ceil(w * Math.abs(c) + h * Math.abs(s)),
    height: rotation === 0 ? h : Math.ceil(w * Math.abs(s) + h * Math.abs(c)),
  };
  const pass: TiledPass = { view, scissor: [x0, y0, w, h] };
  if (clip !== undefined && !whole) pass.clip = clip;
  return { plan, pass };
}

/**
 * The view that AROUND draws whole (annotation PRD D47): the largest by its area on the paper, the first of equals. The others
 * stay in their rectangles, on white, so a detail at another scale does not spread over the sheet. Null when there is none.
 */
export function mainViewport<T extends Pick<ViewportView, 'box'>>(viewports: readonly T[]): T | null {
  let main: T | null = null;
  let largest = -1;
  for (const viewport of viewports) {
    const [x0, y0, x1, y1] = viewport.box;
    const area = (x1 - x0) * (y1 - y0);
    if (area > largest) {
      main = viewport;
      largest = area;
    }
  }
  return main;
}

/**
 * A layout's paper sheet as data for the renderer (annotation PRD D9, D10): the sheet and its printable area in paper
 * units, and the shadow's offset. The sheet is white on the dark surround, as AutoCAD's layouts are, whatever the theme.
 */
export interface Sheet {
  /** The sheet itself: [minX, minY, maxX, maxY] in paper units. */
  paper: [number, number, number, number];
  /** The printable area inside the margins; its lower left is the paper space's origin. */
  printable: [number, number, number, number];
  /** How far the shadow falls to the lower right, in paper units. */
  shadow: number;
  /** The plot rotation the sheet was made with, in quarter turns of the paper (0 to 3). */
  rotation: number;
  /** Millimetres on the paper in one drawing unit: the plot scale (1 for a layout drawn in millimetres). */
  mmPerUnit: number;
}

/** The margins of a sheet, in millimetres, from the lower left, as `Layout.unprintableMargin` has them. */
interface Margins {
  left: number;
  bottom: number;
  right: number;
  top: number;
}

/** The paper space units in a millimetre, from the layout's paper units (0 inches, 1 millimetres; pixels count as millimetres). */
function unitsPerMillimetre(paperUnits: number): number {
  return paperUnits === 0 ? 1 / 25.4 : 1;
}

/**
 * The paper sheet of a layout (annotation PRD D9, D10, D15), from its paper size, its unprintable margins, its plot rotation,
 * its scale and its plot origin, as AutoCAD plots a page setup; null for model space. A layout that holds no paper size (a
 * drawing that never had a page setup) gets the one {@link paperSizeOf} finds in its names, or A3, so the screen, the sheet
 * commands and the plot all see the same paper. With the plot origin at 0, the paper space's origin is the printable area's
 * lower left corner, so the sheet starts at minus the left and bottom margins.
 *
 * The plot rotation turns the drawing on the paper (90 degrees counter-clockwise for 1), so on the layout the paper turns
 * the other way: its width and height change places for 90 and 270 degrees, and its margins go round with it. (The side
 * a margin ends up on was reasoned out, not compared with a layout AutoCAD made.)
 */
export function sheetOf(layout: Layout): Sheet | null {
  if (!layout.isPaperSpace()) return null;
  const k = layout.unprintableMargin;
  const size = paperSizeOf(layout, null);
  let [width, height] = [size.widthMm, size.heightMm];
  let m: Margins = { left: k.left, bottom: k.bottom, right: k.right, top: k.top };
  const rotation = layout.paperRotation;
  if (rotation === 1) {
    [width, height] = [height, width];
    m = { left: m.bottom, bottom: m.right, right: m.top, top: m.left };
  } else if (rotation === 2) {
    m = { left: m.right, bottom: m.top, right: m.left, top: m.bottom };
  } else if (rotation === 3) {
    [width, height] = [height, width];
    m = { left: m.top, bottom: m.left, right: m.bottom, top: m.right };
  }
  const printW = width - m.left - m.right;
  const printH = height - m.bottom - m.top;
  const pu = 1 / unitsPerMillimetre(layout.paperUnits);
  // The plotted area, in drawing units, by the plot type (PLOTSETTINGS 74).
  const area = plottedArea(layout);
  // The scale (D15, page setup as AutoCAD plots it): paper units per drawing unit, from the standard scale, the custom one, or fit.
  let mmPerUnit: number;
  if (area !== null && layout.scaledFit === 0) {
    mmPerUnit = Math.min(printW / (area[2] - area[0]), printH / (area[3] - area[1]));
  } else {
    const ratio = (layout.flags & PlotFlags.UseStandardScale) !== 0 && layout.standardScale > 0 ? layout.standardScale : layout.numeratorScale / layout.denominatorScale;
    mmPerUnit = (ratio > 0 && Number.isFinite(ratio) ? ratio : 1) * pu;
  }
  if (!(mmPerUnit > 0 && Number.isFinite(mmPerUnit))) mmPerUnit = pu;
  const perMm = 1 / mmPerUnit;
  const [ax, ay] = area === null ? [0, 0] : [area[0], area[1]];
  // Where the printable area's lower left falls in drawing units: the area's own corner, moved by the plot origin, or centred.
  let ox = layout.plotOriginX;
  let oy = layout.plotOriginY;
  if (area !== null && (layout.flags & PlotFlags.PlotCentered) !== 0) {
    ox = (printW - (area[2] - area[0]) * mmPerUnit) / 2;
    oy = (printH - (area[3] - area[1]) * mmPerUnit) / 2;
  }
  const px = ax - ox * perMm;
  const py = ay - oy * perMm;
  const x0 = px - m.left * perMm;
  const y0 = py - m.bottom * perMm;
  const paper: [number, number, number, number] = [x0, y0, x0 + width * perMm, y0 + height * perMm];
  const printable: [number, number, number, number] = [px, py, px + printW * perMm, py + printH * perMm];
  // The shadow is about 1.2 % of the sheet's short side, so it reads the same on an A4 and an A0.
  return { paper, printable, shadow: Math.min(width, height) * perMm * 0.012, rotation, mmPerUnit };
}

/** The area a layout plots, in drawing units [minX, minY, maxX, maxY]; null for "layout" (paper origin at the printable corner). */
export function plottedArea(layout: Layout): [number, number, number, number] | null {
  const ok = (a: [number, number, number, number]): [number, number, number, number] | null => (a[2] > a[0] && a[3] > a[1] && a.every(Number.isFinite) ? a : null);
  switch (layout.plotType) {
    case PlotType.DrawingExtents:
    case PlotType.LastScreenDisplay:
      return ok([layout.minExtents.x, layout.minExtents.y, layout.maxExtents.x, layout.maxExtents.y]);
    case PlotType.DrawingLimits:
      return ok([layout.minLimits.x, layout.minLimits.y, layout.maxLimits.x, layout.maxLimits.y]);
    case PlotType.Window:
      return ok([
        Math.min(layout.windowLowerLeftX, layout.windowUpperLeftX),
        Math.min(layout.windowLowerLeftY, layout.windowUpperLeftY),
        Math.max(layout.windowLowerLeftX, layout.windowUpperLeftX),
        Math.max(layout.windowLowerLeftY, layout.windowUpperLeftY),
      ]);
    default:
      return null;
  }
}

/**
 * The quads of a sheet, as [minX, minY, maxX, maxY, r, g, b, a] in paper units and premultiplied colours, in the order
 * they are drawn: the shadow, the white sheet, and the four edges of the printable area as thin grey bars `edge` wide (the
 * paper units of one device pixel). A renderer draws them as flat rectangles (`Renderer.drawSheet`).
 *
 * `framed` (annotation PRD D47, AROUND): on a white screen the sheet is its edge instead, a dark frame twice `edge` wide inside
 * the paper, with the printable area's edges; no shadow and no white sheet, so what lies around the page shows.
 */
export function sheetQuads(sheet: Sheet, edge: number, framed = false): [number, number, number, number, number, number, number, number][] {
  const [x0, y0, x1, y1] = sheet.paper;
  const [p0, q0, p1, q1] = sheet.printable;
  const d = sheet.shadow;
  const grey = 0.55;
  const bar = (a: number, b: number, c: number, e: number, g = grey): [number, number, number, number, number, number, number, number] => [a, b, c, e, g, g, g, 1];
  const printable = [bar(p0, q0, p1, q0 + edge), bar(p0, q1 - edge, p1, q1), bar(p0, q0, p0 + edge, q1), bar(p1 - edge, q0, p1, q1)];
  if (framed) {
    const f = edge * 2;
    const dark = 0.25;
    return [...printable, bar(x0, y0, x1, y0 + f, dark), bar(x0, y1 - f, x1, y1, dark), bar(x0, y0, x0 + f, y1, dark), bar(x1 - f, y0, x1, y1, dark)];
  }
  return [[x0 + d, y0 - d, x1 + d, y1 - d, 0, 0, 0, 0.35], [x0, y0, x1, y1, 1, 1, 1, 1], ...printable];
}
