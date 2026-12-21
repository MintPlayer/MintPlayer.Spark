import { PackBody, PackFootprint, PackPadShape } from './generated/pack';
import { decorate, headerPreset, holePad, makeFootprint, smdPad, WizardDensity } from './generated/wizard';

// The connectors Mercator makes itself for a connection between boards (docs/mercator_multi_board_PRD.md D9, D12, D14): their families, their
// footprints, and which pin of one meets which pin of another. Every footprint has its pin 1 at the origin and its further pins away from it, so
// a larger one leaves the pins that were there in their place (D11).

/** How a connector stands on its board: its pins, a socket, a socket whose pins go on through the board, or what a cable goes into. */
export type ConnectorMount = 'pins' | 'socket' | 'through' | 'cable';

/** What joins two boards (D15): plugged together, a ribbon cable, wires with plugs, wires that are soldered, or a flat foil cable. */
export type ConnectorKind = 'stacked' | 'ribbon' | 'cable' | 'wires' | 'flat';

/** What a cable goes into on a board, when that is no box header: a single row of pins or pads, with a body about it. In mm. */
export interface CableEndShape {
  /** From the row of pins to the left and to the right, with pin 1 at the top; past the first and the last pin; and up. */
  readonly left: number;
  readonly right: number;
  readonly past: number;
  readonly height: number;
  /** The hole of a pin; without one it has pads on the surface, and one at each end that holds it. */
  readonly drill?: number;
}

/** What to order for a cable with so many pins: the connector on the board, what the cable ends in, and the contact of each wire. */
export interface ConnectorOrder {
  readonly maker: string;
  readonly board: string;
  readonly cable?: string;
  readonly contact?: string;
}

export interface ConnectorFamily {
  readonly key: string;
  readonly kind: ConnectorKind;
  /** In mm. */
  readonly pitch: number;
  readonly rows: readonly number[];
  /** How many contacts there are, the smallest first, by the number of rows. */
  sizes(rows: number): readonly number[];
  /** What a pin carries, in ampere. Makers give 1 to 4 A: this is the careful end, which a connection can change. */
  readonly current: number;
  /** How far apart two boards stand, in mm: the socket and the plastic of the pins. A typical figure, which a connection can change. */
  readonly height: number;
  readonly end?: CableEndShape;
  /** The maker's name of it, the same in every language. */
  readonly series?: string;
  readonly order?: (pins: number) => ConnectorOrder;
}

const upTo = (most: number) => (rows: number): number[] => Array.from({ length: most - (rows === 1 ? 1 : 0) }, (_, at) => (at + (rows === 1 ? 2 : 1)) * rows).filter((pins) => pins > 2 || rows === 1);

/** The sizes a ribbon cable's plugs are made in. */
const PLUG_SIZES = [6, 8, 10, 12, 14, 16, 20, 24, 26, 30, 34, 40, 50, 60, 64];
/** The sizes that both a 0.5 mm flat cable and a connector for it are made in. */
const FOIL_SIZES = [6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30, 32, 34, 36, 40, 50];
const fromTwo = (most: number) => (): number[] => Array.from({ length: most - 1 }, (_, at) => at + 2);

