import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AcdbPlaceHolder,
  Arc,
  AttributeBase,
  BookColor,
  CadWipeoutBase,
  CadDictionary,
  CadDictionaryWithDefault,
  CadObject,
  Circle,
  Color,
  DictionaryVariable,
  Dimension,
  DimensionAligned,
  DimensionAngular2Line,
  DimensionAngular3Pt,
  DimensionDiameter,
  DimensionLinear,
  DimensionOrdinate,
  DimensionRadius,
  DimensionStyle,
  Ellipse,
  Entity,
  Face3D,
  Group,
  Hatch,
  HatchArcEdge,
  HatchEllipseEdge,
  HatchLineEdge,
  HatchPolylineEdge,
  HatchSplineEdge,
  ImageDefinition,
  ImageDefinitionReactor,
  Insert,
  Layout,
  Leader,
  Line,
  LwPolyline,
  Mesh,
  MLine,
  ModelerGeometry,
  MultiLeader,
  MLineStyle,
  MText,
  MultiLeaderStyle,
  NotificationType,
  PdfUnderlay,
  PdfUnderlayDefinition,
  PlotSettings,
  Point,
  PolyfaceMesh,
  Polyline,
  Polyline2D,
  RasterImage,
  RasterVariables,
  Ray,
  Scale,
  Shape,
  Solid,
  SortEntitiesTable,
  Spline,
  TableCellBorder,
  TableCellStyle,
  TableEntity,
  TableEntry,
  TableStyle,
  TextEntity,
  Tolerance,
  UCS,
  VPort,
  View,
  Viewport,
  XLine,
  XRecord,
  readDwg,
} from './index';

// The entity types the reader has, as an ASCII DXF names them.
const sliceTypes = new Set([
  'LINE',
  'CIRCLE',
  'ARC',
  'POINT',
  'LWPOLYLINE',
  'TEXT',
  'MTEXT',
  'INSERT',
  'ELLIPSE',
  'SPLINE',
  'SOLID',
  '3DFACE',
  'RAY',
  'XLINE',
  'POLYLINE',
  'DIMENSION',
  'LEADER',
  'TOLERANCE',
  'SHAPE',
  'MLINE',
  'VIEWPORT',
  'HATCH',
  'IMAGE',
  'WIPEOUT',
  'PDFUNDERLAY',
  'MESH',
  '3DSOLID',
  'REGION',
  'BODY',
  'MULTILEADER',
  'ACAD_TABLE',
]);
// Read from the DXF too, but compared as part of the polyline that owns them.
const ownedTypes = new Set(['VERTEX']);

interface DxfEntity {
  type: string;
  handle: number;
  owner: number;
  layer: string;
  // Each group code's values, in the order they come.
  codes: Map<number, string[]>;
  // Every group after the record's 0, in order.
  pairs: [number, string][];
}

// The groups of one subclass of a record (from its 100 marker to the next), as a record of their own: LAYOUT's
// AcDbPlotSettings and AcDbLayout use the same codes for different things.
function subclass(record: DxfEntity, marker: string): DxfEntity {
  const pairs: [number, string][] = [];
  let inside = false;
  for (const [code, value] of record.pairs) {
    if (code === 100) inside = value.trim() === marker;
    else if (inside) pairs.push([code, value]);
  }
  const codes = new Map<number, string[]>();
  for (const [code, value] of pairs) codes.set(code, [...(codes.get(code) ?? []), value]);
  return { ...record, codes, pairs };
}

// The slice's entities of an ASCII DXF, from its ENTITIES and BLOCKS sections.
const dxfEntities = (text: string) =>
  dxfRecords(
    text,
    (section, type) => (section === 'ENTITIES' || section === 'BLOCKS') && (sliceTypes.has(type) || ownedTypes.has(type)),
  );

// The table entries the reader has, from the TABLES section, and the objects, from the OBJECTS section.
const tableTypes = new Set(['DIMSTYLE', 'UCS', 'VIEW', 'VPORT']);
const objectTypes = new Set([
  'MLINESTYLE',
  'LAYOUT',
  'PLOTSETTINGS',
  'GROUP',
  'MLEADERSTYLE',
  'XRECORD',
  'ACDBPLACEHOLDER',
  'ACDBDICTIONARYWDFLT',
  'DICTIONARYVAR',
  'SCALE',
  'SORTENTSTABLE',
  'DBCOLOR',
  'IMAGEDEF',
  'IMAGEDEF_REACTOR',
  'RASTERVARIABLES',
  'PDFDEFINITION',
  'TABLESTYLE',
]);
const dxfTableRecords = (text: string) =>
  dxfRecords(
    text,
    (section, type) => (section === 'TABLES' && tableTypes.has(type)) || (section === 'OBJECTS' && objectTypes.has(type)),
  );

// The name of each dictionary entry of an ASCII DXF, by the entry's handle. AutoCAD gave some objects new handles when
// it wrote the twins (sample_AC1015's INDEXCTL variable is 10F5 in the DWG, 1485 in the DXF); the name finds them.
function dxfDictionaryEntryNames(text: string): Map<number, string> {
  const names = new Map<number, string>();
  const dictionaries = dxfRecords(
    text,
    (section, type) => section === 'OBJECTS' && (type === 'DICTIONARY' || type === 'ACDBDICTIONARYWDFLT'),
  );
  for (const dictionary of dictionaries) {
    let name = '';
    for (const [code, value] of subclass(dictionary, 'AcDbDictionary').pairs) {
      if (code === 3) name = value;
      else if (code === 350 || code === 360) names.set(parseInt(value.trim(), 16), name);
    }
  }
  return names;
}

// The records of an ASCII DXF that `accept` takes, by section and type.
function dxfRecords(text: string, accept: (section: string, type: string) => boolean): DxfEntity[] {
  const lines = text.split(/\r?\n/);
  const entities: DxfEntity[] = [];
  let section = '';
  let expectSectionName = false;
  let current: DxfEntity | null = null;
  // Inside a 102 group ({ACAD_REACTORS, {ACAD_XDICTIONARY), whose 330 is not the owner.
  let inGroup = false;
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i].trim());
    const value = lines[i + 1];
    if (code === 0) {
      if (current) entities.push(current);
      current = null;
      inGroup = false;
      const name = value.trim();
      if (name === 'SECTION') expectSectionName = true;
      else if (name === 'ENDSEC') section = '';
      else if (accept(section, name)) current = { type: name, handle: 0, owner: 0, layer: '', codes: new Map(), pairs: [] };
      continue;
    }
    if (expectSectionName && code === 2) {
      section = value.trim();
      expectSectionName = false;
      continue;
    }
    if (!current) continue;
    current.pairs.push([code, value]);
    if (code === 102) inGroup = value.trim().startsWith('{');
    // A DIMSTYLE's handle is a 105. A SORTENTSTABLE's later 5s are its sort handles.
    else if ((code === 5 || (code === 105 && current.type === 'DIMSTYLE')) && current.handle === 0) {
      current.handle = parseInt(value.trim(), 16);
    }
    else if (code === 330 && !inGroup && current.owner === 0) current.owner = parseInt(value.trim(), 16);
    else if (code === 8) current.layer = value.trim();
    const values = current.codes.get(code) ?? [];
    values.push(value);
    current.codes.set(code, values);
  }
  return entities;
}

const num = (entity: DxfEntity, code: number, index = 0) => Number(entity.codes.get(code)?.[index] ?? 'NaN');
const str = (entity: DxfEntity, code: number) => entity.codes.get(code)?.[0] ?? '';
// DXF writes a control character in text as a caret and the character + 64 (^J, a line feed), and a caret as "^ ".
const caretDecoded = (text: string) =>
  text.replace(/\^(.)/g, (_, c: string) => (c === ' ' ? '^' : String.fromCharCode(c.charCodeAt(0) - 64)));
const shown = (text: string) => JSON.stringify(text.length > 60 ? `${text.slice(0, 60)}…(${text.length})` : text);
const close = (actual: number, expected: number) =>
  Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected));

