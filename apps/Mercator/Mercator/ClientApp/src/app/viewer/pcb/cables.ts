import { connectorFamily, type CableSheet } from '@mintplayer/mercator-pcb';
import type { PcbConnectionRow } from '../annotate/annotation.protocol';
import { CONNECTION_KINDS, connectionNote, connectionTitle, connectorTitle } from './connections';

// The cables of a project (docs/mercator_multi_board_PRD.md D35): the texts of a cable's drawing, and the list of what they are made of. The worker draws the
// page (cable-drawing.ts), as the page doesn't have what writes a PDF.

/** The page's own words: a text by its key, and its language for the numbers. */
export interface CableWords {
  text(key: string): string;
  readonly language: string;
  /** A board's name. */
  board(id: number): string;
}

/** Something a cable is made of. */
export interface CablePart {
  readonly name: string;
  /** Its maker's number; '' for what is the same from everybody. */
  readonly order: string;
  readonly quantity: number;
  /** In mm; 0 for what has none, and for a cable whose length nobody gave. */
  readonly length: number;
}

const filled = (text: string, ...values: (string | number)[]): string => values.reduce<string>((all, value, at) => all.replace(`{${at}}`, String(value)), text);

/** The contacts that carry something. */
const used = ({ contacts }: PcbConnectionRow): number => contacts.filter(({ net }) => net !== 0).length;

/** What a cable is made of: only the wires that carry something, but for a ribbon or a flat cable, which comes as a whole. */
export function cableParts(connection: PcbConnectionRow, words: CableWords): CablePart[] {
  const { kind, family, pins, plugs, length, oppositeSides } = connection;
  const { pitch, order } = connectorFamily(family);
  const number = (value: number): string => value.toLocaleString(words.language);
  const part = (key: string, values: (string | number)[], quantity: number, long = false, maker = ''): CablePart => ({ name: filled(words.text(`app.${key}`), ...values), order: maker, quantity, length: long ? length : 0 });
  const wires = used(connection);
  if (kind === 'ribbon') return [part('pcbCablePartSocket', [pins, number(pitch)], plugs.length), part('pcbCablePartRibbon', [pins, number(pitch / 2)], 1, true)];
  if (kind === 'flat') return [part('pcbCablePartFlat', [pins, number(pitch), words.text(oppositeSides ? 'app.pcbConnectionOppositeSides' : 'app.pcbConnectionSameSide').toLocaleLowerCase(words.language)], 1, true)];
  if (kind === 'wires') return [part('pcbCablePartWire', [], wires, true)];
  const made = order?.(pins);
  return [
    part('pcbCablePartPlug', [pins], plugs.length, false, made?.cable ?? ''),
    part('pcbCablePartContact', [], plugs.length * wires, false, made?.contact ?? ''),
    part('pcbCablePartWire', [], wires, true),
  ];
}

const lengthText = (length: number, { text, language }: CableWords): string => (length > 0 ? `${length.toLocaleString(language)} mm` : text('app.pcbCableNoLength'));

/** The drawing of a cable, with its texts: `title` goes above it. */
export function cableSheet(connection: PcbConnectionRow, title: string, words: CableWords): CableSheet {
  const { kind, family, rows, pins, plugs, contacts, length } = connection;
  const made = connectorFamily(family).order?.(pins);
  const note = connectionNote(connection);
  const about = CONNECTION_KINDS.find(({ name }) => name === kind);
  const parts = cableParts(connection, words);
  return {
    title,
    about: [[about === undefined ? '' : words.text(about.text), connectorTitle({ family, rows }, (key) => words.text(key), words.language), filled(words.text('app.pcbConnectionPins'), pins)].filter((text) => text !== '').join(' · '), ...(note === null ? [] : [words.text(note)])],
    connector: { family, rows, pins },
    seen: words.text('app.pcbCableSeen'),
    plugs: plugs.map(({ designator, board }) => ({ title: `${designator}, ${words.board(board)}`, lines: made?.cable === undefined ? [] : [made.cable] })),
    wires: contacts.map(({ name, net, pads }) => ({ pads, name: net === 0 ? words.text('app.pcbPinSpare') : name, spare: net === 0 })),
    whole: kind === 'ribbon' || kind === 'flat',
    length: lengthText(length, words),
    parts: [words.text('app.pcbCableParts'), ...parts.map(({ name, order, quantity, length: long }) => `${quantity} × ${name}${order === '' ? '' : `, ${order}`}${long > 0 ? `, ${lengthText(long, words)}` : ''}`)],
  };
}

const field = (value: string | number): string => (/[",\r\n]/.test(String(value)) ? `"${String(value).replaceAll('"', '""')}"` : String(value));

/** What all cables are made of, as a list to buy from: a line for each part of each cable. */
export const cableList = (connections: readonly PcbConnectionRow[], words: CableWords): string =>
  [
    words.text('app.pcbCableColumns'),
    ...connections.flatMap((connection) =>
      cableParts(connection, words).map(({ name, order, quantity, length }) => [connectionTitle(connection), name, order, quantity, length > 0 ? length : ''].map(field).join(',')),
    ),
  ]
    .map((line) => `${line}\r\n`)
    .join('');
