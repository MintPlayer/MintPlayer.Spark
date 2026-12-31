import {
  addEntitiesCommand,
  boardSpace,
  eraseCommand,
  PartialDocument,
  PcbBoardSymbol,
  PcbLabel,
  PcbLabelKind,
  type PcbPowerStyle,
  PcbShape,
  Line,
  XYZ,
  readDxf,
  referenceKey,
  replaceCommand,
  toRecords,
  transformEntity,
  translation,
  Viewport,
  type CadDocument,
  type CadRecords,
  type Command,
  type Entity,
  type PcbBoard,
  type PcbDesign,
  type RecordObject,
} from '@mintplayer/mercator-cad';
import { importedDesignToDrawing, netlist, readEagleDesign } from '@mintplayer/mercator-pcb';
import { layoutTabsOf } from '@mintplayer/mercator-render';
import { isPcbDesign, type BoardsChange, type ConnectionChange, type NewBoard, type PcbOp } from '@mintplayer/mercator-snap';
import { vi } from 'vitest';
import { newDrawingBytes } from '../../repo-files-test-kit';
import { reopened, surveyHostOver, type SurveyHost } from '../points/survey-host.testing';
import { hexOf } from '../styles/styles-host';
import type { ViewRequest } from '../view.protocol';
import { arrangeFacts } from './pcb-arrange';
import { circuitOf, designSchematic, onBoard, placedParts } from './pcb-board';
import { copiesOf } from './pcb-board-edits';
import { ownerEntities, readBoard, type BoardModel } from './pcb-board-items';
import { layoutFacts } from './pcb-boards-modify';
import { pcbFollowersInCommand } from './pcb-followers';
import { pcbModify } from './pcb-modify';
import { sheetItems } from './pcb-sheet';
import { payloadHeads } from './payload-heads';
import { historyStep } from './work-together';

// A PCB design for the specs, open as the worker has it, and changed by what the page sends (`pcbModify`): the sync, the connectors and the undo
// steps are the worker's own. The designs are invented, and written as EAGLE files, the shortest way to a schematic with wires.

export const EAGLE_HEAD = `<?xml version="1.0" encoding="utf-8"?>
<eagle version="9.6.2"><drawing>
<grid distance="0.1" unitdist="inch" unit="inch" style="lines" multiple="1" display="no" altdistance="0.01" altunitdist="inch" altunit="inch"/>
<layers>
<layer number="1" name="Top" color="4" fill="1" visible="yes" active="yes"/>
<layer number="16" name="Bottom" color="1" fill="1" visible="yes" active="yes"/>
<layer number="20" name="Dimension" color="15" fill="1" visible="yes" active="yes"/>
</layers>`;
export const EAGLE_TAIL = `</drawing></eagle>`;

const RESISTOR = `<libraries><library name="rcl">
<packages><package name="R0603">
<smd name="1" x="-0.8" y="0" dx="0.9" dy="0.95" layer="1"/><smd name="2" x="0.8" y="0" dx="0.9" dy="0.95" layer="1"/>
<wire x1="-2" y1="1" x2="2" y2="1" width="0.1" layer="21"/><wire x1="-2" y1="-1" x2="2" y2="-1" width="0.1" layer="21"/>
<text x="0" y="1.5" size="1" layer="25" align="bottom-center">&gt;NAME</text>
</package></packages>
<symbols><symbol name="R">
<pin name="1" x="-5.08" y="0" length="short" direction="pas"/><pin name="2" x="5.08" y="0" length="short" direction="pas" rot="R180"/>
</symbol></symbols>
<devicesets><deviceset name="R" prefix="R"><gates><gate name="G$1" symbol="R" x="0" y="0"/></gates><devices>
<device name="0603" package="R0603"><connects><connect gate="G$1" pin="1" pad="1"/><connect gate="G$1" pin="2" pad="2"/></connects><technologies><technology name=""/></technologies></device>
</devices></deviceset></devicesets>
</library></libraries>`;