// What differs between the DWG entity and its DXF twin; empty when they agree. `vertices` are the twin's VERTEX
// entities a POLYLINE owns, in order; `version` is the DWG's (AC1015, …); `storedAcis` is the twin's ACIS data from
// R2013, by handle (acdsAsmData).
function differences(
  entity: Entity,
  dxf: DxfEntity,
  vertices: DxfEntity[],
  version: string,
  blockNames: Map<number, string>,
  storedAcis: Map<number, Uint8Array>,
  blocks: Map<string, { entities: Entity[] }>,
): string[] {
  const diffs: string[] = [];
  // The code's index-th point of `from` (the x; y and z are code + 10 and code + 20, z 0 when absent).
  const pointOf = (
    from: DxfEntity,
    label: string,
    actual: { x: number; y: number; z?: number },
    code: number,
    index = 0,
  ) => {
    const z = from.codes.has(code + 20) ? num(from, code + 20, index) : 0;
    const x = num(from, code, index);
    const y = num(from, code + 10, index);
    if (!close(actual.x, x) || !close(actual.y, y) || !close(actual.z ?? 0, z)) {
      diffs.push(`${label} ${actual.x},${actual.y},${actual.z ?? 0} != ${x},${y},${z}`);
    }
  };
  const point = (label: string, actual: { x: number; y: number; z?: number }, code: number, index = 0) =>
    pointOf(dxf, label, actual, code, index);
  const value = (label: string, actual: number, expected: number) => {
    if (!close(actual, expected)) diffs.push(`${label} ${actual} != ${expected}`);
  };
  // A code DXF leaves out when it has its default.
  const valueOr = (label: string, actual: number, code: number, fallback: number) =>
    value(label, actual, dxf.codes.has(code) ? num(dxf, code) : fallback);
  const normal = (actual: { x: number; y: number; z: number }) => {
    if (dxf.codes.has(210)) point('normal', actual, 210);
    else if (!close(actual.x, 0) || !close(actual.y, 0) || !close(actual.z, 1)) {
      diffs.push(`normal ${actual.x},${actual.y},${actual.z} != 0,0,1`);
    }
  };
  switch (dxf.type) {
    case 'LINE':
      if (!(entity instanceof Line)) return ['not a Line'];
      point('start', entity.startPoint, 10);
      point('end', entity.endPoint, 11);
      break;
    case 'CIRCLE':
    case 'ARC':
      if (!(entity instanceof Circle) || (dxf.type === 'ARC') !== entity instanceof Arc) return [`not an ${dxf.type}`];
      point('center', entity.center, 10);
      value('radius', entity.radius, num(dxf, 40));
      if (entity instanceof Arc) {
        value('start angle', entity.startAngle, (num(dxf, 50) * Math.PI) / 180);
        value('end angle', entity.endAngle, (num(dxf, 51) * Math.PI) / 180);
      }
      break;
    case 'POINT':
      if (!(entity instanceof Point)) return ['not a Point'];
      point('location', entity.location, 10);
      break;
    case 'LWPOLYLINE': {
      if (!(entity instanceof LwPolyline)) return ['not a LwPolyline'];
      const count = num(dxf, 90);
      if (entity.vertices.length !== count) return [`${entity.vertices.length} vertices != ${count}`];
      entity.vertices.forEach((vertex, i) => {
        if (!close(vertex.location.x, num(dxf, 10, i)) || !close(vertex.location.y, num(dxf, 20, i))) {
          diffs.push(`vertex ${i} ${vertex.location.x},${vertex.location.y} != ${num(dxf, 10, i)},${num(dxf, 20, i)}`);
        }
      });
      break;
    }
    case 'TEXT':
      if (!(entity instanceof TextEntity) || entity instanceof AttributeBase) return ['not a TextEntity'];
      point('insert', entity.insertPoint, 10);
      value('height', entity.height, num(dxf, 40));
      if (entity.value !== caretDecoded(str(dxf, 1))) {
        diffs.push(`value ${shown(entity.value)} != ${shown(caretDecoded(str(dxf, 1)))}`);
      }
      break;
    case 'MTEXT': {
      if (!(entity instanceof MText)) return ['not an MText'];
      point('insert', entity.insertPoint, 10);
      value('height', entity.height, num(dxf, 40));
      const text = caretDecoded([...(dxf.codes.get(3) ?? []), str(dxf, 1)].join(''));
      if (entity.value !== text) diffs.push(`value ${shown(entity.value)} != ${shown(text)}`);
      break;
    }
    case 'INSERT':
      if (!(entity instanceof Insert)) return ['not an Insert'];
      point('insert', entity.insertPoint, 10);
      if (entity.block?.name !== str(dxf, 2).trim()) diffs.push(`block ${entity.block?.name} != ${str(dxf, 2)}`);
      break;
    case 'ELLIPSE':
      if (!(entity instanceof Ellipse)) return ['not an Ellipse'];
      point('center', entity.center, 10);
      point('major axis', entity.majorAxisEndPoint, 11);
      normal(entity.normal);
      value('ratio', entity.radiusRatio, num(dxf, 40));
      value('start parameter', entity.startParameter, num(dxf, 41));
      value('end parameter', entity.endParameter, num(dxf, 42));
      break;
    case 'SPLINE': {
      if (!(entity instanceof Spline)) return ['not a Spline'];
      value('degree', entity.degree, num(dxf, 71));
      // DXF adds Planar and Linear, which DWG computes rather than stores.
      const stored = 1 | 2 | 4;
      value('flags', entity.flags & stored, num(dxf, 70) & stored);
      // DXF keeps SplineFlags1 above bit 7 of 70; a DWG has them from R2013 on.
      if (version >= 'AC1027') value('flags1', entity.flags1, num(dxf, 70) >> 7);
      const n = num(dxf, 73);
      if (entity.controlPoints.length === 0 && entity.fitPoints.length > 0 && num(dxf, 74) === 0 && n >= 2) {
        // A spline the DWG keeps as fit data alone, whose DXF twin has only the control points AutoCAD computed from it
        // (sample_AC1027's SPLINE 434: 2 fit points and their tangents, 4 control points). The end fit points are then
        // the end control points, and the end tangents run along the control polygon's first and last legs.
        point('first fit point', entity.fitPoints[0], 10, 0);
        point('last fit point', entity.fitPoints[entity.fitPoints.length - 1], 10, n - 1);
        const along = (label: string, tangent: { x: number; y: number; z: number }, from: number, to: number) => {
          const leg = [num(dxf, 10, to) - num(dxf, 10, from), num(dxf, 20, to) - num(dxf, 20, from), num(dxf, 30, to) - num(dxf, 30, from)];
          const t = [tangent.x, tangent.y, tangent.z];
          const unit = (v: number[]) => v.map(c => c / Math.hypot(...v));
          const [a, b] = [unit(t), unit(leg)];
          if (!a.every((c, i) => Math.abs(c - b[i]) <= 1e-9)) diffs.push(`${label} ${t} not along ${leg}`);
        };
        along('start tangent', entity.startTangent, 0, 1);
        along('end tangent', entity.endTangent, n - 2, n - 1);
        break;
      }
      const counts = [
        ['knots', entity.knots.length, num(dxf, 72)],
        ['control points', entity.controlPoints.length, num(dxf, 73)],
        ['fit points', entity.fitPoints.length, num(dxf, 74)],
        ['weights', entity.weights.length, dxf.codes.get(41)?.length ?? 0],
      ] as const;
      const wrong = counts.filter(([, actual, expected]) => actual !== expected);
      if (wrong.length > 0) return wrong.map(([label, actual, expected]) => `${actual} ${label} != ${expected}`);
      entity.knots.forEach((knot, i) => value(`knot ${i}`, knot, num(dxf, 40, i)));
      entity.weights.forEach((weight, i) => value(`weight ${i}`, weight, num(dxf, 41, i)));
      entity.controlPoints.forEach((p, i) => point(`control point ${i}`, p, 10, i));
      entity.fitPoints.forEach((p, i) => point(`fit point ${i}`, p, 11, i));
      break;
    }
    case 'SOLID':
      if (!(entity instanceof Solid)) return ['not a Solid'];
      point('first', entity.firstCorner, 10);
      point('second', entity.secondCorner, 11);
      point('third', entity.thirdCorner, 12);
      point('fourth', entity.fourthCorner, 13);
      valueOr('thickness', entity.thickness, 39, 0);
      normal(entity.normal);
      break;
    case '3DFACE':
      if (!(entity instanceof Face3D)) return ['not a Face3D'];
      point('first', entity.firstCorner, 10);
      point('second', entity.secondCorner, 11);
      point('third', entity.thirdCorner, 12);
      point('fourth', entity.fourthCorner, 13);
      valueOr('flags', entity.flags, 70, 0);
      break;
    case 'RAY':
      if (!(entity instanceof Ray)) return ['not a Ray'];
      point('start', entity.startPoint, 10);
      point('direction', entity.direction, 11);
      break;
    case 'XLINE':
      if (!(entity instanceof XLine)) return ['not an XLine'];
      point('first', entity.firstPoint, 10);
      point('direction', entity.direction, 11);
      break;
    case 'POLYLINE': {
      if (!(entity instanceof Polyline)) return ['not a Polyline'];
      valueOr('flags', entity.flags, 70, 0);
      if (entity instanceof Polyline2D) value('elevation', entity.elevation, num(dxf, 30));
      valueOr('thickness', entity.thickness, 39, 0);
      normal(entity.normal);
      // A polyface mesh's DXF lists its faces after its vertices, as the DWG does.
      const actual = entity instanceof PolyfaceMesh ? [...entity.vertices, ...entity.faces] : [...entity.vertices];
      if (actual.length !== vertices.length) return [`${actual.length} vertices != ${vertices.length}`];
      actual.forEach((vertex, i) => {
        const twin = vertices[i];
        if (vertex.handle !== twin.handle) diffs.push(`vertex ${i} handle ${vertex.handle} != ${twin.handle}`);
        pointOf(twin, `vertex ${i}`, vertex.location, 10);
        const flags = twin.codes.has(70) ? num(twin, 70) : 0;
        if (vertex.flags !== flags) diffs.push(`vertex ${i} flags ${vertex.flags} != ${flags}`);
        const bulge = twin.codes.has(42) ? num(twin, 42) : 0;
        if (!close(vertex.bulge, bulge)) diffs.push(`vertex ${i} bulge ${vertex.bulge} != ${bulge}`);
      });
      break;
    }
    case 'DIMENSION': {
      if (!(entity instanceof Dimension)) return ['not a Dimension'];
      const common = subclass(dxf, 'AcDbDimension');
      const present = comparer(common, diffs);
      // The kind is in the low bits; 32 is BlockReference, 64 an X ordinate, 128 text the user placed.
      value('flags', entity.flags, num(common, 70));
      pointOf(common, 'definition point', entity.definitionPoint, 10);
      pointOf(common, 'text middle point', entity.textMiddlePoint, 11);
      present.point('insertion point', entity.insertionPoint, 12);
      present.value('attachment point', entity.attachmentPoint, 71);
      present.value('line spacing style', entity.lineSpacingStyle, 72);
      present.value('line spacing factor', entity.lineSpacingFactor, 41);
      present.value('measurement', entity.measurement, 42);
      present.value('flip arrow 1', entity.flipArrow1, 74);
      present.value('flip arrow 2', entity.flipArrow2, 75);
      present.value('version', entity.version, 280);
      valueOr('text rotation', degrees(entity.textRotation), 53, 0);
      valueOr('horizontal direction', degrees(entity.horizontalDirection), 51, 0);
      normal(entity.normal);
      if (entity.text !== str(common, 1)) diffs.push(`text ${shown(entity.text)} != ${shown(str(common, 1))}`);
      if (entity.style?.name !== str(common, 3).trim()) diffs.push(`style ${entity.style?.name} != ${str(common, 3)}`);
      if (entity.block?.name !== str(common, 2).trim()) diffs.push(`block ${entity.block?.name} != ${str(common, 2)}`);
      if (entity instanceof DimensionAligned) {
        const aligned = subclass(dxf, 'AcDbAlignedDimension');
        pointOf(aligned, 'first point', entity.firstPoint, 13);
        pointOf(aligned, 'second point', entity.secondPoint, 14);
        // AutoCAD writes a rotated dimension's 50 before its AcDbRotatedDimension marker.
        valueOr('extension line rotation', degrees(entity.extLineRotation), 52, 0);
        if (entity instanceof DimensionLinear) valueOr('rotation', degrees(entity.rotation), 50, 0);
      } else if (entity instanceof DimensionAngular3Pt) {
        const angular = subclass(dxf, 'AcDb3PointAngularDimension');
        pointOf(angular, 'first point', entity.firstPoint, 13);
        pointOf(angular, 'second point', entity.secondPoint, 14);
        pointOf(angular, 'angle vertex', entity.angleVertex, 15);
      } else if (entity instanceof DimensionAngular2Line) {
        const angular = subclass(dxf, 'AcDb2LineAngularDimension');
        pointOf(angular, 'first point', entity.firstPoint, 13);
        pointOf(angular, 'second point', entity.secondPoint, 14);
        pointOf(angular, 'angle vertex', entity.angleVertex, 15);
        pointOf(angular, 'dimension arc', entity.dimensionArc, 16);
      } else if (entity instanceof DimensionDiameter || entity instanceof DimensionRadius) {
        const radial = subclass(dxf, entity instanceof DimensionDiameter ? 'AcDbDiametricDimension' : 'AcDbRadialDimension');
        pointOf(radial, 'angle vertex', entity.angleVertex, 15);
        value('leader length', entity.leaderLength, num(radial, 40));
      } else if (entity instanceof DimensionOrdinate) {
        const ordinate = subclass(dxf, 'AcDbOrdinateDimension');
        pointOf(ordinate, 'feature location', entity.featureLocation, 13);
        pointOf(ordinate, 'leader endpoint', entity.leaderEndpoint, 14);
      } else {
        diffs.push(`a ${entity.constructor.name} the comparison does not have`);
      }
      break;
    }
    case 'LEADER': {
      if (!(entity instanceof Leader)) return ['not a Leader'];
      const present = comparer(dxf, diffs);
      if (entity.style?.name !== str(dxf, 3).trim()) diffs.push(`style ${entity.style?.name} != ${str(dxf, 3)}`);
      // The twins write 71 only when the arrowhead is off: sample_AC1015's LEADER 512 has it on in the DWG, no 71 in the
      // twin.
      valueOr('arrowhead', Number(entity.arrowHeadEnabled), 71, 1);
      valueOr('path type', entity.pathType, 72, 0);
      present.value('creation type', entity.creationType, 73);
      present.value('hook line direction', entity.hookLineDirection, 74);
      // An R2010+ DWG has no annotation box; its twin's comes from the annotation.
      if (version < 'AC1024') {
        present.value('text height', entity.textHeight, 40);
        present.value('text width', entity.textWidth, 41);
      }
      normal(entity.normal);
      present.point('horizontal direction', entity.horizontalDirection, 211);
      present.point('block offset', entity.blockOffset, 212);
      present.point('annotation offset', entity.annotationOffset, 213);
      present.reference('annotation', entity.associatedAnnotation, 340);
      const count = num(dxf, 76);
      // A leader with a hook line (75 = 1) has one vertex more in the twin, the hook line's start before the last, which
      // the DWG leaves to the reader: sample_AC1015's LEADER 512 has 3 vertices, its twin 4, the third 2.5 (the
      // style's arrow size) back along the horizontal direction from the last.
      const hook = num(dxf, 75) === 1 && count === entity.vertices.length + 1;
      if (entity.vertices.length !== count && !hook) return [...diffs, `${entity.vertices.length} vertices != ${count}`];
      entity.vertices.forEach((vertex, i) => point(`vertex ${i}`, vertex, 10, hook && i === entity.vertices.length - 1 ? i + 1 : i));
      if (hook) {
        const last = entity.vertices[entity.vertices.length - 1];
        const along = [num(dxf, 10, count - 2) - last.x, num(dxf, 20, count - 2) - last.y, num(dxf, 30, count - 2) - last.z];
        const d = entity.horizontalDirection;
        const cross = [along[1] * d.z - along[2] * d.y, along[2] * d.x - along[0] * d.z, along[0] * d.y - along[1] * d.x];
        if (cross.some(c => Math.abs(c) > 1e-9 * Math.max(1, Math.hypot(...along)))) diffs.push(`hook line ${along} not along ${d.x},${d.y},${d.z}`);
      }
      break;
    }
    case 'TOLERANCE': {
      if (!(entity instanceof Tolerance)) return ['not a Tolerance'];
      point('insertion point', entity.insertionPoint, 10);
      comparer(dxf, diffs).point('direction', entity.direction, 11);
      normal(entity.normal);
      const text = caretDecoded(str(dxf, 1));
      if (entity.text !== text) diffs.push(`text ${shown(entity.text)} != ${shown(text)}`);
      if (entity.style?.name !== str(dxf, 3).trim()) diffs.push(`style ${entity.style?.name} != ${str(dxf, 3)}`);
      break;
    }
    case 'SHAPE':
      if (!(entity instanceof Shape)) return ['not a Shape'];
      point('insertion point', entity.insertionPoint, 10);
      value('size', entity.size, num(dxf, 40));
      valueOr('relative x scale', entity.relativeXScale, 41, 1);
      valueOr('rotation', degrees(entity.rotation), 50, 0);
      valueOr('oblique angle', degrees(entity.obliqueAngle), 51, 0);
      valueOr('thickness', entity.thickness, 39, 0);
      normal(entity.normal);
      // The twin names the shape (DXF 2) where the DWG numbers it, so only the shape file is checked.
      if (!entity.shapeStyle) diffs.push('no shape file');
      break;
    case 'MLINE':
      if (!(entity instanceof MLine)) return ['not an MLine'];
      diffs.push(...inOrder(dxf, 'AcDbMline', cursor => mLineDifferences(entity, cursor)));
      break;
    case 'VIEWPORT': {
      if (!(entity instanceof Viewport)) return ['not a Viewport'];
      const present = comparer(dxf, diffs);
      point('center', entity.center, 10);
      value('width', entity.width, num(dxf, 40));
      value('height', entity.height, num(dxf, 41));
      value('id', entity.id(), num(dxf, 69));
      present.point('view center', entity.viewCenter, 12);
      present.point('snap base', entity.snapBase, 13);
      present.point('snap spacing', entity.snapSpacing, 14);
      present.point('grid spacing', entity.gridSpacing, 15);
      present.point('view direction', entity.viewDirection, 16);
      present.point('view target', entity.viewTarget, 17);
      present.value('lens length', entity.lensLength, 42);
      present.value('front clip plane', entity.frontClipPlane, 43);
      present.value('back clip plane', entity.backClipPlane, 44);
      present.value('view height', entity.viewHeight, 45);
      present.value('snap angle', degrees(entity.snapAngle), 50);
      present.value('twist angle', degrees(entity.twistAngle), 51);
      present.value('major grid line frequency', entity.majorGridLineFrequency, 61);
      present.value('circle zoom percent', entity.circleZoomPercent, 72);
      present.value('status', entity.status, 90);
      present.text('style sheet', entity.styleSheetName, 1);
      present.value('render mode', entity.renderMode, 281);
      present.value('UCS per viewport', entity.ucsPerViewport, 71);
      present.value('display UCS icon', entity.displayUcsIcon, 74);
      present.point('UCS origin', entity.ucsOrigin, 110);
      present.point('UCS x axis', entity.ucsXAxis, 111);
      present.point('UCS y axis', entity.ucsYAxis, 112);
      present.value('UCS orthographic type', entity.ucsOrthographicType, 79);
      present.value('elevation', entity.elevation, 146);
      present.value('shade plot mode', entity.shadePlotMode, 170);
      present.value('default lighting', entity.useDefaultLighting, 292);
      present.value('default lighting type', entity.defaultLightingType, 282);
      present.value('brightness', entity.brightness, 141);
      present.value('contrast', entity.contrast, 142);
      present.color('ambient light color', entity.ambientLightColor, 63, 421);
      present.reference('boundary', entity.boundary, 340);
      present.reference('named UCS', entity.namedUcs, 345);
      present.reference('base UCS', entity.baseUcs, 346);
      const frozen = (dxf.codes.get(331) ?? []).map(h => parseInt(h.trim(), 16));
      const actual = entity.frozenLayers.map(layer => layer.handle);
      if (actual.join() !== frozen.join()) diffs.push(`frozen layers ${actual} != ${frozen}`);
      break;
    }
    case 'HATCH':
      if (!(entity instanceof Hatch)) return ['not a Hatch'];
      diffs.push(...inOrder(dxf, 'AcDbHatch', cursor => hatchDifferences(entity, cursor)));
      break;
    case 'IMAGE':
    case 'WIPEOUT': {
      if (!(entity instanceof CadWipeoutBase) || (dxf.type === 'IMAGE') !== entity instanceof RasterImage) {
        return [`not an ${dxf.type}`];
      }
      const sub = subclass(dxf, dxf.type === 'IMAGE' ? 'AcDbRasterImage' : 'AcDbWipeout');
      const present = comparer(sub, diffs);
      present.value('class version', entity.classVersion, 90);
      pointOf(sub, 'insert point', entity.insertPoint, 10);
      pointOf(sub, 'u vector', entity.uVector, 11);
      pointOf(sub, 'v vector', entity.vVector, 12);
      pointOf(sub, 'size', entity.size, 13);
      present.value('flags', entity.flags, 70);
      present.value('clipping state', entity.clippingState, 280);
      present.value('brightness', entity.brightness, 281);
      present.value('contrast', entity.contrast, 282);
      present.value('fade', entity.fade, 283);
      present.value('clip mode', entity.clipMode, 290);
      present.value('clip type', entity.clipType(), 71);
      present.reference('definition', entity.definition, 340);
      present.reference('definition reactor', entity.definitionReactor, 360);
      // The twin may close a polygonal boundary by repeating its first vertex, which the DWG does not store
      // (sample_AC1015's WIPEOUT 44D: four vertices in the DWG, five in the twin, the fifth (−0.5, 0.5) again).
      let count = num(sub, 91);
      const closedByTwin =
        count === entity.clipBoundaryVertices.length + 1 &&
        count > 3 &&
        num(sub, 14, count - 1) === num(sub, 14, 0) &&
        num(sub, 24, count - 1) === num(sub, 24, 0);
      if (closedByTwin) count--;
      if (entity.clipBoundaryVertices.length !== count) return [...diffs, `${entity.clipBoundaryVertices.length} boundary vertices != ${count}`];
      entity.clipBoundaryVertices.forEach((vertex, i) => pointOf(sub, `boundary vertex ${i}`, vertex, 14, i));
      break;
    }
    case 'PDFUNDERLAY': {
      if (!(entity instanceof PdfUnderlay)) return ['not a PdfUnderlay'];
      const sub = subclass(dxf, 'AcDbUnderlayReference');
      const present = comparer(sub, diffs);
      present.reference('definition', entity.definition, 340);
      pointOf(sub, 'insert point', entity.insertPoint, 10);
      // The scales, rotation and normal are written when they are not their defaults.
      valueOr('x scale', entity.xScale, 41, 1);
      valueOr('y scale', entity.yScale, 42, 1);
      valueOr('z scale', entity.zScale, 43, 1);
      valueOr('rotation', degrees(entity.rotation), 50, 0);
      normal(entity.normal);
      present.value('flags', entity.flags, 280);
      present.value('contrast', entity.contrast, 281);
      present.value('fade', entity.fade, 282);
      const vertices = sub.codes.get(11)?.length ?? 0;
      if (entity.clipBoundaryVertices.length !== vertices) return [...diffs, `${entity.clipBoundaryVertices.length} boundary vertices != ${vertices}`];
      entity.clipBoundaryVertices.forEach((vertex, i) => pointOf(sub, `boundary vertex ${i}`, vertex, 11, i));
      break;
    }
    case 'MESH':
      if (!(entity instanceof Mesh)) return ['not a Mesh'];
      diffs.push(...inOrder(dxf, 'AcDbSubDMesh', cursor => meshDifferences(entity, cursor)));
      break;
    case 'MULTILEADER':
      if (!(entity instanceof MultiLeader)) return ['not a MultiLeader'];
      diffs.push(...inOrder(dxf, 'AcDbMLeader', cursor => mLeaderDifferences(entity, cursor, version < 'AC1018')));
      break;
    case 'ACAD_TABLE':
      if (!(entity instanceof TableEntity)) return ['not a TableEntity'];
      point('insert', entity.insertPoint, 10);
      diffs.push(...tableEntityDifferences(entity, subclass(dxf, 'AcDbTable'), version >= 'AC1024', blockNames, blocks));
      break;
    case '3DSOLID':
    case 'REGION':
    case 'BODY': {
      if (!(entity instanceof ModelerGeometry) || entity.objectName() !== dxf.type) return [`not a ${dxf.type}`];
      const sub = subclass(dxf, 'AcDbModelerGeometry');
      comparer(sub, diffs).value('modeler format version', entity.modelerFormatVersion, 70);
      // R2013+: the GUID, in braces.
      if (sub.codes.has(2)) {
        const guid = str(sub, 2).trim().toLowerCase();
        if (`{${entity.guid}}` !== guid) diffs.push(`guid ${entity.guid} != ${guid}`);
      }
      diffs.push(...acisDifferences(entity, sub, storedAcis.get(dxf.handle)));
      break;
    }
  }
  return diffs;
}

