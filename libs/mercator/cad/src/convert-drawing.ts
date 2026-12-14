import { convertEntity, convertRefusal, localSimilarity, type ConvertOptions, type Local, type PointFunction } from './convert-system';
import { ExtendedData } from './generated/cadobject';
import { Entity } from './generated/entities/entity';
import { Hatch } from './generated/entities/hatch';
import { Insert } from './generated/entities/insert';
import { Line, Point } from './generated/entities/line';
import { LwPolyline } from './generated/entities/lwpolyline';
import { Polyline3D } from './generated/entities/polyline';
import { XYZ } from './generated/math/points';
import { changeKeyValues, SURVEY_APP } from './mercator-xdata';
import { lineForm, lineMarkOf } from './coded-lines';
import { PartEncoder, referenceKey, type CadRecords, type PartialDocument, type RecordObject, type RecordValue } from './records';
import { TransformRefused } from './transform';

// Converting a whole drawing from one coordinate system to another (docs/mercator_surveying_PRD.md D25, D26, M9; spike S6).
// The import pipeline streams the saved drawing's records once and writes them into a new generation, so this class takes
// records and gives records: each entity's group as a cell holds it (the entity and what travels with it), and the head.
// What it does not touch stays byte for byte, so nothing is lost that it has no rule for. Memory follows the entity: the
// class keeps the head and a centre for each converted block, never an entity.

/** The conversion's point function, and how a point is told to be in the system the drawing is in. */
export interface DrawingMap {
  readonly point: PointFunction;
  /**
   * Whether a point lies in the area of the system the drawing is in. It tells a block that holds a map in real coordinates
   * from a symbol, and a UCS, a view or a limit in real coordinates from one at the origin, which stays.
   */
  readonly inArea: (point: readonly [number, number]) => boolean;
  readonly options?: ConvertOptions;
}

/** A box as the cells hold it: [minX, minY, maxX, maxY], in the block's own coordinates. */
export type Box = readonly [number, number, number, number];

type Group = [handle: string, record: RecordObject][];

/** What the conversion did, to show before the drawing is replaced (D26). */
export interface ConversionReport {
  /** The entities converted. */
  converted: number;
  /** The largest deviation of any one, in drawing units: how far its new shape is from the true image of the old. */
  largest: { deviation: number; typeName: string; handle: string } | null;
  /** Entities left out, by type and reason. The page asks the user whether to leave them out; they are not in the output. */
  refused: { typeName: string; reason: string; count: number }[];
}

/**
 * The entity classes no rule can convert: a solid's ACIS data is a binary that holds its places in an encoding of its own, and an
 * unknown entity is a record of a class this library does not know. The page can count them before it converts.
 */
export const UNCONVERTIBLE_CLASSES: ReadonlySet<string> = new Set(['Solid3D', 'Region', 'Body', 'UnknownEntity']);

const isObject = (value: RecordValue | undefined): value is { [key: string]: RecordValue } => value !== null && value !== undefined && typeof value === 'object' && !Array.isArray(value);
const numberOf = (value: RecordValue | undefined, fallback = 0): number => (typeof value === 'number' ? value : fallback);
const keyOf = (handle: number): string => handle.toString(16).toUpperCase();
const MODEL_SPACE = '*MODEL_SPACE';
const PAPER_SPACE = '*PAPER_SPACE';

/** A point member of a record: its x and y, and what else it holds (a stored XYZ keeps its z). */
const xyOf = (value: RecordValue | undefined): [number, number] | null => (isObject(value) ? [numberOf(value['x']), numberOf(value['y'])] : null);

/** The member `value` with a new x and y, of the same stored class; `tag` is the class of a member that was not stored. */
function withXY(value: RecordValue | undefined, x: number, y: number, tag: 'XY' | 'XYZ'): RecordValue {
  return isObject(value) ? { ...value, x, y } : tag === 'XYZ' ? { $t: 'XYZ', x, y, z: 0 } : { $t: 'XY', x, y };
}

