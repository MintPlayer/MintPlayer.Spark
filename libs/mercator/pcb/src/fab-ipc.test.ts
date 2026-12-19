import { describe, expect, it } from 'vitest';
import { fabFiles, type FabBoard, type FabFile, type FabOptions, type FabPad, type FabPart } from './index';

// The choices of the fab job (docs/mercator_pcb_PRD.md §5.7): IPC-D-356A, Gerber X3's component layers and IPC-2581 revision C.

function pad(over: Partial<FabPad> & Pick<FabPad, 'designator' | 'number' | 'x' | 'y'>): FabPad {
  return {
    net: '',
    shape: 'rect',
    w: 1,
    h: 0.6,
    rotation: 0,
    polygon: [],
    layers: 1,
    drill: 0,
    plated: true,
    maskExpansion: 0.05,
    pasteExpansion: 0,
    ...over
  };
}

function part(designator: string, value: string, footprint: string, x: number, y: number, over: Partial<FabPart> = {}): FabPart {
  return { designator, component: 'X', value, footprint, x, y, rotation: 90, side: 0, parameters: {}, dnp: false, ...over };
}

const board: FabBoard = {
  name: 'Ipc board',
  copperCount: 2,
  thickness: 1.6,
  outerCopperOz: 1,
  innerCopperOz: 0.5,
  finish: 'enig',
  clearance: 0.15,
  trackWidth: 0.15,
  outlines: [[0, 0, 40, 0, 40, 30, 0, 30]],
  pads: [
    pad({ designator: 'R1', number: '1', x: 10, y: 10, net: 'SIG_A' }),
    pad({ designator: 'R1', number: '2', x: 12, y: 10 }),
    pad({ designator: 'J1', number: '1', x: 30.5, y: 12.25, shape: 'circle', w: 1.6, h: 1.6, layers: 3, drill: 0.8, net: 'GND' }),
    pad({ designator: 'U1', number: '1', x: 20, y: 20, layers: 2, net: 'SIG_A' }),
    pad({ designator: '', number: '', x: 5, y: 5, shape: 'circle', w: 3.2, h: 3.2, layers: 0, drill: 3.2, plated: false })
  ],
  tracks: [{ net: 'SIG_A', layer: 0, width: 0.25, points: [10, 10, 15, 10] }],
  vias: [{ net: 'GND', x: 25, y: 15, diameter: 0.6, drill: 0.3, from: 0, to: 1, tented: true }],
  regions: [{ net: 'GND', layer: 1, points: [3, 12, 8, 12, 8, 16, 3, 16] }],
  strokes: [{ layer: 'silk', side: 0, x0: 1, y0: 1, x1: 3, y1: 1, width: 0.15 }],
  fills: [],
  parts: [
    part('R1', '1k & <5%> "x"', 'R_0603', 10, 10, { height: 0.5 }),
    part('J1', 'Header', 'PinHeader', 30.5, 12.25, { rotation: 0 }),
    part('U1', 'MCU', 'QFN', 20, 20, { side: 1, rotation: 0, outline: [19, 19, 21, 19, 21, 21, 19, 21] }),
    part('C1', '100n', 'C_0402', 15, 15, { dnp: true })
  ]
};

function options(over: Partial<FabOptions> = {}): FabOptions {
  return {
    fab: 'generic',
    date: '2026-12-17T10:00:00+00:00',
    software: 'Mercator',
    version: '1.2.3',
    job: true,
    bom: false,
    cpl: false,
    ipcD356: false,
    gerberX3: false,
    ipc2581: false,
    rotationOffsets: {},
    ...over
  };
}

const get = (files: FabFile[], name: string) => files.find((f) => f.name === name)!;

