import { describe, expect, it } from 'vitest';
import type { PcbConnectionRow } from '../annotate/annotation.protocol';
import { cableList, cableParts, cableSheet, type CableWords } from './cables';

// docs/mercator_multi_board_PRD.md D35: what a cable's drawing says, and what it is made of.

const TEXTS: Record<string, string> = {
  'app.pcbCablePartSocket': 'Socket {0} of {1} mm',
  'app.pcbCablePartRibbon': 'Ribbon {0} at {1} mm',
  'app.pcbCablePartFlat': 'Flat {0} at {1} mm, {2}',
  'app.pcbCablePartPlug': 'Plug {0}',
  'app.pcbCablePartContact': 'Contact',
  'app.pcbCablePartWire': 'Wire',
  'app.pcbCableParts': 'Parts',
  'app.pcbCableColumns': 'Cable,Part,Number,Quantity,Length',
  'app.pcbCableNoLength': 'No length',
  'app.pcbConnectionSameSide': 'Same side',
  'app.pcbConnectionOppositeSides': 'Opposite sides',
  'app.pcbPinSpare': 'Spare',
};
const words: CableWords = { text: (key) => TEXTS[key] ?? key, language: 'en', board: (id) => ['Main', 'Display'][id - 1] };

const row = (kind: PcbConnectionRow['kind'], family: string, pins: number, nets: readonly number[], over: Partial<PcbConnectionRow> = {}): PcbConnectionRow => ({
  id: 1, name: '', kind, family, rows: 1, pins, current: 1, ownCurrent: false, length: 120, oppositeSides: false, stack: null, own: false,
  plugs: [1, 2].map((board) => ({ part: board, board, designator: `J${board}`, connector: '', state: 'placed' })),
  contacts: nets.map((net, at) => ({ number: at + 1, net, name: net === 0 ? '' : `N${net}`, supply: false, extra: false, users: [], pads: [`${at + 1}`, `${at + 1}`], uses: ['used', 'used'] })),
  ...over,
});

describe('what a cable is made of', () => {
  const parts = (connection: PcbConnectionRow) => cableParts(connection, words).map(({ name, order, quantity, length }) => [quantity, name, order, length]);

  it('is a whole ribbon or flat cable, whatever is on it', () => {
    expect(parts(row('ribbon', 'idc254', 10, [1, 2, 0], { rows: 2 }))).toEqual([[2, 'Socket 10 of 2.54 mm', '', 0], [1, 'Ribbon 10 at 1.27 mm', '', 120]]);
    expect(parts(row('flat', 'fh12', 6, [1, 2, 0]))).toEqual([[1, 'Flat 6 at 0.5 mm, same side', '', 120]]);
    expect(parts(row('flat', 'fh12', 6, [1], { oppositeSides: true }))).toEqual([[1, 'Flat 6 at 0.5 mm, opposite sides', '', 120]]);
  });

  it('has a wire for each signal, with a contact at both ends', () => {
    expect(parts(row('cable', 'xh250', 5, [1, 2, 0, 3, 0]))).toEqual([[2, 'Plug 5', 'XHP-5', 0], [6, 'Contact', 'SXH-001T-P0.6', 0], [3, 'Wire', '', 120]]);
    expect(parts(row('wires', 'wire254', 2, [1, 2], { length: 0 }))).toEqual([[2, 'Wire', '', 0]]);
  });

  it('is a list to buy from', () => {
    expect(cableList([row('wires', 'wire254', 2, [1, 2], { name: 'Front, "left"' }), row('flat', 'fh12', 6, [1], { length: 0 })], words)).toBe(
      'Cable,Part,Number,Quantity,Length\r\n"Front, ""left""",Wire,,2,120\r\nJ1 – J2,"Flat 6 at 0.5 mm, same side",,1,\r\n',
    );
  });
});

describe('the drawing of a cable', () => {
  it('says which wire goes from which pin to which', () => {
    const sheet = cableSheet(row('cable', 'xh250', 3, [4, 0, 5]), 'Amp: J1 – J2', words);
    expect(sheet.title).toBe('Amp: J1 – J2');
    expect(sheet.connector).toEqual({ family: 'xh250', rows: 1, pins: 3 });
    expect(sheet.plugs).toEqual([{ title: 'J1, Main', lines: ['XHP-3'] }, { title: 'J2, Display', lines: ['XHP-3'] }]);
    expect(sheet.wires).toEqual([
      { pads: ['1', '1'], name: 'N4', spare: false },
      { pads: ['2', '2'], name: 'Spare', spare: true },
      { pads: ['3', '3'], name: 'N5', spare: false },
    ]);
    expect([sheet.whole, sheet.length]).toEqual([false, '120 mm']);
    expect(sheet.parts).toEqual(['Parts', '2 × Plug 3, XHP-3', '4 × Contact, SXH-001T-P0.6', '2 × Wire, 120 mm']);
  });

  it('says so when nobody filled in a length', () => {
    const sheet = cableSheet(row('ribbon', 'idc254', 10, [1], { rows: 2, length: 0 }), '', words);
    expect([sheet.whole, sheet.length, sheet.parts.at(-1)]).toEqual([true, 'No length', '1 × Ribbon 10 at 1.27 mm']);
  });
});
