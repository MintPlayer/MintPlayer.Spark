import { AutoInput, AutoKeepout, AutoNetRule, Autorouter } from './generated/autoroute';
import { circlePad, drcOf, generateBoard, header, openLinks, polygon, qfp, rectangle, rectPad, routingErrors, twoPad, type Footprint } from './autoroute.testing';

// The autorouter's bench (docs/mercator_pcb_quality_PRD.md §2.5, §4.5): a fixed set of boards, and what the router makes of them. Run by
// autoroute.test.ts when MERCATOR_BENCH=1, by hand only.

export interface AutorouteBenchRow {
  board: string;
  connections: number;
  open: number;
  /** The links the check misses: as many as are open. */
  links: number;
  vias: number;
  trackMm: number;
  errors: number;
  /** Until nothing was open, or null when something stayed so. */
  wholeAfterSeconds: number | null;
  seconds: number;
}

function place(input: AutoInput, footprint: Footprint, cx: number, cy: number): number[] {
  return footprint.pads.map(({ x, y, w, h, round, layers }) => (round ? circlePad(input, 0, cx + x, cy + y, w, layers) : rectPad(input, 0, cx + x, cy + y, w, h, layers)));
}

function join(input: AutoInput, net: number, ids: readonly number[]): void {
  for (const pad of input.pads) if (ids.includes(pad.id)) pad.net = net;
}

const netsOf = (input: AutoInput): number[] => [...new Set(input.pads.map(({ net }) => net).filter((net) => net > 0))];

/** S9's kind of board: parts in rows, everything on top, the headers through the board. */
const rows = (parts: number, width: number, connections: number, seed: number) => (): AutoInput => generateBoard(parts, width, connections, seed).input;

/** A 64-pin chip at 0.5 mm, half its pins to small parts in a ring round it. */
function finePitch(width: number, clearance: number, via: number, drill: number): AutoInput {
  const input = new AutoInput();
  Object.assign(input, { defaultWidth: width, defaultClearance: clearance, defaultViaDiameter: via, defaultViaDrill: drill });
  input.outlines.push(polygon(rectangle(0, 0, 44, 44)));
  const pads: Footprint['pads'] = [];
  for (let i = 0; i < 16; i++) {
    const along = (i - 7.5) * 0.5;
    pads.push({ x: -5.65, y: along, w: 1.2, h: 0.3, layers: 1 }, { x: 5.65, y: along, w: 1.2, h: 0.3, layers: 1 }, { x: along, y: -5.65, w: 0.3, h: 1.2, layers: 1 }, { x: along, y: 5.65, w: 0.3, h: 1.2, layers: 1 });
  }
  const chip = place(input, { name: 'QFP64', w: 14, h: 14, pads }, 22, 22);
  const targets: number[] = [];
  for (let k = 0; k < 16; k++) {
    const turn = (k * Math.PI) / 8;
    targets.push(...place(input, twoPad('R0402', 1, 0.6, 0.6), 22 + 15 * Math.cos(turn), 22 + 15 * Math.sin(turn)));
  }
  targets.push(...place(input, header(1, 10), 5, 22));
  const at = new Map(input.pads.map((pad) => [pad.id, pad]));
  const free = new Set(targets);
  chip.filter((_, i) => i % 2 === 0).forEach((pin, i) => {
    const far = (id: number): number => Math.hypot(at.get(id)!.x - at.get(pin)!.x, at.get(id)!.y - at.get(pin)!.y);
    const [nearest] = [...free].sort((a, b) => far(a) - far(b));
    free.delete(nearest);
    join(input, i + 1, [pin, nearest]);
  });
  return input;
}

/** A header of 40 pins to a chip of 32, and 8 more: a bus. */
function bus(): AutoInput {
  const input = new AutoInput();
  input.outlines.push(polygon(rectangle(0, 0, 80, 70)));
  const pins = place(input, header(2, 20), 10, 35);
  const chip = place(input, qfp(8, 0.8), 55, 35);
  const parts = [0, 1, 2, 3].flatMap((k) => place(input, twoPad('R0603', 1.6, 0.9, 0.95), 30, 12 + k * 4));
  const y = new Map(input.pads.map((pad) => [pad.id, pad.y]));
  const down = (ids: readonly number[]): number[] => [...ids].sort((a, b) => y.get(a)! - y.get(b)!);
  const from = down(pins);
  [...down(chip), parts[0], parts[1], parts[2], parts[3], parts[4], parts[5], parts[6], parts[7]].forEach((to, i) => join(input, i + 1, [from[i], to]));
  return input;
}

/** The same board with every second small part on the bottom. */
function bothSides(): AutoInput {
  const input = generateBoard(40, 110, 130, 4).input;
  const small = input.pads.filter(({ shape, size }) => shape === 1 && size < 1);
  small.forEach((pad, i) => {
    if (i % 4 > 1) pad.layers = 2;
  });
  return input;
}

/** Every sixth net with wide tracks, more distance and larger vias, as a board's power nets. */
function widePower(): AutoInput {
  const input = generateBoard(40, 110, 130, 4).input;
  for (const net of netsOf(input).filter((_, i) => i % 6 === 0)) input.rules.push(Object.assign(new AutoNetRule(), { net, width: 0.5, clearance: 0.3, viaDiameter: 0.9, viaDrill: 0.45 }));
  return input;
}

