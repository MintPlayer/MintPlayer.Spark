import { PackBody, type PackFootprint } from './generated/pack';
import { headerPreset, makeFootprint } from './generated/wizard';

// The connectors Mercator makes itself for a connection between boards (docs/mercator_multi_board_PRD.md D9, D12, D14): their families, their
// footprints, and which pin of one meets which pin of another. Every footprint has its pin 1 at the origin and its further pins away from it, so
// a larger one leaves the pins that were there in their place (D11).

/** How a connector stands on its board: its pins, a socket, a socket whose pins go on through the board, or pins in a box for a cable. */
export type ConnectorMount = 'pins' | 'socket' | 'through' | 'box';

export interface ConnectorFamily {
  readonly key: string;
  readonly kind: 'stacked' | 'ribbon';
  /** In mm. */
  readonly pitch: number;
  readonly rows: readonly number[];
  /** How many contacts there are, the smallest first, by the number of rows. */
  sizes(rows: number): readonly number[];
  /** What a pin carries, in ampere. Makers give 1 to 4 A: this is the careful end, which a connection can change. */
  readonly current: number;
  /** How far apart two boards stand, in mm: the socket and the plastic of the pins. A typical figure, which a connection can change. */
  readonly height: number;
}

const upTo = (most: number) => (rows: number): number[] => Array.from({ length: most - (rows === 1 ? 1 : 0) }, (_, at) => (at + (rows === 1 ? 2 : 1)) * rows).filter((pins) => pins > 2 || rows === 1);

/** The sizes a ribbon cable's plugs are made in. */
const PLUG_SIZES = [6, 8, 10, 12, 14, 16, 20, 24, 26, 30, 34, 40, 50, 60, 64];

export const CONNECTOR_FAMILIES: readonly ConnectorFamily[] = [
  { key: 'p254', kind: 'stacked', pitch: 2.54, rows: [1, 2], sizes: upTo(40), current: 1, height: 11 },
  { key: 'p200', kind: 'stacked', pitch: 2, rows: [1, 2], sizes: upTo(40), current: 1, height: 6.5 },
  { key: 'p127', kind: 'stacked', pitch: 1.27, rows: [1, 2], sizes: upTo(40), current: 0.5, height: 6 },
  { key: 'idc254', kind: 'ribbon', pitch: 2.54, rows: [2], sizes: () => PLUG_SIZES, current: 1, height: 0 },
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

const MOUNT_NAMES: Readonly<Record<ConnectorMount, string>> = { pins: 'Pin_header', socket: 'Pin_socket', through: 'Stacking_header', box: 'Box_header' };

/** A connector's name, which is its footprint's too: Pin_header_2x05_P2.54mm. */
export const connectorName = ({ family, rows, pins, mount }: Connector): string =>
  `${MOUNT_NAMES[mount]}_${rows}x${String(pins / rows).padStart(2, '0')}_P${connectorFamily(family).pitch.toFixed(2)}mm`;

/** The box of a connector about its pin 1, with the room it needs: x0, y0, x1, y1. */
export function connectorBox(connector: Pick<Connector, 'family' | 'rows' | 'pins' | 'mount'>): readonly [number, number, number, number] {
  const { pitch } = connectorFamily(connector.family);
  const [across, along] = [(connector.rows - 1) * pitch, (connector.pins / connector.rows - 1) * pitch];
  const [sideways, past] = connector.mount === 'box' ? [(BOX_WIDTH - across) / 2, BOX_PAST] : [pitch / 2, pitch / 2];
  const room = 0.5;
  return [-sideways - room, -along - past - room, across + sideways + room, past + room];
}

/** The footprint of a connector, its pin 1 at the origin. */
export function connectorFootprint(connector: Connector): PackFootprint {
  const { pitch } = connectorFamily(connector.family);
  const { rows, pins, mount } = connector;
  const input = headerPreset(rows, pins / rows, pitch);
  if (mount === 'box') {
    input.bodyX = BOX_WIDTH;
    input.bodyY = (pins / rows - 1) * pitch + 2 * BOX_PAST;
  }
  const footprint = makeFootprint(input);
  const first = footprint.pads[0];
  const [dx, dy] = [-first.x, -first.y];
  for (const pad of footprint.pads) {
    // As `connectorPins` has them: without the wizard's rounding, so a pin of one board is exactly above its pin of the other.
    const at = connectorPins(connector)[Number(pad.number) - 1];
    [pad.x, pad.y] = [at.x, at.y];
  }
  for (const shape of footprint.shapes) shape.points = shape.points.map((value, at) => value + (at % 2 === 0 ? dx : dy));
  footprint.name = connectorName(connector);
  // Its name is its value: along the connector and no longer than it, as it would run over the parts beside it.
  const [, y0, , y1] = connectorBox(connector);
  for (const shape of footprint.shapes) {
    if (shape.text === '{Value}') Object.assign(shape, { rotation: Math.PI / 2, height: Math.max(0.3, Math.min(0.8, (y1 - y0) / footprint.name.length)) });
  }
  footprint.keywords = footprint.name;
  footprint.description = `${MOUNT_NAMES[mount].replace('_', ' ')} ${rows}x${pins / rows}, ${pitch} mm pitch, made by Mercator`;
  // A plain box in the fab outline: the wizard's own header is built about the middle, and this one's middle is elsewhere.
  footprint.body = Object.assign(new PackBody(), { height: mount === 'box' ? BOX_HEIGHT : mount === 'pins' ? pitch : (SOCKET_HEIGHT[pitch] ?? 8.5) });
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
