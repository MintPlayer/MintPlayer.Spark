import { createParser } from '@tracespace/parser';
import { describe, expect, it } from 'vitest';
import { fabBomLines, fabCplRotation, fabFiles, fabNaturalCompare, type FabBoard, type FabFile, type FabHouse, type FabOptions, type FabPad, type FabPart } from './index';

// The fab set (docs/mercator_pcb_PRD.md §5.7 F1, F2, spike S7). Every file the writers make is read back by @tracespace/parser, an
// independent reader (MIT), and what it finds is compared with the board: nothing here asks the writers what they meant to write.

// --- a reader on top of the parser -------------------------------------------------------------------------------------------------

interface Node {
  type: string;
  [key: string]: any;
}

function parseTree(text: string, drill = false): Node {
  // The parser (5.0.0-next.0) does not know Excellon's `%` that ends the header; M95 is the same thing in the standard.
  const source = drill ? text.replace(/\n%\n/, '\nM95\n') : text;
  const p = createParser();
  p.feed(source);
  return p.results() as unknown as Node;
}

interface Point {
  x: number;
  y: number;
}
interface Flash extends Point {
  tool: string;
}
interface Gerber {
  tree: Node;
  tools: Map<string, Node>;
  flashes: Flash[];
  /** Every coordinate of every graphic. */
  points: Point[];
  segments: Point[][];
  regions: Point[][];
  unknown: string[];
}

const mm = (v: string) => Number(v) / 1e6;

function readGerber(text: string): Gerber {
  const tree = parseTree(text);
  const g: Gerber = { tree, tools: new Map(), flashes: [], points: [], segments: [], regions: [], unknown: [] };
  let tool = '';
  let region = false;
  let path: Point[] | null = null;
  let regionPath: Point[] | null = null;
  for (const c of tree['children'] as Node[]) {
    if (c.type === 'toolDefinition') g.tools.set(c['code'], c);
    else if (c.type === 'toolChange') tool = c['code'];
    else if (c.type === 'regionMode') {
      region = c['region'];
      if (region) regionPath = [];
      else if (regionPath) {
        g.regions.push(regionPath);
        regionPath = null;
      }
    } else if (c.type === 'graphic') {
      const pt = { x: mm(c['coordinates'].x), y: mm(c['coordinates'].y) };
      g.points.push(pt);
      if (c['graphic'] === 'shape') g.flashes.push({ ...pt, tool });
      else if (region) regionPath!.push(pt);
      else if (c['graphic'] === 'move') {
        path = [pt];
        g.segments.push(path);
      } else if (c['graphic'] === 'segment') path!.push(pt);
    } else if (c.type === 'unimplemented') g.unknown.push(c['value']);
  }
  return g;
}

interface Hit extends Point {
  diameter: number;
}
function readDrill(text: string): { tree: Node; hits: Hit[] } {
  // A number without a decimal point is read in a fixed format: X22 is 0.022 mm, and the parser here would take it as 22 (SP4 at JLCPCB).
  expect(text.match(/^(?:X|T\d+C).*$/gm)!.filter((line) => !/^(?:X-?\d+\.\d+Y-?\d+\.\d+|T\d+C\d+\.\d+)$/.test(line))).toEqual([]);
  const tree = parseTree(text, true);
  const diameters = new Map<string, number>();
  let tool = '';
  const hits: Hit[] = [];
  for (const c of tree['children'] as Node[]) {
    if (c.type === 'toolDefinition') diameters.set(c['code'], c['shape'].diameter);
    else if (c.type === 'toolChange') tool = c['code'];
    else if (c.type === 'graphic') hits.push({ x: Number(c['coordinates'].x), y: Number(c['coordinates'].y), diameter: diameters.get(tool)! });
  }
  return { tree, hits };
}

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
const hasFlash = (g: Gerber, x: number, y: number) => g.flashes.some((f) => near(f.x, x) && near(f.y, y));

// --- the boards ----------------------------------------------------------------------------------------------------------------------

const W = 40;
const H = 30;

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

