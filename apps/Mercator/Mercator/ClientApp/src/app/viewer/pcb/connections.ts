import { PcbConnectionKind } from '@mintplayer/mercator-cad';
import { CONNECTOR_FAMILIES, connectorFamily, type ConnectorKind } from '@mintplayer/mercator-pcb';
import type { PcbConnectionRow, PcbNetAbout } from '../annotate/annotation.protocol';

// How the page names the connections between boards (docs/mercator_multi_board_PRD.md D17, D45), apart from the window that shows them.

/** A connection's name: its own, else its connectors'. */
export const connectionTitle = ({ name, plugs }: Pick<PcbConnectionRow, 'name' | 'plugs'>): string => (name !== '' ? name : plugs.map(({ designator }) => designator).join(' – '));

/** What can join two boards (D15), in the order the window lists them. `note`: which pin goes to which. */
export const CONNECTION_KINDS: readonly { readonly kind: PcbConnectionKind; readonly name: ConnectorKind; readonly text: string; readonly note: string | null }[] = [
  { kind: PcbConnectionKind.Stacked, name: 'stacked', text: 'app.pcbConnectionStacked', note: null },
  { kind: PcbConnectionKind.Ribbon, name: 'ribbon', text: 'app.pcbConnectionRibbon', note: 'app.pcbConnectionRibbonNote' },
  { kind: PcbConnectionKind.Cable, name: 'cable', text: 'app.pcbConnectionCable', note: 'app.pcbConnectionCableNote' },
  { kind: PcbConnectionKind.Wires, name: 'wires', text: 'app.pcbConnectionWires', note: 'app.pcbConnectionWiresNote' },
  { kind: PcbConnectionKind.Flat, name: 'flat', text: 'app.pcbConnectionFlat', note: 'app.pcbConnectionFlatNote' },
];

/** Which pin goes to which over a cable, as a text's key; null for boards that are plugged into each other: their table of pins says it. */
export const connectionNote = ({ kind, oppositeSides }: Pick<PcbConnectionRow, 'kind' | 'oppositeSides'>): string | null =>
  kind === 'flat' && oppositeSides ? 'app.pcbConnectionFlatOppositeNote' : (CONNECTION_KINDS.find(({ name }) => name === kind)?.note ?? null);

/** What to buy for a connection that a maker has its own parts for; null for one that is the same from everybody. */
export function connectionOrder({ family, pins }: Pick<PcbConnectionRow, 'family' | 'pins'>, text: (key: string) => string): string | null {
  const order = connectorFamily(family).order?.(pins);
  if (order === undefined) return null;
  const key = order.cable === undefined ? 'app.pcbConnectionOrderBoard' : 'app.pcbConnectionOrderCable';
  return [order.board, order.cable ?? '', order.contact ?? ''].reduce((all, value, at) => all.replace(`{${at}}`, value), text(key));
}

/** A connector the user can choose: its family and its rows. */
export interface ConnectorChoice {
  readonly family: string;
  readonly rows: number;
  readonly pitch: number;
}

/** The connectors for a kind of connection. */
export const connectorChoices = (kind: PcbConnectionRow['kind']): ConnectorChoice[] =>
  CONNECTOR_FAMILIES.filter((family) => family.kind === kind).flatMap(({ key, rows, pitch }) => rows.map((row) => ({ family: key, rows: row, pitch })));

/** "2.54 mm, 2 rows", "JST XH, 2.50 mm" or "2.54 mm, holes of 1 mm", with the texts and the numbers of the page's language. */
export function connectorTitle({ family, rows }: Pick<ConnectorChoice, 'family' | 'rows'>, text: (key: string) => string, language: string): string {
  const { kind, pitch, series, end } = connectorFamily(family);
  const distance = pitch.toLocaleString(language, { minimumFractionDigits: 2 });
  if (series !== undefined) return `${series}, ${distance} mm`;
  if (kind === 'wires') return text('app.pcbConnectorHoles').replace('{0}', distance).replace('{1}', (end?.drill ?? 0).toLocaleString(language));
  return text(rows === 1 ? 'app.pcbConnectorOneRow' : 'app.pcbConnectorTwoRows').replace('{0}', distance);
}

/** The sizes a connection can have: those with room for the pins it uses. */
export function sizesOf({ family, rows, contacts }: Pick<PcbConnectionRow, 'family' | 'rows' | 'contacts'>): number[] {
  const highest = Math.max(0, ...contacts.filter(({ net }) => net !== 0).map(({ number }) => number));
  return connectorFamily(family)
    .sizes(rows)
    .filter((pins) => pins >= highest);
}

/** How many contacts of a connection go through a board that does nothing with them (D41). */
export const passing = ({ contacts }: Pick<PcbConnectionRow, 'contacts'>): number => contacts.reduce((sum, { uses }) => sum + uses.filter((use) => use === 'passes').length, 0);

/** This many parts of a board are named; more are counted. */
const NAMED = 8;

/**
 * What a net joins, a line for each board in the order of `boards`, then one for what is on none (D45): "Main: U1.4, R2.1, J2.5". The connectors are
 * always named, as they say where the net goes on. With one board there is nothing to tell apart, and a single line.
 */
export function netLines({ ends }: PcbNetAbout, boards: readonly { readonly id: number; readonly name: string }[], more: string): string[] {
  const line = (of: PcbNetAbout['ends']): string => {
    const parts = of.filter(({ connector }) => !connector).map(({ name }) => name);
    const named = parts.length > NAMED ? [...parts.slice(0, NAMED), more.replace('{n}', String(parts.length - NAMED))] : parts;
    return [...named, ...of.filter(({ connector }) => connector).map(({ name }) => name)].join(', ');
  };
  if (boards.length < 2) return ends.length === 0 ? [] : [line(ends)];
  const known = new Set(boards.map(({ id }) => id));
  const rest = ends.filter(({ board }) => board === null || !known.has(board));
  return [
    ...boards.flatMap(({ id, name }) => {
      const here = ends.filter(({ board }) => board === id);
      return here.length === 0 ? [] : [`${name}: ${line(here)}`];
    }),
    ...(rest.length === 0 ? [] : [line(rest)]),
  ];
}