// A table against its twin's AcDbTable groups. The twin writes the older format in every version: the grid, then each
// cell from its 171, with the groups its override flags (177) name. From R2010 the DWG has the table content instead,
// so a cell's merge comes from the merged ranges and its text from its value, and the older format's cell flags and
// overrides are not compared.
function tableEntityDifferences(
  t: TableEntity,
  sub: DxfEntity,
  content: boolean,
  blockNames: Map<number, string>,
  blocks: Map<string, { entities: Entity[] }>,
): string[] {
  const diffs: string[] = [];
  const { value, point, count } = differ(diffs);
  const pairs = sub.pairs.filter(([code]) => code < 1000);
  const first = pairs.findIndex(([code]) => code === 171);
  const head = new GroupCursor(first < 0 ? pairs : pairs.slice(0, first));
  try {
    head.optional(280);
    value('style', t.style.handle, parseInt(head.text(342).trim(), 16));
    value('block', t.block?.handle ?? 0, parseInt(head.text(343).trim(), 16));
    point('horizontal direction', t.horizontalDirection, head.xyz(11));
    // From R2010 the DWG holds no value flag; its unknown BS there (unknownFlags) is not the DXF's 90 (A35's is 6).
    const valueFlag = head.num(90);
    if (!content) value('value flag', t.valueFlag, valueFlag);
    const rows = head.num(91);
    const columns = head.num(92);
    count('rows', t.rows().length, rows);
    count('columns', t.columns().length, columns);
    // The table's overrides of its style, which the reader reads and does not keep, as ACadSharp.
    for (const code of [93, 94, 95, 96, 40, 41, 140]) while (head.peek() === code) head.num(code);
    for (let r = 0; r < rows; r++) value(`row ${r} height`, t.rows()[r].height, head.num(141));
    for (let c = 0; c < columns; c++) value(`column ${c} width`, t.columns()[c].width, head.num(142));
    if (!head.atEnd()) diffs.push(`groups left from ${head.peek()}`);
  } catch (error) {
    return [...diffs, (error as Error).message];
  }
  // Each cell's groups, by code.
  const cells: Map<number, string[]>[] = [];
  for (const [code, text] of first < 0 ? [] : pairs.slice(first)) {
    if (code === 171) cells.push(new Map());
    const cell = cells[cells.length - 1];
    cell.set(code, [...(cell.get(code) ?? []), text]);
  }
  const columns = t.columns().length;
  if (cells.length !== t.rows().length * columns) return [...diffs, `${t.rows().length * columns} cells != ${cells.length}`];
  // A cell's merge from the merged ranges: the first cell of a range spans it, the others are merged into it.
  const mergeOf = (r: number, c: number) => {
    for (const m of t.mergedCellRanges()) {
      if (r < m.topRowIndex || r > m.bottomRowIndex || c < m.leftColumnIndex || c > m.rightColumnIndex) continue;
      if (r !== m.topRowIndex || c !== m.leftColumnIndex) return { merged: 1, width: 1, height: 1 };
      return { merged: 0, width: m.rightColumnIndex - m.leftColumnIndex + 1, height: m.bottomRowIndex - m.topRowIndex + 1 };
    }
    return { merged: 0, width: 1, height: 1 };
  };
  const indexColor = (label: string, actual: Color, expected: number) => {
    if (colorText(actual) !== `index ${expected}`) diffs.push(`${label} ${colorText(actual)} != index ${expected}`);
  };
  cells.forEach((groups, i) => {
    const r = Math.floor(i / columns);
    const c = i % columns;
    const at = `cell ${r},${c}`;
    const cell = t.cell(r, c);
    const g = (code: number) => Number(groups.get(code)?.[0] ?? 'NaN');
    const text = (code: number) => groups.get(code)?.[0];
    const shownValue = (data: { tag: string; value: unknown } | null | undefined) =>
      data == null ? '(none)' : data.tag === 'CadValueString' ? (data.value as string) : `${data.tag} ${data.value}`;
    if (content) {
      const merge = mergeOf(r, c);
      value(`${at} merged`, merge.merged, g(173));
      value(`${at} width`, merge.width, g(175));
      value(`${at} height`, merge.height, g(176));
      // A cell without content (one merged into another) has an empty value in the twin: flags with bit 1, type 0.
      const cellContent = cell.contents[0];
      if (!cellContent) {
        if ((g(93) & 1) === 0 || g(90) !== 0) diffs.push(`${at} has no content, the twin a value of type ${g(90)}`);
        return;
      }
      // A block content (4) keeps its block, which the twin has in 340 with an empty value. The block is compared by
      // name: the twin regenerates an anonymous block under a new handle (sample_AC1024's table A35, cell 1,4: *U25 is
      // E9E in the DWG, 1318 in the twin).
      const blockName = (x: { cadValue: { value: unknown } }) => {
        const block = x.cadValue.value as { tag: string; value: unknown } | null;
        return block?.tag === 'CadValueObject' && block.value instanceof TableEntry ? block.value.name : '(none)';
      };
      const twinBlock = blockNames.get(parseInt(text(340) ?? '0', 16)) ?? '(none)';
      // The content is the round-trip one (documentbuilder.pg, applyRoundTripTables). A cell with several contents is
      // one anonymous block of them in the twin's older format, as in the DWG's own: cell 1,4's two my_block contents
      // and its text are *U25, two INSERTs of my_block and an MTEXT.
      if (cell.contents.length > 1) {
        const held = (blocks.get(twinBlock)?.entities ?? [])
          .map(e => (e instanceof Insert ? `block ${e.block?.name}` : e instanceof MText ? `text ${e.value}` : e.constructor.name))
          .sort();
        const contents = cell.contents
          .map(x => (x.contentType === 4 ? `block ${blockName(x)}` : `text ${shownValue(x.cadValue.value)}`))
          .sort();
        if (JSON.stringify(held) !== JSON.stringify(contents)) diffs.push(`${at} ${contents.join(', ')} != ${twinBlock} ${held.join(', ')}`);
        return;
      }
      if (cellContent.contentType === 4) {
        const found = blockName(cellContent);
        if (found !== twinBlock) diffs.push(`${at} block ${found} != ${twinBlock}`);
        return;
      }
      const cadValue = cellContent.cadValue;
      // A double's value is the cell's last 140; a text cell's first 140 is its text height.
      if (cadValue.value?.tag === 'CadValueDouble') {
        const heights = groups.get(140) ?? [];
        value(`${at} value`, cadValue.value.value, Number(heights[heights.length - 1] ?? 'NaN'));
      }
      value(`${at} value flags`, cadValue.flags, g(93));
      value(`${at} value type`, cadValue.valueType, g(90));
      value(`${at} value units`, cadValue.units, g(94));
      if (groups.has(1) && shownValue(cadValue.value) !== text(1)) {
        diffs.push(`${at} value ${shown(shownValue(cadValue.value))} != ${shown(text(1) ?? '')}`);
      }
      if (cadValue.format !== (text(300) ?? '')) diffs.push(`${at} format ${shown(cadValue.format)} != ${shown(text(300) ?? '')}`);
      if (cadValue.formattedValue !== (text(302) ?? '')) {
        diffs.push(`${at} formatted ${shown(cadValue.formattedValue)} != ${shown(text(302) ?? '')}`);
      }
      return;
    }
    value(`${at} type`, cell.type, g(171));
    value(`${at} edge flags`, cell.edgeFlags, g(172));
    value(`${at} merged`, cell.mergedValue, g(173));
    value(`${at} autofit`, cell.autoFit, g(174));
    value(`${at} width`, cell.borderWidth, g(175));
    value(`${at} height`, cell.borderHeight, g(176));
    const style = cell.styleOverride;
    // 177 is a 16-bit group, so the twin has the low 16 bits of the flags, sign-extended: sample_AC1015's table 528,
    // cell 4,2 has 0x2EEE0 in the DWG and -4384 (0xEEE0) in the twin. R2007's twin writes all 32 bits as 91 instead
    // (table 528, cell 4,0: 419439, 0x6666F, where R2004's has 177 26223). The overrides are found by the DWG's flags.
    const flags = style.overrideFlags;
    if (groups.has(91)) value(`${at} override flags`, flags, g(91));
    else value(`${at} override flags`, flags & 0xffff, g(177) & 0xffff);
    value(`${at} virtual edge`, cell.virtualEdgeFlag, g(178));
    value(`${at} rotation`, degrees(cell.rotation), g(145));
    if (groups.has(1)) {
      const found = shownValue(cell.contents[0]?.cadValue.value);
      if (found !== caretDecoded(text(1) ?? '')) diffs.push(`${at} text ${shown(found)} != ${shown(caretDecoded(text(1) ?? ''))}`);
    }
    if (flags & 0x01) value(`${at} alignment`, style.cellAlignment, g(170));
    if (flags & 0x02) value(`${at} fill`, style.isFillColorOn, g(283));
    if (flags & 0x04) indexColor(`${at} background`, style.backgroundColor, g(63));
    if (flags & 0x08) indexColor(`${at} content color`, style.contentColor, g(64));
    if (flags & 0x10 && (style.textStyle?.name ?? '') !== text(7)) {
      diffs.push(`${at} text style ${style.textStyle?.name} != ${text(7)}`);
    }
    if (flags & 0x20) value(`${at} text height`, style.textHeight, g(140));
    const borders: [string, TableCellBorder, number, number][] = [
      ['top', style.topBorder, 0x40, 9],
      ['right', style.rightBorder, 0x80, 5],
      ['bottom', style.bottomBorder, 0x100, 6],
      ['left', style.leftBorder, 0x200, 8],
    ];
    // AutoCAD leaves a visibility override out of the twin (sample_AC1015's table 528, cell 4,0: bit 0x4000 and no
    // 289), so it is compared when the twin has it.
    for (const [side, border, bit, last] of borders) {
      if (flags & bit) indexColor(`${at} ${side} color`, border.color, g(60 + last));
      if (flags & (bit << 4)) value(`${at} ${side} line weight`, border.lineWeight, g(270 + last));
      if (flags & (bit << 8) && groups.has(280 + last)) value(`${at} ${side} visible`, !border.isInvisible, g(280 + last));
    }
  });
  return diffs;
}

