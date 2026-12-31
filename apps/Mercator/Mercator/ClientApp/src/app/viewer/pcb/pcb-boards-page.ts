import { computed, signal, type Signal } from '@angular/core';
import {
  PCB_BOARD_DIALOG,
  PCB_FOOTPRINT_DIALOG,
  PCB_PANEL_DIALOG,
  PCB_SEND_DIALOG,
  PCB_SIMULATION_DIALOG,
  PCB_SPLIT_DIALOG,
  PCB_TAKE_LAYOUT_DIALOG,
  type BoardFormRequest,
  type BoardsChange,
  type CommandRequest,
  type ConnectionChange,
  type ModelTextFacts,
  type Modification,
  type SendRequest,
} from '@mintplayer/mercator-snap';
import type { Panel } from '@mintplayer/mercator-pcb';
import type { AnnotationHost } from '../annotate/annotation-host';
import type { PcbBlockFacts, PcbBoardState, PcbFootprintFacts, PcbLayoutFacts, PcbNetAbout, PcbPanelAsk, PcbPanelFacts, PcbPartPlace, PcbPickFacts, PcbSimulationFacts, PcbSplitAsk, PcbSplitFacts } from '../annotate/annotation.protocol';
import { withRefs } from './board-refs';
import { netLines } from './connections';
import { ON_NO_BOARD, type BoardPlace, type DesignBoards } from './design-boards';
import { NewestQuestion } from './newest-question';
import type { ModelTextQuestion } from './pcb-simulation-dialog.component';

// What the page shows and asks of a design's boards (docs/mercator_multi_board_PRD.md D2, D7, D8, D42, D43): the rows of the Board window, the
// colours on the sheets, and what the forms open with. The worker says what is on which board; this puts names and colours to it.

/** A board as the page lists it. */
export interface BoardRow {
  readonly id: number;
  readonly owner: string;
  readonly implementation: number;
  readonly name: string;
  readonly color: string;
  readonly copper: number;
  /** It has one copper layer, on its bottom. */
  readonly copperBottom: boolean;
  /** How many of it are made (D33). */
  readonly count: number;
  readonly parts: number;
  readonly waiting: number;
  readonly frozen: boolean;
  readonly pending: number;
  readonly active: boolean;
}

export interface ImplementationRow {
  readonly id: number;
  readonly name: string;
  readonly active: boolean;
}

/** What a proposal for a split follows from (D18). */
export type SplitQuestion = Omit<PcbSplitAsk, 'q'>;
/** What a panel follows from (D34). */
export type PanelQuestion = Omit<PcbPanelAsk, 'q'>;

/** What marks the parts of one board on one sheet. */
export interface PartMarks {
  readonly owner: string;
  readonly color: string;
  readonly boxes: readonly PcbPartPlace['box'][];
}

/** A part under the pointer on a sheet, and where it is. */
export interface PartOnSheet {
  readonly designator: string;
  readonly board: string;
}

export interface BoardsPageHost {
  readonly annotation: AnnotationHost;
  readonly boards: DesignBoards;
  readonly state: Signal<PcbBoardState | null>;
  /** The sheet in view, by name; null while a board is. */
  readonly sheet: Signal<string | null>;
  text(key: string): string;
  /** A line in the command log, from its message key and values. */
  say(key: string, ...values: (string | number)[]): void;
  /** Answers the running command's form. */
  answer(value: unknown): void;
  editing(): boolean;
  modify(name: string, entities: readonly [], change: Modification): void;
  /** Lights these parts up on every sheet and board; null puts the light out. */
  light(parts: readonly number[] | null): void;
  /** Lights a net up as if the pointer were on it; null puts the light out. */
  lightNet(net: number | null): void;
  show(owner: string): void;
}

/** The parts of one board are outlined this far outside what is drawn of them, in mm. */
const AROUND = 0.6;

const inside = ([x0, y0, x1, y1]: PcbPartPlace['box'], x: number, y: number): boolean => x >= x0 && x <= x1 && y >= y0 && y <= y1;