type Pin = readonly [part: string, pin: 1 | 2];

/**
 * A schematic of resistors, each where it stands (mm, pin 1 at the left and pin 2 at the right, 5.08 from it), and the nets between their pins:
 * a straight wire from each pin of a net to the next. A net of `byName` has no wires: the same label stands on each of its pins.
 */
export function resistors(
  places: Readonly<Record<string, readonly [number, number]>>,
  nets: Readonly<Record<string, readonly Pin[]>>,
  byName: Readonly<Record<string, readonly Pin[]>> = {},
): string {
  const at = ([part, pin]: Pin): [number, number] => [places[part][0] + (pin === 1 ? -5.08 : 5.08), places[part][1]];
  const parts = Object.keys(places);
  const pinref = ([part, pin]: Pin): string => `<pinref part="${part}" gate="G$1" pin="${pin}"/>`;
  const label = (pin: Pin): string => `<label x="${at(pin)[0]}" y="${at(pin)[1]}" size="1.778" layer="95"/>`;
  const labels = (name: string, pins: readonly Pin[]): string => `<net name="${name}" class="0">${pins.map((pin) => `<segment>${pinref(pin)}${label(pin)}</segment>`).join('')}</net>`;
  const segment = (name: string, pins: readonly Pin[]): string => {
    const refs = pins.map(pinref).join('');
    const wires = pins.slice(1).map((pin, i) => {
      const [[x1, y1], [x2, y2]] = [at(pins[i]), at(pin)];
      return `<wire x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" width="0.1524" layer="91"/>`;
    });
    return `<net name="${name}" class="0"><segment>${refs}${wires.join('')}${label(pins[0])}</segment></net>`;
  };
  return `${EAGLE_HEAD}<schematic>${RESISTOR}
<parts>${parts.map((name) => `<part name="${name}" library="rcl" deviceset="R" device="0603"/>`).join('')}</parts>
<sheets><sheet><plain></plain>
<instances>${parts.map((name) => `<instance part="${name}" gate="G$1" x="${places[name][0]}" y="${places[name][1]}"/>`).join('')}</instances>
<busses></busses>
<nets>${Object.entries(nets).map(([name, pins]) => segment(name, pins)).join('')}${Object.entries(byName).map(([name, pins]) => labels(name, pins)).join('')}</nets>
</sheet></sheets></schematic>${EAGLE_TAIL}`;
}

const LANDS = `<smd name="1" x="-0.8" y="0" dx="0.9" dy="0.95" layer="1"/><smd name="2" x="0.8" y="0" dx="0.9" dy="0.95" layer="1"/>`;
const LEADS = `<pad name="1" x="-5.08" y="0" drill="0.8" diameter="2"/><pad name="2" x="5.08" y="0" drill="0.8" diameter="2"/>`;

/** The same schematic with resistors that have leads, 10.16 mm apart, in holes that the footprint says are plated. */
export const withLeads = (schematic: string): string => schematic.replace(LANDS, LEADS).replaceAll('0603', '10MM');

/** Four pads that differ in everything, none of them on an axis of their footprint: they tell every turn and every mirror of it apart. */
export const FOUR_PADS: readonly { readonly number: string; readonly x: number; readonly y: number; readonly xml: string }[] = [
  { number: '1', x: -2, y: 0.7, xml: '<smd name="1" x="-2" y="0.7" dx="0.9" dy="0.5" layer="1"/>' },
  { number: '2', x: 2, y: -1.1, xml: '<smd name="2" x="2" y="-1.1" dx="0.6" dy="1.2" layer="1"/>' },
  { number: '3', x: -1.2, y: -2, xml: '<smd name="3" x="-1.2" y="-2" dx="1.4" dy="0.4" layer="1" rot="R30"/>' },
  { number: '4', x: 1, y: 2, xml: '<pad name="4" x="1" y="2" drill="0.8" diameter="1.6"/>' },
];