// A table style against its twin's AcDbTableStyle groups, which have the older format in every version: the data, title
// and header row styles, each with its six borders (top, horizontal inside, bottom, left, vertical inside, right). From
// R2010 the DWG has cell styles instead, whose alignment and text color are their content format's.
function tableStyleDifferences(s: TableStyle, c: GroupCursor, content: boolean): string[] {
  const diffs: string[] = [];
  const { value } = differ(diffs);
  const indexColor = (label: string, actual: Color, expected: number) => {
    if (colorText(actual) !== `index ${expected}`) diffs.push(`${label} ${colorText(actual)} != index ${expected}`);
  };
  c.optional(280);
  const description = c.text(3);
  if (s.description !== description) diffs.push(`description ${shown(s.description)} != ${shown(description)}`);
  value('flow direction', s.flowDirection, c.num(70));
  value('flags', s.flags, c.num(71));
  value('horizontal margin', s.horizontalCellMargin, c.num(40));
  value('vertical margin', s.verticalCellMargin, c.num(41));
  value('suppress title', s.suppressTitle, c.num(280));
  value('suppress header', s.suppressHeaderRow, c.num(281));
  const rows: [string, TableCellStyle][] = [
    ['data', s.dataCellStyle],
    ['title', s.titleCellStyle],
    ['header', s.headerCellStyle],
  ];
  for (const [label, style] of rows) {
    const textStyle = c.text(7);
    if ((style.textStyle?.name ?? '') !== textStyle) diffs.push(`${label} text style ${style.textStyle?.name} != ${textStyle}`);
    value(`${label} text height`, style.textHeight, c.num(140));
    value(`${label} alignment`, content ? style.alignment : style.cellAlignment, c.num(170));
    indexColor(`${label} text color`, content ? style.color : style.textColor, c.num(62));
    // From R2010 a fill of no color is the CMC method 0xC8 (None): sample_AC1024's TABLESTYLE 87 has 46 colors
    // C8000000, which the port reads as index 257, AutoCAD's "None", as the twin's round-trip cell styles write it
    // (ACadSharp reads RGB 0,0,0). The twin's older-format rows write index 7.
    const fill = c.num(63);
    if (!(content && colorText(style.backgroundColor) === 'index 257' && fill === 7)) {
      indexColor(`${label} fill color`, style.backgroundColor, fill);
    }
    const fillOn = c.num(283);
    if (!content) value(`${label} fill on`, style.isFillColorOn, fillOn);
    if (c.peek() === 90) {
      value(`${label} data type`, style.valueDataType, c.num(90));
      value(`${label} unit type`, style.valueUnitType, c.num(91));
      const format = c.text(1);
      if (style.valueFormatString !== format) diffs.push(`${label} format ${shown(style.valueFormatString)} != ${shown(format)}`);
    }
    const borders = [
      style.topBorder,
      style.horizontalInsideBorder,
      style.bottomBorder,
      style.leftBorder,
      style.verticalInsideBorder,
      style.rightBorder,
    ];
    borders.forEach((border, i) => {
      value(`${label} border ${i} line weight`, border.lineWeight, c.num(274 + i));
      value(`${label} border ${i} visible`, !border.isInvisible, c.num(284 + i));
      indexColor(`${label} border ${i} color`, border.color, c.num(64 + i));
    });
  }
  return diffs;
}

// A color as DXF writes a CMC's raw value: 0xC0 ByLayer, 0xC1 ByBlock, 0xC2 an RGB, else an index.
function rawColorText(raw: number): string {
  const value = raw >>> 0;
  const method = value >>> 24;
  if (method === 0xc0) return 'index 256';
  if (method === 0xc1) return 'index 0';
  if (method === 0xc2) return `RGB ${value & 0xffffff}`;
  return `index ${value & 0xff}`;
}
const colorText = (color: Color) => (color.isTrueColor ? `RGB ${rgbOf(color)}` : `index ${color.index}`);

// A multileader against its twin's AcDbMLeader groups, in the twin's order: the context (its content, base and leader
// roots, each root's lines), then the multileader's own properties. Before R2004 a DWG color is an index only, so an RGB
// in the twin is not compared with it: sample_AC1015's MULTILEADERs B22–B24 have background index 9 against the twin's
// RGB 200,200,200.
function mLeaderDifferences(m: MultiLeader, c: GroupCursor, indexOnly: boolean): string[] {
  const diffs: string[] = [];
  const { value, point, count } = differ(diffs);
  const color = (label: string, actual: Color, code: number) => {
    const expected = rawColorText(c.num(code));
    if (indexOnly && expected.startsWith('RGB') && !actual.isTrueColor) return;
    if (colorText(actual) !== expected) diffs.push(`${label} ${colorText(actual)} != ${expected}`);
  };
  const handle = (label: string, actual: { handle: number } | null | undefined, code: number) =>
    value(label, actual?.handle ?? 0, parseInt(c.text(code).trim(), 16));
  c.optional(270);
  c.text(300);
  const x = m.contextData;
  value('context scale', x.scaleFactor, c.num(40));
  point('content base point', x.contentBasePoint, c.xyz(10));
  value('text height', x.textHeight, c.num(41));
  value('context arrowhead size', x.arrowheadSize, c.num(140));
  value('landing gap', x.landingGap, c.num(145));
  value('context left attachment', x.textLeftAttachment, c.num(174));
  value('context right attachment', x.textRightAttachment, c.num(175));
  value('context text alignment', x.textAlignment, c.num(176));
  value('context block connection', x.blockContentConnection, c.num(177));
  value('has text', x.hasTextContents, c.num(290));
  if (x.hasTextContents) {
    const label = caretDecoded(c.text(304));
    if (x.textLabel !== label) diffs.push(`text label ${shown(x.textLabel)} != ${shown(label)}`);
    point('text normal', x.textNormal, c.xyz(11));
    handle('context text style', x.textStyle, 340);
    point('text location', x.textLocation, c.xyz(12));
    point('text direction', x.direction, c.xyz(13));
    value('text rotation', x.textRotation, c.num(42));
    value('boundary width', x.boundaryWidth, c.num(43));
    value('boundary height', x.boundaryHeight, c.num(44));
    value('line spacing factor', x.lineSpacingFactor, c.num(45));
    value('line spacing', x.lineSpacing, c.num(170));
    color('context text color', x.textColor, 90);
    value('context attachment point', x.textAttachmentPoint, c.num(171));
    value('flow direction', x.flowDirection, c.num(172));
    color('background color', x.backgroundFillColor, 91);
    value('background scale', x.backgroundScaleFactor, c.num(141));
    value('background transparency', x.backgroundTransparency, c.num(92));
    value('background fill', x.backgroundFillEnabled, c.num(291));
    value('mask fill', x.backgroundMaskFillOn, c.num(292));
    value('column type', x.columnType, c.num(173));
    value('text height automatic', x.textHeightAutomatic, c.num(293));
    value('column width', x.columnWidth, c.num(142));
    value('column gutter', x.columnGutter, c.num(143));
    value('column flow reversed', x.columnFlowReversed, c.num(294));
    const sizes: number[] = [];
    while (c.peek() === 144) sizes.push(c.num(144));
    count('column sizes', x.columnSizes.length, sizes.length);
    sizes.forEach((size, i) => value(`column size ${i}`, x.columnSizes[i], size));
    value('word break', x.wordBreak, c.num(295));
  }
  value('has block', x.hasContentsBlock, c.num(296));
  if (x.hasContentsBlock) {
    handle('context block', x.blockContent, 341);
    point('block normal', x.blockContentNormal, c.xyz(14));
    point('block location', x.blockContentLocation, c.xyz(15));
    point('block scale', x.blockContentScale, c.xyz(16));
    value('block rotation', x.blockContentRotation, c.num(46));
    color('context block color', x.blockContentColor, 93);
    for (let i = 0; i < 16; i++) value(`matrix ${i}`, x.transformationMatrix[i], c.num(47));
  }
  point('base point', x.basePoint, c.xyz(110));
  point('base direction', x.baseDirection, c.xyz(111));
  point('base vertical', x.baseVertical, c.xyz(112));
  value('normal reversed', x.normalReversed, c.num(297));
  let r = 0;
  for (; c.peek() === 302; r++) {
    c.text(302);
    const root = x.leaderRoots[r];
    if (!root) throw new Error(`${x.leaderRoots.length} leader roots, the twin has more`);
    value(`root ${r} content valid`, root.contentValid, c.num(290));
    value(`root ${r} unknown`, root.unknown, c.num(291));
    point(`root ${r} connection`, root.connectionPoint, c.xyz(10));
    point(`root ${r} direction`, root.direction, c.xyz(11));
    let p = 0;
    for (; c.peek() === 12; p++) {
      point(`root ${r} break start ${p}`, root.breakStartEndPointsPairs[p]?.startPoint ?? { x: NaN, y: NaN }, c.xyz(12));
      point(`root ${r} break end ${p}`, root.breakStartEndPointsPairs[p]?.endPoint ?? { x: NaN, y: NaN }, c.xyz(13));
    }
    count(`root ${r} break pairs`, root.breakStartEndPointsPairs.length, p);
    value(`root ${r} index`, root.leaderIndex, c.num(90));
    value(`root ${r} landing distance`, root.landingDistance, c.num(40));
    let l = 0;
    for (; c.peek() === 304; l++) {
      c.text(304);
      const line = root.lines[l];
      if (!line) throw new Error(`${root.lines.length} lines in root ${r}, the twin has more`);
      let v = 0;
      for (; c.peek() === 10; v++) point(`root ${r} line ${l} point ${v}`, line.points[v] ?? { x: NaN, y: NaN }, c.xyz(10));
      count(`root ${r} line ${l} points`, line.points.length, v);
      count(`root ${r} line ${l} breaks`, line.breakInfoEntries.length, 0);
      value(`root ${r} line ${l} index`, line.index, c.num(91));
      // R2010+: the line's own properties, when the twin writes them.
      if (c.peek() === 170) value(`root ${r} line ${l} path type`, line.pathType, c.num(170));
      if (c.peek() === 92) color(`root ${r} line ${l} color`, line.lineColor, 92);
      if (c.peek() === 340) handle(`root ${r} line ${l} line type`, line.lineType, 340);
      if (c.peek() === 171) value(`root ${r} line ${l} line weight`, line.lineWeight, c.num(171));
      if (c.peek() === 40) value(`root ${r} line ${l} arrowhead size`, line.arrowheadSize, c.num(40));
      if (c.peek() === 341) handle(`root ${r} line ${l} arrowhead`, line.arrowhead, 341);
      if (c.peek() === 93) value(`root ${r} line ${l} override flags`, line.overrideFlags, c.num(93));
      c.text(305);
    }
    count(`root ${r} lines`, root.lines.length, l);
    if (c.peek() === 271) value(`root ${r} attachment direction`, root.textAttachmentDirection, c.num(271));
    c.text(303);
  }
  count('leader roots', x.leaderRoots.length, r);
  if (c.peek() === 272) value('context bottom attachment', x.textBottomAttachment, c.num(272));
  if (c.peek() === 273) value('context top attachment', x.textTopAttachment, c.num(273));
  c.text(301);
  handle('style', m.style, 340);
  value('override flags', m.propertyOverrideFlags, c.num(90));
  value('path type', m.pathType, c.num(170));
  color('line color', m.lineColor, 91);
  handle('line type', m.leaderLineType, 341);
  value('line weight', m.leaderLineWeight, c.num(171));
  value('enable landing', m.enableLanding, c.num(290));
  value('enable dogleg', m.enableDogleg, c.num(291));
  value('landing distance', m.landingDistance, c.num(41));
  if (c.peek() === 342) handle('arrowhead', m.arrowhead, 342);
  else if (m.arrowhead) diffs.push(`arrowhead ${m.arrowhead.handle} != none`);
  value('arrowhead size', m.arrowheadSize, c.num(42));
  value('content type', m.contentType, c.num(172));
  handle('text style', m.textStyle, 343);
  value('left attachment', m.textLeftAttachment, c.num(173));
  value('right attachment', m.textRightAttachment, c.num(95));
  value('text angle', m.textAngle, c.num(174));
  value('text alignment', m.textAlignment, c.num(175));
  color('text color', m.textColor, 92);
  value('text frame', m.textFrame, c.num(292));
  if (c.peek() === 344) handle('block content', m.blockContent, 344);
  else if (m.blockContent) diffs.push(`block content ${m.blockContent.handle} != none`);
  color('block color', m.blockContentColor, 93);
  point('block scale', m.blockContentScale, c.xyz(10));
  value('block rotation', m.blockContentRotation, c.num(43));
  value('block connection', m.blockContentConnection, c.num(176));
  value('annotation scale', m.enableAnnotationScale, c.num(293));
  // The R2007- arrowheads (94, 345), which the reader does not keep.
  while (c.peek() === 94) {
    c.num(94);
    c.text(345);
  }
  let a = 0;
  for (; c.peek() === 330; a++) {
    const attribute = m.blockAttributes[a];
    handle(`attribute ${a} definition`, attribute?.attributeDefinition, 330);
    value(`attribute ${a} index`, attribute?.index ?? NaN, c.num(177));
    value(`attribute ${a} width`, attribute?.width ?? NaN, c.num(44));
    const text = caretDecoded(c.text(302));
    if (attribute?.text !== text) diffs.push(`attribute ${a} text ${shown(attribute?.text ?? '')} != ${shown(text)}`);
  }
  count('block attributes', m.blockAttributes.length, a);
  value('text direction negative', m.textDirectionNegative, c.num(294));
  value('text align in IPE', m.textAligninIPE, c.num(178));
  value('attachment point', m.textAttachmentPoint, c.num(179));
  value('scale factor', m.scaleFactor, c.num(45));
  if (c.peek() === 271) value('attachment direction', m.textAttachmentDirection, c.num(271));
  if (c.peek() === 272) value('bottom attachment', m.textBottomAttachment, c.num(272));
  if (c.peek() === 273) value('top attachment', m.textTopAttachment, c.num(273));
  if (c.peek() === 295) value('extended to text', m.extendedToText, c.num(295));
  return diffs;
}