/** A direction member turned by `angle`, a unit vector of its own length; a member not stored is the default direction. */
function turnedAxis(value: RecordValue | undefined, fallback: readonly [number, number], angle: number): RecordValue {
  const [x, y] = xyOf(value) ?? fallback;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return withXY(value, cos * x - sin * y, sin * x + cos * y, 'XYZ');
}

/**
 * Converts a drawing's records through a point function (surveying PRD D26, M9). Give it the opened head with the block
 * definitions' records, the map and a way to know a block's box; then feed it `entity` for every entity group the
 * pipeline streams, and `head` once.
 *
 * - Model space is always converted. A block definition is converted when the centre of its box is in the area: a map
 *   inserted at the origin, a dimension's anonymous block; else it is a symbol, and stays. Paper space stays, except a
 *   viewport's view (`viewport`).
 * - An insert of a symbol converts at its insertion point; an insert of a converted block gets the insert that takes the
 *   converted content to the image of where the old one stood (`convertBlockInsert`).
 */
export class DrawingConversion {
  readonly report: ConversionReport = { converted: 0, largest: null, refused: [] };
  // The block records whose entities go through the map, with the centre of the box of each (its own coordinates).
  private readonly converted = new Map<string, readonly [number, number]>();
  private readonly paper = new Set<string>();
  // The handles of what the output does not hold: entities left out, with their records. Nothing written may refer to them.
  private readonly left = new Set<string>();
  private readonly options: ConvertOptions;
  private readonly step: number;

