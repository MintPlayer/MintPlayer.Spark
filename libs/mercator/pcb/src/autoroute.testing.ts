import { Board, BoardNet, BoardPad, BoardTrack, BoardVia, BoardOutline, DrcNetClass, DrcRules, drc, type DrcMarker } from './generated/drc';
import { AutoConnection, AutoInput, AutoPad, AutoPolygon, Autorouter, type AutoResult } from './generated/autoroute';

// Helpers for the autorouter's tests and benchmark (docs/mercator_pcb_PRD.md §5.9 A2, S9): small boards by hand, the S9 board of 40
// parts, and the design rule check of a result.

let nextPadId = 1;

export function circlePad(input: AutoInput, net: number, x: number, y: number, size = 1.0, layers = 1): number {
  const p = new AutoPad();
  Object.assign(p, { id: nextPadId++, net, x, y, size, layers, shape: 0 });
  input.pads.push(p);
  return p.id;
}

export function rectPad(input: AutoInput, net: number, x: number, y: number, w: number, h: number, layers = 1): number {
  const p = new AutoPad();
  Object.assign(p, { id: nextPadId++, net, x, y, shape: 1, layers, size: Math.max(w, h) });
  p.points = [x - w / 2, y - h / 2, x + w / 2, y - h / 2, x + w / 2, y + h / 2, x - w / 2, y + h / 2];
  input.pads.push(p);
  return p.id;
}

export function polygon(points: number[]): AutoPolygon {
  const p = new AutoPolygon();
  p.points = points;
  return p;
}

export function rectangle(x0: number, y0: number, x1: number, y1: number): number[] {
  return [x0, y0, x1, y0, x1, y1, x0, y1];
}

export function pair(input: AutoInput, net: number, from: number, to: number): void {
  const c = new AutoConnection();
  Object.assign(c, { net, fromPad: from, toPad: to });
  input.connections.push(c);
}

/** Runs the router to the end; returns the result and the number of steps. */
export function runAll(input: AutoInput): { result: AutoResult; steps: number; router: Autorouter } {
  const router = new Autorouter();
  router.start(input);
  let steps = 0;
  while (router.step()) steps++;
  return { result: router.result(), steps, router };
}

/** The result laid on the input as a board, for drc.pg. */
export function toBoard(input: AutoInput, result: AutoResult): Board {
  const b = new Board();
  b.copperLayers = input.copperLayers;
  const nets = new Set<number>();
  let id = 1;
  for (const p of input.pads) {
    const bp = new BoardPad();
    Object.assign(bp, { id: id++, part: 1, designator: 'U', number: String(p.id), net: p.net, x: p.x, y: p.y, shape: p.shape, size: p.size, points: p.points, layers: p.layers, drill: p.drill, plated: true });
    b.pads.push(bp);
    if (p.net > 0) nets.add(p.net);
  }
  for (const t of result.tracks) {
    nets.add(t.net);
    for (let i = 0; i + 3 < t.points.length; i += 2) {
      const bt = new BoardTrack();
      Object.assign(bt, { id: id++, layer: t.layer, net: t.net, x0: t.points[i], y0: t.points[i + 1], x1: t.points[i + 2], y1: t.points[i + 3], width: t.width });
      b.tracks.push(bt);
    }
  }
  for (const v of [...result.vias, ...input.vias]) {
    const bv = new BoardVia();
    Object.assign(bv, { id: id++, net: v.net, x: v.x, y: v.y, diameter: v.diameter, drill: v.drill, fromLayer: v.fromLayer, toLayer: v.toLayer });
    b.vias.push(bv);
  }
  for (const t of input.tracks) {
    for (let i = 0; i + 3 < t.points.length; i += 2) {
      const bt = new BoardTrack();
      Object.assign(bt, { id: id++, layer: t.layer, net: t.net, x0: t.points[i], y0: t.points[i + 1], x1: t.points[i + 2], y1: t.points[i + 3], width: t.width });
      b.tracks.push(bt);
    }
  }
  for (const o of input.outlines) {
    const bo = new BoardOutline();
    Object.assign(bo, { id: id++, points: o.points });
    b.outlines.push(bo);
  }
  for (const n of nets) {
    const bn = new BoardNet();
    Object.assign(bn, { id: n, name: `N${n}` });
    b.nets.push(bn);
  }
  return b;
}