// AcisEncryption's mirror: 0x9F minus each character from 0x21 to 0x7E.
const mirrored = (text: string) => text.replace(/[\x21-\x7e]/g, c => String.fromCharCode(0x9f - c.charCodeAt(0)));

// SAT text with its header's date emptied: the header's second line is three counted strings (product, ACIS version,
// date), each its length, a blank and the text, and the date the last.
function withoutSatDate(text: string): string {
  const start = text.indexOf('\n') + 1;
  const end = text.indexOf('\n', start);
  if (start === 0 || end < 0) return text;
  const line = text.slice(start, end);
  let at = 0;
  for (let field = 0; field < 2; field++) {
    const blank = line.indexOf(' ', at);
    if (blank < 0) return text;
    at = blank + 1 + Number(line.slice(at, blank)) + 1;
  }
  return `${text.slice(0, start)}${line.slice(0, at)}0  ${text.slice(end)}`;
}

// The counted strings of a SAT header's second line: product, ACIS version and date.
function satHeaderStrings(sat: string): string[] {
  const start = sat.indexOf('\n') + 1;
  const line = sat.slice(start, sat.indexOf('\n', start));
  const strings: string[] = [];
  let at = 0;
  while (strings.length < 3) {
    const blank = line.indexOf(' ', at);
    if (blank < 0) break;
    const length = Number(line.slice(at, blank));
    strings.push(line.slice(blank + 1, blank + 1 + length));
    at = blank + 1 + length + 1;
  }
  return strings;
}

// SAB (binary ACIS) data from an R2004+ DWG against the twin's SAT text, which AutoCAD writes from it: the header's
// format version, body count and flags (SAB writes 0 records where SAT counts them) and its product and ACIS version
// strings, and the data must end at SAB's end-of-data marker, which is where the reader cuts them.
function sabDifferences(data: Uint8Array, sat: string): string[] {
  const diffs: string[] = [];
  const bytes = Buffer.from(data);
  const [version, , bodies, flags] = sat.slice(0, sat.indexOf('\n')).trim().split(/ +/).map(Number);
  const header = 'ACIS BinaryFile'.length;
  if (bytes.readInt32LE(header) !== version) diffs.push(`SAB version ${bytes.readInt32LE(header)} != ${version}`);
  if (bytes.readInt32LE(header + 8) !== bodies) diffs.push(`SAB bodies ${bytes.readInt32LE(header + 8)} != ${bodies}`);
  if (bytes.readInt32LE(header + 12) !== flags) diffs.push(`SAB flags ${bytes.readInt32LE(header + 12)} != ${flags}`);
  // Each string is tagged 7, its one-byte length and the text.
  let at = header + 16;
  const [product, acisVersion] = satHeaderStrings(sat);
  for (const [name, expected] of [['product', product], ['ACIS version', acisVersion]] as const) {
    const text = bytes[at] === 7 ? bytes.toString('latin1', at + 2, at + 2 + bytes[at + 1]) : `tag ${bytes[at]}`;
    if (text !== expected) diffs.push(`SAB ${name} ${shown(text)} != ${shown(expected)}`);
    at += 2 + bytes[at + 1];
  }
  const end = bytes.toString('latin1', bytes.length - 21);
  if (end !== '\x0e\x03End\x0e\x02of\x0e\x04ACIS\x0d\x04data' && !end.endsWith('\x0e\x03ASM\x0d\x04data')) {
    diffs.push(`SAB ends ${shown(end)}`);
  }
  return diffs;
}

// The twin's ACIS data from R2013 (its ACDSDATA section), by handle: each ACDSRECORD's ASM_Data column (310 chunks)
// under its AcDbDs::ID column's handle (320).
function acdsAsmData(text: string): Map<number, Uint8Array> {
  const result = new Map<number, Uint8Array>();
  for (const record of dxfRecords(text, (section, type) => section === 'ACDSDATA' && type === 'ACDSRECORD')) {
    let column = '';
    let handle = 0;
    let hex = '';
    for (const [code, value] of record.pairs) {
      if (code === 2) column = value.trim();
      else if (code === 320 && column === 'AcDbDs::ID') handle = parseInt(value.trim(), 16);
      else if (code === 310 && column === 'ASM_Data') hex += value.trim();
    }
    if (handle !== 0 && hex !== '') result.set(handle, new Uint8Array(Buffer.from(hex, 'hex')));
  }
  return result;
}

// The SAT text a modeler geometry read from the DWG against its twin's: a DXF 1 ends a line and a DXF 3 continues
// one, as ACadSharp's DXF reader joins them, and the twin's text is caret-decoded (its mirrored "A" is a caret,
// which DXF writes "^ "), then mirrored. The DWG ends its lines "\r\n", which the DXF's line split cannot keep, so
// they are compared as "\n". From R2013 both keep SAB in their data storage (`stored`, the twin's ACDSDATA): each
// save writes its own header (its date, and R2018's DXF keeps the region in R2013's ACIS format where its DWG has
// ASM's), so they are compared from the asmheader record on.
function acisDifferences(entity: ModelerGeometry, sub: DxfEntity, stored: Uint8Array | undefined): string[] {
  let expected = '';
  for (const [code, value] of sub.pairs) {
    if (code === 1) expected += `${mirrored(caretDecoded(value))}\n`;
    else if (code === 3) expected += mirrored(caretDecoded(value));
  }
  const data = entity.acisData;
  if (stored) {
    const fromHeader = (bytes: Uint8Array | null) => {
      const buffer = Buffer.from(bytes ?? new Uint8Array(0));
      const at = buffer.indexOf('asmheader');
      return at < 0 ? '' : buffer.subarray(at).toString('hex');
    };
    if (expected !== '') return [`ACIS text and stored data both in the twin`];
    if (!data || !entity.isBinaryAcisData()) return [`no SAB data, where the twin stores ${stored.length} bytes`];
    if (data.length !== stored.length) return [`SAB data ${data.length} bytes, the twin stores ${stored.length}`];
    const actual = fromHeader(data);
    return actual !== '' && actual === fromHeader(stored) ? [] : ['SAB data differs from its asmheader on'];
  }
  if (data && entity.isBinaryAcisData()) return sabDifferences(data, expected);
  const actual = data ? Buffer.from(data).toString('latin1').replace(/\r\n/g, '\n') : '';
  if (actual === expected) return [];
  // The twins' SAT headers have an empty date, where sample_AC1015's DWG keeps one ("24 Tue Dec  2 10:27:20 2025 "
  // against "0  ", the rest of its three solids the same byte for byte); the other samples' DWGs have it empty too.
  if (withoutSatDate(expected) === expected && withoutSatDate(actual) === expected) return [];
  let at = 0;
  while (at < actual.length && actual[at] === expected[at]) at++;
  return [
    `ACIS text differs at ${at} of ${actual.length}/${expected.length}: ` +
      `${shown(actual.slice(at, at + 40))} != ${shown(expected.slice(at, at + 40))}`,
  ];
}

function meshDifferences(mesh: Mesh, c: GroupCursor): string[] {
  const diffs: string[] = [];
  const { value, point, count } = differ(diffs);
  value('version', mesh.version, c.num(71));
  value('blend crease', mesh.blendCrease, c.num(72));
  value('subdivision level', mesh.subdivisionLevel, c.num(91));
  count('vertices', mesh.vertices.length, c.num(92));
  mesh.vertices.forEach((vertex, i) => point(`vertex ${i}`, vertex, c.xyz(10)));
  count('face list', mesh.faces.reduce((n, face) => n + face.length + 1, 0), c.num(93));
  mesh.faces.forEach((face, i) => {
    count(`face ${i} vertices`, face.length, c.num(90));
    face.forEach((index, k) => value(`face ${i} index ${k}`, index, c.num(90)));
  });
  count('edges', mesh.edges.length, c.num(94));
  mesh.edges.forEach((edge, i) => {
    value(`edge ${i} start`, edge.start, c.num(90));
    value(`edge ${i} end`, edge.end, c.num(90));
  });
  const creases = c.num(95);
  mesh.edges.slice(0, creases).forEach((edge, i) => value(`edge ${i} crease`, edge.crease ?? NaN, c.num(140)));
  if (mesh.edges.filter(edge => edge.crease !== null && edge.crease !== undefined).length !== creases) {
    diffs.push(`creases != ${creases}`);
  }
  // The overridden subentities, which the DWG reader drops.
  c.optional(90);
  return diffs;
}

// The groups of a record's subclass in order, for the entities whose codes repeat by position (MLINE, HATCH); the
// extended data after them is left out.
class GroupCursor {
  private readonly pairs: [number, string][];
  private index = 0;

  constructor(pairs: [number, string][]) {
    this.pairs = pairs;
  }

  peek(): number | undefined {
    return this.pairs[this.index]?.[0];
  }

  text(code: number): string {
    const pair = this.pairs[this.index];
    if (!pair || pair[0] !== code) throw new Error(`group ${code} expected as the ${this.index}th, found ${pair?.[0]}`);
    this.index++;
    return pair[1];
  }

  num(code: number): number {
    return Number(this.text(code));
  }

  // The group when it comes next, else undefined.
  optional(code: number): number | undefined {
    return this.peek() === code ? this.num(code) : undefined;
  }

  xy(code: number) {
    return { x: this.num(code), y: this.num(code + 10) };
  }

  xyz(code: number) {
    return { x: this.num(code), y: this.num(code + 10), z: this.num(code + 20) };
  }

  atEnd(): boolean {
    return this.index >= this.pairs.length;
  }
}

// Runs an in-order comparison of a subclass; a group out of place ends it, as one difference.
function inOrder(dxf: DxfEntity, marker: string, compare: (cursor: GroupCursor) => string[]): string[] {
  const cursor = new GroupCursor(subclass(dxf, marker).pairs.filter(([code]) => code < 1000));
  try {
    const diffs = compare(cursor);
    if (!cursor.atEnd()) diffs.push(`groups left from ${cursor.peek()}`);
    return diffs;
  } catch (error) {
    return [(error as Error).message];
  }
}

// What differs, as differences() says it, for the comparisons in order.
function differ(diffs: string[]) {
  const value = (label: string, actual: number | boolean, expected: number) => {
    if (!close(Number(actual), expected)) diffs.push(`${label} ${Number(actual)} != ${expected}`);
  };
  const point = (label: string, actual: { x: number; y: number; z?: number }, expected: { x: number; y: number; z?: number }) => {
    if (!close(actual.x, expected.x) || !close(actual.y, expected.y) || !close(actual.z ?? 0, expected.z ?? 0)) {
      diffs.push(`${label} ${actual.x},${actual.y},${actual.z ?? 0} != ${expected.x},${expected.y},${expected.z ?? 0}`);
    }
  };
  const count = (label: string, actual: number, expected: number) => {
    if (actual !== expected) throw new Error(`${actual} ${label} != ${expected}`);
  };
  return { value, point, count };
}

function mLineDifferences(mLine: MLine, c: GroupCursor): string[] {
  const diffs: string[] = [];
  const { value, point, count } = differ(diffs);
  c.text(2);
  value('style', mLine.style?.handle ?? 0, parseInt(c.text(340).trim(), 16));
  value('scale factor', mLine.scaleFactor, c.num(40));
  value('justification', mLine.justification, c.num(70));
  value('flags', mLine.flags, c.num(71));
  count('vertices', mLine.vertices.length, c.num(72));
  const lines = c.num(73);
  point('start point', mLine.startPoint, c.xyz(10));
  point('normal', mLine.normal, c.xyz(210));
  mLine.vertices.forEach((vertex, i) => {
    point(`vertex ${i} position`, vertex.position, c.xyz(11));
    point(`vertex ${i} direction`, vertex.direction, c.xyz(12));
    point(`vertex ${i} miter`, vertex.miter, c.xyz(13));
    count(`vertex ${i} segments`, vertex.segments.length, lines);
    vertex.segments.forEach((segment, j) => {
      count(`vertex ${i} line ${j} parameters`, segment.parameters.length, c.num(74));
      segment.parameters.forEach((parameter, k) => value(`vertex ${i} line ${j} parameter ${k}`, parameter, c.num(41)));
      count(`vertex ${i} line ${j} fill parameters`, segment.areaFillParameters.length, c.num(75));
      segment.areaFillParameters.forEach((parameter, k) => value(`vertex ${i} line ${j} fill ${k}`, parameter, c.num(42)));
    });
  });
  return diffs;
}