export const CONNECTOR_FAMILIES: readonly ConnectorFamily[] = [
  { key: 'p254', kind: 'stacked', pitch: 2.54, rows: [1, 2], sizes: upTo(40), current: 1, height: 11 },
  { key: 'p200', kind: 'stacked', pitch: 2, rows: [1, 2], sizes: upTo(40), current: 1, height: 6.5 },
  { key: 'p127', kind: 'stacked', pitch: 1.27, rows: [1, 2], sizes: upTo(40), current: 0.5, height: 6 },
  { key: 'idc254', kind: 'ribbon', pitch: 2.54, rows: [2], sizes: () => PLUG_SIZES, current: 1, height: 0 },
  // JST's drawings of the headers B2B-XH-A to B16B-XH-A and B2B-PH-K-S to B16B-PH-K-S (eXH.pdf, ePH.pdf). Their holes are for paper board and larger for glass
  // fibre, as their notes say; their currents are for the thickest wire (AWG 22 and AWG 24).
  {
    key: 'xh250',
    kind: 'cable',
    pitch: 2.5,
    rows: [1],
    sizes: fromTwo(16),
    current: 3,
    height: 0,
    end: { left: 3.4, right: 2.35, past: 2.45, height: 9.8, drill: 1 },
    series: 'JST XH',
    order: (pins) => ({ maker: 'JST', board: `B${pins}B-XH-A`, cable: `XHP-${pins}`, contact: 'SXH-001T-P0.6' }),
  },
  {
    key: 'ph200',
    kind: 'cable',
    pitch: 2,
    rows: [1],
    sizes: fromTwo(16),
    current: 2,
    height: 0,
    end: { left: 2.8, right: 1.7, past: 1.95, height: 8, drill: 0.8 },
    series: 'JST PH',
    order: (pins) => ({ maker: 'JST', board: `B${pins}B-PH-K-S`, cable: `PHR-${pins}`, contact: 'SPH-002T-P0.5S' }),
  },
  // A hole for a wire of 0.5 mm² (AWG 20) and one of 1 mm² (AWG 17), with a careful current for a wire among others.
  { key: 'wire254', kind: 'wires', pitch: 2.54, rows: [1], sizes: fromTwo(20), current: 2, height: 0, end: { left: 1.27, right: 1.27, past: 1.27, height: 1.5, drill: 1 } },
  { key: 'wire508', kind: 'wires', pitch: 5.08, rows: [1], sizes: fromTwo(12), current: 5, height: 0, end: { left: 2.54, right: 2.54, past: 2.54, height: 2, drill: 1.5 } },
  // Contacts at the bottom, the cable goes in from the left. Two footprints made independently of each other, KiCad's and EasyEDA's, have the same pads.
  {
    key: 'fh12',
    kind: 'flat',
    pitch: 0.5,
    rows: [1],
    sizes: () => FOIL_SIZES,
    current: 0.5,
    height: 0,
    end: { left: 6.25, right: -0.65, past: 1.8, height: 2 },
    series: 'Hirose FH12',
    order: (pins) => ({ maker: 'Hirose', board: `FH12-${pins}S-0.5SH` }),
  },
];

/** A family by its key; the first for one this version does not know. */
export const connectorFamily = (key: string): ConnectorFamily => CONNECTOR_FAMILIES.find((family) => family.key === key) ?? CONNECTOR_FAMILIES[0];

/** The smallest size with room for this many contacts; the largest when none has. */
export function connectorSize(family: ConnectorFamily, rows: number, contacts: number): number {
  const sizes = family.sizes(rows);
  return sizes.find((size) => size >= contacts) ?? sizes[sizes.length - 1];
}

export interface Connector {
  readonly family: string;
  readonly rows: number;
  readonly pins: number;
  readonly mount: ConnectorMount;
}

/** A place with a number: a pad of a connector, or a contact of a connection. */
export interface NumberedPoint {
  readonly number: number;
  readonly x: number;
  readonly y: number;
}

/** Where a connector's pins are from its pin 1, seen from its own side: 1 and 2 beside each other, 3 under 1, as headers are numbered. */
export const connectorPins = ({ family, rows, pins }: Pick<Connector, 'family' | 'rows' | 'pins'>): NumberedPoint[] => {
  const { pitch } = connectorFamily(family);
  return Array.from({ length: pins }, (_, at) => ({ number: at + 1, x: (at % rows) * pitch, y: at < rows ? 0 : -Math.floor(at / rows) * pitch }));
};

/** The box of a 2.54 mm box header past the middles of its outer pins, along it and across it. */
const BOX_PAST = 5.08;
const BOX_WIDTH = 8.9;
const BOX_HEIGHT = 9;
/** How high a socket is, by its pitch; the plastic of its pins is as high as the pitch. */
const SOCKET_HEIGHT: Readonly<Record<number, number>> = { 2.54: 8.5, 2: 4.5, 1.27: 4.4 };

const MOUNT_NAMES: Readonly<Record<ConnectorMount, string>> = { pins: 'Pin header', socket: 'Pin socket', through: 'Stacking header', cable: 'Box header' };

const WIRE_HOLES = 'Wire holes';

/** Whether a footprint is only holes that Mercator made for wires: there is no part in it. */
export const isWireHoles = (footprint: string): boolean => footprint.startsWith(`${WIRE_HOLES.replace(' ', '_')}_`);

