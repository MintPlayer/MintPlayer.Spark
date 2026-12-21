import { describe, expect, it } from 'vitest';
import type { PcbConnectionRow, PcbNetAbout } from '../annotate/annotation.protocol';
import { CONNECTION_KINDS, connectionOrder, connectionTitle, connectorChoices, connectorTitle, netLines, passing, sizesOf } from './connections';

// docs/mercator_multi_board_PRD.md D17, D45: how the page names the connections between boards.

const plugs: PcbConnectionRow['plugs'] = ['J1', 'J2'].map((designator, at) => ({ part: at, board: at + 1, designator, connector: '', state: 'placed' }));
const contacts = (nets: readonly number[]): PcbConnectionRow['contacts'] => nets.map((net, at) => ({ number: at + 1, net, name: '', supply: false, extra: false, users: [], pads: [], uses: ['used', net === 7 ? 'passes' : 'used'] }));

describe('a connection', () => {
  it('is named by its connectors until it has a name', () => {
    expect(connectionTitle({ name: '', plugs })).toBe('J1 – J2');
    expect(connectionTitle({ name: 'Front panel', plugs })).toBe('Front panel');
  });

  it('has a choice of connectors of its kind, and the sizes its pins fit in', () => {
    expect(connectorChoices('ribbon')).toEqual([{ family: 'idc254', rows: 2, pitch: 2.54 }]);
    expect(connectorChoices('stacked').map(({ family, rows }) => `${family}/${rows}`)).toContain('p127/1');
    expect(sizesOf({ family: 'idc254', rows: 2, contacts: contacts([1, 2, 0, 0, 0, 0, 3, 0, 0, 0]) }).slice(0, 3)).toEqual([8, 10, 12]);
  });

  it('has a connector for every kind, named as its maker does', () => {
    const texts: Record<string, string> = { 'app.pcbConnectorHoles': '{0} mm, holes of {1} mm', 'app.pcbConnectorOneRow': '{0} mm, 1 row', 'app.pcbConnectorTwoRows': '{0} mm, 2 rows' };
    const titles = CONNECTION_KINDS.slice(1).flatMap(({ name }) => connectorChoices(name).map((choice) => connectorTitle(choice, (key) => texts[key], 'en')));
    expect(titles).toEqual(['2.54 mm, 2 rows', 'JST XH, 2.50 mm', 'JST PH, 2.00 mm', '2.54 mm, holes of 1 mm', '5.08 mm, holes of 1.5 mm', 'Hirose FH12, 0.50 mm']);
  });

  it('says what to buy', () => {
    const text = (key: string): string => (key === 'app.pcbConnectionOrderCable' ? '{0} / {1} / {2}' : 'only {0}');
    expect(connectionOrder({ family: 'xh250', pins: 5 }, text)).toBe('B5B-XH-A / XHP-5 / SXH-001T-P0.6');
    expect(connectionOrder({ family: 'fh12', pins: 10 }, text)).toBe('only FH12-10S-0.5SH');
    expect(connectionOrder({ family: 'idc254', pins: 10 }, text)).toBeNull();
  });

  it('says how many pins only pass', () => {
    expect(passing({ contacts: contacts([1, 7, 7]) })).toBe(2);
  });
});

describe('what a net joins', () => {
  const end = (name: string, board: number | null, connector = false): PcbNetAbout['ends'][number] => ({ name, board, connector });
  const boards = [{ id: 1, name: 'Main' }, { id: 2, name: 'Display' }];

  it('is a line for each board, with the connectors last', () => {
    const about = { net: 'SDA', ends: [end('U3.2', 2), end('U1.4', 1), end('J2.5', 1, true), end('J4.5', 2, true), end('TP1.1', null)] };
    expect(netLines(about, boards, '+{n}')).toEqual(['Main: U1.4, J2.5', 'Display: U3.2, J4.5', 'TP1.1']);
    expect(netLines(about, boards.slice(0, 1), '+{n}')).toEqual(['U3.2, U1.4, TP1.1, J2.5, J4.5']);
  });

  it('counts the parts of a large net, and still names the connectors', () => {
    const ends = [...Array.from({ length: 20 }, (_, at) => end(`C${at + 1}.1`, 1)), end('J2.1', 1, true)];
    expect(netLines({ net: 'GND', ends }, boards, '+{n}')).toEqual(['Main: C1.1, C2.1, C3.1, C4.1, C5.1, C6.1, C7.1, C8.1, +12, J2.1']);
    expect(netLines({ net: 'GND', ends: [] }, boards, '+{n}')).toEqual([]);
  });
});