/** The same schematic with a footprint of those four pads. */
export const withFourPads = (schematic: string): string => schematic.replace(LANDS, FOUR_PADS.map(({ xml }) => xml).join('')).replaceAll('0603', 'FOUR');

/** Two resistors with leads: A from one to the other, and B between the pins that are left, by its name. */
export const LEADED = withLeads(resistors({ R1: [20, 50], R2: [60, 50] }, { A: [['R1', 2], ['R2', 1]] }, { B: [['R1', 1], ['R2', 2]] }));

/** Two resistors above each other with a wire from each pin of one to the same pin of the other: A and B. */
export const LADDER = resistors({ R1: [20, 50], R2: [20, 90] }, { A: [['R1', 1], ['R2', 1]], B: [['R1', 2], ['R2', 2]] });

/** Four resistors in a row, R1 to R4, each joined to the next: A between R1 and R2, B between R2 and R3, C between R3 and R4. */
export const CHAIN = resistors(
  { R1: [20, 50], R2: [60, 50], R3: [100, 50], R4: [140, 50] },
  { A: [['R1', 2], ['R2', 1]], B: [['R2', 2], ['R3', 1]], C: [['R3', 2], ['R4', 1]] },
);

/** The same four, with a label on R2 and the same one on R3 in place of B's wire. */
export const NAMED = resistors(
  { R1: [20, 50], R2: [60, 50], R3: [100, 50], R4: [140, 50] },
  { A: [['R1', 2], ['R2', 1]], C: [['R3', 2], ['R4', 1]] },
  { SIG: [['R2', 2], ['R3', 1]] },
);

/** A wire of the schematic. */
export const wireOf = (from: readonly [number, number], to: readonly [number, number]): Line =>
  Object.assign(new Line(), { startPoint: new XYZ(from[0], from[1], 0), endPoint: new XYZ(to[0], to[1], 0), pcb: Object.assign(new PcbShape(), { wire: true }) });

/** A design as the worker has it open, and what a page does with it. */
export class OpenDesign {
  readonly host: SurveyHost;
  /** What the commands said, in order. */
  readonly said: string[] = [];

  /** `plated` false: the footprints say that their holes are not plated. */
  constructor(schematic: string, layout = '', plated = true) {
    const { design, error } = readEagleDesign(schematic, layout, 'Test');
    if (error !== '') throw new Error(error);
    if (!plated) for (const pad of design.libraries.flatMap(({ footprints }) => footprints.flatMap(({ pads }) => pads))) pad.plated = false;
    // The connectors that Mercator makes start from the drawing template, which the app serves.
    vi.stubGlobal('fetch', async () => new Response(newDrawingBytes() as BodyInit));
    const opened = reopened(surveyHostOver(importedDesignToDrawing(readDxf(newDrawingBytes()).document, design)).host);
    const { view } = opened;
    // A board's layout, or a sheet, that came or went.
    const layoutsNow = (): void => {
      const tabs = layoutTabsOf(this.document.layouts(), this.document.blockRecords.entries(), this.document.header.pcb);
      view.layoutOwners = tabs.map(({ owner }) => owner);
      view.sheetOwners = new Set(tabs.filter(({ model }) => !model).map(({ owner }) => owner));
    };
    this.host = {
      ...opened,
      associated: (owner, command) => pcbFollowersInCommand(this.host, owner, command),
      applyEdit: async (operations, owners, started, refused, said) => {
        await opened.applyEdit(operations, owners, started, refused, said);
        this.said.push(...(said ?? []));
        layoutsNow();
      },
      take: (operations) => {
        opened.take(operations);
        layoutsNow();
      },
      freshDocument: async (owner, handles) => this.fresh(typeof owner === 'string' ? [owner] : (owner ?? []), handles),
      payloadBlocks: (payload, name, redefine) => {
        const { document } = this;
        const { command } = payloadHeads(view, payload, name, document, document.blockRecords.entries(), false, redefine);
        if (command.operations.length > 0) {
          view.parts.ahead.push(command);
          view.builder.apply(command.operations);
        }
        return command;
      },
    };
  }