describe('IPC-D-356A', () => {
  const files = fabFiles(board, options({ ipcD356: true }));
  const text = get(files, 'Ipc_board-ipc356.ipc').text;
  const lines = text.split('\r\n');
  const records = lines.filter((l) => l.startsWith('317'));

  it('has the header records and ends with 999', () => {
    expect(lines.some((l) => l.startsWith('P  JOB'))).toBe(true);
    expect(lines).toContain('P  UNITS CUST 1');
    expect(lines.some((l) => l.startsWith('C  '))).toBe(true);
    expect(lines[lines.length - 2]).toBe('999');
  });

  it('writes a record per pad with copper on an outer layer and per via, in fixed columns', () => {
    // R1-1, R1-2, J1-1, U1-1 and the via; the hole without copper is left out.
    expect(records).toHaveLength(5);
    const r1 = records.find((l) => l.slice(18, 24).trim() === 'R1' && l.slice(25, 31).trim() === '1')!;
    expect(r1.slice(3, 17)).toBe('SIG_A         ');
    expect(r1[17]).toBe(' ');
    expect(r1[24]).toBe('-');
    expect(r1[31]).toBe(' ');
    expect(r1.slice(32, 38)).toBe('      ');
    expect(r1.slice(38, 41)).toBe('A01');
    expect(r1.slice(41, 49)).toBe('X+010000');
    expect(r1.slice(49, 57)).toBe('Y+010000');
    expect(r1.slice(57, 62)).toBe('X1000');
    expect(r1.slice(62, 67)).toBe('Y0600');
    expect(r1.slice(67, 71)).toBe('R000');
  });

  it('writes a pad without a net as N/C, a through hole with its drill, plating and both sides', () => {
    const r2 = records.find((l) => l.slice(18, 24).trim() === 'R1' && l.slice(25, 31).trim() === '2')!;
    expect(r2.slice(3, 17).trim()).toBe('N/C');
    const j1 = records.find((l) => l.slice(18, 24).trim() === 'J1')!;
    expect(j1.slice(32, 38)).toBe('D0800P');
    expect(j1.slice(38, 41)).toBe('A00');
    expect(j1.slice(41, 57)).toBe('X+030500Y+012250');
  });

  it('writes the via as VIA with its midpoint mark, and a bottom pad on the bottom', () => {
    const via = records.find((l) => l.slice(18, 24).trim() === 'VIA')!;
    expect(via.slice(3, 17).trim()).toBe('GND');
    expect(via[31]).toBe('M');
    expect(via.slice(32, 38)).toBe('D0300P');
    expect(via.slice(38, 41)).toBe('A00');
    const u1 = records.find((l) => l.slice(18, 24).trim() === 'U1')!;
    expect(u1.slice(38, 41)).toBe('A02');
  });
});

describe('Gerber X3 component layers', () => {
  const files = fabFiles(board, options({ gerberX3: true }));
  const top = get(files, 'Ipc_board-component-top.gbr').text;
  const bottom = get(files, 'Ipc_board-component-bottom.gbr').text;

  it('names the file function per side, with the copper count for the bottom', () => {
    expect(top).toContain('%TF.FileFunction,Component,L1,Top*%');
    expect(bottom).toContain('%TF.FileFunction,Component,L2,Bot*%');
  });

  it('gives each part its attributes, its outline and its pins', () => {
    expect(top).toContain('%TO.C,R1*%');
    expect(top).toContain('%TO.CRot,90*%');
    expect(top).toContain('%TO.CVal,1k & <5\\u0025> "x"*%');
    expect(top).toContain('%TO.CFtp,R_0603*%');
    expect(top).toContain('%TO.CMnt,SMD*%');
    expect(top).toContain('%TO.CHgt,0.5*%');
    expect(top).toContain('%TO.CMnt,TH*%');
    expect(top).toContain('%TA.AperFunction,ComponentMain*%');
    expect(top).toContain('%TA.AperFunction,ComponentOutline,Footprint*%');
    expect(top).toContain('%TA.AperFunction,ComponentPin*%');
    expect(top).toContain('%TO.P,R1,1*%');
    expect(top).toContain('%TO.P,R1,2*%');
    expect(top).toContain('%TO.P,J1,1*%');
    expect(top.endsWith('M02*\n')).toBe(true);
  });

  it('uses the body outline when the part has one, and leaves a part that is not populated out', () => {
    expect(bottom).toContain('%TA.AperFunction,ComponentOutline,Body*%');
    expect(bottom).toContain('%TO.C,U1*%');
    expect(top).not.toContain('%TO.C,C1*%');
    expect(top).not.toContain('%TO.C,U1*%');
  });

  it('writes a side only when it has a part', () => {
    const onlyTop = { ...board, parts: board.parts.filter((p) => p.side === 0) };
    const names = fabFiles(onlyTop, options({ gerberX3: true })).map((f) => f.name);
    expect(names).toContain('Ipc_board-component-top.gbr');
    expect(names).not.toContain('Ipc_board-component-bottom.gbr');
  });
});