/** The commands for a shape of a design, as its menu offers them (D8, D42, D44). */
export function designMenu(facts: PcbPickFacts | null): readonly string[] {
  if (facts === null) return [];
  if (facts.pick === 'part') return ['pcbSend', 'pcbFootprint', 'pcbSimulation'];
  if (facts.pick === 'connector') return ['pcbConnections'];
  if (facts.pick === 'instrument') return ['pcbOpenInstrument'];
  return facts.pick === 'wire' ? ['pcbBoardSymbol'] : facts.open ? ['pcbCompleteSymbol'] : [];
}

export class PcbBoardsPage {
  /** Whether the sheets show which board a part is on (D7). */
  readonly marked = signal(true);
  /** What the open form shows; null while the worker reads it. */
  readonly block = signal<PcbBlockFacts | null>(null);
  readonly layout = signal<PcbLayoutFacts | null>(null);
  readonly footprints = signal<PcbFootprintFacts | null>(null);
  readonly simulation = signal<PcbSimulationFacts | null>(null);
  readonly about = signal<BoardFormRequest | null>(null);
  /** The proposal for a split (D18), and the panel (D34), as their forms ask for them. */
  readonly split = new NewestQuestion<SplitQuestion, PcbSplitFacts>(
    async (question) => (await this.host.annotation.ask({ kind: 'pcbAdvanced', ask: { q: 'split', ...question } })).answer as PcbSplitFacts | null,
    () => this.refuse('pcbSplitNothing'),
  );
  readonly panel = new NewestQuestion<PanelQuestion, PcbPanelFacts>(
    async (question) => (await this.host.annotation.ask({ kind: 'pcbAdvanced', ask: { q: 'panel', ...question } })).answer as PcbPanelFacts | null,
    () => this.refuse('pcbPanelNothing'),
  );

  /** What a SPICE text has for the part whose model is chosen (simulation PRD D20). Without an answer the design lost the component: the text stays. */
  readonly modelText = new NewestQuestion<ModelTextQuestion, ModelTextFacts>(
    async (question) => (await this.host.annotation.ask({ kind: 'pcbAdvanced', ask: { q: 'simulationText', ...question } })).answer as ModelTextFacts | null,
    () => undefined,
  );

  /** Every board, of every implementation. */
  readonly all = computed<readonly BoardRow[]>(() => {
    const { boards } = this.host;
    const active = boards.active();
    const rows = new Map(this.host.state()?.boards.map((row) => [row.id, row]));
    return boards.all().map((board) => {
      const row = rows.get(board.id);
      return {
        id: board.id,
        owner: board.owner,
        implementation: board.implementation,
        name: boards.nameOf(board),
        color: boards.colorOf(board, row?.color ?? ''),
        copper: row?.layers.length ?? 2,
        copperBottom: row?.copperBottom ?? false,
        count: row?.count ?? 1,
        parts: row?.parts ?? 0,
        waiting: row?.waiting ?? 0,
        frozen: row?.frozen ?? false,
        pending: row?.pending ?? 0,
        active: board.id === active?.id,
      };
    });
  });

  /** The boards of the implementation in view. */
  readonly rows = computed(() => this.all().filter(({ implementation }) => implementation === this.host.boards.active()?.implementation));

  readonly implementations = computed<readonly ImplementationRow[]>(
    () =>
      this.host.state()?.implementations.map(({ id, name }, at) => ({ id, name: this.host.boards.implementationName(name, at), active: id === this.host.boards.active()?.implementation })) ?? [],
  );

  /** The panel of the implementation in view (D34). */
  readonly storedPanel = computed<Panel | null>(() => this.host.state()?.implementations.find(({ id }) => id === this.host.boards.active()?.implementation)?.panel ?? null);

  /** The implementation in view by its name, when there is more than one. */
  readonly implementationInView = computed(() => (this.implementations().length > 1 ? (this.implementations().find(({ active }) => active)?.name ?? null) : null));

  /** The sheet in view and the board its new parts go to (D3): null is nobody's choice. Only asked when there is something to choose. */
  readonly sheet = computed<{ readonly name: string; readonly board: number | null } | null>(() => {
    const name = this.host.sheet();
    if (name === null || this.rows().length < 2) return null;
    const own = this.host.state()?.implementations.find(({ id }) => id === this.host.boards.active()?.implementation);
    return { name, board: own?.sheets.find(({ sheet }) => sheet.toUpperCase() === name.toUpperCase())?.board ?? null };
  });

