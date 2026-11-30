import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  Arc,
  AttributeBase,
  Circle,
  Ellipse,
  Entity,
  Face3D,
  Insert,
  Line,
  LwPolyline,
  MText,
  NotificationType,
  Point,
  PolyfaceMesh,
  Polyline,
  Polyline2D,
  Ray,
  Solid,
  Spline,
  TextEntity,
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
function dxfEntities(text: string): DxfEntity[] {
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
      else if ((section === 'ENTITIES' || section === 'BLOCKS') && (sliceTypes.has(name) || ownedTypes.has(name))) {
        current = { type: name, handle: 0, owner: 0, layer: '', codes: new Map() };
      }
      continue;
    }
    if (expectSectionName && code === 2) {
      section = value.trim();
      expectSectionName = false;
      continue;
    }
    if (!current) continue;
    if (code === 102) inGroup = value.trim().startsWith('{');
    else if (code === 5) current.handle = parseInt(value.trim(), 16);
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
});