/** A small well-formedness check: every tag closes in order, attributes are quoted, and no raw & or < is left in a value. */
function tagsOf(xml: string): { name: string; attrs: Record<string, string>; kind: 'open' | 'close' | 'self' }[] {
  const out: { name: string; attrs: Record<string, string>; kind: 'open' | 'close' | 'self' }[] = [];
  const re = /<(\/?)([A-Za-z][\w.-]*)((?:\s+[\w:.-]+="[^"<&]*(?:&(?:amp|lt|gt|quot|apos);[^"<&]*)*")*)\s*(\/?)>/g;
  const body = xml.replace(/^<\?xml[^>]*\?>\s*/, '');
  let last = 0;
  for (const m of body.matchAll(re)) {
    expect(body.slice(last, m.index).trim()).toBe('');
    last = m.index! + m[0].length;
    const attrs: Record<string, string> = {};
    for (const a of m[3].matchAll(/([\w:.-]+)="([^"]*)"/g)) attrs[a[1]] = a[2];
    out.push({ name: m[2], attrs, kind: m[1] === '/' ? 'close' : m[4] === '/' ? 'self' : 'open' });
  }
  expect(body.slice(last).trim()).toBe('');
  const stack: string[] = [];
  for (const t of out) {
    if (t.kind === 'open') stack.push(t.name);
    else if (t.kind === 'close') expect(stack.pop()).toBe(t.name);
  }
  expect(stack).toEqual([]);
  return out;
}

describe('IPC-2581 revision C', () => {
  const xml = get(fabFiles(board, options({ ipc2581: true })), 'Ipc_board.ipc2581.xml').text;
  const tags = tagsOf(xml);
  const named = (name: string) => tags.filter((t) => t.name === name && t.kind !== 'close');

  it('is well-formed XML with the five characters escaped', () => {
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(xml).toContain('revision="C"');
    expect(xml).not.toContain('1k & <5%>');
    expect(xml).toContain('&amp;');
    expect(xml).toContain('&lt;');
    expect(xml).toContain('&gt;');
    expect(xml).toContain('&quot;');
  });

  it('has the sections in order: Content, LogisticHeader, HistoryRecord, Bom, Ecad', () => {
    const top = tags.filter((t) => ['Content', 'LogisticHeader', 'HistoryRecord', 'Bom', 'Ecad'].includes(t.name) && t.kind === 'open').map((t) => t.name);
    expect(top).toEqual(['Content', 'LogisticHeader', 'HistoryRecord', 'Bom', 'Ecad']);
    expect(named('CadHeader')[0].attrs['units']).toBe('MILLIMETER');
  });

  it('has the layers, the stackup, the profile, the packages, the components and the nets', () => {
    const layers = named('Layer').map((t) => t.attrs['name']);
    expect(layers).toEqual(expect.arrayContaining(['top', 'bottom', 'silk_top', 'silk_bottom', 'drill_plated', 'drill_nonplated']));
    expect(named('StackupLayer')).toHaveLength(2);
    expect(named('Profile')).toHaveLength(1);
    expect(named('Package').map((t) => t.attrs['name']).sort()).toEqual(['C_0402', 'PinHeader', 'QFN', 'R_0603']);
    expect(named('Component').map((t) => t.attrs['refDes'])).toEqual(['C1', 'J1', 'R1', 'U1']);
    expect(named('Component').find((t) => t.attrs['refDes'] === 'U1')!.attrs['layerRef']).toBe('bottom');
    const sig = tags.findIndex((t) => t.name === 'LogicalNet' && t.attrs['name'] === 'SIG_A');
    expect(tags.slice(sig + 1, sig + 3).map((t) => t.attrs['componentRef'])).toEqual(['R1', 'U1']);
  });

  it('has the layer features: pads, tracks, regions and holes', () => {
    expect(named('LayerFeature').map((t) => t.attrs['layerRef'])).toContain('top');
    expect(named('Pad').length).toBeGreaterThanOrEqual(6);
    expect(named('Polyline').length).toBeGreaterThanOrEqual(2);
    expect(named('Contour').length).toBeGreaterThanOrEqual(1);
    const holes = named('Hole');
    expect(holes).toHaveLength(3);
    expect(holes.map((h) => h.attrs['platingStatus']).sort()).toEqual(['NONPLATED', 'PLATED', 'PLATED']);
  });

  it('has a drill layer for each span of copper layers, with the holes of that span', () => {
    const via = (x: number, from: number, to: number) => ({ net: 'GND', x, y: 15, diameter: 0.6, drill: 0.3, from, to, tented: true });
    const four = fabFiles({ ...board, copperCount: 4, vias: [via(25, 0, 3), via(26, 0, 1), via(27, 1, 2), via(28, 0, 1)] }, options({ ipc2581: true }));
    const text = get(four, 'Ipc_board.ipc2581.xml').text;
    const spans = [...text.matchAll(/<Layer name="(drill[^"]*)"[^>]*>\s*<Span fromLayer="([^"]*)" toLayer="([^"]*)"/g)].map((m) => m.slice(1).join(' '));
    expect(spans.sort()).toEqual(['drill_1_2 top inner1', 'drill_2_3 inner1 inner2', 'drill_nonplated top bottom', 'drill_plated top bottom']);
    const holesOf = (layer: string): number => (text.split(`<LayerFeature layerRef="${layer}"`)[1]?.split('</LayerFeature>')[0].match(/<Hole /g) ?? []).length;
    expect([holesOf('drill_1_2'), holesOf('drill_2_3')]).toEqual([2, 1]);
  });

  it('lists a part that is not populated in the Bom, as not populated', () => {
    const c1 = named('RefDes').find((t) => t.attrs['name'] === 'C1')!;
    expect(c1.attrs['populate']).toBe('false');
    expect(named('RefDes').find((t) => t.attrs['name'] === 'R1')!.attrs['populate']).toBe('true');
  });
});

describe('the choices are off by default', () => {
  it('writes none of the three files, and the job file lists each one that is written', () => {
    const none = fabFiles(board, options());
    expect(none.map((f) => f.name).filter((n) => /ipc356|ipc2581|component/.test(n))).toEqual([]);
    expect(get(none, 'Ipc_board.gbrjob').text).not.toMatch(/Component|IPC-/);
    const all = fabFiles(board, options({ ipcD356: true, gerberX3: true, ipc2581: true }));
    const job = get(all, 'Ipc_board.gbrjob').text;
    for (const f of ['Ipc_board-ipc356.ipc', 'Ipc_board-component-top.gbr', 'Ipc_board-component-bottom.gbr', 'Ipc_board.ipc2581.xml']) {
      expect(all.map((x) => x.name)).toContain(f);
      expect(job).toContain(f);
    }
  });

  it('writes each one alone when only it is asked for', () => {
    const only = (key: 'ipcD356' | 'gerberX3' | 'ipc2581') => fabFiles(board, options({ [key]: true })).map((f) => f.name).filter((n) => /ipc356|ipc2581|component/.test(n));
    expect(only('ipcD356')).toEqual(['Ipc_board-ipc356.ipc']);
    expect(only('gerberX3')).toEqual(['Ipc_board-component-top.gbr', 'Ipc_board-component-bottom.gbr']);
    expect(only('ipc2581')).toEqual(['Ipc_board.ipc2581.xml']);
  });
});