function fourLayers(): AutoInput {
  const input = generateBoard(60, 80, 210, 1).input;
  input.copperLayers = 4;
  input.directions = [];
  for (const pad of input.pads) if (pad.layers === 3) pad.layers = 15;
  return input;
}

/**
 * A board made by hand: parts with leads on a Eurocard, soldered on the bottom alone, their holes bare on the top, tracks of 0.6 mm that keep
 * 0.4 mm, and rivets of 3 mm for vias. `sides` = 1 leaves it the bottom only.
 */
function handMade(sides: 1 | 2): AutoInput {
  const input = new AutoInput();
  Object.assign(input, { defaultWidth: 0.6, defaultClearance: 0.4, defaultViaDiameter: 3, defaultViaDrill: 1.5, edgeClearance: 1 });
  const [width, height] = [100, 80];
  input.outlines.push(polygon(rectangle(0, 0, width, height)));
  const lead = (x: number, y: number): number => {
    const id = circlePad(input, 0, x, y, 1.8, 2);
    input.pads[input.pads.length - 1].drill = 0.9;
    circlePad(input, 0, x, y, 1.1, 1);
    return id;
  };
  const row = (n: number, x: number, y: number, dx: number, dy: number): number[] => Array.from({ length: n }, (_, i) => lead(x + i * dx, y + i * dy));
  const dil = (n: number, x: number, y: number): number[] => [...row(n / 2, x, y, 2.54, 0), ...row(n / 2, x + (n / 2 - 1) * 2.54, y + 7.62, -2.54, 0)];
  const chipA = dil(16, 22, 24);
  const chipB = dil(14, 60, 24);
  const chipC = dil(8, 40, 52);
  const plug = row(10, 8, 20, 0, 2.54);
  const loads = row(6, 92, 24, 0, 5.08);
  const parts = [[20, 10], [40, 10], [60, 10], [78, 12], [20, 64], [58, 64], [72, 46], [20, 46], [72, 58], [40, 70]].map(([x, y]) => row(2, x, y, 10.16, 0));
  const nets = [
    [plug[0], chipA[15], chipB[13], chipC[7], parts[0][0]],
    [plug[9], chipA[7], chipB[6], chipC[3], parts[4][0], parts[8][1]],
    [plug[1], chipA[0]], [plug[2], chipA[1]], [plug[3], chipA[2]], [plug[4], chipA[3], parts[7][0]], [plug[5], parts[7][1]],
    [chipA[8], chipB[0]], [chipA[9], chipB[1]], [chipA[10], chipB[2], parts[1][1]], [chipA[12], parts[0][1]], [chipA[13], parts[1][0]],
    [chipB[8], loads[0]], [chipB[9], loads[1]], [chipB[10], parts[3][0]], [parts[3][1], loads[2]], [chipB[4], parts[6][0]], [parts[6][1], loads[3]],
    [chipB[12], parts[2][0]], [parts[2][1], loads[4]], [chipC[0], chipA[5]], [chipC[1], parts[4][1]], [chipC[5], parts[5][0]], [parts[5][1], loads[5]],
    [chipC[6], parts[8][0], chipB[5]], [chipC[2], parts[9][0]], [parts[9][1], chipC[4]],
  ];
  nets.forEach((ids, i) => join(input, i + 1, ids));
  if (sides === 1) input.keepouts.push(Object.assign(new AutoKeepout(), { points: rectangle(0, 0, width, height), layers: 1, noVias: false }));
  return input;
}

export const benchBoards: Record<string, () => AutoInput> = {
  's9-1': rows(40, 110, 130, 1),
  's9-2': rows(40, 110, 130, 2),
  's9-3': rows(40, 110, 130, 3),
  's9-4': rows(40, 110, 130, 4),
  's9-5': rows(40, 110, 130, 5),
  small: rows(14, 50, 36, 1),
  dense: rows(60, 80, 210, 1),
  'big-100': rows(100, 150, 330, 1),
  'big-160': rows(160, 190, 520, 1),
  fine: () => finePitch(0.15, 0.15, 0.5, 0.25),
  'fine-loose': () => finePitch(0.2, 0.2, 0.6, 0.3),
  bus,
  'both-sides': bothSides,
  'wide-power': widePower,
  'four-layers': fourLayers,
  'hand-made': () => handMade(2),
  'one-sided': () => handMade(1),
};

/** Routes a board, for so long at most, and says what came of it. */
export function benchAutoroute(board: string, seconds = 60): AutorouteBenchRow {
  const input = benchBoards[board]();
  input.holeToHole = 0.5;
  const router = new Autorouter();
  const start = performance.now();
  const at = (): number => Math.round((performance.now() - start) / 100) / 10;
  router.start(input);
  let wholeAfterSeconds: number | null = null;
  while (router.step() && at() < seconds) {
    const { phase, routed, total } = router.progress();
    if (wholeAfterSeconds === null && phase >= 3 && routed === total) wholeAfterSeconds = at();
  }
  const result = router.result();
  const markers = drcOf(input, result);
  let mm = 0;
  for (const { points: p } of result.tracks) for (let i = 0; i + 3 < p.length; i += 2) mm += Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]);
  return {
    board,
    connections: result.total,
    open: result.unrouted.length,
    links: openLinks(markers),
    vias: result.vias.length,
    trackMm: Math.round(mm),
    errors: routingErrors(markers).length,
    wholeAfterSeconds,
    seconds: at(),
  };
}