function hatchDifferences(hatch: Hatch, c: GroupCursor): string[] {
  const diffs: string[] = [];
  const { value, point, count } = differ(diffs);
  value('elevation', hatch.elevation, c.xyz(10).z);
  point('normal', hatch.normal, c.xyz(210));
  const name = c.text(2).trim();
  if (hatch.pattern.name !== name) diffs.push(`pattern ${hatch.pattern.name} != ${name}`);
  value('solid', hatch.isSolid, c.num(70));
  value('associative', hatch.isAssociative, c.num(71));
  count('paths', hatch.paths.length, c.num(91));
  hatch.paths.forEach((path, p) => {
    const flags = c.num(92);
    value(`path ${p} flags`, path.flags, flags);
    if ((flags & 2) !== 0) {
      const polyline = path.edges[0];
      if (path.edges.length !== 1 || !(polyline instanceof HatchPolylineEdge)) throw new Error(`path ${p} is no polyline`);
      value(`path ${p} has bulge`, polyline.hasBulge(), c.num(72));
      value(`path ${p} closed`, polyline.isClosed, c.num(73));
      count(`path ${p} vertices`, polyline.vertices.length, c.num(93));
      polyline.vertices.forEach((vertex, k) => {
        point(`path ${p} vertex ${k}`, { x: vertex.x, y: vertex.y }, c.xy(10));
        value(`path ${p} bulge ${k}`, vertex.z, c.optional(42) ?? 0);
      });
    } else {
      count(`path ${p} edges`, path.edges.length, c.num(93));
      path.edges.forEach((edge, k) => {
        const label = `path ${p} edge ${k}`;
        value(`${label} type`, edge.edgeType(), c.num(72));
        if (edge instanceof HatchLineEdge) {
          point(`${label} start`, edge.start, c.xy(10));
          point(`${label} end`, edge.end, c.xy(11));
        } else if (edge instanceof HatchArcEdge) {
          point(`${label} center`, edge.center, c.xy(10));
          value(`${label} radius`, edge.radius, c.num(40));
          value(`${label} start angle`, degrees(edge.startAngle), c.num(50));
          value(`${label} end angle`, degrees(edge.endAngle), c.num(51));
          value(`${label} counterclockwise`, edge.counterClockWise, c.num(73));
        } else if (edge instanceof HatchEllipseEdge) {
          point(`${label} center`, edge.center, c.xy(10));
          point(`${label} major axis`, edge.majorAxisEndPoint, c.xy(11));
          value(`${label} ratio`, edge.radiusRatio, c.num(40));
          value(`${label} start angle`, degrees(edge.startAngle), c.num(50));
          value(`${label} end angle`, degrees(edge.endAngle), c.num(51));
          value(`${label} counterclockwise`, edge.counterClockWise, c.num(73));
        } else if (edge instanceof HatchSplineEdge) {
          value(`${label} degree`, edge.degree, c.num(94));
          value(`${label} rational`, edge.isRational, c.num(73));
          value(`${label} periodic`, edge.isPeriodic, c.num(74));
          count(`${label} knots`, edge.knots.length, c.num(95));
          count(`${label} control points`, edge.controlPoints.length, c.num(96));
          edge.knots.forEach((knot, i) => value(`${label} knot ${i}`, knot, c.num(40)));
          edge.controlPoints.forEach((cp, i) => {
            point(`${label} control point ${i}`, { x: cp.x, y: cp.y }, c.xy(10));
            if (edge.isRational) value(`${label} weight ${i}`, cp.z, c.num(42));
          });
          const fits = c.optional(97);
          if (fits !== undefined) {
            count(`${label} fit points`, edge.fitPoints.length, fits);
            edge.fitPoints.forEach((fit, i) => point(`${label} fit point ${i}`, fit, c.xy(11)));
            if (fits > 0) {
              point(`${label} start tangent`, edge.startTangent, c.xy(12));
              point(`${label} end tangent`, edge.endTangent, c.xy(13));
            }
          }
        }
      });
    }
    const handles = c.num(97);
    const expected = Array.from({ length: handles }, () => parseInt(c.text(330).trim(), 16));
    const actual = path.entities.map(e => e.handle);
    if (actual.join() !== expected.join()) diffs.push(`path ${p} entities ${actual} != ${expected}`);
  });
  value('style', hatch.style, c.num(75));
  value('pattern type', hatch.patternType, c.num(76));
  if (!hatch.isSolid) {
    value('pattern angle', degrees(hatch.patternAngle), c.num(52));
    value('pattern scale', hatch.patternScale, c.num(41));
    value('double', hatch.isDouble, c.num(77));
    count('pattern lines', hatch.pattern.lines.length, c.num(78));
    hatch.pattern.lines.forEach((line, i) => {
      value(`line ${i} angle`, degrees(line.angle), c.num(53));
      point(`line ${i} base point`, line.basePoint, { x: c.num(43), y: c.num(44) });
      point(`line ${i} offset`, line.offset, { x: c.num(45), y: c.num(46) });
      count(`line ${i} dashes`, line.dashLengths.length, c.num(79));
      line.dashLengths.forEach((dash, k) => value(`line ${i} dash ${k}`, dash, c.num(49)));
    });
  }
  const pixelSize = c.optional(47);
  if (pixelSize !== undefined) value('pixel size', hatch.pixelSize, pixelSize);
  count('seed points', hatch.seedPoints.length, c.num(98));
  hatch.seedPoints.forEach((seed, i) => point(`seed point ${i}`, seed, c.xy(10)));
  // R2004+ twins write the gradient of a gradient fill only.
  const gradient = hatch.gradientColor;
  const enabled = c.optional(450);
  if (enabled === undefined) {
    if (gradient.enabled) diffs.push('a gradient the twin does not have');
    return diffs;
  }
  value('gradient', gradient.enabled, enabled);
  value('gradient reserved', gradient.reserved, c.num(451));
  value('gradient angle', gradient.angle, c.num(460));
  value('gradient shift', gradient.shift, c.num(461));
  value('single color gradient', gradient.isSingleColorGradient, c.num(452));
  value('gradient tint', gradient.colorTint, c.num(462));
  count('gradient colors', gradient.colors.length, c.num(453));
  gradient.colors.forEach((color, i) => {
    value(`gradient color ${i} value`, color.value, c.num(463));
    const index = c.optional(63);
    const rgb = c.optional(421);
    if (color.color.isTrueColor) value(`gradient color ${i} RGB`, rgbOf(color.color), rgb ?? NaN);
    else value(`gradient color ${i}`, color.color.index, index ?? NaN);
  });
  const gradientName = c.text(470).trim();
  if (gradient.name !== gradientName) diffs.push(`gradient name ${gradient.name} != ${gradientName}`);
  return diffs;
}

const degrees = (radians: number) => (radians * 180) / Math.PI;
// A true color's RGB as DXF writes it (421).
const rgbOf = (color: Color) => (color.r << 16) | (color.g << 8) | color.b;
const handleOf = (dxf: DxfEntity, code: number) => parseInt(str(dxf, code) || '0', 16);

// The comparisons of a record's (or subclass's) codes, each adding what differs to `diffs`. A code the DXF leaves out
// is not compared: AutoCAD writes only some of a dimension style's defaults.
function comparer(dxf: DxfEntity, diffs: string[]) {
  const point =(label: string, actual: { x: number; y: number; z?: number }, code: number) => {
    if (!dxf.codes.has(code)) return;
    const z = dxf.codes.has(code + 20) ? num(dxf, code + 20) : 0;
    const x = num(dxf, code);
    const y = num(dxf, code + 10);
    if (!close(actual.x, x) || !close(actual.y, y) || !close(actual.z ?? 0, z)) {
      diffs.push(`${label} ${actual.x},${actual.y},${actual.z ?? 0} != ${x},${y},${z}`);
    }
  };
  const value = (label: string, actual: number | boolean, code: number, index = 0) => {
    if ((dxf.codes.get(code)?.length ?? 0) <= index) return;
    const expected = num(dxf, code, index);
    if (!close(Number(actual), expected)) diffs.push(`${label} ${Number(actual)} != ${expected}`);
  };
  const text = (label: string, actual: string, code: number) => {
    if (dxf.codes.has(code) && actual !== str(dxf, code)) diffs.push(`${label} ${shown(actual)} != ${shown(str(dxf, code))}`);
  };
  // An index color against the index code; a true color against the RGB code when the twin has one, and its nearest
  // index (Color.getApproxIndex) against the index code, which AutoCAD writes too (alone for a dimension style's colors).
  const color = (label: string, actual: Color, indexCode: number, rgbCode: number, index = 0) => {
    if (!actual.isTrueColor) value(label, actual.index, indexCode, index);
    else {
      value(`${label} RGB`, rgbOf(actual), rgbCode, index);
      value(`${label} index`, actual.getApproxIndex(), indexCode, index);
    }
  };
  const reference = (label: string, actual: CadObject | null, code: number) => {
    if (dxf.codes.has(code) && (actual?.handle ?? 0) !== handleOf(dxf, code)) {
      diffs.push(`${label} ${actual?.handle ?? 0} != ${handleOf(dxf, code)}`);
    }
  };
  // A color as a raw 32-bit value (a multileader style's 91, 93, 94): the method in the high byte (C0 ByLayer, C1
  // ByBlock, C2 RGB, C3 index), the value in the low bytes.
  const rawColor = (label: string, actual: Color, code: number) => {
    if (!dxf.codes.has(code)) return;
    const raw = num(dxf, code) >>> 0;
    const method = raw >>> 24;
    const expected = method === 0xc0 ? 'index 256' : method === 0xc1 ? 'index 0' : method === 0xc2 ? `RGB ${raw & 0xffffff}` : `index ${raw & 0xff}`;
    const found = actual.isTrueColor ? `RGB ${rgbOf(actual)}` : `index ${actual.index}`;
    if (found !== expected) diffs.push(`${label} ${found} != ${expected}`);
  };
  return { point, value, text, color, reference, rawColor };
}

// What the reader knows besides the object, for the comparisons that need it: the handles of the entities it read,
// and every object the document reaches.
interface Read {
  entities: Set<number>;
  objects: Map<number, CadObject>;
  // R2010+: a table style's cell styles are in the newer format.
  content: boolean;
}