  constructor(
    private readonly partial: PartialDocument,
    private readonly map: DrawingMap,
    blockBox: (blockRecordHandle: string) => Box | null,
  ) {
    this.step = map.options?.step ?? 1;
    for (const block of partial.document.blockRecords.entries()) {
      const key = keyOf(block.handle);
      const name = block.name.toUpperCase();
      if (name === MODEL_SPACE) {
        this.converted.set(key, [0, 0]);
      } else if (name.startsWith(PAPER_SPACE)) {
        this.paper.add(key);
      } else {
        const box = blockBox(key);
        const centre: [number, number] | null = box === null ? null : [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
        if (centre !== null && map.inArea(centre)) this.converted.set(key, centre);
      }
    }
    this.options = {
      ...map.options,
      convertedBlockCentre: (insert: Insert) => (insert.block === null ? null : this.converted.get(keyOf(insert.block.handle)) ?? null),
    };
  }

  /** Whether the class of a record (its `$t`) is one the conversion leaves out and counts, for a count before the conversion. */
  static unconvertible = (className: string): boolean => UNCONVERTIBLE_CLASSES.has(className);

  /**
   * Names entities that will be left out (the pipeline knows them from the count it asked the user about), with the handles
   * of their records, before any entity is converted: what an earlier entity or the head refers to is then cleaned too.
   * An entity left out as it is met is added by itself, but only the entities after it, and the head, can be cleaned of it:
   * a hatch that came before it keeps its boundary source (see `withoutLeft`).
   */
  leaveOut(handles: Iterable<string>): void {
    for (const handle of handles) this.left.add(handle);
  }

  /**
   * A head record without its references to what was left out, as erasing does it (`dropMembers`): a group loses the member, and
   * the draw order table its sorter. A record that refers to none is returned as it is. What stays unchecked: an associative
   * dimension's dictionary, and the source of a hatch that came before the entity left out (a reader that follows it finds a
   * handle with no record, which the opening takes for a stub and the DXF export for a hatch without an association).
   */
  private withoutLeft(record: RecordObject): RecordObject {
    if (this.left.size === 0) return record;
    const [member, entityOf]: [string, (item: RecordValue) => string | undefined] =
      record.$t === 'Group' ? ['entities', (item) => referenceKey(item)] : record.$t === 'SortEntitiesTable' ? ['sorters', (item) => (isObject(item) ? referenceKey(item['entity']) : undefined)] : ['', () => undefined];
    const list = record[member];
    if (member === '' || !Array.isArray(list)) return record;
    const kept = list.filter((item) => !this.left.has(entityOf(item) ?? ''));
    if (kept.length === list.length) return record;
    const changed: RecordObject = { ...record };
    if (kept.length === 0) delete changed[member];
    else changed[member] = kept;
    return changed;
  }

  /**
   * One entity's records, as a cell holds them (the entity first, then what travels with it), converted. The same array when
   * the entity's owner is not in real coordinates. An entity that cannot be converted gives an empty list and is counted in
   * `report.refused`; `entity` is the converted entity, or null when it was left alone or left out.
   */
  entity(records: Group): { records: Group; entity: Entity | null } {
    const first = records[0];
    if (first === undefined) return { records, entity: null };
    const owner = referenceKey(first[1]['owner']);
    if (owner !== undefined && this.paper.has(owner)) {
      return first[1].$t === 'Viewport' ? { records: [[first[0], this.viewport(first[1])], ...records.slice(1)], entity: null } : { records, entity: null };
    }
    if (owner === undefined || !this.converted.has(owner)) return { records, entity: null };
    return this.convertGroup(records);
  }

  /**
   * The head: the header's and the tables' places, converted where they are in the area (a UCS, a view or a limit at the
   * origin stays). `extents` is the converted model space's box, which the header, and the Model layout, state again. The
   * head's records are edited as stored, never decoded; the input is not changed.
   */
  head(head: CadRecords, extents: Box | null): CadRecords {
    const records = new Map(head.records);
    for (const [handle, record] of head.records) {
      const edited = this.withoutLeft(this.headRecord(record, extents));
      if (edited !== record) records.set(handle, edited);
    }
    return { schema: head.schema, document: this.header(head.document, extents), records };
  }

  // ------------------------------------------------------------------------------------------------------ entities

  private convertGroup(records: Group): { records: Group; entity: Entity | null } {
    const [handle, stored] = records[0];
    let entity: Entity;
    try {
      entity = this.partial.detached(records)[0] as Entity;
    } catch {
      return this.refuse(stored.$t, 'cannot be read', records);
    }
    const refused = UNCONVERTIBLE_CLASSES.has(stored.$t) ? new TransformRefused(entity.objectName(), 'cannot be converted') : convertRefusal(entity);
    if (refused !== null) return this.refuse(refused.typeName, refused.message, records);
    const before = codedFormBefore(entity);
    // Where the entity stood in the old system: what its directions in xdata are turned about, once it has moved.
    const anchor = anchorOf(entity);
    let deviation: number;
    try {
      deviation = convertEntity(entity, this.map.point, this.options);
    } catch (error) {
      if (error instanceof TransformRefused) return this.refuse(error.typeName, error.message, records);
      throw error;
    }
    // An associative hatch's boundary sources: those left out are no source any more.
    if (entity instanceof Hatch) for (const path of entity.paths) path.entities = path.entities.filter((source) => !this.left.has(keyOf(source.handle)));
    this.followLinks(entity);
    this.convertXdata(entity, anchor);
    if (before !== null) renewForm(entity as LwPolyline | Polyline3D, before.beside);
    this.note(entity, handle, deviation);
    return { records: encodeLike(entity, records), entity };
  }

  private refuse(typeName: string, reason: string, records: Group): { records: Group; entity: Entity | null } {
    for (const [handle] of records) this.left.add(handle);
    const found = this.report.refused.find((item) => item.typeName === typeName && item.reason === reason);
    if (found === undefined) this.report.refused.push({ typeName, reason, count: 1 });
    else found.count++;
    return { records: [], entity: null };
  }

  private note(entity: Entity, handle: string, deviation: number): void {
    this.report.converted++;
    const largest = this.report.largest;
    if (largest === null || deviation > largest.deviation) this.report.largest = { deviation, typeName: entity.objectName(), handle };
  }

  /**
   * The node links name the point a vertex was at (`MERCATOR` xdata: index, node, place). The place becomes the converted
   * vertex exactly, or linked mode would take the vertex for one that was moved. A vertex the entity no longer has keeps its
   * place through the map.
   */
  private followLinks(entity: Entity): void {
    for (const data of entity.extendedData ?? []) {
      if (data.appId.name !== 'MERCATOR') continue;
      const records = data.records;
      for (let i = 0; i + 2 < records.length; i += 3) {
        const [index, where] = [records[i], records[i + 2]];
        if (index.tag !== 'ExtendedDataInteger16' || where.tag !== 'ExtendedDataCoordinate') continue;
        const vertex = vertexAt(entity, index.value);
        if (vertex !== null) records[i + 2] = { tag: 'ExtendedDataCoordinate', value: new XYZ(vertex[0], vertex[1], where.value.z) };
        else if (this.map.inArea([where.value.x, where.value.y])) {
          const moved = this.map.point([where.value.x, where.value.y]);
          records[i + 2] = { tag: 'ExtendedDataCoordinate', value: new XYZ(moved[0], moved[1], where.value.z) };
        }
      }
    }
  }

  /**
   * Another application's extended data (AutoCAD's codes 1010 to 1013): a world place (1011) goes through the map when it is
   * in the area; a displacement (1012) and a direction (1013) are turned by the map's rotation at the entity's anchor, a
   * displacement scaled too. A place of code 1010 is undefined by its application (it may be a place, a size, a ratio, or
   * anything), so it stays; so do distances and scales (1041, 1042). MERCATOR's own data is handled by `followLinks`.
   */
  private convertXdata(entity: Entity, anchor: readonly [number, number] | null): void {
    const groups: ExtendedData[] = (entity.extendedData ?? []).filter((data) => !data.appId.name.startsWith('MERCATOR'));
    if (groups.length === 0) return;
    let local: Local | null | undefined;
    const turn = (): Local | null => {
      if (local === undefined) {
        local = anchor !== null && this.map.inArea(anchor) ? localSimilarity(this.map.point, anchor[0], anchor[1], this.step) : null;
      }
      return local;
    };
    for (const data of groups) {
      data.records.forEach((record, i) => {
        if (record.tag === 'ExtendedDataWorldCoordinate' && this.map.inArea([record.value.x, record.value.y])) {
          const moved = this.map.point([record.value.x, record.value.y]);
          data.records[i] = { tag: 'ExtendedDataWorldCoordinate', value: new XYZ(moved[0], moved[1], record.value.z) };
        } else if (record.tag === 'ExtendedDataDisplacement' || record.tag === 'ExtendedDataDirection') {
          const at = turn();
          if (at === null) return;
          const k = record.tag === 'ExtendedDataDisplacement' ? at.scale : 1;
          const [cos, sin] = [Math.cos(at.angle), Math.sin(at.angle)];
          const [x, y] = [record.value.x, record.value.y];
          data.records[i] = { tag: record.tag, value: new XYZ(k * (cos * x - sin * y), k * (sin * x + cos * y), record.value.z) };
        }
      });
    }
  }

  // ------------------------------------------------------------------------------------------------------- viewports

  /**
   * A viewport's view in the model: its target, its centre (an offset from the target, as Mercator reads it), its twist and
   * its user coordinate system. Its place on the sheet, its size and the model height it shows stay exactly: the height is
   * the viewport's scale, and a conversion must not turn 1:500 into 1:499.99. What it shows stays the same to the parts per
   * million the map changes lengths by, and its twist follows the map's rotation, so north does not move on the sheet.
   */
  private viewport(record: RecordObject): RecordObject {
    return this.view(record, { target: 'viewTarget', center: 'viewCenter', twist: 'twistAngle', origin: 'ucsOrigin', xAxis: 'ucsXAxis', yAxis: 'ucsYAxis' });
  }

  /** A target, a centre, a twist and a coordinate system of a viewport, a VPORT or a view: the same rule. */
  private view(record: RecordObject, member: { target: string; center: string; twist: string; origin: string; xAxis: string; yAxis: string }): RecordObject {
    const target = xyOf(record[member.target]) ?? [0, 0];
    const offset = xyOf(record[member.center]) ?? [0, 0];
    const centre: [number, number] = [target[0] + offset[0], target[1] + offset[1]];
    if (!this.map.inArea(centre)) return record;
    const at = localSimilarity(this.map.point, centre[0], centre[1], this.step);
    const image = this.map.point(centre);
    const targetImage = this.map.inArea(target) ? this.map.point(target) : target;
    const edited: RecordObject = { ...record };
    edited[member.target] = withXY(record[member.target], targetImage[0], targetImage[1], 'XYZ');
    edited[member.center] = withXY(record[member.center], image[0] - targetImage[0], image[1] - targetImage[1], 'XY');
    edited[member.twist] = numberOf(record[member.twist]) + at.angle;
    return this.system(edited, member.origin, member.xAxis, member.yAxis);
  }

  /** A user coordinate system as an origin and two axes: converted when its origin is in the area, its axes turned by the map's rotation there. */
  private system(record: RecordObject, origin: string, xAxis: string, yAxis: string): RecordObject {
    const at = xyOf(record[origin]);
    if (at === null || !this.map.inArea(at)) return record;
    const turn = localSimilarity(this.map.point, at[0], at[1], this.step).angle;
    const image = this.map.point(at);
    return {
      ...record,
      [origin]: withXY(record[origin], image[0], image[1], 'XYZ'),
      [xAxis]: turnedAxis(record[xAxis], [1, 0], turn),
      [yAxis]: turnedAxis(record[yAxis], [0, 1], turn),
    };
  }

  // -------------------------------------------------------------------------------------------------------- the head

  private headRecord(record: RecordObject, extents: Box | null): RecordObject {
    switch (record.$t) {
      case 'UCS':
        return this.system(record, 'origin', 'xAxis', 'yAxis');
      case 'VPort':
        return this.view(record, { target: 'target', center: 'center', twist: 'twistAngle', origin: 'origin', xAxis: 'xAxis', yAxis: 'yAxis' });
      case 'View':
        return this.view(record, { target: 'target', center: 'center', twist: 'angle', origin: 'ucsOrigin', xAxis: 'ucsXAxis', yAxis: 'ucsYAxis' });
      case 'Layout':
        return typeof record['name'] === 'string' && record['name'].toUpperCase() === 'MODEL' ? this.modelLayout(record, extents) : record;
      default:
        return record;
    }
  }

  // The Model layout's own members hold model space's limits, extents and system; a paper layout's are in paper units.
  private modelLayout(record: RecordObject, extents: Box | null): RecordObject {
    let edited = this.placed(record, ['insertionBasePoint', 'origin'], ['minLimits', 'maxLimits']);
    edited = this.system(edited, 'origin', 'xAxis', 'yAxis');
    return extents === null ? edited : this.extentsOf(edited, 'minExtents', 'maxExtents', extents);
  }

  /** The document's header: model space's base point, extents, limits and user coordinate system. Paper space's stay. */
  private header(document: RecordObject, extents: Box | null): RecordObject {
    const header = document['header'];
    if (!isObject(header)) return document;
    const names = ['modelSpaceInsertionBase', 'modelSpaceOrthographicTopDOrigin', 'modelSpaceOrthographicBottomDOrigin', 'modelSpaceOrthographicLeftDOrigin', 'modelSpaceOrthographicRightDOrigin', 'modelSpaceOrthographicFrontDOrigin', 'modelSpaceOrthographicBackDOrigin'];
    let edited = this.placed({ $t: 'CadHeader', ...header }, names, ['modelSpaceLimitsMin', 'modelSpaceLimitsMax']);
    edited = this.system(edited, 'modelSpaceOrigin', 'modelSpaceXAxis', 'modelSpaceYAxis');
    if (extents !== null) edited = this.extentsOf(edited, 'modelSpaceExtMin', 'modelSpaceExtMax', extents);
    return { ...document, header: edited };
  }

  // The members that hold a point (XYZ) or a limit (XY), moved through the map when they are in the area; others stay.
  private placed(record: RecordObject, points: readonly string[], limits: readonly string[]): RecordObject {
    const edited: RecordObject = { ...record };
    for (const [names, tag] of [[points, 'XYZ'], [limits, 'XY']] as const) {
      for (const name of names) {
        const at = xyOf(record[name]);
        if (at === null || !this.map.inArea(at)) continue;
        const image = this.map.point(at);
        edited[name] = withXY(record[name], image[0], image[1], tag);
      }
    }
    return edited;
  }

  // The extents the converted model space has: the new box, with the height the member had.
  private extentsOf(record: RecordObject, min: string, max: string, box: Box): RecordObject {
    return { ...record, [min]: withXY(record[min], box[0], box[1], 'XYZ'), [max]: withXY(record[max], box[2], box[3], 'XYZ') };
  }
}

// ------------------------------------------------------------------------------------------------------ what an entity holds

// A coded line's mark, when its form still matches its shape: the line was not changed by hand, so its form is renewed.
function codedFormBefore(entity: Entity): { beside: boolean } | null {
  if (!(entity instanceof LwPolyline || entity instanceof Polyline3D)) return null;
  const mark = lineMarkOf(entity);
  if (mark === null) return null;
  const beside = mark.beside !== null;
  return mark.form === lineForm(verticesOf(entity), isClosed(entity), beside) ? { beside } : null;
}

// A 3D polyline has no arcs, and its corners' heights are no part of a line's form.
const verticesOf = (line: LwPolyline | Polyline3D): [number, number, number][] =>
  line instanceof Polyline3D ? line.vertices.map((v): [number, number, number] => [v.location.x, v.location.y, 0]) : line.vertices.map((v): [number, number, number] => [v.location.x, v.location.y, v.bulge]);

const isClosed = (line: LwPolyline | Polyline3D): boolean => (line instanceof Polyline3D ? line.isClosed() : line.isClosed);

// A line that was not changed by hand has the form of the shape it has now: written again from the converted one.
function renewForm(line: LwPolyline | Polyline3D, beside: boolean): void {
  changeKeyValues(line, SURVEY_APP, { lineForm: lineForm(verticesOf(line), isClosed(line), beside) });
}

/** Where a vertex a node link names is: a line's ends, a polyline's vertices, a point, an insert's insertion point. */
function vertexAt(entity: Entity, index: number): [number, number] | null {
  if (entity instanceof Line) {
    const p = index === 0 ? entity.startPoint : index === 1 ? entity.endPoint : null;
    return p === null ? null : [p.x, p.y];
  }
  if (entity instanceof LwPolyline) {
    const v = entity.vertices[index];
    return v === undefined ? null : [v.location.x, v.location.y];
  }
  if (entity instanceof Polyline3D) {
    const v = entity.vertices[index];
    return v === undefined ? null : [v.location.x, v.location.y];
  }
  if (entity instanceof Point) return index === 0 ? [entity.location.x, entity.location.y] : null;
  if (entity instanceof Insert) return index === 0 ? [entity.insertPoint.x, entity.insertPoint.y] : null;
  return null;
}

// A place that stands for an entity in the old system, for the rotation of what has no place of its own (a direction in xdata).
function anchorOf(entity: Entity): [number, number] | null {
  const at = vertexAt(entity, 0);
  return at;
}

/**
 * The converted entity as records: its group's handles, and the place (`$k`) and draw order (`$d`) of each record exactly as
 * it was. Encoding writes them from the document's tables, which the detached copy does not stand in.
 */
function encodeLike(entity: Entity, old: Group): Group {
  const place = old[0][1]['$k'];
  const encoded = new PartEncoder().entity(entity, typeof place === 'number' ? place : 0);
  const before = new Map(old);
  for (const [handle, record] of encoded) {
    const was = before.get(handle);
    for (const member of ['$k', '$d'] as const) {
      if (was !== undefined && was[member] !== undefined) record[member] = was[member];
      else delete record[member];
    }
  }
  return encoded;
}
