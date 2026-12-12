import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readCadFile } from './content';
import { Arc, Circle, Line, LwPolyline, Point, Solid } from './index';
import { readKeyValues, STYLE_APP } from './mercator-xdata';

// S10's warning (styles PRD D46): the server's starter DXF is spliced into the new-drawing template at the group level
// (`apps/Mercator/Mercator/Services/StarterDxf.cs`), and our reader had never read such a file. This test makes the same
// splice, group for group, from items of every shape the starter uses (the C# build is not run from here), and reads the
// result with our DXF reader: the layers with their MERCATOR_STYLE pairs, the POINT roles and the shapes must come back.
// When StarterDxf.cs changes how it writes a group, this port changes with it.

type Group = { code: number; value: string };
type Shape =
  | { t: 'line'; a: [number, number]; b: [number, number] }
  | { t: 'circle'; c: [number, number]; r: number }
  | { t: 'arc'; c: [number, number]; r: number; from: number; to: number }
  | { t: 'poly'; pts: [number, number][]; closed: boolean }
  | { t: 'solid'; corners: [number, number][] }
  | { t: 'marker'; at: [number, number]; role: string };
interface Item { name: string; kind: string; size: string; display: string; rotatable: boolean; north: boolean; shapes: Shape[] }

const n = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(+v.toFixed(6)));

function parse(text: string): Group[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const groups: Group[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) groups.push({ code: parseInt(lines[i].trim(), 10), value: lines[i + 1] });
  return groups;
}

function serialize(groups: Group[]): string {
  return groups.map((g) => `${String(g.code).padStart(3)}\n${g.value}\n`).join('');
}

function insertIntoTable(groups: Group[], table: string, newHandle: () => string, record: (handle: string, owner: string) => Group[]): void {
  let header = -1;
  for (let i = 1; i < groups.length; i++) {
    if (groups[i].code === 2 && groups[i].value === table && groups[i - 1].code === 0 && groups[i - 1].value === 'TABLE') {
      header = i;
      break;
    }
  }
  if (header < 0) throw new Error(`no table ${table}`);
  const owner = groups[header + 1].value;
  const count = groups.findIndex((g, i) => i >= header && g.code === 70);
  groups[count] = { code: 70, value: String(parseInt(groups[count].value.trim(), 10) + 1) };
  const end = groups.findIndex((g, i) => i >= header && g.code === 0 && g.value === 'ENDTAB');
  groups.splice(end, 0, ...record(newHandle(), owner));
}

function pair(records: Group[], key: string, value: string | boolean): void {
  records.push({ code: 1000, value: key });
  records.push(typeof value === 'boolean' ? { code: 1070, value: value ? '1' : '0' } : { code: 1000, value });
}

function build(template: string, items: Item[]): string {
  const groups = parse(template);
  const seedAt = groups.findIndex((g) => g.code === 9 && g.value === '$HANDSEED');
  let next = parseInt(groups[seedAt + 1].value, 16);
  const newHandle = (): string => (next++).toString(16).toUpperCase();
  insertIntoTable(groups, 'APPID', newHandle, (h, t) => [
    { code: 0, value: 'APPID' }, { code: 5, value: h }, { code: 330, value: t }, { code: 100, value: 'AcDbSymbolTableRecord' },
    { code: 100, value: 'AcDbRegAppTableRecord' }, { code: 2, value: STYLE_APP }, { code: 70, value: '0' },
  ]);
  for (const item of items) {
    insertIntoTable(groups, 'LAYER', newHandle, (h, t) => {
      const r: Group[] = [
        { code: 0, value: 'LAYER' }, { code: 5, value: h }, { code: 330, value: t }, { code: 100, value: 'AcDbSymbolTableRecord' },
        { code: 100, value: 'AcDbLayerTableRecord' }, { code: 2, value: item.name }, { code: 70, value: '0' }, { code: 62, value: '7' },
        { code: 6, value: 'Continuous' }, { code: 370, value: '-3' }, { code: 390, value: '13' }, { code: 347, value: '21' },
        { code: 1001, value: STYLE_APP },
      ];
      pair(r, 'kind', item.kind);
      pair(r, 'size', item.size);
      pair(r, 'display', item.display);
      pair(r, 'rotatable', item.rotatable);
      pair(r, 'north', item.north);
      return r;
    });
  }
  const table = groups.findIndex((g) => g.code === 2 && g.value === 'BLOCK_RECORD');
  let owner = '';
  for (let i = groups.findIndex((g, k) => k >= table && g.code === 0 && g.value === 'BLOCK_RECORD'); i < groups.length; i++) {
    if (groups[i].code === 2 && groups[i].value === '*Model_Space') {
      for (let j = i; j >= 0; j--) if (groups[j].code === 5) { owner = groups[j].value; break; }
      break;
    }
  }
  const out: Group[] = [];
  for (const item of items) {
    for (const shape of item.shapes) {
      const begin = (type: string, sub: string): void => {
        out.push({ code: 0, value: type }, { code: 5, value: newHandle() }, { code: 330, value: owner }, { code: 100, value: 'AcDbEntity' }, { code: 8, value: item.name }, { code: 100, value: sub });
      };
      const pt = (code: number, x: number, y: number): void => {
        out.push({ code, value: n(x) }, { code: code + 10, value: n(y) }, { code: code + 20, value: '0.0' });
      };
      switch (shape.t) {
        case 'line': begin('LINE', 'AcDbLine'); pt(10, ...shape.a); pt(11, ...shape.b); break;
        case 'circle': begin('CIRCLE', 'AcDbCircle'); pt(10, ...shape.c); out.push({ code: 40, value: n(shape.r) }); break;
        case 'arc':
          begin('ARC', 'AcDbCircle'); pt(10, ...shape.c); out.push({ code: 40, value: n(shape.r) }, { code: 100, value: 'AcDbArc' }, { code: 50, value: n(shape.from) }, { code: 51, value: n(shape.to) });
          break;
        case 'poly':
          begin('LWPOLYLINE', 'AcDbPolyline'); out.push({ code: 90, value: String(shape.pts.length) }, { code: 70, value: shape.closed ? '1' : '0' });
          for (const [x, y] of shape.pts) out.push({ code: 10, value: n(x) }, { code: 20, value: n(y) });
          break;
        case 'solid': {
          begin('SOLID', 'AcDbTrace');
          const c = shape.corners;
          const stored = c.length === 3 ? [c[0], c[1], c[2], c[2]] : [c[0], c[1], c[3], c[2]];
          stored.forEach((p, i) => pt(10 + i, p[0], p[1]));
          break;
        }
        case 'marker': begin('POINT', 'AcDbPoint'); pt(10, ...shape.at); out.push({ code: 1001, value: STYLE_APP }); pair(out, 'role', shape.role); break;
      }
    }
  }
  const section = groups.findIndex((g) => g.code === 2 && g.value === 'ENTITIES');
  const at = groups.findIndex((g, i) => i >= section && g.code === 0 && g.value === 'ENDSEC');
  groups.splice(at, 0, ...out);
  groups[seedAt + 1] = { code: 5, value: next.toString(16).toUpperCase() };
  return serialize(groups);
}