function boardOf(copperCount: number): FabBoard {
  const all = (1 << copperCount) - 1;
  const bottom = 1 << (copperCount - 1);
  const rot = (30 * Math.PI) / 180;
  const rotRect = [
    [-0.5, -0.3],
    [0.5, -0.3],
    [0.5, 0.3],
    [-0.5, 0.3]
  ].flatMap(([cx, cy]) => [12 + cx * Math.cos(rot) - cy * Math.sin(rot), 10 + cx * Math.sin(rot) + cy * Math.cos(rot)]);
  return {
    name: 'Test board',
    copperCount,
    thickness: 1.6,
    outerCopperOz: 1,
    innerCopperOz: 0.5,
    finish: 'enig',
    clearance: 0.15,
    trackWidth: 0.15,
    outlines: [
      [0, 0, W, 0, W, H, 0, H],
      [35, 5, 38, 5, 38, 8, 35, 8]
    ],
    pads: [
      pad({ designator: 'R1', number: '1', x: 10, y: 10, net: 'N1' }),
      pad({ designator: 'R1', number: '2', x: 12, y: 10, rotation: 30, polygon: rotRect, net: 'N2' }),
      pad({ designator: 'R1', number: '3', x: 11, y: 12, maskExpansion: null, pasteExpansion: null }),
      pad({ designator: 'U1', number: '1', x: 20, y: 10, shape: 'polygon', polygon: [19.5, 9.5, 20.5, 9.5, 20, 10.7], net: 'N1' }),
      pad({ designator: 'U1', number: '2', x: 22, y: 10, shape: 'circle', w: 0.8, h: 0.8 }),
      pad({ designator: 'U1', number: '3', x: 16, y: 10, shape: 'oval', w: 1.6, h: 0.6 }),
      pad({ designator: 'U1', number: '4', x: 18, y: 10, shape: 'oval', w: 1.6, h: 0.6, rotation: 45 }),
      pad({ designator: 'J1', number: '1', x: 30, y: 10, shape: 'circle', w: 1.6, h: 1.6, layers: all, drill: 0.8, pasteExpansion: null, net: 'GND' }),
      pad({ designator: 'J1', number: '2', x: 32, y: 10, shape: 'rect', w: 1.6, h: 1.6, layers: all, drill: 1, pasteExpansion: null }),
      pad({ designator: '', number: '', x: 5, y: 5, shape: 'circle', w: 3.2, h: 3.2, layers: 0, drill: 3.2, plated: false, maskExpansion: 0.1, pasteExpansion: null }),
      pad({ designator: 'D1', number: '1', x: 10, y: 20, shape: 'circle', w: 1, h: 1, layers: bottom, net: 'N3' })
    ],
    tracks: [{ net: 'N1', layer: 0, width: 0.25, points: [10, 10, 15, 10, 15, 15] }],
    vias: [
      { net: 'N1', x: 25, y: 15, diameter: 0.6, drill: 0.3, from: 0, to: copperCount - 1, tented: true },
      { net: 'N1', x: 26, y: 15, diameter: 0.6, drill: 0.3, from: 0, to: copperCount - 1, tented: false }
    ],
    regions: [{ net: 'GND', layer: 0, points: [3, 12, 8, 12, 8, 16, 3, 16] }],
    strokes: [
      { layer: 'silk', side: 0, x0: 1, y0: 1, x1: 3, y1: 1, width: 0.15 },
      { layer: 'silk', side: 1, x0: 1, y0: 2, x1: 3, y1: 2, width: 0.15 },
      { layer: 'fab', side: 0, x0: 1, y0: 3, x1: 3, y1: 3, width: 0.1 }
    ],
    fills: [{ layer: 'silk', side: 0, points: [20, 20, 22, 20, 21, 22] }],
    parts: [
      part('R2', '10k', 'R_0603', 'C25804', 10, 10, 350),
      part('R10', '10k', 'R_0603', 'C25804', 12, 10, 0),
      part('R1', '10k', 'R_0603', 'C25804', 14, 10, 90),
      part('R3', '10k', 'R_0603', 'C99999', 16, 10, 0),
      part('C1', '100n', 'C_0402', '', 18, 10, -90, { dnp: true }),
      part('U1', 'MCU, "x"', 'QFN-16', '', 20, 10, 270, { side: 1 })
    ]
  };
}

function part(designator: string, value: string, footprint: string, lcsc: string, x: number, y: number, rotation: number, over: Partial<FabPart> = {}): FabPart {
  return {
    designator,
    component: 'X',
    value,
    footprint,
    x,
    y,
    rotation,
    side: 0,
    parameters: lcsc === '' ? {} : { 'LCSC #': lcsc },
    dnp: false,
    ...over
  };
}

