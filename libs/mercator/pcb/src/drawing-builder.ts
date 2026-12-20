import {
  blockModelSpaceName,
  BlockRecord,
  CadDocument,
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

// What a drawing is made with that Mercator writes by itself: a board (board-document.ts) and a cable (cable-drawing.ts).

export const xyz = (x: number, y: number, bulge = 0): XYZ => new XYZ(x, y, bulge);

/** A drawing in mm of its own, in model space: its layers, and entities with handles. */
export class DrawingBuilder {
  readonly document = new CadDocument();
  private seed: number;
  private readonly model = new BlockRecord(blockModelSpaceName);
  private readonly layers = new Map<string, Layer>();

  /** `wanted`: the names of the layers that get entities; all of them without it. */
  constructor(private readonly wanted?: ReadonlySet<string>) {
    const { header, layers, blockRecords } = this.document;
    header.insUnits = UnitsType.Millimeters;
    this.seed = header.handleSeed;
    const zero = new Layer('0');
    zero.handle = this.seed++;
    layers.add(zero);
    this.model.handle = this.seed++;
    blockRecords.add(this.model);
  }

  layer(name: string, color: readonly [number, number, number], role = PcbLayerRole.User, copper = -1): void {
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

  done(): CadDocument {
    this.document.header.handleSeed = this.seed;
    return this.document;
  }
}

export function polyline(points: readonly number[], closed: boolean, width = 0): LwPolyline {
  const made = new LwPolyline();
  for (let i = 0; i + 1 < points.length; i += 2) made.vertices.push(new LwPolylineVertex(new XY(points[i], points[i + 1])));
  made.isClosed = closed;
  made.constantWidth = width;
  return made;
}

/** A solid hatch of one boundary: `vertices` are x, y, bulge triples. */
export function solid(vertices: readonly XYZ[]): Hatch {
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

export const polygonHatch = (points: readonly number[]): Hatch => {
  const vertices: XYZ[] = [];
  for (let i = 0; i + 1 < points.length; i += 2) vertices.push(xyz(points[i], points[i + 1]));
  return solid(vertices);
};

/** A circle as two half-circle arcs (bulge 1 each). */
export const discHatch = (x: number, y: number, diameter: number): Hatch => {
  const r = diameter / 2;
  return solid([xyz(x - r, y, 1), xyz(x + r, y, 1)]);
};