// What differs between a table entry or object read from the DWG and its DXF twin; empty when they agree.
function tableDifferences(found: CadObject, dxf: DxfEntity, read: Read): string[] {
  const diffs: string[] = [];
  const { point, value, text, color, reference } = comparer(dxf, diffs);
  if (found instanceof TableEntry) text('name', found.name, 2);
  // An owner the reader does not have yet (an IMAGEDEF_REACTOR's IMAGE) is not compared.
  else if (read.objects.has(dxf.owner) && (found.owner?.handle ?? 0) !== dxf.owner) {
    diffs.push(`owner ${found.owner?.handle} != ${dxf.owner}`);
  }
  switch (dxf.type) {
    case 'DIMSTYLE': {
      if (!(found instanceof DimensionStyle)) return ['not a DimensionStyle'];
      const s = found;
      text('DIMPOST', s.postFix, 3);
      text('DIMAPOST', s.alternateDimensioningSuffix, 4);
      const numbers: [string, number, number | boolean][] = [
        ['DIMSCALE', 40, s.scaleFactor],
        ['DIMASZ', 41, s.arrowSize],
        ['DIMEXO', 42, s.extensionLineOffset],
        ['DIMDLI', 43, s.dimensionLineIncrement],
        ['DIMEXE', 44, s.extensionLineExtension],
        ['DIMRND', 45, s.rounding],
        ['DIMDLE', 46, s.dimensionLineExtension],
        ['DIMTP', 47, s.plusTolerance],
        ['DIMTM', 48, s.minusTolerance],
        ['DIMFXL', 49, s.fixedExtensionLineLength],
        ['DIMJOGANG', 50, s.joggedRadiusDimensionTransverseSegmentAngle],
        ['DIMTFILL', 69, s.textBackgroundFillMode],
        ['DIMTOL', 71, s.generateTolerances],
        ['DIMLIM', 72, s.limitsGeneration],
        ['DIMTIH', 73, s.textInsideHorizontal],
        ['DIMTOH', 74, s.textOutsideHorizontal],
        ['DIMSE1', 75, s.suppressFirstExtensionLine],
        ['DIMSE2', 76, s.suppressSecondExtensionLine],
        ['DIMTAD', 77, s.textVerticalAlignment],
        ['DIMZIN', 78, s.zeroHandling],
        ['DIMAZIN', 79, s.angularZeroHandling],
        ['DIMARCSYM', 90, s.arcLengthSymbolPosition],
        ['DIMTXT', 140, s.textHeight],
        ['DIMCEN', 141, s.centerMarkSize],
        ['DIMTSZ', 142, s.tickSize],
        ['DIMALTF', 143, s.alternateUnitScaleFactor],
        ['DIMLFAC', 144, s.linearScaleFactor],
        ['DIMTVP', 145, s.textVerticalPosition],
        ['DIMTFAC', 146, s.toleranceScaleFactor],
        ['DIMGAP', 147, s.dimensionLineGap],
        ['DIMALTRND', 148, s.alternateUnitRounding],
        ['DIMALT', 170, s.alternateUnitDimensioning],
        ['DIMALTD', 171, s.alternateUnitDecimalPlaces],
        ['DIMTOFL', 172, s.textOutsideExtensions],
        ['DIMSAH', 173, s.separateArrowBlocks],
        ['DIMTIX', 174, s.textInsideExtensions],
        ['DIMSOXD', 175, s.suppressOutsideExtensions],
        ['DIMADEC', 179, s.angularDecimalPlaces],
        ['DIMUNIT', 270, s.dimensionUnit],
        ['DIMDEC', 271, s.decimalPlaces],
        ['DIMTDEC', 272, s.toleranceDecimalPlaces],
        ['DIMALTU', 273, s.alternateUnitFormat],
        ['DIMALTTD', 274, s.alternateUnitToleranceDecimalPlaces],
        ['DIMAUNIT', 275, s.angularUnit],
        ['DIMFRAC', 276, s.fractionFormat],
        ['DIMLUNIT', 277, s.linearUnitFormat],
        ['DIMDSEP', 278, s.decimalSeparator],
        ['DIMTMOVE', 279, s.textMovement],
        ['DIMJUST', 280, s.textHorizontalAlignment],
        ['DIMSD1', 281, s.suppressFirstDimensionLine],
        ['DIMSD2', 282, s.suppressSecondDimensionLine],
        ['DIMTOLJ', 283, s.toleranceAlignment],
        ['DIMTZIN', 284, s.toleranceZeroHandling],
        ['DIMALTZ', 285, s.alternateUnitZeroHandling],
        ['DIMALTTZ', 286, s.alternateUnitToleranceZeroHandling],
        ['DIMFIT', 287, s.dimensionFit],
        ['DIMUPT', 288, s.cursorUpdate],
        ['DIMFXLON', 290, s.isExtensionLineLengthFixed],
        ['DIMTXTDIRECTION', 294, s.textDirection],
        ['DIMLWD', 371, s.dimensionLineWeight],
        ['DIMLWE', 372, s.extensionLineWeight],
      ];
      for (const [label, code, actual] of numbers) value(label, actual, code);
      // DXF keeps no RGB for these; a true color goes unchecked.
      color('DIMCLRD', s.dimensionLineColor, 176, -1);
      color('DIMCLRE', s.extensionLineColor, 177, -1);
      color('DIMCLRT', s.textColor, 178, -1);
      reference('DIMTXSTY', s.style, 340);
      reference('DIMLDRBLK', s.leaderArrow, 341);
      reference('DIMBLK', s.arrowBlock, 342);
      reference('DIMBLK1', s.dimArrow1, 343);
      reference('DIMBLK2', s.dimArrow2, 344);
      reference('DIMLTYPE', s.lineType, 345);
      reference('DIMLTEX1', s.lineTypeExt1, 346);
      reference('DIMLTEX2', s.lineTypeExt2, 347);
      // R13–R14 name the arrow blocks.
      text('DIMBLK', s.arrowBlock?.name ?? '', 5);
      text('DIMBLK1', s.dimArrow1?.name ?? '', 6);
      text('DIMBLK2', s.dimArrow2?.name ?? '', 7);
      break;
    }
    case 'VPORT': {
      if (!(found instanceof VPort)) return ['not a VPort'];
      point('bottom left', found.bottomLeft, 10);
      point('top right', found.topRight, 11);
      point('center', found.center, 12);
      point('snap base', found.snapBasePoint, 13);
      point('snap spacing', found.snapSpacing, 14);
      point('grid spacing', found.gridSpacing, 15);
      point('direction', found.direction, 16);
      point('target', found.target, 17);
      // R2007+ DXF writes the view height as 45.
      value('view height', found.viewHeight, dxf.codes.has(40) ? 40 : 45);
      value('aspect ratio', found.aspectRatio, 41);
      value('lens length', found.lensLength, 42);
      value('front clipping', found.frontClippingPlane, 43);
      value('back clipping', found.backClippingPlane, 44);
      value('snap rotation', degrees(found.snapRotation), 50);
      value('twist', degrees(found.twistAngle), 51);
      value('grid flags', found.gridFlags, 60);
      value('minor grid lines', found.minorGridLinesPerMajorGridLine, 61);
      color('ambient color', found.ambientColor, 63, 421);
      value('view mode', found.viewMode, 71);
      value('circle zoom', found.circleZoomPercent, 72);
      value('UCS icon', found.ucsIconDisplay, 74);
      value('snap on', found.snapOn, 75);
      value('grid on', found.showGrid, 76);
      value('isometric snap', found.isometricSnap, 77);
      value('snap isopair', found.snapIsoPair, 78);
      value('orthographic type', found.orthographicType, 79);
      point('origin', found.origin, 110);
      point('x axis', found.xAxis, 111);
      point('y axis', found.yAxis, 112);
      value('brightness', found.brightness, 141);
      value('contrast', found.contrast, 142);
      value('elevation', found.elevation, 146);
      value('render mode', found.renderMode, 281);
      value('default lighting', found.defaultLighting, 282);
      value('use default lighting', found.useDefaultLighting, 292);
      reference('named UCS', found.namedUcs, 345);
      reference('base UCS', found.baseUcs, 346);
      break;
    }
    case 'VIEW': {
      if (!(found instanceof View)) return ['not a View'];
      if (dxf.codes.has(70) && (found.flags & 1) !== (num(dxf, 70) & 1)) {
        diffs.push(`paper space ${found.flags & 1} != ${num(dxf, 70) & 1}`);
      }
      point('center', found.center, 10);
      point('direction', found.direction, 11);
      point('target', found.target, 12);
      value('height', found.height, 40);
      value('width', found.width, 41);
      value('lens length', found.lensLength, 42);
      value('front clipping', found.frontClipping, 43);
      value('back clipping', found.backClipping, 44);
      value('angle', degrees(found.angle), 50);
      value('view mode', found.viewMode, 71);
      value('UCS associated', found.isUcsAssociated, 72);
      value('plottable', found.isPlottable, 73);
      value('UCS orthographic type', found.ucsOrthographicType, 79);
      point('UCS origin', found.ucsOrigin, 110);
      point('UCS x axis', found.ucsXAxis, 111);
      point('UCS y axis', found.ucsYAxis, 112);
      value('UCS elevation', found.ucsElevation, 146);
      value('render mode', found.renderMode, 281);
      break;
    }
    case 'UCS':
      if (!(found instanceof UCS)) return ['not a UCS'];
      point('origin', found.origin, 10);
      point('x axis', found.xAxis, 11);
      point('y axis', found.yAxis, 12);
      value('orthographic view type', found.orthographicViewType, 79);
      value('elevation', found.elevation, 146);
      break;
    case 'MLINESTYLE': {
      if (!(found instanceof MLineStyle)) return ['not an MLineStyle'];
      text('name', found.name, 2);
      text('description', found.description, 3);
      value('flags', found.flags, 70);
      color('fill color', found.fillColor, 62, 420);
      value('start angle', degrees(found.startAngle), 51);
      value('end angle', degrees(found.endAngle), 52);
      value('elements', found.elements.length, 71);
      found.elements.forEach((element, i) => {
        value(`element ${i} offset`, element.offset, 49, i);
        color(`element ${i} color`, element.color, 62, 420, i + 1);
        const lineType = dxf.codes.get(6)?.[i] ?? '';
        if ((element.lineType?.name ?? '').toUpperCase() !== lineType.trim().toUpperCase()) {
          diffs.push(`element ${i} line type ${element.lineType?.name} != ${lineType}`);
        }
      });
      break;
    }
    case 'PLOTSETTINGS':
    case 'LAYOUT': {
      if (!(found instanceof PlotSettings) || (dxf.type === 'LAYOUT') !== found instanceof Layout) {
        return [`not a ${dxf.type}`];
      }
      const p = comparer(subclass(dxf, 'AcDbPlotSettings'), diffs);
      p.text('page name', found.pageName, 1);
      p.text('printer', found.systemPrinterName, 2);
      p.text('paper size', found.paperSize, 4);
      p.text('plot view', found.plotViewName, 6);
      p.text('style sheet', found.styleSheet, 7);
      const plotNumbers: [string, number, number][] = [
        ['left margin', 40, found.unprintableMargin.left],
        ['bottom margin', 41, found.unprintableMargin.bottom],
        ['right margin', 42, found.unprintableMargin.right],
        ['top margin', 43, found.unprintableMargin.top],
        ['paper width', 44, found.paperWidth],
        ['paper height', 45, found.paperHeight],
        ['plot origin x', 46, found.plotOriginX],
        ['plot origin y', 47, found.plotOriginY],
        ['window lower left x', 48, found.windowLowerLeftX],
        ['window lower left y', 49, found.windowLowerLeftY],
        ['window upper right x', 140, found.windowUpperLeftX],
        ['window upper right y', 141, found.windowUpperLeftY],
        ['numerator', 142, found.numeratorScale],
        ['denominator', 143, found.denominatorScale],
        ['flags', 70, found.flags],
        ['paper units', 72, found.paperUnits],
        ['rotation', 73, found.paperRotation],
        ['plot type', 74, found.plotType],
        ['standard scale type', 75, found.scaledFit],
        ['shade plot mode', 76, found.shadePlotMode],
        ['shade plot resolution', 77, found.shadePlotResolutionMode],
        ['shade plot DPI', 78, found.shadePlotDpi],
        ['standard scale', 147, found.standardScale],
        ['paper image origin x', 148, found.paperImageOrigin.x],
        ['paper image origin y', 149, found.paperImageOrigin.y],
      ];
      for (const [label, code, actual] of plotNumbers) p.value(label, actual, code);
      if (found instanceof Layout) {
        const l = comparer(subclass(dxf, 'AcDbLayout'), diffs);
        l.text('name', found.name, 1);
        l.value('layout flags', found.layoutFlags, 70);
        l.value('tab order', found.tabOrder, 71);
        l.point('min limits', found.minLimits, 10);
        l.point('max limits', found.maxLimits, 11);
        l.point('insertion base', found.insertionBasePoint, 12);
        l.point('origin', found.origin, 13);
        l.point('min extents', found.minExtents, 14);
        l.point('max extents', found.maxExtents, 15);
        l.point('x axis', found.xAxis, 16);
        l.point('y axis', found.yAxis, 17);
        l.value('elevation', found.elevation, 146);
        l.value('UCS orthographic type', found.ucsOrthographicType, 76);
        l.reference('block record', found.associatedBlock, 330);
        l.reference('named UCS', found.ucs, 345);
        l.reference('base UCS', found.baseUcs, 346);
      }
      break;
    }
    case 'GROUP': {
      if (!(found instanceof Group)) return ['not a Group'];
      const sub = subclass(dxf, 'AcDbGroup');
      const g = comparer(sub, diffs);
      g.text('description', found.description, 300);
      g.value('selectable', found.selectable, 71);
      // The entities the reader has; a group leaves out those it does not.
      const expected = (sub.codes.get(340) ?? []).map(h => parseInt(h.trim(), 16)).filter(h => read.entities.has(h));
      const actual = found.entities.map(e => e.handle);
      if (actual.join(',') !== expected.join(',')) diffs.push(`entities ${actual} != ${expected}`);
      break;
    }
    case 'TABLESTYLE': {
      if (!(found instanceof TableStyle)) return ['not a TableStyle'];
      diffs.push(...inOrder(dxf, 'AcDbTableStyle', cursor => tableStyleDifferences(found, cursor, read.content)));
      break;
    }
    case 'MLEADERSTYLE': {
      if (!(found instanceof MultiLeaderStyle)) return ['not a MultiLeaderStyle'];
      const m = comparer(subclass(dxf, 'AcDbMLeaderStyle'), diffs);
      const s = found;
      const numbers: [string, number, number | boolean][] = [
        ['content type', 170, s.contentType],
        ['multileader draw order', 171, s.multiLeaderDrawOrder],
        ['leader draw order', 172, s.leaderDrawOrder],
        ['max leader points', 90, s.maxLeaderSegmentsPoints],
        ['first segment angle', 40, s.firstSegmentAngleConstraint],
        ['second segment angle', 41, s.secondSegmentAngleConstraint],
        ['path type', 173, s.pathType],
        ['leader line weight', 92, s.leaderLineWeight],
        ['enable landing', 290, s.enableLanding],
        ['landing gap', 42, s.landingGap],
        ['enable dogleg', 291, s.enableDogleg],
        ['landing distance', 43, s.landingDistance],
        ['arrowhead size', 44, s.arrowheadSize],
        ['text left attachment', 174, s.textLeftAttachment],
        ['text right attachment', 178, s.textRightAttachment],
        ['text angle', 175, s.textAngle],
        ['text alignment', 176, s.textAlignment],
        ['text height', 45, s.textHeight],
        ['text frame', 292, s.textFrame],
        ['text align always left', 297, s.textAlignAlwaysLeft],
        ['align space', 46, s.alignSpace],
        ['block scale x', 47, s.blockContentScale.x],
        ['block scale y', 49, s.blockContentScale.y],
        ['block scale z', 140, s.blockContentScale.z],
        ['enable block scale', 293, s.enableBlockContentScale],
        ['block rotation', 141, degrees(s.blockContentRotation)],
        ['enable block rotation', 294, s.enableBlockContentRotation],
        ['block connection', 177, s.blockContentConnection],
        ['scale factor', 142, s.scaleFactor],
        ['property changed', 295, s.overwritePropertyValue],
        ['annotative', 296, s.isAnnotative],
        ['break gap', 143, s.breakGapSize],
        ['text attachment direction', 271, s.textAttachmentDirection],
        ['text bottom attachment', 272, s.textBottomAttachment],
        ['text top attachment', 273, s.textTopAttachment],
        ['flag 298', 298, s.unknownFlag298],
      ];
      for (const [label, code, actual] of numbers) m.value(label, actual, code);
      m.text('description', s.description, 3);
      m.text('default text', s.defaultTextContents, 300);
      m.rawColor('line color', s.lineColor, 91);
      m.rawColor('text color', s.textColor, 93);
      m.rawColor('block color', s.blockContentColor, 94);
      m.reference('leader line type', s.leaderLineType, 340);
      m.reference('arrowhead', s.arrowhead, 341);
      m.reference('text style', s.textStyle, 342);
      m.reference('block', s.blockContent, 343);
      break;
    }
    case 'IMAGEDEF': {
      if (!(found instanceof ImageDefinition)) return ['not an ImageDefinition'];
      const d = comparer(subclass(dxf, 'AcDbRasterImageDef'), diffs);
      d.value('class version', found.classVersion, 90);
      d.text('file name', found.fileName, 1);
      d.point('size', found.size, 10);
      d.point('pixel size', found.defaultSize, 11);
      d.value('loaded', found.isLoaded, 280);
      d.value('units', found.units, 281);
      break;
    }
    case 'IMAGEDEF_REACTOR':
      if (!(found instanceof ImageDefinitionReactor)) return ['not an ImageDefinitionReactor'];
      comparer(subclass(dxf, 'AcDbRasterImageDefReactor'), diffs).value('class version', found.classVersion, 90);
      break;
    case 'RASTERVARIABLES': {
      if (!(found instanceof RasterVariables)) return ['not a RasterVariables'];
      const r = comparer(subclass(dxf, 'AcDbRasterVariables'), diffs);
      r.value('class version', found.classVersion, 90);
      r.value('display frame', found.isDisplayFrameShown, 70);
      r.value('display quality', found.displayQuality, 71);
      r.value('units', found.units, 72);
      break;
    }
    case 'SCALE': {
      if (!(found instanceof Scale)) return ['not a Scale'];
      const c = comparer(subclass(dxf, 'AcDbScale'), diffs);
      c.text('name', found.name, 300);
      c.value('paper units', found.paperUnits, 140);
      c.value('drawing units', found.drawingUnits, 141);
      c.value('unit scale', found.isUnitScale, 290);
      break;
    }
    case 'DICTIONARYVAR': {
      if (!(found instanceof DictionaryVariable)) return ['not a DictionaryVariable'];
      const v = comparer(subclass(dxf, 'DictionaryVariables'), diffs);
      v.value('schema number', found.objectSchemaNumber, 280);
      v.text('value', found.value, 1);
      break;
    }
    case 'DBCOLOR': {
      if (!(found instanceof BookColor)) return ['not a BookColor'];
      const c = comparer(subclass(dxf, 'AcDbColor'), diffs);
      c.color('color', found.color, 62, 420);
      c.text('name', found.name, 430);
      break;
    }
    case 'ACDBDICTIONARYWDFLT': {
      if (!(found instanceof CadDictionaryWithDefault)) return ['not a CadDictionaryWithDefault'];
      comparer(subclass(dxf, 'AcDbDictionaryWithDefault'), diffs).reference('default entry', found.defaultEntry, 340);
      const names = (subclass(dxf, 'AcDbDictionary').codes.get(3) ?? []).map(n => n.trim());
      if (found.entryNames().join('|') !== names.join('|')) diffs.push(`entries ${found.entryNames()} != ${names}`);
      break;
    }
    case 'ACDBPLACEHOLDER':
      if (!(found instanceof AcdbPlaceHolder)) return ['not an AcdbPlaceHolder'];
      break;
    case 'SORTENTSTABLE': {
      if (!(found instanceof SortEntitiesTable)) return ['not a SortEntitiesTable'];
      const sub = subclass(dxf, 'AcDbSortentsTable');
      comparer(sub, diffs).reference('block', found.blockOwner, 330);
      // Entity (331) and sort handle (5) pairs, of the entities the reader has.
      const entities = sub.codes.get(331) ?? [];
      const sorts = sub.codes.get(5) ?? [];
      const expected = entities
        .map((e, i) => `${parseInt(e.trim(), 16)}:${parseInt(sorts[i]?.trim() ?? '0', 16)}`)
        .filter(pair => read.entities.has(Number(pair.split(':')[0])));
      const actual = found.sorters.map(s => `${s.entity.handle}:${s.sortHandle}`);
      if (actual.join(',') !== expected.join(',')) diffs.push(`sorters ${actual} != ${expected}`);
      break;
    }
    case 'PDFDEFINITION': {
      if (!(found instanceof PdfUnderlayDefinition)) return ['not a PdfUnderlayDefinition'];
      const present = comparer(subclass(dxf, 'AcDbUnderlayDefinition'), diffs);
      present.text('file', found.file, 1);
      present.text('page', found.page, 2);
      break;
    }
    case 'XRECORD': {
      if (!(found instanceof XRecord)) return ['not an XRecord'];
      diffs.push(...xRecordDifferences(found, subclass(dxf, 'AcDbXrecord'), perSaveXRecordCodes.get(found.name)));
      break;
    }
  }
  return diffs;
}