  get document(): CadDocument {
    return this.host.view.builder.entities([]).document;
  }

  get design(): PcbDesign {
    if (!isPcbDesign(this.document)) throw new Error('This is no design.');
    return this.document.header.pcb!;
  }

  /** A board by its name; the first one, which has none, by ''. */
  board(name: string): PcbBoard {
    const found = this.design.boards.find((board) => board.name === name);
    if (found === undefined) throw new Error(`There is no board ${name}.`);
    return found;
  }

  /** The whole drawing, as another page reads it. */
  async records(): Promise<CadRecords> {
    return toRecords(await this.fresh(this.host.view.layoutOwners, []));
  }

  /** What stands on a board. */
  read(board: string | PcbBoard): Promise<BoardModel> {
    return readBoard(this.host, this.document, typeof board === 'string' ? this.board(board) : board);
  }

  /** The parts on each board of an implementation, the first one's when none is named, by designator. */
  async partsOn(implementation = 0): Promise<Record<string, string[]>> {
    const { boards, implementations } = this.design;
    const found: Record<string, string[]> = {};
    for (const id of implementations[implementation].boards) {
      const board = boards.find((one) => one.id === id)!;
      const { footprints } = await this.read(board);
      found[board.name] = footprints.map(({ part }) => part.designator).sort();
    }
    return found;
  }

  /** The parts' ids by designator, as the schematic has them. */
  async ids(...designators: string[]): Promise<number[]> {
    const all = new Map((await placedParts(this.host)).map(({ entity }) => [entity.pcb!.part!.designator, entity.pcb!.part!.id]));
    return designators.map((designator) => {
      const id = all.get(designator);
      if (id === undefined) throw new Error(`There is no part ${designator}.`);
      return id;
    });
  }

  /** The wires of a net on the sheets, by handle. */
  async wires(net: string): Promise<string[]> {
    const read = await designSchematic(this.host, this.document);
    const found = circuitOf(read, this.design).nets.find(({ name }) => name === net);
    return [...new Set((found?.wires ?? []).map((wire) => read.index.handles.get(wire)!))];
  }

  /** The board connection symbols on the sheets, by handle, and how many signals each has. */
  async symbols(): Promise<[handle: string, signals: number][]> {
    const { index } = await designSchematic(this.host, this.document);
    return [...index.symbols].map(([handle, signals]) => [handle, signals.length]);
  }

  /** The names at the signals of the board connection symbols. */
  async signalNames(): Promise<string[]> {
    const items = await Promise.all([...this.host.view.sheetOwners].map((owner) => sheetItems(this.host, owner)));
    return items.flatMap((sheet) => [...sheet.values()].flatMap(({ entity }) => (entity instanceof PcbBoardSymbol ? entity.signals.map(({ name }) => name) : [])));
  }

  /** A change of the page's, with `board` in view and these shapes selected; what it said. */
  async change(op: PcbOp, board: string | PcbBoard = '', handles: readonly string[] = []): Promise<string[]> {
    const before = this.said.length;
    const shown = typeof board === 'string' ? this.board(board) : board;
    const owner = hexOf(boardSpace(this.document, shown)!.handle);
    const request = { type: 'modify', seq: 1, owner, name: op.op, entities: handles.map((handle) => ({ handle, cell: null })), change: { kind: 'pcb', board: shown.id, op } } as unknown as Extract<ViewRequest, { type: 'modify' }>;
    await pcbModify(this.host, request, { kind: 'pcb', board: shown.id, op });
    return this.said.slice(before);
  }

  boards(change: BoardsChange, board: string | PcbBoard = ''): Promise<string[]> {
    return this.change({ op: 'boards', change }, board);
  }

  connection(change: ConnectionChange, board = ''): Promise<string[]> {
    return this.change({ op: 'connection', change }, board);
  }