/** What a connector is called: "Pin header", "JST XH", "Wire holes". */
const titleOf = ({ family, mount }: Pick<Connector, 'family' | 'mount'>): string => {
  const { end, series } = connectorFamily(family);
  return mount === 'cable' && end !== undefined ? (series ?? WIRE_HOLES) : MOUNT_NAMES[mount];
};

/** A connector's name, which is its footprint's too: Pin_header_2x05_P2.54mm. */
export const connectorName = (connector: Connector): string =>
  `${titleOf(connector).replace(' ', '_')}_${connector.rows}x${String(connector.pins / connector.rows).padStart(2, '0')}_P${connectorFamily(connector.family).pitch.toFixed(2)}mm`;

/** The pads of a flat cable's connector, along the row and across it, and those that hold it: their middle from the last pin and from the row. */
const FOIL = { along: 0.3, across: 1.3, holdAlong: 1.8, holdAcross: 2.2, holdPast: 1.9, holdLeft: 3.25 };

/** The box of a connector about its pin 1, with the room it needs: x0, y0, x1, y1. */
export function connectorBox(connector: Pick<Connector, 'family' | 'rows' | 'pins' | 'mount'>): readonly [number, number, number, number] {
  const { pitch, end } = connectorFamily(connector.family);
  const [across, along] = [(connector.rows - 1) * pitch, (connector.pins / connector.rows - 1) * pitch];
  const room = 0.5;
  if (connector.mount === 'cable' && end !== undefined) {
    const onSurface = end.drill === undefined;
    const past = onSurface ? FOIL.holdPast + FOIL.holdAlong / 2 : end.past;
    return [-end.left - room, -along - past - room, (onSurface ? FOIL.across / 2 : end.right) + room, past + room];
  }
  const [sideways, past] = connector.mount === 'cable' ? [(BOX_WIDTH - across) / 2, BOX_PAST] : [pitch / 2, pitch / 2];
  return [-sideways - room, -along - past - room, across + sideways + room, past + room];
}

/** What a cable goes into that is no box header: a row of pins, drawn about the middle of its body as the wizard draws. */
function cableEnd({ pins }: Connector, pitch: number, { left, right, past, drill }: CableEndShape): PackFootprint {
  const footprint = new PackFootprint();
  const [x, top] = [(left - right) / 2, ((pins - 1) * pitch) / 2];
  for (let at = 0; at < pins; at++) {
    const [number, y] = [String(at + 1), top - at * pitch];
    footprint.pads.push(
      drill === undefined
        ? smdPad(number, x, y, FOIL.across, FOIL.along)
        : holePad(number, at === 0 ? PackPadShape.Rect : PackPadShape.Oblong, x, y, drill + 1, Math.min(drill + 0.7, pitch - 0.6), drill),
    );
  }
  if (drill === undefined) for (const y of [top + FOIL.holdPast, -top - FOIL.holdPast]) footprint.pads.push(smdPad('', x - FOIL.holdLeft, y, FOIL.holdAcross, FOIL.holdAlong));
  decorate(footprint, WizardDensity.Nominal, left + right, 2 * top + 2 * past, 0);
  return footprint;
}