function optionsFor(fab: FabHouse, over: Partial<FabOptions> = {}): FabOptions {
  return {
    fab,
    date: '2026-12-17T10:00:00+00:00',
    software: 'Mercator',
    version: '1.2.3',
    job: true,
    bom: true,
    cpl: true,
    ipcD356: false,
    gerberX3: false,
    ipc2581: false,
    rotationOffsets: { R_0603: 180, 'QFN-16': -90 },
    ...over
  };
}

const byName = (files: FabFile[], name: string) => files.find((f) => f.name === name)!;
const gerbers = (files: FabFile[]) => files.filter((f) => /\.(gbr|ger|G[A-Z0-9]{2,3})$/i.test(f.name) && !/gbrjob$/i.test(f.name));

function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') continue;
    else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  return rows;
}

// --- the tests -----------------------------------------------------------------------------------------------------------------------

describe('fab set: Gerber read back by an independent parser (S7)', () => {
  for (const layers of [2, 4]) {
    const board = boardOf(layers);
    const files = fabFiles(board, optionsFor('generic'));
    const last = layers - 1;
    const copper = (k: number) => readGerber(byName(files, k === 0 ? 'Test_board-F_Cu.gbr' : k === last ? 'Test_board-B_Cu.gbr' : `Test_board-In${k}_Cu.gbr`).text);

    it(`${layers} layers: every Gerber parses to its end, and the only things the parser does not interpret are attributes`, () => {
      // Proves the files are well formed RS-274X: the parser reaches M02 and understands every command but the %T… attributes.
      const list = gerbers(files);
      expect(list.length).toBe(layers + 7);
      for (const f of list) {
        const g = readGerber(f.text);
        expect(g.tree['done'], f.name).toBe(true);
        expect(g.unknown.filter((u) => !/^%T[FAOD]/.test(u)), f.name).toEqual([]);
        expect(g.tree['children'].some((c: Node) => c.type === 'coordinateFormat' && c['format'][0] === 4 && c['format'][1] === 6)).toBe(true);
        expect(g.tree['children'].some((c: Node) => c.type === 'units' && c['units'] === 'mm')).toBe(true);
        expect(f.text).toContain('%TF.FileFunction,');
        expect(f.text).toContain('%TF.GenerationSoftware,Mercator,1.2.3*%');
        expect(f.text).toContain('%TF.CreationDate,2026-12-17T10:00:00+00:00*%');
        expect(f.text).toContain('%TF.FilePolarity,Positive*%');
      }
    });

    it(`${layers} layers: each pad is flashed at its centre on the layers it is on, and nowhere else`, () => {
      // The pad is a D03 flash at (x, y) whatever its shape; a pad that is not on a layer has no flash there.
      const top = copper(0);
      const bottom = copper(last);
      for (const p of board.pads) {
        const isTop = (p.layers & 1) !== 0;
        const isBottom = (p.layers & (1 << last)) !== 0;
        expect(hasFlash(top, p.x, p.y), `${p.designator}-${p.number} top`).toBe(isTop);
        expect(hasFlash(bottom, p.x, p.y), `${p.designator}-${p.number} bottom`).toBe(isBottom);
      }
      for (let k = 1; k < last; k++) {
        const inner = copper(k);
        expect(hasFlash(inner, 30, 10)).toBe(true);
        expect(hasFlash(inner, 10, 10)).toBe(false);
        expect(hasFlash(inner, 25, 15)).toBe(true);
      }
      expect(hasFlash(top, 25, 15)).toBe(true);
      expect(hasFlash(bottom, 26, 15)).toBe(true);
    });

    it(`${layers} layers: rotated and polygon pads are aperture macros, round and straight ones standard apertures`, () => {
      const top = copper(0);
      const shapeAt = (x: number, y: number) => {
        const f = top.flashes.find((q) => near(q.x, x) && near(q.y, y))!;
        return top.tools.get(f.tool)!['shape'];
      };
      expect(shapeAt(10, 10).type).toBe('rectangle');
      expect(shapeAt(12, 10).type).toBe('macroShape');
      expect(shapeAt(12, 10).params).toEqual([1, 0.6, 30]);
      expect(shapeAt(20, 10).type).toBe('macroShape');
      expect(shapeAt(22, 10).type).toBe('circle');
      expect(shapeAt(16, 10).type).toBe('obround');
      expect(shapeAt(18, 10).type).toBe('macroShape');
      // The polygon's macro has the outline relative to the flash point: (−0.5, −0.5), (0.5, −0.5), (0, 0.7).
      const macro = top.tree['children'].find((c: Node) => c.type === 'toolMacro' && c['children'][0].code === '4');
      expect(macro['children'][0].modifiers.slice(1, 3)).toEqual([3, -0.5]);
    });

    it(`${layers} layers: the track is a draw, the pour a region, the object attributes name net, part and pin`, () => {
      const top = copper(0);
      expect(top.segments.some((s) => s.length === 3 && near(s[0].x, 10) && near(s[2].y, 15))).toBe(true);
      expect(top.regions.length).toBe(1);
      expect(top.regions[0].length).toBe(5);
      expect(top.regions[0][0]).toEqual(top.regions[0][4]);
      const text = byName(files, 'Test_board-F_Cu.gbr').text;
      expect(text).toContain('%TO.N,N1*%');
      expect(text).toContain('%TO.C,J1*%');
      expect(text).toContain('%TO.P,J1,1*%');
      expect(text).toContain('%TA.AperFunction,SMDPad,CuDef*%');
      expect(text).toContain('%TA.AperFunction,ComponentPad*%');
      expect(text).toContain('%TA.AperFunction,ViaPad*%');
      expect(text).toContain('%TA.AperFunction,Conductor*%');
      expect(copper(1 % layers === 0 ? 0 : 1).tree['done']).toBe(true);
    });

    it(`${layers} layers: mask openings follow the pads and the untented via, paste only the surface pads that have paste`, () => {
      const maskTop = readGerber(byName(files, 'Test_board-F_Mask.gbr').text);
      const maskBottom = readGerber(byName(files, 'Test_board-B_Mask.gbr').text);
      expect(hasFlash(maskTop, 10, 10)).toBe(true);
      // The opening is the copper grown by the expansion: 1.0 x 0.6 grows to 1.1 x 0.7.
      const open = maskTop.tools.get(maskTop.flashes.find((f) => near(f.x, 10) && near(f.y, 10))!.tool)!['shape'];
      expect(open.xSize).toBeCloseTo(1.1);
      expect(open.ySize).toBeCloseTo(0.7);
      expect(hasFlash(maskTop, 11, 12)).toBe(false); // a covered pad: maskExpansion null
      expect(hasFlash(maskTop, 25, 15)).toBe(false); // a tented via
      expect(hasFlash(maskTop, 26, 15)).toBe(true);
      expect(hasFlash(maskBottom, 26, 15)).toBe(true);
      expect(hasFlash(maskBottom, 10, 20)).toBe(true);
      expect(hasFlash(maskBottom, 10, 10)).toBe(false);
      expect(hasFlash(maskTop, 5, 5)).toBe(true); // a hole without copper, open on both sides
      expect(hasFlash(maskBottom, 5, 5)).toBe(true);
      expect(hasFlash(maskTop, 30, 10)).toBe(true);
      const pasteTop = readGerber(byName(files, 'Test_board-F_Paste.gbr').text);
      const pasteBottom = readGerber(byName(files, 'Test_board-B_Paste.gbr').text);
      expect(hasFlash(pasteTop, 10, 10)).toBe(true);
      expect(hasFlash(pasteTop, 30, 10)).toBe(false);
      expect(hasFlash(pasteTop, 11, 12)).toBe(false);
      expect(hasFlash(pasteBottom, 10, 20)).toBe(true);
      expect(hasFlash(pasteBottom, 10, 10)).toBe(false);
    });

    it(`${layers} layers: silk takes silk strokes and fills of its side only; the profile is the outlines`, () => {
      const silkTop = readGerber(byName(files, 'Test_board-F_Silkscreen.gbr').text);
      const silkBottom = readGerber(byName(files, 'Test_board-B_Silkscreen.gbr').text);
      expect(silkTop.segments.length).toBe(1);
      expect(silkTop.segments[0].map((p) => [p.x, p.y])).toEqual([
        [1, 1],
        [3, 1]
      ]);
      expect(silkTop.regions.length).toBe(1);
      expect(silkBottom.segments.length).toBe(1);
      expect(near(silkBottom.segments[0][0].y, 2)).toBe(true);
      expect(silkBottom.regions.length).toBe(0);
      const profile = readGerber(byName(files, 'Test_board-Edge_Cuts.gbr').text);
      expect(profile.segments.length).toBe(2);
      expect(profile.segments[0].length).toBe(5);
      expect(profile.segments[0][0]).toEqual(profile.segments[0][4]);
    });

    it(`${layers} layers: nothing of any layer lies outside the profile's bounding box`, () => {
      for (const f of gerbers(files)) {
        for (const p of readGerber(f.text).points) {
          expect(p.x, f.name).toBeGreaterThanOrEqual(0);
          expect(p.x, f.name).toBeLessThanOrEqual(W);
          expect(p.y, f.name).toBeGreaterThanOrEqual(0);
          expect(p.y, f.name).toBeLessThanOrEqual(H);
        }
      }
      for (const name of ['Test_board-PTH.drl', 'Test_board-NPTH.drl']) {
        for (const h of readDrill(byName(files, name).text).hits) {
          expect(h.x).toBeGreaterThanOrEqual(0);
          expect(h.x).toBeLessThanOrEqual(W);
          expect(h.y).toBeGreaterThanOrEqual(0);
          expect(h.y).toBeLessThanOrEqual(H);
        }
      }
    });

    it(`${layers} layers: each drill hit is a hole of the board, plated ones in PTH, the others in NPTH`, () => {
      const pth = readDrill(byName(files, 'Test_board-PTH.drl').text);
      const npth = readDrill(byName(files, 'Test_board-NPTH.drl').text);
      expect(pth.tree['done']).toBe(true);
      expect(npth.tree['done']).toBe(true);
      const expected = (plated: boolean): Hit[] => [
        ...board.pads.filter((p) => p.drill > 0 && p.plated === plated).map((p) => ({ x: p.x, y: p.y, diameter: p.drill })),
        ...(plated ? board.vias.map((v) => ({ x: v.x, y: v.y, diameter: v.drill })) : [])
      ];
      const key = (h: Hit) => `${h.x.toFixed(4)},${h.y.toFixed(4)},${h.diameter.toFixed(4)}`;
      expect(pth.hits.map(key).sort()).toEqual(expected(true).map(key).sort());
      expect(npth.hits.map(key).sort()).toEqual(expected(false).map(key).sort());
      const text = byName(files, 'Test_board-PTH.drl').text;
      expect(text).toContain(`; #@! TF.FileFunction,Plated,1,${layers},PTH`);
      expect(text).toContain('; #@! TA.AperFunction,Plated,PTH,ViaDrill');
      expect(text).toContain('; #@! TA.AperFunction,Plated,PTH,ComponentDrill');
      expect(byName(files, 'Test_board-NPTH.drl').text).toContain(`; #@! TF.FileFunction,NonPlated,1,${layers},NPTH`);
      expect(byName(files, 'Test_board-NPTH.drl').text).toContain('MechanicalDrill');
      expect(text.startsWith('M48\n')).toBe(true);
      expect(text.trimEnd().endsWith('M30')).toBe(true);
    });
  }

  it('writes a hole at whole millimetres, and a whole tool, with a decimal point', () => {
    const text = byName(fabFiles({ ...boardOf(2), vias: [], pads: [pad({ designator: 'J1', number: '1', x: 22, y: 0, layers: 3, drill: 1 })] }, optionsFor('jlcpcb')), 'Test_board-PTH.drl').text;
    expect(text).toContain('\nT1C1.0\n');
    expect(text).toContain('\nX22.0Y0.0\n');
  });

  it('is deterministic: the same board and options give the same files, with the given date', () => {
    const a = fabFiles(boardOf(4), optionsFor('jlcpcb'));
    const b = fabFiles(boardOf(4), optionsFor('jlcpcb'));
    expect(a).toEqual(b);
  });
});

