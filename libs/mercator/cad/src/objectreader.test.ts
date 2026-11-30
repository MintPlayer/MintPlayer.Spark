import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  Arc,
  AttributeBase,
  CadDictionary,
  CadObject,
  Circle,
  Color,
  DimensionStyle,
  Ellipse,
  Entity,
  Face3D,
  Insert,
  Line,
  LwPolyline,
  MLineStyle,
  MText,
  NotificationType,
  Point,
  PolyfaceMesh,
  Polyline,
  Polyline2D,
  Ray,
  Solid,
  Spline,
  TableEntry,
  TextEntity,
  UCS,
  VPort,
  View,
  XLine,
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
}

// The slice's entities of an ASCII DXF, from its ENTITIES and BLOCKS sections.
const dxfEntities = (text: string) =>
  dxfRecords(
    text,
    (section, type) => (section === 'ENTITIES' || section === 'BLOCKS') && (sliceTypes.has(type) || ownedTypes.has(type)),
  );

// The table entries the reader has, from the TABLES section, and the objects, from the OBJECTS section.
const tableTypes = new Set(['DIMSTYLE', 'UCS', 'VIEW', 'VPORT']);
const objectTypes = new Set(['MLINESTYLE']);
const dxfTableRecords = (text: string) =>
  dxfRecords(
    text,
    (section, type) => (section === 'TABLES' && tableTypes.has(type)) || (section === 'OBJECTS' && objectTypes.has(type)),
  );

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
      else if (accept(section, name)) current = { type: name, handle: 0, owner: 0, layer: '', codes: new Map() };
      continue;
    }
    if (expectSectionName && code === 2) {
      section = value.trim();
      expectSectionName = false;
      continue;
    }
    if (!current) continue;
    if (code === 102) inGroup = value.trim().startsWith('{');
    // A DIMSTYLE's handle is a 105.
    else if (code === 5 || (code === 105 && current.type === 'DIMSTYLE')) current.handle = parseInt(value.trim(), 16);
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
// entities a POLYLINE owns, in order; `version` is the DWG's (AC1015, …).
function differences(entity: Entity, dxf: DxfEntity, vertices: DxfEntity[], version: string): string[] {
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
  }
  return diffs;
}

const degrees = (radians: number) => (radians * 180) / Math.PI;
// A true color's RGB as DXF writes it (421).
const rgbOf = (color: Color) => (color.r << 16) | (color.g << 8) | color.b;
const handleOf = (dxf: DxfEntity, code: number) => parseInt(str(dxf, code) || '0', 16);

// What differs between a table entry or object read from the DWG and its DXF twin; empty when they agree. A code the
// DXF leaves out is not compared: AutoCAD writes only some of a dimension style's defaults.
function tableDifferences(found: CadObject, dxf: DxfEntity): string[] {
  const diffs: string[] = [];
  const point = (label: string, actual: { x: number; y: number; z?: number }, code: number) => {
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
  // An index color against the index code; a true color against the RGB code when the twin has one. AutoCAD writes a
  // true color's nearest index too, and alone for a dimension style's colors, but by a palette and metric the library
  // does not have (ACadSharp's palette, which it ports, has 0,0,0 at 250 where AutoCAD's 250 is 51,51,51).
  const color = (label: string, actual: Color, indexCode: number, rgbCode: number, index = 0) => {
    if (!actual.isTrueColor) value(label, actual.index, indexCode, index);
    else value(`${label} RGB`, rgbOf(actual), rgbCode, index);
  };
  const reference = (label: string, actual: CadObject | null, code: number) => {
    if (dxf.codes.has(code) && (actual?.handle ?? 0) !== handleOf(dxf, code)) {
      diffs.push(`${label} ${actual?.handle ?? 0} != ${handleOf(dxf, code)}`);
    }
  };
  if (found instanceof TableEntry) text('name', found.name, 2);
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
  }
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
      // R2007's file header is not ported yet.
      if (new TextDecoder('ascii').decode(data.subarray(0, 6)) === 'AC1021') continue;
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
      if (version === 'AC1021' || !existsSync(twin)) continue;
      const { document } = readDwg(data);
      const byHandle = new Map<number, Entity>();
      const records = new Set<number>();
      for (const record of document.blockRecords.entries()) {
        records.add(record.handle);
        for (const entity of record.entities) byHandle.set(entity.handle, entity);
      }
      // R2007+ writes DXF in UTF-8, the earlier versions in the drawing's code page (ANSI_1252 for these samples).
      const encoding = version >= 'AC1021' ? 'utf-8' : 'windows-1252';
      const expected = dxfEntities(new TextDecoder(encoding).decode(readFileSync(twin)));
      expect(expected.length, name).toBeGreaterThan(0);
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
        const diffs = differences(entity, dxf, verticesByOwner.get(dxf.handle) ?? [], version);
        if (entity.owner?.handle !== dxf.owner) diffs.push(`owner ${entity.owner?.handle} != ${dxf.owner}`);
        if ((entity.layer?.name ?? '') !== dxf.layer) diffs.push(`layer ${entity.layer?.name} != ${dxf.layer}`);
        if (diffs.length > 0) mismatches.push(`${label}: ${diffs.join('; ')}`);
        compared++;
        comparedTypes.add(dxf.type);
      }
      expect(mismatches, name).toEqual([]);
    }
    expect(compared).toBeGreaterThan(0);
    // Every type the reader has met its twin at least once.
    expect([...sliceTypes].filter(type => !comparedTypes.has(type))).toEqual([]);
  });

  it.skipIf(!samples)('reads the table entries and multiline styles of the sample DWGs as their DXF twins have them', () => {
    const comparedTypes = new Set<string>();
    const mismatches: string[] = [];
    for (const name of dwgs) {
      const twin = join(samples!, name.replace(/\.dwg$/i, '_ascii.dxf'));
      const data = readFileSync(join(samples!, name));
      const version = new TextDecoder('ascii').decode(data.subarray(0, 6));
      if (version === 'AC1021' || !existsSync(twin)) continue;
      const { document } = readDwg(data);
      const byHandle = new Map<number, CadObject>();
      for (const table of [document.dimensionStyles, document.ucss, document.views, document.vports]) {
        for (const entry of table.entries()) byHandle.set(entry.handle, entry);
      }
      const mLineStyles = document.rootDictionary?.get('ACAD_MLINESTYLE');
      if (mLineStyles instanceof CadDictionary) {
        for (const style of mLineStyles.entries()) byHandle.set(style.handle, style);
      }
      const encoding = version >= 'AC1021' ? 'utf-8' : 'windows-1252';
      const expected = dxfTableRecords(new TextDecoder(encoding).decode(readFileSync(twin)));
      for (const dxf of expected) {
        const label = `${name} ${dxf.type} ${dxf.handle.toString(16).toUpperCase()}`;
        const found = byHandle.get(dxf.handle);
        if (!found) {
          mismatches.push(`${label}: not read`);
          continue;
        }
        const diffs = tableDifferences(found, dxf);
        if (diffs.length > 0) mismatches.push(`${label}: ${diffs.join('; ')}`);
        comparedTypes.add(dxf.type);
      }
    }
    expect(mismatches).toEqual([]);
    // Every type met its twin at least once, but UCS: the samples' UCS tables are empty.
    expect([...tableTypes, ...objectTypes].filter(type => type !== 'UCS' && !comparedTypes.has(type))).toEqual([]);
  });
});