  /** The parts that wait, put on the boards they belong to, each `step` mm from the one before. */
  async placeAll(step = 10): Promise<void> {
    for (const { id, name } of [...this.design.boards]) {
      const board = this.design.boards.find((one) => one.id === id)!;
      const { parts } = await arrangeFacts(this.host, this.document, this.design, board, []);
      if (parts.length === 0) continue;
      await this.change({ op: 'arrange', place: parts.map(({ id: part }, at) => ({ part, at: [step * (at + 1), step], rotation: 0, bottom: false })), move: [] }, name);
    }
  }

  /** Parts sent to a board by its name, or to a new one; with `cut` these and no others. */
  async send(designators: readonly string[], to: string | NewBoard, from = '', cut = true): Promise<string[]> {
    return this.change({ op: 'send', parts: await this.ids(...designators), board: typeof to === 'string' ? this.board(to).id : to, cut }, from);
  }

  /** These parts' gates taken off the schematic, as ERASE does. */
  eraseGates(...designators: readonly string[]): Promise<void> {
    return this.erase(designators, false);
  }

  /** These parts' footprints taken off their boards. */
  eraseFootprints(...designators: readonly string[]): Promise<void> {
    return this.erase(designators, true);
  }

  private async erase(designators: readonly string[], boards: boolean): Promise<void> {
    const gates = (await placedParts(this.host)).filter(({ entity }) => designators.includes(entity.pcb!.part!.designator) && onBoard(this.document, entity) === boards);
    await this.run(hexOf(gates[0].entity.owner!.handle), eraseCommand('Erase', gates.map(({ records }) => records)));
  }

  /** The labels with this name on the sheets renamed, as the Properties window does. */
  relabel(from: string, to: string): Promise<void> {
    return this.changeLabels(from, (label) => (label.name = to));
  }

  /** The labels with this name on the sheets made power ports with this glyph. */
  makePorts(name: string, style: PcbPowerStyle): Promise<void> {
    return this.changeLabels(name, (label) => Object.assign(label, { kind: PcbLabelKind.Power, style }));
  }

  /** The power ports on the sheets, each with its net's name, its glyph, and whether that net is ground. */
  async ports(): Promise<{ name: string; style: PcbPowerStyle; ground: boolean }[]> {
    const { schematic, index } = await designSchematic(this.host, this.document);
    const { nets } = netlist(schematic);
    const items = await Promise.all([...this.host.view.sheetOwners].map((owner) => sheetItems(this.host, owner)));
    return items.flatMap((sheet) =>
      [...sheet].flatMap(([handle, { entity }]) => {
        if (!(entity instanceof PcbLabel) || entity.kind !== PcbLabelKind.Power) return [];
        const net = nets.find(({ labels }) => labels.some((id) => index.handles.get(id) === handle));
        return [{ name: entity.name, style: entity.style, ground: net?.ground ?? false }];
      }),
    );
  }

  /** Shapes put on a sheet, as a drawing tool does. */
  async put(entities: readonly Entity[], sheet = 0): Promise<void> {
    const owner = [...this.host.view.sheetOwners][sheet];
    const space = this.document.blockRecords.entries().find(({ handle }) => hexOf(handle) === owner)!;
    const [like] = [...(await sheetItems(this.host, owner)).values()];
    const command = addEntitiesCommand('Draw', entities, space, like.entity.layer, this.host.view.seed);
    this.host.placeNew(owner, this.document, entities, command.operations);
    await this.run(owner, command);
  }

  /** What stands on the sheets and is meant by `test`, changed; what `change` answers false for is erased. */
  async onSheets(test: (entity: Entity) => boolean, change: (entity: Entity) => boolean | void): Promise<void> {
    for (const owner of this.host.view.sheetOwners) {
      const found = [...(await sheetItems(this.host, owner))].filter(([, { entity }]) => test(entity));
      if (found.length === 0) continue;
      const copies = await copiesOf(this.host, found.map(([handle, { cell }]) => ({ handle, cell })));
      const kept = copies.filter(({ entity }) => change(entity) !== false);
      const gone = copies.filter((copy) => !kept.includes(copy));
      if (kept.length > 0) await this.run(owner, replaceCommand('Change', kept));
      if (gone.length > 0) await this.run(owner, eraseCommand('Erase', gone.map(({ records }) => records)));
    }
  }