/** The design rule check with the input's own rules, each net's included. */
export function drcOf(input: AutoInput, result: AutoResult): DrcMarker[] {
  const rules = new DrcRules();
  rules.minClearance = input.defaultClearance;
  rules.minTrackWidth = input.defaultWidth;
  rules.copperToEdge = input.edgeClearance;
  rules.minHoleToHole = input.holeToHole;
  for (const { net, clearance, width } of input.rules) rules.netClasses.push(Object.assign(new DrcNetClass(), { id: net, clearance, trackWidth: width, nets: [net] }));
  return drc(toBoard(input, result), rules);
}

/** The codes that mean the routing is wrong (the checks of the router's own work). */
export function routingErrors(markers: DrcMarker[]): DrcMarker[] {
  return markers.filter(m => ['clearance', 'short', 'copperToEdge', 'copperOutside', 'trackWidth', 'holeToHole', 'danglingVia'].includes(m.code));
}

/** How many links the nets still lack, by the check: what the router says it left open must be as many. */
export function openLinks(markers: DrcMarker[]): number {
  return markers.filter(m => m.code === 'unroutedNet').length;
}

/** A seeded random number in [0, 1). */
export function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Footprint {
  name: string;
  w: number;
  h: number;
  /** Pad centres relative to the part's centre, and their size. */
  pads: { x: number; y: number; w: number; h: number; round?: boolean; layers: number }[];
}

export function twoPad(name: string, pitch: number, w: number, h: number): Footprint {
  return {
    name,
    w: pitch + w + 1.5,
    h: h + 1.5,
    pads: [
      { x: -pitch / 2, y: 0, w, h, layers: 1 },
      { x: pitch / 2, y: 0, w, h, layers: 1 },
    ],
  };
}

export function soic(n: number): Footprint {
  const pads: Footprint['pads'] = [];
  for (let i = 0; i < n / 2; i++) {
    const y = (i - (n / 4 - 0.5)) * 1.27;
    pads.push({ x: -2.7, y, w: 1.5, h: 0.6, layers: 1 });
    pads.push({ x: 2.7, y, w: 1.5, h: 0.6, layers: 1 });
  }
  return { name: `SOIC${n}`, w: 8, h: (n / 2) * 1.27 + 2, pads };
}

export function qfp(perSide: number, pitch: number): Footprint {
  const pads: Footprint['pads'] = [];
  const half = ((perSide - 1) * pitch) / 2;
  const edge = half + 2.2;
  for (let i = 0; i < perSide; i++) {
    const o = -half + i * pitch;
    pads.push({ x: -edge, y: o, w: 1.5, h: 0.5, layers: 1 });
    pads.push({ x: edge, y: o, w: 1.5, h: 0.5, layers: 1 });
    pads.push({ x: o, y: -edge, w: 0.5, h: 1.5, layers: 1 });
    pads.push({ x: o, y: edge, w: 0.5, h: 1.5, layers: 1 });
  }
  return { name: `QFP${perSide * 4}`, w: 2 * edge + 3, h: 2 * edge + 3, pads };
}

export function header(cols: number, rows: number): Footprint {
  const pads: Footprint['pads'] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      pads.push({ x: (c - (cols - 1) / 2) * 2.54, y: (r - (rows - 1) / 2) * 2.54, w: 1.7, h: 1.7, round: true, layers: 3 });
    }
  }
  return { name: `HDR${cols}x${rows}`, w: cols * 2.54 + 1.5, h: rows * 2.54 + 1.5, pads };
}

export interface TestBoard {
  input: AutoInput;
  parts: number;
  pads: number;
  connections: number;
}

