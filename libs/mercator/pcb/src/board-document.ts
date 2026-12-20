import {
  blockModelSpaceName,
  BlockRecord,
  CadDocument,
  Circle,
  Color,
  Hatch,
  HatchBoundaryPath,
  HatchPattern,
  HatchPatternType,
  HatchPolylineEdge,
  Layer,
  LwPolyline,
  LwPolylineVertex,
  PcbLayer,
  PcbLayerRole,
  UnitsType,
  XY,
  XYZ,
  type Entity,
} from '@mintplayer/mercator-cad';
import { copperOnSide, sideOfCopper, type FabBoard, type FabGraphicsLayer, type FabPad } from './fab-board';

// The board as a CAD drawing (docs/mercator_pcb_PRD.md §5.7 F6): one layer per board layer, named as KiCad names them, in mm, model
// space only. BOARDEXPORT writes it as DXF or DWG, or plots chosen layers to PDF.

/** The names of the board layers that are not copper. */
export const BOARD_LAYER_NAMES = [
  'Edge.Cuts',
  'F.Mask',
  'B.Mask',
  'F.Paste',
  'B.Paste',
  'F.SilkS',
  'B.SilkS',
  'F.Fab',
  'B.Fab',
  'F.CrtYd',
  'B.CrtYd',
  'Drill.PTH',
  'Drill.NPTH',
] as const;

/** A board layer's name for a copper layer: F.Cu, In1.Cu, ..., B.Cu. The one layer of a board can be on its bottom. */
export function copperLayerName(copper: number, copperCount: number, copperBottom = false): string {
  if (copper === 0) return copperBottom && copperCount <= 1 ? 'B.Cu' : 'F.Cu';
  return copper >= copperCount - 1 ? 'B.Cu' : `In${copper}.Cu`;
}

export interface BoardDocumentOptions {
  /** The names of the layers that get entities (all layers exist either way); omitted: every layer. */
  readonly layers?: ReadonlySet<string>;
}

// KiCad's default colour scheme (its dark theme), which is what a PCB designer expects to see.
const INNER_COPPER: readonly [number, number, number][] = [
  [127, 200, 127],
  [206, 125, 44],
  [79, 203, 203],
  [219, 98, 139],
  [167, 165, 198],
  [40, 204, 217],
];

const FIXED: Record<string, { role: PcbLayerRole; color: [number, number, number] }> = {
  'Edge.Cuts': { role: PcbLayerRole.Outline, color: [208, 210, 205] },
  'F.Mask': { role: PcbLayerRole.MaskTop, color: [216, 100, 255] },
  'B.Mask': { role: PcbLayerRole.MaskBottom, color: [2, 255, 238] },
  'F.Paste': { role: PcbLayerRole.PasteTop, color: [180, 160, 154] },
  'B.Paste': { role: PcbLayerRole.PasteBottom, color: [0, 194, 194] },
  'F.SilkS': { role: PcbLayerRole.SilkTop, color: [242, 237, 161] },
  'B.SilkS': { role: PcbLayerRole.SilkBottom, color: [232, 178, 167] },
  'F.Fab': { role: PcbLayerRole.FabTop, color: [175, 175, 175] },
  'B.Fab': { role: PcbLayerRole.FabBottom, color: [88, 93, 132] },
  'F.CrtYd': { role: PcbLayerRole.CourtyardTop, color: [255, 38, 226] },
  'B.CrtYd': { role: PcbLayerRole.CourtyardBottom, color: [38, 233, 255] },
  'Drill.PTH': { role: PcbLayerRole.User, color: [226, 204, 74] },
  'Drill.NPTH': { role: PcbLayerRole.User, color: [27, 196, 205] },
};

const GRAPHICS_LAYER: Record<FabGraphicsLayer, readonly [string, string]> = {
  silk: ['F.SilkS', 'B.SilkS'],
  fab: ['F.Fab', 'B.Fab'],
  courtyard: ['F.CrtYd', 'B.CrtYd'],
};

function copperColor(copper: number, copperCount: number): [number, number, number] {
  if (copper === 0) return [200, 52, 52];
  if (copper >= copperCount - 1) return [77, 127, 196];
  return INNER_COPPER[(copper - 1) % INNER_COPPER.length];
}

/** The colour the board gives the layer `name` (a two-layer board's copper, or a fixed layer), or null for a layer it does not know. */
export function boardLayerColor(name: string): readonly [number, number, number] | null {
  if (name === 'F.Cu') return copperColor(0, 2);
  if (name === 'B.Cu') return copperColor(1, 2);
  return FIXED[name]?.color ?? null;
}

