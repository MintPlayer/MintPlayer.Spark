import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { PcbConnectionKind } from '@mintplayer/mercator-cad';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { beforeEach, describe, expect, it } from 'vitest';
import type { PcbBoardState, PcbConnectionRow, PcbConnectionsState, PcbContactRow, PcbNetRow } from '../annotate/annotation.protocol';
import type { PcbBoardsPage } from './pcb-boards-page';
import { PcbConnectionsPanelComponent } from './pcb-connections-panel.component';

// The Connections window (docs/mercator_multi_board_PRD.md D13, D17, D41).

const NAMES: Record<number, string> = { 1: 'Main', 2: 'Display', 3: 'Power' };
const contact = (number: number, net: number, over: Partial<PcbContactRow> = {}): PcbContactRow => ({
  number, net, name: net === 0 ? '' : `N${net}`, supply: false, extra: false, users: [1, 2], pads: [`${number}`, `${number}`], uses: net === 0 ? ['idle', 'idle'] : ['used', 'used'], ...over,
});
const connection = (id: number, over: Partial<PcbConnectionRow> = {}): PcbConnectionRow => ({
  id, name: '', kind: 'stacked', family: 'p254', rows: 2, pins: 4, current: 1, ownCurrent: false, length: 0, oppositeSides: false, stack: 9, own: false,
  plugs: [1, 2].map((board) => ({ part: id * 10 + board, board, designator: `J${id * 10 + board}`, connector: 'Pin_header_2x02_P2.54mm', state: 'placed' as const })),
  contacts: [contact(1, 5), contact(2, 6, { supply: true, name: 'GND', extra: true }), contact(3, 0), contact(4, 0)],
  ...over,
});
const net = (id: number, name: string, supply = false, marked = false): PcbNetRow => ({ id, name, supply, marked, current: 0 });
const wiring = (over: Partial<PcbConnectionsState> = {}): PcbConnectionsState => ({
  connections: [connection(1)],
  stacks: [{ id: 9, boards: [{ board: 1, flipped: false }, { board: 2, flipped: false }] }],
  waiting: [],
  apart: [],
  nets: [net(5, 'N5'), net(6, 'GND', true), net(7, 'VCC', true, true)],
  ...over,
});