/**
 * S9's board: a 2-layer board of resistors, capacitors, SOICs, a QFP and headers, packed in rows `width` mm wide, with nets of two to
 * four pads of different parts that are near each other, until `connections` pairs are to be made. Everything on top, the headers
 * through-hole. Rules: 0.2 mm tracks and clearance, 0.6/0.3 vias. Deterministic for a seed.
 */
export function generateBoard(parts: number, width: number, connections: number, seed = 1): TestBoard {
  const random = seeded(seed);
  const input = new AutoInput();
  input.copperLayers = 2;
  input.directions = [0, 1];
  // The mix: mostly passives, then the chips and headers (a QFP and a SOIC for every 8 and 13 parts).
  const list: Footprint[] = [];
  const qfps = Math.floor(parts / 40);
  const soics = Math.max(1, Math.round(parts / 13));
  const headers = Math.max(1, Math.round(parts / 20));
  for (let i = 0; i < qfps; i++) list.push(qfp(10, 0.8));
  for (let i = 0; i < soics; i++) list.push(i % 2 === 0 ? soic(16) : soic(8));
  for (let i = 0; i < headers; i++) list.push(i % 2 === 0 ? header(2, 8) : header(1, 6));
  let k = 0;
  while (list.length < parts) {
    list.push(k % 3 === 2 ? twoPad('C0603', 1.6, 0.9, 0.95) : twoPad('R0603', 1.6, 0.9, 0.95));
    k++;
  }
  // The big ones first, and the passives in the rows between them, so that the rows are about as high as they are wide.
  let x = 0;
  let y = 0;
  let rowH = 0;
  const gap = 1.0;
  const placed: { fp: Footprint; cx: number; cy: number }[] = [];
  const order = [...list].sort((a, b) => b.w * b.h - a.w * a.h);
  for (const fp of order) {
    if (x + fp.w > width) {
      x = 0;
      y += rowH + gap;
      rowH = 0;
    }
    placed.push({ fp, cx: x + fp.w / 2, cy: y + fp.h / 2 });
    x += fp.w + gap;
    rowH = Math.max(rowH, fp.h);
  }
  const height = y + rowH;
  const margin = 3;
  const ids: { id: number; part: number; x: number; y: number }[] = [];
  placed.forEach((p, part) => {
    for (const pd of p.fp.pads) {
      const px = margin + p.cx + pd.x;
      const py = margin + p.cy + pd.y;
      const id = pd.round ? circlePad(input, 0, px, py, pd.w, pd.layers) : rectPad(input, 0, px, py, pd.w, pd.h, pd.layers);
      ids.push({ id, part, x: px, y: py });
    }
  });
  input.outlines.push(polygon(rectangle(0, 0, width + 2 * margin, height + 2 * margin)));
  // The nets.
  const free = new Set(ids.map(p => p.id));
  const byId = new Map(ids.map(p => [p.id, p]));
  const padOf = (id: number) => input.pads.find(p => p.id === id)!;
  const pool = [...ids].sort(() => random() - 0.5);
  let made = 0;
  let net = 1;
  for (const first of pool) {
    if (made >= connections) break;
    if (!free.has(first.id)) continue;
    const size = 2 + Math.floor(random() * 5);
    const members = [first];
    free.delete(first.id);
    while (members.length < size) {
      let best: (typeof ids)[number] | null = null;
      let bestD = 30;
      for (const id of free) {
        const c = byId.get(id)!;
        if (members.some(m => m.part === c.part)) continue;
        const d = Math.hypot(c.x - first.x, c.y - first.y) * (0.6 + random() * 0.8);
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      if (!best) break;
      members.push(best);
      free.delete(best.id);
    }
    if (members.length < 2) {
      free.add(first.id);
      continue;
    }
    for (const m of members) padOf(m.id).net = net;
    made += members.length - 1;
    net++;
  }
  return { input, parts: placed.length, pads: ids.length, connections: made };
}
