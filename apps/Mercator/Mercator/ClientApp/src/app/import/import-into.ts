import {
  Arc,
  buildClipboardPayload,
  composeSimilarity,
  Entity,
  Hatch,
  HatchArcEdge,
  HatchLineEdge,
  HatchPolylineEdge,
  Insert,
  isSurveyPoint,
  Line,
  LwPolyline,
  LwPolylineVertex,
  MText,
  PartEncoder,
  PartialDocument,
  Point,
  similarityParts,
  TextEntity,
  toRecords,
  transformEntity,
  TransformRefused,
  XY,
  XYZ,
  type BlockDefinition,
  type CadDocument,
  type ClipboardPayload,
  type ClipboardShape,
  type RecordObject,
  type Similarity,
} from '@mintplayer/mercator-cad';
import { textOptions } from '../viewer/fonts/drawing-fonts';
import { transformPoint } from '@mintplayer/mercator-core';
import type { Ucs, Vec2 } from '@mintplayer/mercator-core';
import { BlockBoxes, DrawContext, importMeasure } from '@mintplayer/mercator-render';
import { extentsOf } from '../viewer/clipboard-paste';

// Import into the open drawing (styles PRD D16, D45): a DXF or DWG read whole becomes a clipboard payload, the shapes and
// the head rows they name with the blocks' definitions, which the viewer's worker pastes as one command. Pythagoras' options
// (blocks, hatches, scales, units) are applied here, on the file's own document, which is thrown away afterwards. Pure
// functions of a document, apart from the worker so they can be tested.

/** What the options dialog asks for (Pythagoras', D45). */
export interface ImportIntoOptions {
  /** Inserts stay INSERTs with their definitions, become a point each, or are exploded into their entities. */
  readonly blocks: 'symbols' | 'points' | 'exploded';
  /** Hatches stay, are exploded into their boundaries, or are left out. */
  readonly hatches: 'planes' | 'exploded' | 'skipped';
  /** The scale of texts and symbols: their heights and insert scales are multiplied by it. */
  readonly textScale: number;
  /** The file's units as a multiplier into the drawing's (0.001 for a millimetre file into a metre drawing). */
  readonly unitScale: number;
  /** The file's CRS, an EPSG code, or '' when it is not known. */
  readonly sourceCrs: string;
}

export const DEFAULT_IMPORT_OPTIONS: ImportIntoOptions = { blocks: 'symbols', hatches: 'planes', textScale: 1, unitScale: 1, sourceCrs: '' };

/** What the import did not carry over as asked, by a message key, with how many. */
export interface ImportNote {
  readonly key: 'hatchesSkipped' | 'hatchEdgesLost' | 'insertsKept' | 'shapesRefused';
  readonly n: number;
}

export interface ImportPayload {
  readonly payload: ClipboardPayload;
  readonly notes: ImportNote[];
}

/** How deep exploding follows nested blocks: a cycle cannot occur in a drawing, but a file may hold one. */
const MAX_DEPTH = 8;

const hex = (handle: number): string => handle.toString(16).toUpperCase();

/** What a new entity takes from the one it comes from: the properties a copy shows. */
function inherit(target: Entity, source: Entity): void {
  target.layer = source.layer;
  target.color = source.color;
  target.lineType = source.lineType;
  target.lineWeight = source.lineWeight;
}

/** The boundary of a hatch as the entities it was drawn round: its lines, arcs and polylines. Other edges are counted lost. */
export function hatchBoundary(hatch: Hatch): { entities: Entity[]; lost: number } {
  const entities: Entity[] = [];
  let lost = 0;
  for (const path of hatch.paths) {
    for (const edge of path.edges) {
      let made: Entity | null = null;
      if (edge instanceof HatchLineEdge) {
        const line = new Line();
        line.startPoint = new XYZ(edge.start.x, edge.start.y, hatch.elevation);
        line.endPoint = new XYZ(edge.end.x, edge.end.y, hatch.elevation);
        made = line;
      } else if (edge instanceof HatchArcEdge) {
        const arc = new Arc();
        arc.center = new XYZ(edge.center.x, edge.center.y, hatch.elevation);
        arc.radius = edge.radius;
        // A clockwise edge runs from its start to its end the other way round: as an arc, from the end to the start.
        arc.startAngle = edge.counterClockWise ? edge.startAngle : edge.endAngle;
        arc.endAngle = edge.counterClockWise ? edge.endAngle : edge.startAngle;
        made = arc;
      } else if (edge instanceof HatchPolylineEdge) {
        const polyline = new LwPolyline();
        // A hatch's polyline vertex keeps the bulge in its z.
        polyline.vertices = edge.vertices.map((v) => {
          const vertex = new LwPolylineVertex(new XY(v.x, v.y));
          vertex.bulge = v.z;
          return vertex;
        });
        polyline.isClosed = edge.isClosed;
        made = polyline;
      }
      if (made === null) lost++;
      else {
        inherit(made, hatch);
        entities.push(made);
      }
    }
  }
  return { entities, lost };
}