describe('fab set: names per fab', () => {
  const list = (fab: FabHouse, layers = 4) => fabFiles(boardOf(layers), optionsFor(fab)).map((f) => f.name);

  it('jlcpcb: Protel names, inner layers G2L and G3L, drills -PTH.drl and -NPTH.drl', () => {
    expect(list('jlcpcb')).toEqual([
      'Test_board.GTL',
      'Test_board.G2L',
      'Test_board.G3L',
      'Test_board.GBL',
      'Test_board.GTS',
      'Test_board.GBS',
      'Test_board.GTP',
      'Test_board.GBP',
      'Test_board.GTO',
      'Test_board.GBO',
      'Test_board.GKO',
      'Test_board-PTH.drl',
      'Test_board-NPTH.drl',
      'Test_board.gbrjob',
      'Test_board-BOM.csv',
      'Test_board-CPL.csv'
    ]);
  });

  it('pcbway: Protel names, inner layers G1 and G2', () => {
    const names = list('pcbway');
    expect(names.slice(0, 4)).toEqual(['Test_board.GTL', 'Test_board.G1', 'Test_board.G2', 'Test_board.GBL']);
    expect(names).toContain('Test_board.GKO');
    expect(names).toContain('Test_board-NPTH.drl');
  });

  it('aisler: <name>.<layer>.ger and the .xln drills', () => {
    const names = list('aisler');
    expect(names.slice(0, 4)).toEqual(['Test_board.toplayer.ger', 'Test_board.internalplane1.ger', 'Test_board.internalplane2.ger', 'Test_board.bottomlayer.ger']);
    expect(names).toContain('Test_board.boardoutline.ger');
    expect(names).toContain('Test_board.drills_pth.xln');
    expect(names).toContain('Test_board.holes_npth.xln');
  });

  it('eurocircuits and generic: KiCad-like X2 names', () => {
    for (const fab of ['eurocircuits', 'generic'] as const) {
      const names = list(fab);
      expect(names.slice(0, 4)).toEqual(['Test_board-F_Cu.gbr', 'Test_board-In1_Cu.gbr', 'Test_board-In2_Cu.gbr', 'Test_board-B_Cu.gbr']);
      expect(names).toContain('Test_board-Edge_Cuts.gbr');
    }
  });

  it('leaves out the job, BOM and CPL unless asked, and the NPTH file when there is no such hole', () => {
    const board = { ...boardOf(2), pads: boardOf(2).pads.filter((p) => p.plated) };
    const names = fabFiles(board, optionsFor('generic', { job: false, bom: false, cpl: false })).map((f) => f.name);
    expect(names.some((n) => /gbrjob|csv|NPTH/.test(n))).toBe(false);
    expect(names).toContain('Test_board-PTH.drl');
  });
});