  private async changeLabels(name: string, change: (label: PcbLabel) => void): Promise<void> {
    for (const owner of this.host.view.sheetOwners) {
      const found = [...(await sheetItems(this.host, owner))].filter(([, { entity }]) => entity instanceof PcbLabel && entity.name === name);
      if (found.length === 0) continue;
      const copies = await copiesOf(this.host, found.map(([handle, { cell }]) => ({ handle, cell })));
      for (const { entity } of copies) change(entity as PcbLabel);
      await this.run(owner, replaceCommand('Rename', copies));
    }
  }

  /** All that stands on a board moved, its edge too, as MOVE does with everything selected. */
  async moveBoard(name: string, dx: number, dy: number): Promise<void> {
    const owner = hexOf(boardSpace(this.document, this.board(name))!.handle);
    const all = [...(await ownerEntities(this.host, owner))].filter(([, { entity }]) => !(entity instanceof Viewport));
    const copies = await copiesOf(this.host, all.map(([handle, { cell }]) => ({ handle, cell })));
    for (const { entity } of copies) transformEntity(entity, translation(dx, dy));
    await this.run(owner, replaceCommand('Move', copies));
  }

  /** A command on the shapes of a sheet or a board, with what follows from it in the same step. */
  private async run(owner: string, command: Command): Promise<void> {
    const recorded = this.host.recorded(await this.host.associated(owner, command));
    await this.host.applyEdit(recorded.operations, [owner], 0);
  }

  async undo(): Promise<void> {
    const step = historyStep(this.host.view, 'undo');
    if (step === null) throw new Error('There is nothing to undo.');
    await this.host.applyEdit(step.operations, [], 0);
  }

  async redo(): Promise<void> {
    const step = historyStep(this.host.view, 'redo');
    if (step === null) throw new Error('There is nothing to redo.');
    await this.host.applyEdit(step.operations, [], 0);
  }

  layout(to: string | PcbBoard, from: string | PcbBoard | null) {
    const asked = typeof from === 'string' ? this.board(from).id : (from?.id ?? null);
    return layoutFacts(this.host, this.document, this.design, typeof to === 'string' ? this.board(to) : to, asked);
  }

  /** The drawing as a plan gets it: the head with the session's edits, and the cells of these layouts and of these shapes. */
  private async fresh(owners: readonly string[], handles: readonly string[]): Promise<CadDocument> {
    const { view } = this.host;
    const { head, blocks } = view.builder.currentRecords();
    const spaces = new Set(owners);
    // The block an entity stands in. What travels with it (an insert's attributes) names the entity as its owner, and stands there too.
    const ownerOf = (record: RecordObject): string | undefined => {
      const owner = referenceKey(record['owner']);
      if (typeof record['$k'] === 'number') return owner;
      const entity = owner === undefined ? undefined : head.records.get(owner);
      return typeof entity?.['$k'] === 'number' ? ownerOf(entity) : undefined;
    };
    const inLayout = (record: RecordObject): boolean => view.layoutOwners.includes(ownerOf(record) ?? '');
    for (const handle of handles) {
      const cell = view.saves.cellOf(handle);
      if (typeof cell === 'string') spaces.add(cell.split(':')[0]);
    }
    const partial = PartialDocument.open({ ...head, records: new Map([...head.records].filter(([, record]) => !inLayout(record))) });
    partial.load(blocks);
    for (const { name, owner } of view.cells) {
      if (spaces.has(owner)) partial.load((await this.host.cellRecords(name)).filter(([handle]) => !view.builder.isEdited(handle)));
    }
    const unsaved = [...head.records].filter(([, record]) => inLayout(record) && spaces.has(ownerOf(record)!));
    if (unsaved.length > 0) partial.load(unsaved);
    return partial.document;
  }
}