describe('PcbConnectionsPanelComponent', () => {
  let fixture: ComponentFixture<PcbConnectionsPanelComponent>;
  let changes: unknown[];
  let marks: unknown[][];
  let lit: (number | null)[];

  const settle = async (): Promise<void> => {
    for (let i = 0; i < 2; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve));
    }
    fixture.detectChanges();
  };
  const all = <T extends HTMLElement = HTMLElement>(mark: string): T[] => [...(fixture.nativeElement as HTMLElement).querySelectorAll<T>(`[data-pcb-${mark}]`)];
  const find = <T extends HTMLElement = HTMLElement>(mark: string): T | null => all<T>(mark)[0] ?? null;
  const press = async (element: HTMLElement): Promise<void> => {
    element.click();
    await settle();
  };
  const show = async (state: PcbConnectionsState | null): Promise<void> => {
    fixture.componentRef.setInput('state', state === null ? null : ({ wiring: state } as PcbBoardState));
    await settle();
  };
  const chooseIn = async (mark: string, text: string): Promise<void> => {
    const select = find(mark)!.querySelector('select')!;
    select.value = [...select.options].find((option) => option.textContent?.trim() === text)!.value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
  };
  const typeIn = async (mark: string, value: string): Promise<void> => {
    const field = find<HTMLInputElement>(mark)!;
    field.value = value;
    field.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
  };

  beforeEach(() => {
    [changes, marks, lit] = [[], [], []];
    const page = {
      rows: signal([1, 2, 3].map((id) => ({ id, name: NAMES[id], color: '#000000' }))),
      boardName: (id: number) => NAMES[id],
      connection: (change: unknown) => changes.push(change),
      markNet: (...mark: unknown[]) => marks.push(mark),
      lightNet: (id: number | null) => lit.push(id),
    } as unknown as PcbBoardsPage;
    TestBed.configureTestingModule({ providers: [{ provide: SparkLanguageService, useValue: { language: signal('en'), t: (key: string) => `${key} {0} {1}`, translations: signal({}), currentLang: signal('en') } }] });
    fixture = TestBed.createComponent(PcbConnectionsPanelComponent);
    fixture.componentRef.setInput('state', null);
    fixture.componentRef.setInput('boards', page);
  });

  it('is for a design, and says so when a drawing is none', async () => {
    await show(null);
    expect(find('connections-no-design')).not.toBeNull();
    await show(wiring({ connections: [], stacks: [] }));
    expect(find('connections-empty')).not.toBeNull();
    expect(find('connection-about')).toBeNull();
  });

  it('puts first what still needs the user, and joins supplies that stand apart in one connection of their size', async () => {
    const apart = [{ name: 'GND', boards: [1, 3] as const }, { name: 'VCC', boards: [1, 3] as const }, { name: '5V', boards: [2, 3] as const }];
    await show(wiring({ waiting: ['SDA', 'SCL'], apart }));
    expect(find('connections-waiting')!.textContent).toContain('SDA, SCL');
    expect(all('connections-apart')).toHaveLength(3);
    await press(all('connections-join')[0]);
    expect(changes).toEqual([{ do: 'new', boards: [1, 3], kind: PcbConnectionKind.Stacked, nets: 2 }]);
  });

  it('changes the chosen connection: its name, its kind, its connector, its size and its current', async () => {
    await show(wiring({ connections: [connection(1), connection(2, { own: true })] }));
    await press((fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('[data-pcb-connection="J21 – J22"]')!);
    await typeIn('connection-name', 'Front panel');
    await chooseIn('connection-kind', 'app.pcbConnectionRibbon {0} {1}');
    await chooseIn('connection-connector', 'app.pcbConnectorOneRow 2.54 {1}');
    await chooseIn('connection-size', '8');
    await typeIn('connection-current', '2.5');
    await typeIn('connection-current', '');
    await press(find('connection-delete')!);
    expect(changes).toEqual([
      { do: 'name', connection: 2, name: 'Front panel' },
      { do: 'kind', connection: 2, kind: PcbConnectionKind.Ribbon },
      { do: 'connector', connection: 2, family: 'p254', rows: 1 },
      { do: 'pins', connection: 2, pins: 8 },
      { do: 'current', connection: 2, current: 2.5 },
      { do: 'current', connection: 2, current: 0 },
      { do: 'delete', connection: 2 },
    ]);
  });

  it('says of a cable how long it is, what to buy for it, and which pin goes to which', async () => {
    const flat = connection(1, { kind: 'flat', family: 'fh12', rows: 1, pins: 6, stack: null });
    await show(wiring({ connections: [flat], stacks: [] }));
    expect(find('connection-order')!.textContent).toContain('app.pcbConnectionOrderBoard');
    expect(find('connection-note')!.textContent).toContain('app.pcbConnectionFlatNote');
    await chooseIn('connection-sides', 'app.pcbConnectionOppositeSides {0} {1}');
    await typeIn('connection-length', '120');
    await typeIn('connection-length', '');
    const drawn: number[] = [];
    fixture.componentInstance.draw.subscribe(({ id }) => drawn.push(id));
    await press(find('connection-draw')!);
    expect(drawn).toEqual([1]);
    expect(changes).toEqual([
      { do: 'sides', connection: 1, opposite: true },
      { do: 'length', connection: 1, length: 120 },
      { do: 'length', connection: 1, length: 0 },
    ]);
    await show(wiring({ connections: [{ ...flat, oppositeSides: true }], stacks: [] }));
    expect(find('connection-note')!.textContent).toContain('app.pcbConnectionFlatOppositeNote');

    await show(wiring());
    expect([find('connection-length'), find('connection-sides'), find('connection-note'), find('connection-order'), find('connection-draw')]).toEqual([null, null, null, null, null]);
  });

  it('lets two pins change places, an extra pin of a supply go, and a net take another connection', async () => {
    await show(wiring({ connections: [connection(1), connection(2)] }));
    const swaps = all('pin-swap');
    await press(swaps[0]);
    expect(find('pin-picked')!.textContent).toContain('N5');
    expect(find('pin-free')).toBeNull();
    await press(all('pin-swap')[2]);
    await press(all('pin-swap')[1]);
    expect(find('pin-carry')).toBeNull();
    await press(find('pin-free')!);
    await press(all('pin-swap')[0]);
    await chooseIn('pin-carry', 'J21 – J22');
    expect(changes).toEqual([
      { do: 'swap', connection: 1, contacts: [1, 3] },
      { do: 'free', connection: 1, contact: 2 },
      { do: 'carry', connection: 1, net: 5, to: 2 },
    ]);
    expect(find('pin-picked')).toBeNull();
  });

  it('lights the net of the pin under the pointer', async () => {
    await show(wiring());
    const enter = (number: number) => (fixture.nativeElement as HTMLElement).querySelector(`[data-pcb-pin="${number}"]`)!.dispatchEvent(new Event('pointerenter'));
    enter(1);
    enter(3);
    (fixture.nativeElement as HTMLElement).querySelector('.pins')!.dispatchEvent(new Event('pointerleave'));
    expect(lit).toEqual([5, null, null]);
  });

  it('makes a connection between two boards, and shows it as soon as it is there', async () => {
    await show(wiring());
    await press(find('connection-add')!);
    await chooseIn('connection-to', 'Power');
    await chooseIn('connection-new-kind', 'app.pcbConnectionRibbon {0} {1}');
    await press(find('connection-make')!);
    expect(changes).toEqual([{ do: 'new', boards: [1, 3], kind: PcbConnectionKind.Ribbon }]);
    const made = connection(4, { own: true, kind: 'ribbon', family: 'idc254', stack: null, pins: 10 });
    await show(wiring({ connections: [connection(1), made] }));
    expect(find<HTMLInputElement>('connection-name')!.placeholder).toBe('J41 – J42');
    expect(find('connection-note')!.textContent).toContain('app.pcbConnectionRibbonNote');
    expect(find('stack')).toBeNull();
  });

  it('offers a connector that is gone again, and says which one waits on a frozen board', async () => {
    const [here, there] = connection(1).plugs;
    await show(wiring({ connections: [connection(1, { plugs: [{ ...here, state: 'missing' }, { ...there, state: 'differs' }] })] }));
    expect(all('plug').map((plug) => plug.getAttribute('data-pcb-plug-state'))).toEqual(['missing', 'differs']);
    await press(find('plug-again')!);
    expect(changes).toEqual([{ do: 'again', connection: 1 }]);
  });

  it('shows a stack from the top down, moves and flips its boards, and suggests an order', async () => {
    const boards = [1, 2, 3].map((board) => ({ board, flipped: false }));
    const plugs = [1, 2, 3].map((board) => ({ part: 10 + board, board, designator: `J${board}`, connector: '', state: 'placed' as const }));
    // N5 joins the lowest and the highest: it only passes through the one between them.
    const contacts = [contact(1, 5, { users: [1, 3], pads: ['1', '1', '1'], uses: ['used', 'passes', 'used'] })];
    await show(wiring({ connections: [connection(1, { plugs, contacts, pins: 2, rows: 1 })], stacks: [{ id: 9, boards }] }));
    expect(all('stack-board').map((one) => one.getAttribute('data-pcb-stack-board'))).toEqual(['Power', 'Display', 'Main']);
    expect(all<HTMLButtonElement>('stack-up').map(({ disabled }) => disabled)).toEqual([true, false, false]);
    expect(find('stack-passes')!.textContent).toContain('1');
    await press(all('stack-up')[1]);
    await press(all('stack-flip')[0]);
    await press(find('stack-suggest')!);
    await press(all('stack-use').find((use) => !(use as HTMLButtonElement).disabled)!);
    expect(changes.slice(0, 2)).toEqual([{ do: 'order', stack: 9, boards: [1, 3, 2] }, { do: 'flip', stack: 9, board: 3 }]);
    const { boards: suggested } = changes[2] as { boards: number[] };
    expect(Math.abs(suggested.indexOf(1) - suggested.indexOf(3))).toBe(1);
  });

  it('marks supplies, and takes a mark of the user away', async () => {
    await show(wiring());
    expect(all('supply').map((one) => one.getAttribute('data-pcb-supply'))).toEqual(['GND', 'VCC']);
    expect(all('supply-unmark')).toHaveLength(1);
    await typeIn('supply-current', '3');
    await press(find('supply-unmark')!);
    expect(marks).toEqual([['GND', { current: 3 }], ['VCC', { supply: false }]]);
  });
});