const xyz = (x: number, y: number, bulge = 0): XYZ => new XYZ(x, y, bulge);

/** Adds layers and entities to the document's model space, with handles. */
class Builder {
  private seed: number;
  private readonly layers = new Map<string, Layer>();

  constructor(private readonly document: CadDocument, private readonly model: BlockRecord, private readonly wanted: ReadonlySet<string> | undefined) {
    this.seed = document.header.handleSeed;
  }

  layer(name: string, role: PcbLayerRole, copper: number, color: readonly [number, number, number]): void {
    const layer = new Layer(name);
    layer.handle = this.seed++;
    layer.color = Color.fromRgb(color[0], color[1], color[2]);
    layer.pcb = Object.assign(new PcbLayer(), { role, copper });
    this.document.layers.add(layer);
    this.layers.set(name, layer);
  }

  has(name: string): boolean {
    return this.wanted === undefined || this.wanted.has(name);
  }

  add(name: string, entity: Entity): void {
    if (!this.has(name)) return;
    entity.handle = this.seed++;
    entity.owner = this.model;
    entity.layer = this.layers.get(name)!;
    this.model.entities.push(entity);
  }

  done(): void {
    this.document.header.handleSeed = this.seed;
  }
}

function polyline(points: readonly number[], closed: boolean, width = 0): LwPolyline {
  const made = new LwPolyline();
  for (let i = 0; i + 1 < points.length; i += 2) made.vertices.push(new LwPolylineVertex(new XY(points[i], points[i + 1])));
  made.isClosed = closed;
  made.constantWidth = width;
  return made;
}

/** A solid hatch of one boundary: `vertices` are x, y, bulge triples. */
function solid(vertices: readonly XYZ[]): Hatch {
  const edge = new HatchPolylineEdge();
  edge.isClosed = true;
  edge.vertices = [...vertices];
  const path = new HatchBoundaryPath();
  path.edges.push(edge);
  const hatch = new Hatch();
  hatch.paths.push(path);
  hatch.isSolid = true;
  hatch.patternType = HatchPatternType.SolidFill;
  hatch.pattern = new HatchPattern('SOLID');
  return hatch;
}

const polygonHatch = (points: readonly number[]): Hatch => {
  const vertices: XYZ[] = [];
  for (let i = 0; i + 1 < points.length; i += 2) vertices.push(xyz(points[i], points[i + 1]));
  return solid(vertices);
};

/** A circle as two half-circle arcs (bulge 1 each). */
const discHatch = (x: number, y: number, diameter: number): Hatch => {
  const r = diameter / 2;
  return solid([xyz(x - r, y, 1), xyz(x + r, y, 1)]);
};

/** The polygon moved out by `grow` along each corner's bisector (a miter, capped); the corners of a pad are convex. */
function grown(points: readonly number[], grow: number): number[] {
  const n = points.length / 2;
  if (grow === 0 || n < 3) return [...points];
  let area = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    area += points[2 * i] * points[2 * j + 1] - points[2 * j] * points[2 * i + 1];
  }
  const side = area >= 0 ? 1 : -1;
  const normal = (i: number): [number, number] => {
    const j = (i + 1) % n;
    const dx = points[2 * j] - points[2 * i];
    const dy = points[2 * j + 1] - points[2 * i + 1];
    const length = Math.hypot(dx, dy) || 1;
    return [(side * dy) / length, (-side * dx) / length];
  };
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const [ax, ay] = normal((i + n - 1) % n);
    const [bx, by] = normal(i);
    const dot = 1 + ax * bx + ay * by;
    const scale = dot < 1e-3 ? grow : grow / dot;
    out.push(points[2 * i] + (ax + bx) * scale, points[2 * i + 1] + (ay + by) * scale);
  }
  return out;
}

/** A rectangle w by h about (x, y), turned counter-clockwise, as x, y pairs. */
function rectangle(x: number, y: number, w: number, h: number, rotation: number): number[] {
  const cos = Math.cos((rotation * Math.PI) / 180);
  const sin = Math.sin((rotation * Math.PI) / 180);
  const out: number[] = [];
  for (const [px, py] of [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]]) out.push(x + px * cos - py * sin, y + px * sin + py * cos);
  return out;
}