/** The similarity an insert applies to its block's entities, or null when its scale is not uniform (a shear is no similarity). */
export function insertMatrix(insert: Insert, base: XYZ): Similarity | null {
  const cos = Math.cos(insert.rotation);
  const sin = Math.sin(insert.rotation);
  const sx = insert.xScale;
  const sy = insert.yScale;
  if (!(Math.abs(Math.abs(sx) - Math.abs(sy)) <= 1e-9 * Math.max(Math.abs(sx), Math.abs(sy))) || sx === 0) return null;
  const a = sx * cos;
  const b = sx * sin;
  const c = -sy * sin;
  const d = sy * cos;
  const matrix: Similarity = [a, b, c, d, insert.insertPoint.x - (a * base.x + c * base.y), insert.insertPoint.y - (b * base.x + d * base.y)];
  // Check it is a similarity before it is used.
  similarityParts(matrix);
  return matrix;
}

class Importer {
  readonly notes = new Map<ImportNote['key'], number>();
  private partial: PartialDocument | null = null;
  private seed: number;

  constructor(
    private readonly document: CadDocument,
    private readonly options: ImportIntoOptions,
  ) {
    this.seed = document.header.handleSeed + 1;
  }

  private note(key: ImportNote['key'], n = 1): void {
    this.notes.set(key, (this.notes.get(key) ?? 0) + n);
  }

  /** A detached copy of an entity, under a new handle: what exploding and scaling change, so the file's own are left. */
  private copy(entity: Entity): Entity {
    this.partial ??= PartialDocument.open(toRecords(this.document));
    const records = new PartEncoder().entity(entity, 0);
    const handles = new Map(records.map(([key]) => [key, this.seed++]));
    const made = this.partial.detached(records, handles)[0] as Entity;
    made.owner = entity.owner;
    return made;
  }

  private scaleText(entity: Entity): void {
    const scale = this.options.textScale;
    if (scale === 1) return;
    if (entity instanceof TextEntity || entity instanceof MText) entity.height *= scale;
  }

  /** The entities a model-space entity becomes under the options. */
  entitiesOf(entity: Entity, depth: number): Entity[] {
    if (entity instanceof Hatch) {
      if (this.options.hatches === 'planes') return [entity];
      if (this.options.hatches === 'skipped') {
        this.note('hatchesSkipped');
        return [];
      }
      const { entities, lost } = hatchBoundary(entity);
      if (lost > 0) this.note('hatchEdgesLost', lost);
      return entities;
    }
    if (entity instanceof Insert) return this.insertOf(entity, depth);
    this.scaleText(entity);
    return [entity];
  }

  private insertOf(insert: Insert, depth: number): Entity[] {
    // A survey point is a point already, and stays one with its number (surveying PRD D1).
    if (isSurveyPoint(insert)) {
      insert.attributes.forEach((label) => this.scaleText(label));
      return [insert];
    }
    if (this.options.blocks === 'points') {
      const point = new Point();
      point.location = new XYZ(insert.insertPoint.x, insert.insertPoint.y, insert.insertPoint.z);
      inherit(point, insert);
      return [point];
    }
    if (this.options.blocks === 'symbols') {
      if (this.options.textScale !== 1) {
        insert.xScale *= this.options.textScale;
        insert.yScale *= this.options.textScale;
      }
      return [insert];
    }
    const block = insert.block;
    const matrix = block === null || depth >= MAX_DEPTH ? null : insertMatrix(insert, block.blockEntity.basePoint);
    if (block === null || matrix === null) {
      // A non-uniform scale or an endless nesting stays an insert: the paste carries its definition.
      this.note('insertsKept');
      return [insert];
    }
    const exploded: Entity[] = [];
    for (const inner of block.entities) {
      for (const made of this.entitiesOf(this.copy(inner), depth + 1)) {
        try {
          transformEntity(made, matrix);
          exploded.push(made);
        } catch (error) {
          if (!(error instanceof TransformRefused)) throw error;
          this.note('shapesRefused');
        }
      }
    }
    return exploded;
  }
}

/** The block records the shapes insert: by handle, with their definitions, nested ones included (D45). */
function definitionsOf(document: CadDocument, encoder: PartEncoder): (handle: string) => BlockDefinition | undefined {
  const byHandle = new Map(document.blockRecords.entries().map((record) => [hex(record.handle), record]));
  return (handle) => {
    const record = byHandle.get(handle);
    if (record === undefined) return undefined;
    const shapes: ClipboardShape[] = record.entities.map((entity, place) => encoder.entity(entity, place));
    return { base: [record.blockEntity.basePoint.x, record.blockEntity.basePoint.y], entities: shapes };
  };
}

