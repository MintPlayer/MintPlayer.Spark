import { AutoConnection, AutoInput } from './generated/autoroute';
import { turnedBox, type ArrangeInput, type Arrangement, type ArrangePart, type Box } from './auto-place';
import { circlePad, drcOf, header, polygon, qfp, rectPad, routingErrors, runAll, seeded, soic, twoPad, type Footprint } from './autoroute.testing';

// The designs of S7 (docs/mercator_command_ui_PRD.md): 10, 30 and 80 parts with the connections real ones have, which are chips with their
// decoupling capacitors, resistors on signals, connectors, and two supply nets. And the same parts placed another way, to compare with.

const GND = 1;
const VCC = 2;

export interface DesignPart extends ArrangePart {
  readonly name: string;
  readonly footprint: Footprint;
}

export interface TestDesign {
  readonly parts: readonly DesignPart[];
  readonly outline: readonly number[];
}

/** A design under construction: parts are added with the net of each pad. */
export class DesignMaker {
  readonly parts: DesignPart[] = [];
  private nets = VCC;

  net(): number {
    return ++this.nets;
  }

  part(name: string, footprint: Footprint, nets: readonly number[], stands?: 'edge' | 'corner', drawn?: ArrangePart['drawn']): number {
    const id = this.parts.length + 1;
    const box: Box = [-footprint.w / 2, -footprint.h / 2, footprint.w / 2, footprint.h / 2];
    this.parts.push({ id, name, footprint, box, pads: footprint.pads.map(({ x, y }, i) => ({ x, y, net: nets[i] ?? 0 })), stands, drawn });
    return id;
  }
}

const R = twoPad('R0603', 1.6, 0.9, 0.95);
const C = twoPad('C0603', 1.6, 0.9, 0.95);

/**
 * A design of about `count` parts: groups of a chip, its two capacitors, four resistors to a connector and a status LED with its resistor, the
 * chips joined by a bus. Deterministic for a seed.
 */
export function makeDesign(count: number, seed = 1): TestDesign {
  const random = seeded(seed);
  const maker = new DesignMaker();
  const groups = Math.max(1, Math.round(count / 10));
  const bus = [maker.net(), maker.net(), maker.net()];
  for (let g = 0; g < groups; g++) {
    const sheet = { sheet: 's', x: g * 100, y: 0 };
    const large = g % 4 === 3;
    const chip = large ? qfp(10, 0.8) : soic(g % 2 === 0 ? 16 : 14);
    const signals = Array.from({ length: 6 }, () => maker.net());
    const led = maker.net();
    const lit = maker.net();
    const used = [VCC, GND, ...(groups > 1 ? bus : []), ...signals.slice(0, 4), led];
    // The signals stand on the pins as a chip has them: those of one kind beside each other, the rest free.
    const pins = chip.pads.map(() => 0);
    const start = Math.floor(random() * 3);
    used.forEach((net, i) => (pins[(start + (i < 2 ? i * Math.floor(chip.pads.length / 2) : i + 1)) % pins.length] ||= net));
    maker.part(`U${g + 1}`, chip, pins, undefined, sheet);
    maker.part(`C${g + 1}a`, C, [VCC, GND], undefined, { ...sheet, x: sheet.x + 10 });
    maker.part(`C${g + 1}b`, C, [VCC, GND], undefined, { ...sheet, x: sheet.x + 12 });
    for (let i = 0; i < 4; i++) maker.part(`R${g + 1}${i}`, R, [signals[i], signals[i] + 1000]);
    maker.part(`J${g + 1}`, header(1, 6), [GND, ...[0, 1, 2, 3].map((i) => signals[i] + 1000), VCC], 'edge');
    maker.part(`R${g + 1}L`, R, [led, lit]);
    maker.part(`D${g + 1}`, R, [lit, GND]);
  }
  const area = maker.parts.reduce((sum, { box }) => sum + (box[2] - box[0] + 1) * (box[3] - box[1] + 1), 0) * 2.2;
  const [w, h] = [Math.ceil(Math.sqrt((area * 4) / 3)), Math.ceil(Math.sqrt((area * 3) / 4))];
  return { parts: maker.parts, outline: [0, 0, w, 0, w, h, 0, h] };
}

export const inputOf = (design: TestDesign, more: Partial<ArrangeInput> = {}): ArrangeInput => ({ parts: design.parts, fixed: [], outline: design.outline, holes: [], edgeClearance: 0.5, grid: 0.5, ...more });

/** The boxes of an arrangement's parts on the board. */
export function boxesOf(parts: readonly ArrangePart[], { placed }: Pick<Arrangement, 'placed'>): Box[] {
  return placed.map(({ id, x, y, turns }): Box => {
    const [x0, y0, x1, y1] = turnedBox(parts.find((part) => part.id === id)!.box, turns);
    return [x + x0, y + y0, x + x1, y + y1];
  });
}

export function overlaps(boxes: readonly Box[]): number {
  let count = 0;
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) if (boxes[i][0] < boxes[j][2] - 1e-6 && boxes[j][0] < boxes[i][2] - 1e-6 && boxes[i][1] < boxes[j][3] - 1e-6 && boxes[j][1] < boxes[i][3] - 1e-6) count++;
  return count;
}

/** The arrangement routed by our own router, as the board's user would next. Whether it can be is the question, so it looks no further for a better one. */
export function routeArrangement(design: TestDesign, arrangement: Arrangement): { total: number; routed: number; vias: number; mm: number; errors: number } {
  const input = new AutoInput();
  input.copperLayers = 2;
  input.directions = [0, 1];
  input.patience = 0;
  input.outlines.push(polygon([...design.outline]));
  const padAt = new Map<string, number>();
  for (const { id, x, y, turns } of arrangement.placed) {
    const part = design.parts.find((candidate) => candidate.id === id)!;
    part.footprint.pads.forEach((pad, i) => {
      const [u, v] = [
        [pad.x, pad.y],
        [-pad.y, pad.x],
        [-pad.x, -pad.y],
        [pad.y, -pad.x],
      ][turns];
      const [w, h] = turns % 2 === 0 ? [pad.w, pad.h] : [pad.h, pad.w];
      const net = part.pads[i].net;
      const pid = pad.round ? circlePad(input, net, x + u, y + v, pad.w, pad.layers) : rectPad(input, net, x + u, y + v, w, h, pad.layers);
      padAt.set(`${(x + u).toFixed(3)},${(y + v).toFixed(3)}`, pid);
    });
  }
  const { lines } = arrangement;
  for (let i = 0; i + 3 < lines.length; i += 4) {
    const [fromPad, toPad] = [padAt.get(`${lines[i].toFixed(3)},${lines[i + 1].toFixed(3)}`)!, padAt.get(`${lines[i + 2].toFixed(3)},${lines[i + 3].toFixed(3)}`)!];
    input.connections.push(Object.assign(new AutoConnection(), { net: input.pads.find(({ id }) => id === fromPad)!.net, fromPad, toPad }));
  }
  const { result } = runAll(input);
  let mm = 0;
  for (const { points } of result.tracks) for (let i = 0; i + 3 < points.length; i += 2) mm += Math.hypot(points[i + 2] - points[i], points[i + 3] - points[i + 1]);
  return { total: result.total, routed: result.routed, vias: result.vias.length, mm: Math.round(mm), errors: routingErrors(drcOf(input, result)).length };
}