describe('fab set: job file, BOM and CPL', () => {
  const files = fabFiles(boardOf(4), optionsFor('jlcpcb'));

  it('the job file is JSON that lists every file with its function and the board size', () => {
    const job = JSON.parse(byName(files, 'Test_board.gbrjob').text);
    expect(job.GeneralSpecs.Size).toEqual({ X: W, Y: H });
    expect(job.GeneralSpecs.LayerNumber).toBe(4);
    expect(job.GeneralSpecs.BoardThickness).toBe(1.6);
    expect(job.GeneralSpecs.Finish).toBe('ENIG');
    expect(job.Header.CreationDate).toBe('2026-12-17T10:00:00+00:00');
    expect(job.Header.GenerationSoftware.Application).toBe('Mercator');
    const paths = job.FilesAttributes.map((f: { Path: string }) => f.Path);
    expect(paths).toContain('Test_board.GTL');
    expect(paths).toContain('Test_board-NPTH.drl');
    const gtl = job.FilesAttributes.find((f: { Path: string }) => f.Path === 'Test_board.GTL');
    expect(gtl.FileFunction).toBe('Copper,L1,Top');
    expect(job.FilesAttributes.find((f: { Path: string }) => f.Path === 'Test_board.G2L').FileFunction).toBe('Copper,L2,Inr');
    expect(job.FilesAttributes.find((f: { Path: string }) => f.Path === 'Test_board.GBL').FileFunction).toBe('Copper,L4,Bot');
    expect(job.GeneralSpecs.ProjectId.GUID).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('the BOM groups by value, footprint and LCSC number, leaves out DNP parts and sorts designators naturally', () => {
    const rows = csvRows(byName(files, 'Test_board-BOM.csv').text);
    expect(rows[0]).toEqual(['Comment', 'Designator', 'Footprint', 'LCSC Part #']);
    expect(rows.slice(1)).toEqual([
      ['10k', 'R1,R2,R10', 'R_0603', 'C25804'],
      ['10k', 'R3', 'R_0603', 'C99999'],
      ['MCU, "x"', 'U1', 'QFN-16', '']
    ]);
    expect(rows.flat().includes('C1')).toBe(false);
    expect(fabBomLines(boardOf(2).parts).length).toBe(3);
  });

  it('the CPL has one row per populated part, at the middle of its pads, with the footprint offset added to the rotation, in [0, 360)', () => {
    const rows = csvRows(byName(files, 'Test_board-CPL.csv').text);
    expect(rows[0]).toEqual(['Designator', 'Mid X', 'Mid Y', 'Layer', 'Rotation']);
    const body = rows.slice(1);
    expect(body.map((r) => r[0])).toEqual(['R1', 'R2', 'R3', 'R10', 'U1']);
    const by = (d: string) => body.find((r) => r[0] === d)!;
    expect(by('R2')).toEqual(['R2', '10', '10', 'Top', '170']); // 350 + 180 = 530 -> 170
    expect(by('R10')[4]).toBe('180');
    expect(by('R1')[4]).toBe('270');
    // Its pads are from 16 to 22, wherever its footprint has its origin.
    expect(by('U1')).toEqual(['U1', '19', '10', 'Bottom', '0']); // 270 + 90: on the bottom the offset turns it the other way round
    expect(by('R10').slice(1, 3)).toEqual(['12', '10']); // no pads: its origin
    expect(fabCplRotation(boardOf(2).parts[4], 0)).toBe(270); // -90 -> 270
  });

  // docs/mercator_pcb_quality_PRD.md Q-D25: what a part on the bottom looks like, worked out from its pad 1 and not from the formula.
  it.each([
    [0, 0],
    [90, 0],
    [180, 0],
    [270, 0],
    [0, 90],
    [90, 90],
    [30, -45],
  ])('turns a part of %i° on the bottom, its reel at %i°, so that its first pad is where the board has it, for both ways to look', (rotation, offset) => {
    const part: FabPart = { ...boardOf(2).parts[4], rotation, side: 1 };
    const turned = ([x, y]: readonly [number, number], degrees: number): [number, number] => {
      const a = (degrees * Math.PI) / 180;
      return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
    };
    const over = ([x, y]: readonly [number, number]): [number, number] => [-x, y];
    // The reel's part turned by its offset is the footprint. Pad 1 off both axes tells every turn and every mirror apart.
    const reel = [3, 1] as const;
    const onBoard = turned(over(turned(reel, offset)), rotation);
    const above = turned(over(reel), fabCplRotation(part, offset, 'above'));
    const below = turned(reel, fabCplRotation(part, offset, 'below'));
    for (const axis of [0, 1]) {
      expect(above[axis]).toBeCloseTo(onBoard[axis], 9);
      // Whoever turned the board over sees left as right.
      expect(below[axis]).toBeCloseTo(over(onBoard)[axis], 9);
    }
  });

  it('writes the turn of the bottom parts as the maker reads it, and leaves the top alone', () => {
    const turns = (bottomParts?: 'above' | 'below') => {
      const made = fabFiles(boardOf(2), optionsFor('jlcpcb', { rotationOffsets: {}, bottomParts }));
      return Object.fromEntries(csvRows(byName(made, 'Test_board-CPL.csv').text).slice(1).map((row) => [row[0], row[4]]));
    };
    expect([turns()['U1'], turns('above')['U1'], turns('below')['U1']]).toEqual(['270', '270', '90']);
    expect(turns('below')['R2']).toBe(turns('above')['R2']);
  });

  it('other fabs get the older CPL columns, and a field with a comma or a quote is escaped', () => {
    const generic = fabFiles(boardOf(2), optionsFor('generic'));
    expect(csvRows(byName(generic, 'Test_board-CPL.csv').text)[0]).toEqual(['Designator', 'Val', 'Package', 'Mid X', 'Mid Y', 'Rotation', 'Layer']);
    expect(byName(generic, 'Test_board-BOM.csv').text).toContain('"MCU, ""x"""');
  });

  // docs/mercator_pcb_quality_PRD.md §4.7 Q-D35: each fab's own columns, from its own pages.
  describe('for each fab', () => {
    const board: FabBoard = {
      ...boardOf(2),
      pads: [
        pad({ designator: 'Q1', number: '1', x: 9.06, y: 10.95 }),
        pad({ designator: 'Q1', number: '2', x: 9.06, y: 9.05 }),
        pad({ designator: 'Q1', number: '3', x: 10.94, y: 10 }),
        pad({ designator: 'J1', number: '1', x: 20, y: 10, drill: 1, layers: 3 }),
        pad({ designator: 'J1', number: '2', x: 20, y: 7.46, drill: 1, layers: 3 }),
      ],
      parts: [
        part('Q1', 'BC847', 'SOT-23', '', 10, 10, 0, { component: 'NPN', mount: 'SMD', parameters: { MPN: 'BC847C,215', Manufacturer: 'Nexperia', Farnell: '1081231' } }),
        part('J1', 'Power', 'HDR2', 'C2691448', 20, 10, 0, { mount: 'TH', component: 'HDR2' }),
      ],
    };
    const lists = (fab: FabHouse, over: Partial<FabOptions> = {}) => {
      const made = fabFiles(board, optionsFor(fab, { rotationOffsets: {}, ...over }));
      return [csvRows(byName(made, 'Test_board-BOM.csv').text), csvRows(byName(made, 'Test_board-CPL.csv').text)];
    };

    it('JLCPCB: the maker\'s number is the comment of a part without LCSC\'s, and its turns are those of LCSC\'s parts', () => {
      const [bom, cpl] = lists('jlcpcb');
      expect(bom).toEqual([
        ['Comment', 'Designator', 'Footprint', 'LCSC Part #'],
        ['Power', 'J1', 'HDR2', 'C2691448'],
        ['BC847C,215', 'Q1', 'SOT-23', ''],
      ]);
      expect(cpl.slice(1)).toEqual([
        ['J1', '20', '8.73', 'Top', '270'],
        ['Q1', '10', '10', 'Top', '180'],
      ]);
    });

    it('a turn somebody gave counts in place of the fab\'s own, 0 too', () => {
      expect(lists('jlcpcb', { rotationOffsets: { 'SOT-23': 0, HDR2: 45 } })[1].slice(1).map((line) => line[4])).toEqual(['45', '0']);
    });

    it('PCBWay: the columns of its sample, and only surface parts to place', () => {
      const [bom, cpl] = lists('pcbway');
      expect(bom).toEqual([
        ['Item #', 'Designator', 'Qty', 'Manufacturer', 'Mfg Part #', 'Description / Value', 'Package/Footprint', 'Type', 'Your Instructions / Notes'],
        ['1', 'J1', '1', '', '', 'HDR2 Power', 'HDR2', 'thru-hole', ''],
        ['2', 'Q1', '1', 'Nexperia', 'BC847C,215', 'NPN BC847', 'SOT-23', 'SMD', ''],
      ]);
      expect(cpl.slice(1)).toEqual([['Q1', 'BC847', 'SOT-23', '10', '10', '0', 'Top']]);
    });

    it('Eurocircuits: the columns its guide names, the shop and the side as it writes them', () => {
      const [bom, cpl] = lists('eurocircuits');
      expect(bom).toEqual([
        ['Designator', 'Quantity', 'Value', 'Description', 'Package', 'Manufacturer', 'MPN', 'Supplier', 'SPN'],
        ['J1', '1', 'Power', 'HDR2 Power', 'HDR2', '', '', 'LCSC', 'C2691448'],
        ['Q1', '1', 'BC847', 'NPN BC847', 'SOT-23', 'Nexperia', 'BC847C,215', 'Farnell', '1081231'],
      ]);
      expect(cpl).toEqual([
        ['Designator', 'Comment', 'Layer', 'Footprint', 'Center-X(mm)', 'Center-Y(mm)', 'Rotation', 'Description'],
        ['J1', 'Power', 'TopLayer', 'HDR2', '20', '8.73', '270', 'HDR2 Power'],
        ['Q1', 'BC847', 'TopLayer', 'SOT-23', '10', '10', '270', 'NPN BC847'],
      ]);
    });

    it('any other: the quantity and the maker\'s number beside JLCPCB\'s columns, and no turn of its own', () => {
      const [bom, cpl] = lists('generic');
      expect(bom[0]).toEqual(['Comment', 'Designator', 'Footprint', 'Quantity', 'Manufacturer', 'MPN', 'LCSC Part #']);
      expect(bom[2]).toEqual(['BC847', 'Q1', 'SOT-23', '1', 'Nexperia', 'BC847C,215', '']);
      expect(cpl.slice(1).map((line) => line[5])).toEqual(['0', '0']);
      expect(lists('aisler')).toEqual([bom, cpl]);
    });

    it('parts that are not the same to buy have a line each', () => {
      const lines = fabBomLines([board.parts[0], { ...board.parts[0], designator: 'Q2' }, { ...board.parts[0], designator: 'Q3', parameters: { MPN: 'BC847BLT1G' } }]);
      expect(lines.map(({ designators, mpn }) => [[...designators].join(), mpn])).toEqual([
        ['Q1,Q2', 'BC847C,215'],
        ['Q3', 'BC847BLT1G'],
      ]);
    });
  });

  it('sorts designators naturally', () => {
    expect(['R10', 'R2', 'C1', 'R1'].sort(fabNaturalCompare)).toEqual(['C1', 'R1', 'R2', 'R10']);
  });
});