/**
 * The payload an import into an open drawing pastes: the model space's entities under the options, each as a shape, with
 * the layers, linetypes, text styles and block definitions they name. `crs` is the file's, '' when unknown.
 */
export function buildImportPayload(document: CadDocument, options: ImportIntoOptions, id: string, fileName: string): ImportPayload {
  const model = document.modelSpace();
  const importer = new Importer(document, options);
  const entities: Entity[] = [];
  if (model !== null) for (const entity of [...model.entities]) entities.push(...importer.entitiesOf(entity, 0));
  const encoder = new PartEncoder();
  const shapes = entities.map((entity, place) => encoder.entity(entity, place));
  // The head rows by handle: the layers, linetypes, text styles, dimension styles and application ids of the file (S7: the
  // xdata refers to its APPID records), and each block by its name.
  const heads = new Map<string, RecordObject>();
  for (const [handle, record] of toRecords(document).records) {
    if (record.$t === 'Layer' || record.$t === 'LineType' || record.$t === 'TextStyle' || record.$t === 'DimensionStyle' || record.$t === 'AppId') heads.set(handle, record);
  }
  for (const record of document.blockRecords.entries()) heads.set(hex(record.handle), { $t: 'BlockRecord', name: record.name });
  // The extents place a CRS fit; they are measured as the import measures a cell's entities.
  const context = new DrawContext(document, textOptions());
  const blocks = new BlockBoxes();
  const extents = extentsOf(entities.map((entity) => importMeasure(entity, context, blocks, []).box));
  const payload = buildClipboardPayload(id, { drawingKey: fileName, crs: options.sourceCrs }, extents, shapes, heads, definitionsOf(document, encoder));
  return { payload, notes: [...importer.notes].map(([key, n]) => ({ key, n })) };
}

/** The placement of an import into a drawing (D45), as the similarity that takes the file's coordinates to the drawing's. */
export type Placement = { readonly kind: 'crs'; readonly from: string; readonly to: string } | { readonly kind: 'system'; readonly ucs: Ucs };

/** How far a fitted similarity may stray from the exact transform over the file's extents before the import says so, in the drawing's units. */
export const FIT_TOLERANCE = 0.01;

/**
 * The similarity the placement is, for the file's extents `[minX, minY, maxX, maxY]` and its unit scale. Placing by system
 * turns the file's coordinates into the active system's: its origin and angle. Placing by CRS transforms the extents' centre
 * with proj4 and fits the rotation and scale between two more points, so the shapes keep their form; `error` is the farthest
 * a corner of the extents then lies from where proj4 puts it. Null when proj4 has no answer.
 */
export function placementMatrix(placement: Placement, extents: readonly [number, number, number, number] | null, unitScale: number): { matrix: Similarity; error: number } | null {
  const scaling: Similarity = [unitScale, 0, 0, unitScale, 0, 0];
  if (placement.kind === 'system') {
    const { origin, angle } = placement.ucs;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    return { matrix: composeSimilarity([cos, sin, -sin, cos, origin[0], origin[1]], scaling), error: 0 };
  }
  const box = extents ?? [0, 0, 0, 0];
  const centre: Vec2 = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
  const span = Math.max(box[2] - box[0], box[3] - box[1], 1);
  const map = (p: Vec2): Vec2 => transformPoint(placement.from, placement.to, p).point;
  let c: Vec2;
  let east: Vec2;
  try {
    c = map(centre);
    east = map([centre[0] + span, centre[1]]);
  } catch {
    // proj4 throws for a code it has no definition of: the placement is refused, as an unmappable point is.
    return null;
  }
  if (![c[0], c[1], east[0], east[1]].every(Number.isFinite)) return null;
  const dx = east[0] - c[0];
  const dy = east[1] - c[1];
  const scale = Math.hypot(dx, dy) / span;
  const angle = Math.atan2(dy, dx);
  const cos = Math.cos(angle) * scale;
  const sin = Math.sin(angle) * scale;
  const matrix: Similarity = [cos, sin, -sin, cos, c[0] - (cos * centre[0] - sin * centre[1]), c[1] - (sin * centre[0] + cos * centre[1])];
  let error = 0;
  for (const corner of [[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]] as Vec2[]) {
    const exact = map(corner);
    const fitted: Vec2 = [matrix[0] * corner[0] + matrix[2] * corner[1] + matrix[4], matrix[1] * corner[0] + matrix[3] * corner[1] + matrix[5]];
    error = Math.max(error, Math.hypot(exact[0] - fitted[0], exact[1] - fitted[1]));
  }
  return { matrix, error };
}
