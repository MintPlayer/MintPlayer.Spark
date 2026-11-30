import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  Arc,
  AttributeBase,
  Circle,
  Entity,
  Insert,
  Line,
  LwPolyline,
  MText,
  NotificationType,
  Point,
  TextEntity,
  readDwg,
} from './index';

// The entity types of the reader's first slice, as an ASCII DXF names them.
const sliceTypes = new Set(['LINE', 'CIRCLE', 'ARC', 'POINT', 'LWPOLYLINE', 'TEXT', 'MTEXT', 'INSERT']);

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
      else if ((section === 'ENTITIES' || section === 'BLOCKS') && sliceTypes.has(name)) {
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

// What differs between the DWG entity and its DXF twin; empty when they agree.
function differences(entity: Entity, dxf: DxfEntity): string[] {
  const diffs: string[] = [];
  const point = (label: string, actual: { x: number; y: number; z?: number }, code: number) => {
    const z = dxf.codes.has(code + 20) ? num(dxf, code + 20) : 0;
    if (!close(actual.x, num(dxf, code)) || !close(actual.y, num(dxf, code + 10)) || !close(actual.z ?? 0, z)) {
      diffs.push(`${label} ${actual.x},${actual.y},${actual.z ?? 0} != ${num(dxf, code)},${num(dxf, code + 10)},${z}`);
    }
  };
  const value = (label: string, actual: number, expected: number) => {
    if (!close(actual, expected)) diffs.push(`${label} ${actual} != ${expected}`);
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
      const mismatches: string[] = [];
      for (const dxf of expected) {
        // An anonymous block the DXF twin regenerated under a new handle (sample_AC1015's *U25 is 1496 there, 102F in
        // the DWG) has entities the DWG does not.
        if (!records.has(dxf.owner)) continue;
        const label = `${name} ${dxf.type} ${dxf.handle.toString(16).toUpperCase()}`;
        const entity = byHandle.get(dxf.handle);
        if (!entity) {
          mismatches.push(`${label}: not read`);
          continue;
        }
        const diffs = differences(entity, dxf);
        if (entity.owner?.handle !== dxf.owner) diffs.push(`owner ${entity.owner?.handle} != ${dxf.owner}`);
        if ((entity.layer?.name ?? '') !== dxf.layer) diffs.push(`layer ${entity.layer?.name} != ${dxf.layer}`);
        if (diffs.length > 0) mismatches.push(`${label}: ${diffs.join('; ')}`);
        compared++;
      }
      expect(mismatches, name).toEqual([]);
    }
    expect(compared).toBeGreaterThan(0);
  });
});