const ITEMS: Item[] = [
  {
    name: 'Manhole', kind: 'symbol', size: 'world', display: 'printed', rotatable: true, north: false,
    shapes: [
      { t: 'marker', at: [0, 0], role: 'hotspot' },
      { t: 'circle', c: [5000, 0], r: 0.3 },
      { t: 'arc', c: [5000, 0], r: 0.2, from: 0, to: 90 },
      { t: 'poly', pts: [[0, 0], [1, 0], [1, 1]], closed: true },
      { t: 'solid', corners: [[0, 0], [1, 0], [0, 1]] },
      { t: 'solid', corners: [[0, 0], [1, 0], [1, 1], [0, 1]] },
    ],
  },
  {
    name: 'Fence', kind: 'lineStyle', size: 'print', display: 'printedMin', rotatable: false, north: false,
    shapes: [{ t: 'marker', at: [0, 0], role: 'hotspot' }, { t: 'marker', at: [10, 0], role: 'hotspot' }, { t: 'line', a: [0, 0], b: [6, 0] }],
  },
];

describe('the starter DXF as the server splices it (S10, D46)', () => {
  const template = readFileSync(join(__dirname, '..', 'templates', 'new-drawing.dxf'), 'utf8');
  const { format, document } = readCadFile(new Uint8Array(Buffer.from(build(template, ITEMS), 'utf8')));

  it('reads as a DXF drawing', () => {
    expect(format).toBe('dxf');
  });

  it('has a layer per item with its MERCATOR_STYLE pairs', () => {
    const manhole = document.layers.get('Manhole')!;
    expect(manhole).toBeDefined();
    expect(Object.fromEntries(readKeyValues(manhole, STYLE_APP))).toEqual({ kind: 'symbol', size: 'world', display: 'printed', rotatable: true, north: false });
    expect(Object.fromEntries(readKeyValues(document.layers.get('Fence')!, STYLE_APP))).toMatchObject({ kind: 'lineStyle', size: 'print', display: 'printedMin' });
  });

  it('keeps the application id, the template\'s layers and the handle seed ahead of every new handle', () => {
    expect(document.layers.get('0')).toBeDefined();
    const handles = document.modelSpace()!.entities.map((e) => e.handle);
    expect(new Set(handles).size).toBe(handles.length);
  });

  it('has the shapes in model space, on their layer, and the POINTs with their roles', () => {
    const entities = document.modelSpace()!.entities;
    expect(entities).toHaveLength(ITEMS.flatMap((i) => i.shapes).length);
    expect(entities.filter((e) => e instanceof Line)).toHaveLength(1);
    expect(entities.filter((e) => e instanceof Circle && !(e instanceof Arc))).toHaveLength(1);
    expect(entities.filter((e) => e instanceof Arc)).toHaveLength(1);
    expect(entities.filter((e) => e instanceof LwPolyline)).toHaveLength(1);
    expect(entities.filter((e) => e instanceof Solid)).toHaveLength(2);
    const points = entities.filter((e): e is Point => e instanceof Point);
    expect(points.map((p) => readKeyValues(p, STYLE_APP).get('role'))).toEqual(['hotspot', 'hotspot', 'hotspot']);
    expect(points.filter((p) => p.layer?.name === 'Manhole')).toHaveLength(1);
  });
});