// The XRecords AutoCAD rewrites on every save, so the DWG's and its twin's differ: by entry name, the codes that are
// not compared, or 'all' when the twin holds a different list.
const perSaveXRecordCodes = new Map<string, ReadonlySet<number> | 'all' | 'prefix'>([
  // The last save's GUIDs (300–302) and file name (303).
  ['ACAD_LAST_SAVED_VERSION_INFO', new Set([300, 301, 302, 303])],
  // The total editing time in days (40) grows with each save: sample_AC1015's DWG has 0.402396, its twin 0.402407.
  ['DWGPROPS', new Set([40])],
  // The objects to recompose: the AC1024–AC1032 twins put their table style (87) ahead of the DWG's handles, which
  // the DWG's data length leaves no room for.
  ['ACDB_RECOMPOSE_DATA', 'all'],
  // A newer AutoCAD's data, kept for a round trip. sample_AC1015's viewports have SHADEPLOT and seven more named
  // values in the DWG, up to their brightness (141) and contrast (142); the twin, which gave the records new handles
  // (viewport 241's is 14EC), keeps the SHADEPLOT alone.
  ['ACAD_XREC_ROUNDTRIP', 'prefix'],
]);

// An XRecord's entries against its twin's groups: from R2000 on, the first 280 is the cloning flag. A code in
// `skipped` is matched but its value is not compared; with 'all', only the cloning flag is; with 'prefix', the twin's
// groups are compared and the entries after them are not.
function xRecordDifferences(found: XRecord, sub: DxfEntity, skipped: ReadonlySet<number> | 'all' | 'prefix' | undefined): string[] {
  const pairs = [...sub.pairs];
  const diffs: string[] = [];
  if (pairs.length > 0 && pairs[0][0] === 280) {
    const [, flags] = pairs.shift()!;
    if (found.cloningFlags !== Number(flags)) diffs.push(`cloning flags ${found.cloningFlags} != ${Number(flags)}`);
  }
  if (skipped === 'all') return diffs;
  let at = 0;
  found.entries.forEach((entry, i) => {
    const label = `entry ${i} (${entry.code})`;
    if (at >= pairs.length) {
      if (skipped !== 'prefix') diffs.push(`${label}: past the twin's ${pairs.length} groups`);
      return;
    }
    const [code, raw] = pairs[at++];
    if (code !== entry.code) {
      diffs.push(`${label}: code != ${code}`);
      return;
    }
    if (typeof skipped === 'object' && skipped.has(code)) return;
    const v = entry.value;
    let actual: string;
    let expected = raw.trim();
    switch (v.tag) {
      case 'XRecordString':
        actual = v.value;
        expected = caretDecoded(raw);
        break;
      case 'XRecordPoint': {
        actual = `${v.value.x},${v.value.y},${v.value.z}`;
        const ys = pairs[at]?.[0] === code + 10 ? pairs[at++][1] : '0';
        const zs = pairs[at]?.[0] === code + 20 ? pairs[at++][1] : '0';
        const [x, y, z] = [raw, ys, zs].map(Number);
        if (close(v.value.x, x) && close(v.value.y, y) && close(v.value.z, z)) return;
        expected = `${x},${y},${z}`;
        break;
      }
      case 'XRecordReal':
        if (close(v.value, Number(raw))) return;
        actual = `${v.value}`;
        break;
      case 'XRecordBool':
        actual = v.value ? '1' : '0';
        break;
      case 'XRecordInt64':
        actual = v.value.toString();
        break;
      case 'XRecordChunk':
        actual = [...v.value].map(b => b.toString(16).padStart(2, '0').toUpperCase()).join('');
        break;
      case 'XRecordHandle':
        actual = `${v.handle}`;
        expected = `${parseInt(raw.trim(), 16)}`;
        break;
      default:
        actual = `${v.value}`;
        expected = `${Number(raw)}`;
    }
    if (actual !== expected) diffs.push(`${label}: ${shown(actual)} != ${shown(expected)}`);
  });
  if (at < pairs.length) diffs.push(`${pairs.length - at} groups of the twin not read`);
  return diffs;
}

describe('DWG object reader (objectreader.pg, TypeScript build)', () => {
  // Real drawings: every .dwg under MERCATOR_S4_SAMPLES (spike S4's public samples), as AcadRoundTripTests reads them.
  const samples = process.env['MERCATOR_S4_SAMPLES'];
  const dwgs = samples
    ? (readdirSync(samples, { recursive: true }) as string[]).filter(f => f.toLowerCase().endsWith('.dwg')).sort()
    : [];

  it.skipIf(!samples)('reads every public sample DWG into a document without errors', () => {
    expect(dwgs.length).toBeGreaterThan(0);
    for (const name of dwgs) {
      const data = readFileSync(join(samples!, name));
      const { document, notifications } = readDwg(data);
      const errors = notifications.filter(n => n.type === NotificationType.Error).map(n => n.message);
      expect(errors, name).toEqual([]);
      expect(document.modelSpace(), name).not.toBeNull();
      expect(document.paperSpace(), name).not.toBeNull();
      expect(document.layer('0'), name).not.toBeNull();
      for (const lineType of ['ByLayer', 'ByBlock', 'Continuous']) {
        expect(document.lineTypes.contains(lineType), `${name}: ${lineType}`).toBe(true);
      }
      expect(document.rootDictionary, name).not.toBeNull();
    }
  });

  it.skipIf(!samples)('reads the entities of the sample DWGs as their DXF twins have them', () => {
    let compared = 0;
    const comparedTypes = new Set<string>();
    for (const name of dwgs) {
      const twin = join(samples!, name.replace(/\.dwg$/i, '_ascii.dxf'));
      const data = readFileSync(join(samples!, name));
      const version = new TextDecoder('ascii').decode(data.subarray(0, 6));
      if (!existsSync(twin)) continue;
      const { document } = readDwg(data);
      const byHandle = new Map<number, Entity>();
      const records = new Set<number>();
      for (const record of document.blockRecords.entries()) {
        records.add(record.handle);
        for (const entity of record.entities) byHandle.set(entity.handle, entity);
      }
      // R2007+ writes DXF in UTF-8, the earlier versions in the drawing's code page (ANSI_1252 for these samples).
      const encoding = version >= 'AC1021' ? 'utf-8' : 'windows-1252';
      const twinText = new TextDecoder(encoding).decode(readFileSync(twin));
      const expected = dxfEntities(twinText);
      expect(expected.length, name).toBeGreaterThan(0);
      // The twin's block records by handle, for a reference to a block the twin regenerated under a new handle.
      const blockNames = new Map(
        dxfRecords(twinText, (section, type) => section === 'TABLES' && type === 'BLOCK_RECORD').map(r => [r.handle, str(r, 2)]),
      );
      const storedAcis = acdsAsmData(twinText);
      const blocks = new Map(document.blockRecords.entries().map(r => [r.name, r]));
      const verticesByOwner = new Map<number, DxfEntity[]>();
      for (const dxf of expected.filter(e => ownedTypes.has(e.type))) {
        verticesByOwner.set(dxf.owner, [...(verticesByOwner.get(dxf.owner) ?? []), dxf]);
      }
      const mismatches: string[] = [];
      for (const dxf of expected) {
        if (ownedTypes.has(dxf.type)) continue;
        // An anonymous block the DXF twin regenerated under a new handle (sample_AC1015's *U25 is 1496 there, 102F in
        // the DWG) has entities the DWG does not.
        if (!records.has(dxf.owner)) continue;
        const label = `${name} ${dxf.type} ${dxf.handle.toString(16).toUpperCase()}`;
        const entity = byHandle.get(dxf.handle);
        if (!entity) {
          mismatches.push(`${label}: not read`);
          continue;
        }
        const diffs = differences(entity, dxf, verticesByOwner.get(dxf.handle) ?? [], version, blockNames, storedAcis, blocks);
        if (entity.owner?.handle !== dxf.owner) diffs.push(`owner ${entity.owner?.handle} != ${dxf.owner}`);
        if ((entity.layer?.name ?? '') !== dxf.layer) diffs.push(`layer ${entity.layer?.name} != ${dxf.layer}`);
        if (diffs.length > 0) mismatches.push(`${label}: ${diffs.join('; ')}`);
        compared++;
        comparedTypes.add(dxf.type);
      }
      expect(mismatches, name).toEqual([]);
    }
    expect(compared).toBeGreaterThan(0);
    // Every type the reader has met its twin at least once, but BODY: the samples have none.
    const absent = new Set(['BODY']);
    expect([...sliceTypes].filter(type => !absent.has(type) && !comparedTypes.has(type))).toEqual([]);
  });

  it.skipIf(!samples)('reads the table entries and objects of the sample DWGs as their DXF twins have them', () => {
    const comparedTypes = new Set<string>();
    const mismatches: string[] = [];
    for (const name of dwgs) {
      const twin = join(samples!, name.replace(/\.dwg$/i, '_ascii.dxf'));
      const data = readFileSync(join(samples!, name));
      const version = new TextDecoder('ascii').decode(data.subarray(0, 6));
      if (!existsSync(twin)) continue;
      const { document } = readDwg(data);
      // Every object the document reaches: the table entries, the blocks and their entities, the root dictionary, and
      // from each of them its extension dictionary, a dictionary's entries and the reactors.
      const byHandle = new Map<number, CadObject>();
      const entities = new Set<number>();
      const visit = (object: CadObject | null) => {
        if (!object || byHandle.has(object.handle)) return;
        byHandle.set(object.handle, object);
        visit(object.xDictionary);
        for (const reactor of object.reactors ?? []) visit(reactor);
        if (object instanceof CadDictionary) for (const entry of object.entries()) visit(entry);
      };
      for (const table of [document.dimensionStyles, document.ucss, document.views, document.vports, document.layers,
        document.lineTypes, document.textStyles, document.appIds]) {
        for (const entry of table.entries()) visit(entry);
      }
      for (const record of document.blockRecords.entries()) {
        visit(record);
        for (const entity of record.entities) {
          entities.add(entity.handle);
          visit(entity);
        }
      }
      visit(document.rootDictionary);
      const encoding = version >= 'AC1021' ? 'utf-8' : 'windows-1252';
      const text = new TextDecoder(encoding).decode(readFileSync(twin));
      const expected = dxfTableRecords(text);
      const entryNames = dxfDictionaryEntryNames(text);
      for (const dxf of expected) {
        const label = `${name} ${dxf.type} ${dxf.handle.toString(16).toUpperCase()}`;
        let found = byHandle.get(dxf.handle);
        // An entry the twin gave a new handle: by its name in the same dictionary.
        const dictionary = byHandle.get(dxf.owner);
        const entryName = entryNames.get(dxf.handle);
        if (!found && dictionary instanceof CadDictionary && entryName !== undefined) {
          found = dictionary.get(entryName) ?? undefined;
        }
        if (!found) {
          // An object under one the reader does not have yet (an XRECORD in an unread entity's extension dictionary,
          // the reactor of an IMAGE) is not reached.
          if (!byHandle.has(dxf.owner) && !tableTypes.has(dxf.type)) continue;
          mismatches.push(`${label}: not read${entryName === undefined ? '' : ` (${entryName})`}`);
          continue;
        }
        const diffs = tableDifferences(found, dxf, { entities, objects: byHandle, content: version >= 'AC1024' });
        if (diffs.length > 0) mismatches.push(`${label}: ${diffs.join('; ')}`);
        comparedTypes.add(dxf.type);
      }
    }
    expect(mismatches).toEqual([]);
    // Every type met its twin at least once, but UCS and PLOTSETTINGS: the samples have none.
    const absent = new Set(['UCS', 'PLOTSETTINGS']);
    expect([...tableTypes, ...objectTypes].filter(type => !absent.has(type) && !comparedTypes.has(type))).toEqual([]);
  });
});