  /** The frames round the parts of each board on the sheets. */
  readonly marks = computed<readonly PartMarks[]>(() => {
    if (!this.marked()) return [];
    const colors = new Map(this.all().map(({ id, color }) => [id, color]));
    const marks = new Map<string, { owner: string; color: string; boxes: PcbPartPlace['box'][] }>();
    for (const { owner, board, box } of this.host.state()?.places ?? []) {
      const color = board === null ? undefined : colors.get(board);
      if (color === undefined) continue;
      const key = `${owner}/${board}`;
      let found = marks.get(key);
      if (found === undefined) marks.set(key, (found = { owner, color, boxes: [] }));
      found.boxes.push([box[0] - AROUND, box[1] - AROUND, box[2] + AROUND, box[3] + AROUND]);
    }
    return [...marks.values()];
  });

  constructor(private readonly host: BoardsPageHost) {}

  /** The part at a place of a sheet, with its board's name (D7): the smallest, where one stands inside another. */
  partAt(owner: string | null, x: number, y: number): PartOnSheet | null {
    const size = ([x0, y0, x1, y1]: PcbPartPlace['box']): number => (x1 - x0) * (y1 - y0);
    const [found] = (this.host.state()?.places ?? []).filter((place) => place.owner === owner && inside(place.box, x, y)).sort((a, b) => size(a.box) - size(b.box));
    return found === undefined ? null : { designator: found.designator, board: this.boardName(found.board) };
  }

  /** A board's name by its id, or that a part is on none, or that nobody chose. */
  boardName(id: number | null): string {
    if (id === ON_NO_BOARD) return this.host.text('app.pcbOnNoBoard');
    return this.all().find((board) => board.id === id)?.name ?? this.host.text('app.pcbNoBoardYet');
  }

  /** A command's form is one of the boards': it opens, and what it shows is asked for. */
  opened({ dialog, data }: Pick<CommandRequest, 'dialog' | 'data'>): void {
    if (dialog === PCB_BOARD_DIALOG) this.about.set(data as BoardFormRequest);
    else if (dialog === PCB_TAKE_LAYOUT_DIALOG) {
      this.layout.set(null);
      if (this.others().length === 0) this.refuse('pcbTakeLayoutNone');
      else void this.askLayout(null);
    } else if (dialog === PCB_SEND_DIALOG) void this.askBlock(data as SendRequest);
    else if (dialog === PCB_FOOTPRINT_DIALOG) void this.askFootprints(data as SendRequest);
    else if (dialog === PCB_SIMULATION_DIALOG) void this.askSimulation(data as SendRequest);
    // These forms ask themselves, as they know the boards.
    else if (dialog === PCB_SPLIT_DIALOG) this.split.answer.set(null);
    else if (dialog === PCB_PANEL_DIALOG) this.panel.answer.set(null);
  }

  /** The boards whose layout the one in view can take over: those of the other implementations. */
  readonly others = computed(() => {
    const active = this.host.boards.active()?.implementation;
    const names = new Map(this.implementations().map(({ id, name }) => [id, name]));
    return this.all()
      .filter(({ implementation }) => implementation !== active)
      .map(({ id, implementation, name }) => ({ id, name: `${names.get(implementation) ?? ''}: ${name}` }));
  });

  /** What taking the layout of a board over would do; null: of the board that has the most of the same parts. */
  async askLayout(from: number | null): Promise<void> {
    this.layout.set(null);
    const { answer } = await this.host.annotation.ask({ kind: 'pcbAdvanced', ask: { q: 'layout', from } });
    this.layout.set(answer as PcbLayoutFacts | null);
  }

  private async askBlock({ handles, parts }: SendRequest): Promise<void> {
    this.block.set(null);
    const { answer } = await this.host.annotation.ask({ kind: 'pcbAdvanced', ask: { q: 'block', handles, ...(parts === undefined ? {} : { parts }) } });
    if (answer === null) this.refuse('pcbSendNothing');
    else this.block.set(answer as PcbBlockFacts);
  }