/** The footprint of a connector, its pin 1 at the origin. */
export function connectorFootprint(connector: Connector): PackFootprint {
  const { pitch, end, order } = connectorFamily(connector.family);
  const { rows, pins, mount } = connector;
  const special = mount === 'cable' ? end : undefined;
  const input = headerPreset(rows, pins / rows, pitch);
  if (mount === 'cable') {
    input.bodyX = BOX_WIDTH;
    input.bodyY = (pins / rows - 1) * pitch + 2 * BOX_PAST;
  }
  const footprint = special === undefined ? makeFootprint(input) : cableEnd(connector, pitch, special);
  const first = footprint.pads[0];
  const [dx, dy] = [-first.x, -first.y];
  const places = connectorPins(connector);
  for (const pad of footprint.pads) {
    // As `connectorPins` has them: without the wizard's rounding, so a pin of one board is exactly above its pin of the other.
    const at = places[Number(pad.number) - 1];
    [pad.x, pad.y] = at === undefined ? [pad.x + dx, pad.y + dy] : [at.x, at.y];
  }
  for (const shape of footprint.shapes) shape.points = shape.points.map((value, at) => value + (at % 2 === 0 ? dx : dy));
  footprint.name = connectorName(connector);
  // Its name is its value: along the connector and no longer than it, as it would run over the parts beside it.
  const [, y0, , y1] = connectorBox(connector);
  for (const shape of footprint.shapes) {
    if (shape.text === '{Value}') Object.assign(shape, { rotation: Math.PI / 2, height: Math.max(0.3, Math.min(0.8, (y1 - y0) / footprint.name.length)) });
  }
  footprint.keywords = footprint.name;
  const part = special === undefined ? undefined : order?.(pins).board;
  footprint.description = `${titleOf(connector)}${part === undefined ? '' : ` ${part}`} ${rows}x${pins / rows}, ${pitch} mm pitch, made by Mercator`;
  // A plain box in the fab outline: the wizard's own header is built about the middle, and this one's middle is elsewhere.
  footprint.body = Object.assign(new PackBody(), { height: special?.height ?? (mount === 'cable' ? BOX_HEIGHT : mount === 'pins' ? pitch : (SOCKET_HEIGHT[pitch] ?? 8.5)) });
  return footprint;
}

/** Where a connector stands, and which of its pins is at which contact. */
export interface Mating {
  readonly x: number;
  readonly y: number;
  /** In radians, counter-clockwise, in [0, 2π). */
  readonly rotation: number;
  /** The pin at each contact, by the contact's number. */
  readonly pinAt: ReadonlyMap<number, number>;
}

const NEAR = 1e-4;
const FULL = 2 * Math.PI;
const turn = (angle: number): number => {
  const rest = ((angle % FULL) + FULL) % FULL;
  return rest > FULL - 1e-9 || rest < 1e-9 ? 0 : rest;
};

/**
 * Where a connector with these `pins` has to stand so that each of its pins is at one of the `contacts`, and which pin that is (D12). It is worked out from the
 * places alone: a connector on the bottom of a board is mirrored, so its pin 1 is not at contact 1 by itself. Of the ways there are, the one whose
 * numbers are nearest is taken. Null when the places don't match.
 */
export function mate(contacts: readonly NumberedPoint[], pins: readonly NumberedPoint[], mirrored: boolean): Mating | null {
  if (contacts.length !== pins.length || contacts.length === 0) return null;
  const own = pins.map(({ number, x, y }) => ({ number, x: mirrored ? -x : x, y }));
  if (own.length === 1) return { x: contacts[0].x - own[0].x, y: contacts[0].y - own[0].y, rotation: 0, pinAt: new Map([[contacts[0].number, own[0].number]]) };
  const first = contacts[0];
  const far = contacts.reduce((best, point) => (Math.hypot(point.x - first.x, point.y - first.y) > Math.hypot(best.x - first.x, best.y - first.y) ? point : best), contacts[1]);
  const length = Math.hypot(far.x - first.x, far.y - first.y);
  const angle = Math.atan2(far.y - first.y, far.x - first.x);

  let best: (Mating & { readonly off: number }) | null = null;
  for (const a of own) {
    for (const b of own) {
      if (a === b || Math.abs(Math.hypot(b.x - a.x, b.y - a.y) - length) > NEAR) continue;
      const rotation = turn(angle - Math.atan2(b.y - a.y, b.x - a.x));
      const [cos, sin] = [Math.cos(rotation), Math.sin(rotation)];
      const [x, y] = [first.x - (a.x * cos - a.y * sin), first.y - (a.x * sin + a.y * cos)];
      const pinAt = new Map<number, number>();
      let off = 0;
      for (const pin of own) {
        const [px, py] = [x + pin.x * cos - pin.y * sin, y + pin.x * sin + pin.y * cos];
        const met = contacts.find((contact) => Math.abs(contact.x - px) < 10 * NEAR && Math.abs(contact.y - py) < 10 * NEAR);
        if (met === undefined) break;
        pinAt.set(met.number, pin.number);
        off += Math.abs(met.number - pin.number);
      }
      if (pinAt.size === own.length && (best === null || off < best.off - 0.5)) best = { x, y, rotation, pinAt, off };
    }
  }
  return best === null ? null : { x: best.x, y: best.y, rotation: best.rotation, pinAt: best.pinAt };
}