/** A pad's copper, its opening `grow` larger on every side, as a hatch. */
function padHatch(pad: FabPad, grow: number): Hatch {
  const { x, y, w, h, rotation } = pad;
  if (pad.shape === 'circle') return discHatch(x, y, w + 2 * grow);
  if (pad.shape === 'oval') {
    const width = w + 2 * grow;
    const height = h + 2 * grow;
    // The stadium's long side is along its local x when w >= h, else along y: a quarter turn makes it x again.
    const along = width >= height;
    const long = along ? width : height;
    const short = along ? height : width;
    const turn = ((rotation + (along ? 0 : 90)) * Math.PI) / 180;
    const cos = Math.cos(turn);
    const sin = Math.sin(turn);
    const half = (long - short) / 2;
    const r = short / 2;
    const corner = (px: number, py: number, bulge: number): XYZ => xyz(x + px * cos - py * sin, y + px * sin + py * cos, bulge);
    return solid([corner(-half, -r, 0), corner(half, -r, 1), corner(half, r, 0), corner(-half, r, 1)]);
  }
  if (pad.shape === 'rect') return polygonHatch(rectangle(x, y, w + 2 * grow, h + 2 * grow, rotation));
  return polygonHatch(grown(pad.polygon, grow));
}

/**
 * The board as a CAD drawing (§5.7 F6): the outline, each copper layer, mask, paste, silk, fab, courtyard and the plated and non-plated
 * drills, one layer each, in mm. `options.layers` names the layers that get entities, for a PDF of chosen ones.
 */
export function boardDocument(board: FabBoard, options: BoardDocumentOptions = {}): CadDocument {
  const document = new CadDocument();
  document.header.insUnits = UnitsType.Millimeters;
  const zero = new Layer('0');
  zero.handle = document.header.handleSeed++;
  document.layers.add(zero);
  const model = new BlockRecord(blockModelSpaceName);
  model.handle = document.header.handleSeed++;
  document.blockRecords.add(model);

  const builder = new Builder(document, model, options.layers);
  const count = Math.max(1, board.copperCount);
  const copperNames: string[] = [];
  for (let k = 0; k < count; k++) {
    const name = copperLayerName(k, count, board.copperBottom);
    copperNames.push(name);
    builder.layer(name, PcbLayerRole.Copper, k, copperColor(k, count));
  }
  for (const name of BOARD_LAYER_NAMES) builder.layer(name, FIXED[name].role, -1, FIXED[name].color);

  const copperOf = (layer: number): string => copperNames[Math.min(Math.max(layer, 0), count - 1)];
  const maskOf = (side: 0 | 1): string => (side === 0 ? 'F.Mask' : 'B.Mask');
  const pasteOf = (side: 0 | 1): string => (side === 0 ? 'F.Paste' : 'B.Paste');

  for (const outline of board.outlines) builder.add('Edge.Cuts', polyline(outline, true));
  for (const track of board.tracks) builder.add(copperOf(track.layer), polyline(track.points, false, track.width));
  for (const region of board.regions) builder.add(copperOf(region.layer), polygonHatch(region.points));

  for (const pad of board.pads) {
    for (let k = 0; k < count; k++) {
      if ((pad.layers & (1 << k)) === 0) continue;
      builder.add(copperNames[k], padHatch(pad, 0));
      // The outer layers' mask and paste follow the copper there; an inner layer has neither.
      const side = sideOfCopper(board, k);
      if (side === null) continue;
      if (pad.maskExpansion !== null) builder.add(maskOf(side), padHatch(pad, pad.maskExpansion));
      if (pad.pasteExpansion !== null && pad.drill === 0) builder.add(pasteOf(side), padHatch(pad, pad.pasteExpansion));
    }
    if (pad.drill > 0) builder.add(pad.plated ? 'Drill.PTH' : 'Drill.NPTH', Object.assign(new Circle(), { center: xyz(pad.x, pad.y), radius: pad.drill / 2 }));
  }

  for (const via of board.vias) {
    for (let k = Math.max(0, via.from); k <= Math.min(count - 1, via.to); k++) builder.add(copperNames[k], discHatch(via.x, via.y, via.diameter));
    if (!via.tented) {
      for (const side of [0, 1] as const) {
        const copper = copperOnSide(board, side);
        if (copper >= via.from && copper <= via.to) builder.add(maskOf(side), discHatch(via.x, via.y, via.diameter));
      }
    }
    builder.add('Drill.PTH', Object.assign(new Circle(), { center: xyz(via.x, via.y), radius: via.drill / 2 }));
  }

  for (const stroke of board.strokes) {
    builder.add(GRAPHICS_LAYER[stroke.layer][stroke.side === 0 ? 0 : 1], polyline([stroke.x0, stroke.y0, stroke.x1, stroke.y1], false, stroke.width));
  }
  for (const fill of board.fills) builder.add(GRAPHICS_LAYER[fill.layer][fill.side === 0 ? 0 : 1], polygonHatch(fill.points));

  builder.done();
  return document;
}