  private async askFootprints({ handles }: SendRequest): Promise<void> {
    this.footprints.set(null);
    const { answer } = await this.host.annotation.ask({ kind: 'pcbAdvanced', ask: { q: 'footprints', handles } });
    const facts = answer as PcbFootprintFacts | null;
    if (facts === null) this.refuse('pcbFootprintMixed');
    else if (facts.footprints.length < 2 && facts.libraryId === '') this.refuse('pcbFootprintOnly');
    else this.footprints.set(facts);
  }

  private async askSimulation({ handles }: SendRequest): Promise<void> {
    this.simulation.set(null);
    this.modelText.answer.set(null);
    const { answer } = await this.host.annotation.ask({ kind: 'pcbAdvanced', ask: { q: 'simulation', handles } });
    if (answer === null) this.refuse('pcbSimulationMixed');
    else this.simulation.set(answer as PcbSimulationFacts);
  }

  /** The form has nothing to show: the line says why, and the command ends. */
  private refuse(key: string): void {
    this.host.say(key);
    this.host.answer(null);
  }

  light(parts: readonly number[] | null): void {
    this.host.light(parts);
  }

  /** One of the Board window's own changes: the colour on the sheets, the sheet's board, a board or an implementation taken away. */
  change(name: string, change: BoardsChange): void {
    if (!this.host.editing()) this.host.say('pcbLibraryNotEditing');
    else this.host.modify(name, [], { kind: 'pcb', op: { op: 'boards', change } });
  }

  /** The Connections window's changes (D17): a connection or a stack. */
  connection(change: ConnectionChange): void {
    if (!this.host.editing()) this.host.say('pcbLibraryNotEditing');
    else this.host.modify('pcbConnection', [], { kind: 'pcb', op: { op: 'connection', change } });
  }

  /** A net marked as a supply or not, or its current (D44, D13). */
  markNet(net: string, marks: { readonly supply?: boolean; readonly current?: number }): void {
    if (!this.host.editing()) this.host.say('pcbLibraryNotEditing');
    else this.host.modify('pcbNetMarks', [], { kind: 'pcb', op: { op: 'netMarks', nets: [net], ...marks } });
  }

  lightNet(net: number | null): void {
    this.host.lightNet(net);
  }

  /** What a net joins, a line for each board of the implementation in view (D45). */
  netLines(about: PcbNetAbout): string[] {
    return netLines(about, this.rows(), this.host.text('app.pcbNetMore'));
  }

  /** The outline beside the board's edge becomes a board of its own (F1), named by its number among the others. */
  splitOutline(): void {
    if (!this.host.editing()) return this.host.say('pcbLibraryNotEditing');
    const taken = new Set(this.rows().map(({ name }) => name.toUpperCase()));
    const numbered = (n: number): string => this.host.text('app.pcbBoardNumber').replace('{n}', String(n));
    let n = this.rows().length + 1;
    while (taken.has(numbered(n).toUpperCase())) n++;
    this.host.modify('pcbSplitOutline', [], { kind: 'pcb', op: { op: 'splitOutline', name: numbered(n) } });
  }

  /** A message of the worker with the names of the boards and implementations in it. */
  readonly withNames = (text: string): string =>
    withRefs(text, (kind, id) => (kind === 'board' ? this.boardName(id) : (this.implementations().find((one) => one.id === id)?.name ?? '')));

  /** A check's board by its name, when the design has several (D6), and its implementation, as two of them can have the same names. */
  readonly markerBoard = (id: number | null): string => {
    if (id === null || this.host.boards.all().length < 2) return '';
    const own = this.implementations().length > 1 ? this.all().find((board) => board.id === id)?.implementation : undefined;
    const implementation = this.implementations().find((one) => one.id === own)?.name;
    return implementation === undefined ? this.boardName(id) : `${this.boardName(id)} (${implementation})`;
  };

  /** Shows a board, by its space. */
  show(owner: string): void {
    this.host.show(owner);
  }

  /** Shows the first board of another implementation: the tabs are then that one's (D42). */
  showImplementation(id: number): void {
    const board: BoardPlace | undefined = this.host.boards.all().find(({ implementation }) => implementation === id);
    if (board !== undefined) this.host.show(board.owner);
  }
}
