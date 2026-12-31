import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AttributeDefinition,
  AttributeEntity,
  BlockRecord,
  Insert,
  PcbDesign,
  PcbFootprintChoice,
  PcbGate,
  PcbParameter,
  PcbShape,
  readDxf,
  TextEntity,
  XYZ,
  type CadDocument,
  type Draft,
} from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { isRefusal } from './document-edit';
import { INSTRUMENT_TOOLS } from './pcb-instrument-commands';
import { annotate, isAnnotated, type PlacedGate } from './pcb-annotate';
import {
  addComponentCopy,
  attributeToPlaceholder,
  componentOf,
  componentValue,
  designatorText,
  newPart,
  nextDesignator,
  PCB_PLACE_DIALOG,
  PCB_TRAY_DIALOG,
  PCB_WAITING_DIALOG,
  placeholdersToAttributes,
  placement,
  refreshComponent,
  type ComponentSource,
  type PartGates,
  type PcbChange,
  type PcbOp,
  type PcbPlaceOp,
  type PlaceChoice,
} from './pcb-place';
import type { CommandIo } from './command-session';
import { onSheet, PCB_DESIGN_COMMANDS, PCB_DESIGN_TOOLS, wireSegments } from './pcb-schematic-commands';
import { isPartText, PCB_PART_ROWS } from './properties-pcb';
import { firstSchematicSheet, isPcbDesign, newSchematicSheetPlan, schematicSetup } from './schematic-sheets';
import { sheetsOf } from './sheet-plans';

const gate = (part: number, sheet: number, x: number, y: number, designator = 'R?', prefix = 'R'): PlacedGate => ({ part, sheet, x, y, prefix, designator });

describe('ANNOTATE (§5.5 C6)', () => {
  it('knows a numbered designator', () => {
    expect(isAnnotated('R12', 'R')).toBe(true);
    expect(isAnnotated('R?', 'R')).toBe(false);
    expect(isAnnotated('C1', 'R')).toBe(false);
    expect(isAnnotated('R1A', 'R')).toBe(false);
  });

  it('numbers per prefix by sheet, then top first, then left to right', () => {
    const changed = annotate(
      [
        gate(1, 2, 0, 0),
        gate(2, 1, 5, 0),
        gate(3, 1, 0, 10),
        gate(4, 1, 0, 0),
        gate(5, 1, 0, 0, 'C?', 'C'),
      ],
      false,
    );
    expect(changed.get(3)).toBe('R1');
    expect(changed.get(4)).toBe('R2');
    expect(changed.get(2)).toBe('R3');
    expect(changed.get(1)).toBe('R4');
    expect(changed.get(5)).toBe('C1');
  });

  it('gives the gates of one part one number', () => {
    const changed = annotate([gate(7, 1, 0, 0, 'U?', 'U'), gate(7, 1, 0, -50, 'U?', 'U'), gate(8, 1, 20, 0, 'U?', 'U')], false);
    expect(changed.size).toBe(2);
    expect(changed.get(7)).toBe('U1');
    expect(changed.get(8)).toBe('U2');
  });

  it('numbers only the open ones, on the lowest unused numbers, and returns only what changes', () => {
    const gates = [gate(1, 1, 0, 100, 'R2'), gate(2, 1, 0, 50, 'R?'), gate(3, 1, 0, 0, 'R?')];
    const changed = annotate(gates, false);
    expect([...changed]).toEqual([[2, 'R1'], [3, 'R3']]);
  });

  it('numbers everything again from 1 with all, and returns only the parts whose number changes', () => {
    const gates = [gate(1, 1, 0, 100, 'R5'), gate(2, 1, 0, 50, 'R2'), gate(3, 1, 0, 0, 'R3')];
    const changed = annotate(gates, true);
    expect([...changed]).toEqual([[1, 'R1']]);
    expect(changed.has(2)).toBe(false);
  });
});

describe('WIRE routes', () => {
  it('goes across then up or down, or the other way, or straight', () => {
    expect(wireSegments([0, 0], [10, 5], 'horizontalFirst')).toEqual([[[0, 0], [10, 0]], [[10, 0], [10, 5]]]);
    expect(wireSegments([0, 0], [10, 5], 'verticalFirst')).toEqual([[[0, 0], [0, 5]], [[0, 5], [10, 5]]]);
    expect(wireSegments([0, 0], [10, 5], 'straight')).toEqual([[[0, 0], [10, 5]]]);
  });

  it('is one segment on an axis and none for the same point', () => {
    expect(wireSegments([0, 0], [10, 0], 'verticalFirst')).toEqual([[[0, 0], [10, 0]]]);
    expect(wireSegments([3, 0], [3, 8], 'horizontalFirst')).toEqual([[[3, 0], [3, 8]]]);
    expect(wireSegments([2, 2], [2, 2], 'horizontalFirst')).toEqual([]);
  });

  it('lists the design tools, ERC and the library commands included', () => {
    expect(PCB_DESIGN_TOOLS).toEqual([
      'pcbPlace',
      'pcbWire',
      'pcbLabel',
      'pcbGlobalLabel',
      'pcbHierLabel',
      'pcbSheetSymbol',
      'pcbBus',
      'pcbAddUnit',
      'pcbBoardSymbol',
      'pcbCompleteSymbol',
      'pcbPinSwap',
      'pcbGateSwap',
      'pcbPower',
      'pcbNoConnect',
      'pcbJunction',
      'pcbSupply',
      'pcbMultimeter',
      'pcbProbe',
      'pcbOscilloscope',
      'pcbGenerator',
      'pcbSource',
      'pcbBode',
      'pcbWattmeter',
      'pcbLogicAnalyser',
      'pcbClock',
      'pcbWordGenerator',
      'pcbAnnotate',
      'pcbBoardSetup',
      'pcbOutline',
      'pcbPlaceBoard',
      'pcbPlaceAll',
      'pcbMove',
      'pcbFlip',
      'pcbRoute',
      'pcbTrackSize',
      'pcbVia',
      'pcbViaSize',
      'pcbDrag',
      'pcbZone',
      'pcbRules',
      'pcbHole',
      'pcbAutoroute',
      'pcbRipup',
      'pcbKeepOut',
      'pcbTeardrops',
      'pcbDiffPair',
      'pcbLengthGroup',
      'pcbTune',
      'pcbLengths',
      'pcbStackup',
      'pcbSilkImage',
      'pcbVariants',
      'pcbNewBoard',
      'pcbSend',
      'pcbFootprint',
      'pcbSimulation',
      'pcbNewImplementation',
      'pcbSplit',
      'pcbPanel',
      'pcbTakeLayout',
      'pcbErc',
      'pcbDrc',
      'pcbUpdate',
      'pcbSaveLibrary',
      'pcbFreeze',
      'pcbFab',
      'pcbBom',
      'pcbBoardExport',
      'pcbBoard3d',
      'pcbBelow',
      'pcbKicadExport',
      'pcbConnections',
      'pcbSimulate',
      'pcbOpenInstrument',
    ]);
  });
});

const source = (over: Partial<ComponentSource> = {}): ComponentSource => ({
  libraryId: 'lib-1',
  modified: '2026-12-01T10:00:00Z',
  name: 'Dual op-amp',
  prefix: 'U',
  description: 'desc',
  datasheet: 'ds',
  source: 'src',
  licence: 'MIT',
  parameters: [{ name: 'Tolerance', value: '1%' }],
  gates: [{ name: 'A', block: 'sym-a' }, { name: 'B', block: 'sym-b' }],
  footprints: [{ block: 'fp-soic', pinPads: [{ gate: 'A', pin: '1', pads: ['1', '2'] }] }],
  blocks: [],
  ...over,
});

describe('the library and the design (§5.5 C9, D5)', () => {
  it('makes a copy the library’s version again: its data and blocks, its id kept, no longer changed locally', () => {
    const design = new PcbDesign();
    const copy = addComponentCopy(design, source());
    copy.changedLocally = true;
    const id = copy.id;
    refreshComponent(design, copy, source({ modified: '2026-12-09T08:00:00Z', name: 'Dual op-amp v2', gates: [{ name: 'A', block: 'sym-a (2)' }], footprints: [] }));
    expect([copy.id, copy.name, copy.libraryModified, copy.changedLocally]).toEqual([id, 'Dual op-amp v2', '2026-12-09T08:00:00Z', false]);
    expect(copy.gates.map((g) => g.symbolBlock)).toEqual(['sym-a (2)']);
    expect(copy.footprints).toEqual([]);
    expect(design.components).toEqual([copy]);
  });

  it('writes a block’s DESIGNATOR and VALUE definitions back as their placeholder texts, in the same place and size', () => {
    const block = new BlockRecord();
    block.name = 'sym';
    const designator = Object.assign(new TextEntity(), { value: '{Designator}', insertPoint: new XYZ(1, 2, 0), height: 1.27, rotation: 90 });
    const value = Object.assign(new TextEntity(), { value: '{Value}', insertPoint: new XYZ(1, -2, 0), height: 1 });
    const other = Object.assign(new TextEntity(), { value: 'VCC', insertPoint: new XYZ(0, 0, 0), height: 1 });
    block.entities.push(designator, value, other);
    expect(placeholdersToAttributes(block, () => null)).toBe(2);
    expect(block.entities[0]).toBeInstanceOf(AttributeDefinition);
    const back = block.entities.map((entity) => attributeToPlaceholder(entity));
    expect(back.map((text) => text?.value ?? null)).toEqual(['{Designator}', '{Value}', null]);
    expect([back[0]!.insertPoint.x, back[0]!.insertPoint.y, back[0]!.height, back[0]!.rotation]).toEqual([1, 2, 1.27, 90]);
    expect(attributeToPlaceholder(Object.assign(new AttributeDefinition(), { tagName: 'PARTNUMBER' }))).toBeNull();
  });
});

describe('placing parts (§5.5 C3, D5)', () => {
  it('copies a component into the design once, with a new id', () => {
    const design = new PcbDesign();
    design.nextId = 5;
    const copy = addComponentCopy(design, source());
    expect(copy.id).toBe(5);
    expect(design.nextId).toBe(6);
    expect(copy.libraryModified).toBe('2026-12-01T10:00:00Z');
    expect(copy.gates.map((g) => [g.name, g.symbolBlock])).toEqual([['A', 'sym-a'], ['B', 'sym-b']]);
    expect(copy.footprints[0].block).toBe('fp-soic');
    expect(copy.footprints[0].pinPads[0].pads).toEqual(['1', '2']);
    expect(componentOf(design, 'lib-1')).toBe(copy);
    expect(componentOf(design, 'other')).toBeUndefined();
  });

  it('values a component by its Value parameter, else its name', () => {
    const design = new PcbDesign();
    const copy = addComponentCopy(design, source());
    expect(componentValue(copy)).toBe('Dual op-amp');
    copy.parameters.push(Object.assign(new PcbParameter(), { name: 'Value', value: '10k' }));
    expect(componentValue(copy)).toBe('10k');
  });

  it('shows the gate letter in a designator only for a component of several gates', () => {
    const design = new PcbDesign();
    const multi = addComponentCopy(design, source());
    const single = addComponentCopy(design, source({ libraryId: 'lib-2', gates: [{ name: 'A', block: 'sym' }] }));
    expect(designatorText('U1', 'B', multi)).toBe('U1B');
    expect(designatorText('R1', 'A', single)).toBe('R1');
  });

  it('makes a part with its prefix and ? and the first footprint; the gates of one part share its id', () => {
    const design = new PcbDesign();
    design.nextId = 10;
    const component = addComponentCopy(design, source());
    expect(nextDesignator('R', new Set(['R1', 'R3', 'C2', undefined]))).toBe('R2');
    const first = newPart(design, component, 'A');
    expect(first.part?.designator).toBe('U?');
    expect(first.part?.footprint).toBe('fp-soic');
    expect(first.part?.component).toBe(component.id);
    expect(first.part?.gate).toBe('A');
    const second = newPart(design, component, 'B', first.part!.id);
    expect(second.part?.id).toBe(first.part!.id);
    expect(design.nextId).toBe(first.part!.id + 1);
    const bare = new PcbDesign();
    const none = addComponentCopy(bare, source({ footprints: [] }));
    expect(newPart(bare, none, 'A').part?.footprint).toBe('');
  });

  it('places a symbol: mirrored first, then turned, then moved', () => {
    const [a, b, c, d, e, f] = placement([10, 20], 0, true);
    expect([a, b, c, d, e, f].map((v) => Math.round(v * 1e9) / 1e9 + 0)).toEqual([-1, 0, 0, 1, 10, 20]);
    const turned = placement([0, 0], Math.PI / 2, false);
    // The point (1, 0) goes to (0, 1).
    expect(turned[0] * 1 + turned[2] * 0 + turned[4]).toBeCloseTo(0, 9);
    expect(turned[1] * 1 + turned[3] * 0 + turned[5]).toBeCloseTo(1, 9);
  });
});

describe('the rows of a placed gate (§5.5 C6, D19)', () => {
  const row = (key: string) => PCB_PART_ROWS.find((r) => r.key === key)!;
  const tables = { layer: () => null, lineType: () => null };

  function placed(gateName = 'A'): Insert {
    const design = new PcbDesign();
    const component = addComponentCopy(design, source());
    const insert = new Insert();
    insert.pcb = newPart(design, component, gateName);
    const designator = new AttributeEntity();
    designator.tagName = 'DESIGNATOR';
    designator.value = `U?${gateName}`;
    const value = new AttributeEntity();
    value.tagName = 'VALUE';
    value.value = 'x';
    insert.attributes.push(designator, value);
    return insert;
  }

  it('apply to a placed gate only', () => {
    expect(row('partDesignator').applies?.(placed())).toBe(true);
    const plain = new Insert();
    plain.pcb = new PcbShape();
    expect(row('partDesignator').applies?.(plain)).toBe(false);
  });

  it('sets the designator and the DESIGNATOR attribute with the gate letter, leaving the VALUE attribute', () => {
    const insert = placed('B');
    expect(row('partDesignator').set?.(insert, ' U3 ', tables as never)).toBe(true);
    expect(insert.pcb?.part?.designator).toBe('U3');
    expect(insert.attributes[0].value).toBe('U3B');
    expect(insert.attributes[1].value).toBe('x');
    expect(row('partDesignator').get(insert)).toBe('U3');
  });

  it('refuses an empty designator and footprint', () => {
    const insert = placed();
    expect(row('partDesignator').set?.(insert, '  ', tables as never)).toBe(false);
    expect(insert.pcb?.part?.designator).toBe('U?');
    expect(row('partFootprint').set?.(insert, '', tables as never)).toBe(false);
    expect(insert.pcb?.part?.footprint).toBe('fp-soic');
  });

  it('sets the footprint', () => {
    const insert = placed();
    expect(row('partFootprint').set?.(insert, 'fp-dip', tables as never)).toBe(true);
    expect(insert.pcb?.part?.footprint).toBe('fp-dip');
  });

  it('shows and sets the value, the VALUE attribute\'s text, leaving the designator (#942)', () => {
    const insert = placed();
    expect(row('partValue').applies?.(insert)).toBe(true);
    expect(row('partValue').get(insert)).toBe('x');
    expect(row('partValue').set?.(insert, '5k1', tables as never)).toBe(true);
    expect(insert.attributes.map((attribute) => attribute.value)).toEqual(['U?A', '5k1']);
    // The part keeps it, once: the parts list and the fab files read the part and not the text (#944).
    expect(row('partValue').set?.(insert, ' 10k ', tables as never)).toBe(true);
    expect(insert.pcb!.part!.parameters.map(({ name, value }) => [name, value])).toEqual([['Value', '10k']]);
    expect(row('partValue').set?.(insert, '', tables as never)).toBe(true);
    expect(insert.pcb!.part!.parameters).toEqual([]);
    insert.attributes.pop();
    expect(row('partValue').applies?.(insert)).toBe(false);
    expect(row('partValue').applies?.(new Insert())).toBe(false);
  });

  it('keeps the designator and the value out of the attribute rows', () => {
    const insert = placed();
    expect(isPartText(insert, 'designator')).toBe(true);
    expect(isPartText(insert, 'VALUE')).toBe(true);
    expect(isPartText(insert, 'TOLERANCE')).toBe(false);
    expect(isPartText(new Insert(), 'DESIGNATOR')).toBe(false);
  });
});

describe('schematic sheets (§5.5 C2)', () => {
  const fresh = (): CadDocument => readDxf(new Uint8Array(readFileSync(join(__dirname, '..', '..', 'cad', 'templates', 'new-drawing.dxf')))).document;

  it('knows a design by its header', () => {
    const document = fresh();
    expect(isPcbDesign(document)).toBe(false);
    document.header.pcb = Object.assign(new PcbDesign(), { kind: 'Design' });
    expect(isPcbDesign(document)).toBe(true);
  });

  it('makes the first sheet of a design with a frame and the title block', () => {
    const document = fresh();
    const layout = firstSchematicSheet(document, 'Main', schematicSetup('A3'));
    expect(layout?.name).toBe('Main');
    expect(sheetsOf(document).map((l) => l.name)).toEqual(['Main']);
    expect(document.blockRecords.get('PCB title block')).not.toBeNull();
    expect(layout?.associatedBlock?.entities.some((e) => e instanceof Insert)).toBe(true);
  });

  it('plans a second sheet as a command, and refuses a name that is taken', () => {
    const document = fresh();
    firstSchematicSheet(document, 'Main');
    const plan = newSchematicSheetPlan(document, 'Second', schematicSetup());
    expect(isRefusal(plan)).toBe(false);
    expect(sheetsOf(document).map((l) => l.name)).toContain('Second');
    expect(isRefusal(newSchematicSheetPlan(document, 'Main', schematicSetup()))).toBe(true);
  });
});

// The owner's report (2026-12-17): two opamps PLACEd on the Model tab, and the first vanished as the second came. Model space is the
// board, whose sync takes a placed part for a footprint and removes one whose part is on no sheet. The sheet's tools now refuse it.
describe('the sheet tools on the board', () => {
  /** An io on the given space that fails on anything but asking where it is and saying so. */
  const ioOn = (model: boolean | undefined, said: string[]): CommandIo =>
    new Proxy({} as CommandIo, {
      get: (_target, key) => {
        if (key === 'inModel') return model === undefined ? undefined : () => model;
        if (key === 'say') return (message: string) => said.push(message);
        if (key === 'then') return undefined;
        return () => {
          throw new Error(`asked ${String(key)}`);
        };
      },
    });

  // PLACE is not one: on the board it places the component's footprint (D26, below). Nor is PINSWAP, which takes either copy of a part.
  const SHEET_TOOLS = ['pcbWire', 'pcbLabel', 'pcbGlobalLabel', 'pcbHierLabel', 'pcbSheetSymbol', 'pcbBus', 'pcbAddUnit', 'pcbBoardSymbol', 'pcbCompleteSymbol', 'pcbGateSwap', 'pcbPower', 'pcbNoConnect', 'pcbJunction', ...INSTRUMENT_TOOLS.map(([id]) => id)];
  const BOARD_TOOLS = ['pcbOutline', 'pcbPlaceAll', 'pcbMove', 'pcbFlip', 'pcbRoute', 'pcbTrackSize', 'pcbVia', 'pcbViaSize', 'pcbDrag', 'pcbZone', 'pcbHole', 'pcbAutoroute', 'pcbRipup', 'pcbKeepOut', 'pcbTune', 'pcbSilkImage', 'pcbTakeLayout'];

  it('name the space the page opens for them, and the rest name none (command UI PRD D6)', () => {
    const of = (space: string | undefined): string[] => PCB_DESIGN_COMMANDS.filter((command) => command.pcbSpace === space).map(({ id }) => id);
    expect(of('sheet')).toEqual(SHEET_TOOLS);
    expect(of('board')).toEqual(BOARD_TOOLS);
    expect(of(undefined)).toEqual(expect.arrayContaining(['pcbPlace', 'pcbPlaceBoard', 'pcbPinSwap', 'pcbAnnotate', 'pcbRules']));
  });

  it('refuse to start in model space, each saying where parts go, and ask nothing', async () => {
    for (const id of SHEET_TOOLS) {
      const command = PCB_DESIGN_COMMANDS.find((candidate) => candidate.id === id);
      expect(command, id).toBeDefined();
      const said: string[] = [];
      await command!.run(ioOn(true, said));
      expect(said, id).toEqual(['pcbSheetOnly']);
    }
  });

  it('run on a sheet, and where the page does not say', async () => {
    let runs = 0;
    const counted = onSheet(async () => {
      runs++;
    });
    const said: string[] = [];
    await counted(ioOn(false, said));
    await counted(ioOn(undefined, said));
    expect(runs).toBe(2);
    expect(said).toEqual([]);
  });
});

describe('PLACE on the board and on a sheet (D26)', () => {
  /** What a scripted PLACE asked for and did. */
  interface Ran {
    readonly dialogs: { dialog: string; data: unknown }[];
    readonly modified: { name: string; op: PcbOp }[];
    readonly said: string[];
    readonly prompts: { prompt: string; fills?: readonly string[] }[];
  }

  /** PLACE on the given space, the dialogs answered in order, the clicks given in order and then Enter. */
  async function place(model: boolean, dialogs: unknown[], clicks: unknown[]): Promise<Ran> {
    const ran: Ran = { dialogs: [], modified: [], said: [], prompts: [] };
    const io = new Proxy({} as CommandIo, {
      get: (_target, key) => {
        if (key === 'then') return undefined;
        if (key === 'inModel') return () => model;
        if (key === 'say') return (message: string) => ran.said.push(message);
        if (key === 'dialog')
          return async (request: { dialog: string; data?: unknown }) => {
            ran.dialogs.push({ dialog: request.dialog, data: request.data });
            return dialogs.shift() ?? null;
          };
        if (key === 'point')
          return async ({ prompt, fills }: { prompt: string; fills?: readonly string[] }) => {
            ran.prompts.push({ prompt, fills });
            return clicks.shift() ?? null;
          };
        if (key === 'modify') return (name: string, _entities: unknown, change: PcbChange) => ran.modified.push({ name, op: change.op });
        return () => {
          throw new Error(`asked ${String(key)}`);
        };
      },
    });
    await PCB_DESIGN_COMMANDS.find((command) => command.id === 'pcbPlace')!.run(io);
    return ran;
  }

  const square: Draft = { kind: 'polyline', vertices: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], closed: true };
  const opamp: PlaceChoice = { libraryId: 'pcbcomponents/opamp', source: source({ libraryId: 'pcbcomponents/opamp' }), gates: [{ name: 'a', outline: [square] }, { name: 'b', outline: [square] }], footprintOutline: [square] };

  it('places the footprint on the board, a new part each click, R turning it and F sending it to the bottom', async () => {
    // The owner's report (2026-12-17): two opamps on the Model tab; each click is its own part, so neither takes the other away.
    const ran = await place(true, [opamp], [[1.3, 2.6], { option: 'rotate' }, { option: 'flip' }, [5.08, 0]]);
    expect(ran.dialogs.map((d) => d.dialog)).toEqual([PCB_PLACE_DIALOG]);
    expect(ran.modified.map((m) => m.op.op)).toEqual(['component', 'placeFirst', 'placeFirst']);
    const [first, second] = ran.modified.slice(1).map((m) => m.op as Extract<PcbOp, { op: 'placeFirst' }>);
    expect([first.at, first.rotation, first.bottom]).toEqual([[1.27, 2.54], 0, false]);
    expect([second.at, second.rotation, second.bottom]).toEqual([[5.08, 0], Math.PI / 2, true]);
    expect(ran.said).toEqual([]);
    // Its own words: the tray's name a part and how many wait, and stood here with nothing filled in.
    expect(new Set(ran.prompts.map(({ prompt }) => prompt))).toEqual(new Set(['pcbPlaceFootprintAt']));
  });

  it('says so for a component without a footprint, and copies nothing', async () => {
    const ran = await place(true, [{ ...opamp, footprintOutline: undefined }], [[0, 0]]);
    expect(ran.modified).toEqual([]);
    expect(ran.said).toEqual(['pcbPlaceNoFootprint']);
  });

  it('places the gates of a part waiting on the board, one click each, as that part', async () => {
    const gates: PartGates = { libraryId: 'pcbcomponents/opamp', part: 6, gates: [{ name: 'a', outline: [square] }, { name: 'b', outline: [square] }] };
    const ran = await place(false, [{ waiting: 6 }, gates], [[0, 0], [10.16, 0], [20.32, 0]]);
    expect(ran.dialogs).toEqual([
      { dialog: PCB_PLACE_DIALOG, data: undefined },
      { dialog: PCB_WAITING_DIALOG, data: { part: 6 } },
    ]);
    const ops = ran.modified.map((m) => m.op as PcbPlaceOp);
    expect(ops.map((op) => [op.op, op.gate, op.part, op.first])).toEqual([
      ['place', 'a', 6, false],
      ['place', 'b', 6, false],
    ]);
  });

  it('says so when the waiting part is gone', async () => {
    const ran = await place(false, [{ waiting: 6 }, null], []);
    expect(ran.modified).toEqual([]);
    expect(ran.said).toEqual(['pcbPlaceWaitingGone']);
  });

  it('still places a component\'s gates on a sheet, the first of each part a new part', async () => {
    const ran = await place(false, [opamp], [[0, 0], [10.16, 0], [20.32, 0]]);
    const ops = ran.modified.map((m) => m.op);
    expect(ops.map((op) => op.op)).toEqual(['component', 'place', 'place', 'place']);
    expect(ops.slice(1).map((op) => [(op as PcbPlaceOp).gate, (op as PcbPlaceOp).first])).toEqual([
      ['a', true],
      ['b', false],
      ['a', true],
    ]);
  });
});

describe('PLACE of a part the design has, and of one that is dragged (command UI PRD D44)', () => {
  const square: Draft = { kind: 'polyline', vertices: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], closed: true };
  const own: PlaceChoice = { libraryId: '', component: 7, gates: [{ name: 'a', outline: [square] }, { name: 'b', outline: [square] }], footprintOutline: [square] };

  /** What a command did to the drawing and which dialogs it asked; each runs out of answers into the user's Enter. */
  async function run(id: string, model: boolean, dialogs: unknown[], clicks: unknown[]) {
    const asked: { dialog: string; data: unknown }[] = [];
    const ops: PcbOp[] = [];
    const io = new Proxy({} as CommandIo, {
      get: (_target, key) => {
        if (key === 'then') return undefined;
        if (key === 'inModel') return () => model;
        if (key === 'dialog')
          return async ({ dialog, data }: { dialog: string; data?: unknown }) => {
            asked.push({ dialog, data });
            return dialogs.shift() ?? null;
          };
        if (key === 'point') return async () => clicks.shift() ?? null;
        if (key === 'modify') return (_name: string, _entities: unknown, change: PcbChange) => ops.push(change.op);
        return () => {
          throw new Error(`asked ${String(key)}`);
        };
      },
    });
    await PCB_DESIGN_COMMANDS.find((command) => command.id === id)!.run(io);
    return { asked, ops, left: clicks.length };
  }

  it('names the design\'s own component, which an import gave no library id, and copies nothing', async () => {
    const { ops } = await run('pcbPlace', false, [own], [[0, 0], [10.16, 0]]);
    expect(ops.map((op) => [op.op, (op as PcbPlaceOp).component, (op as PcbPlaceOp).gate])).toEqual([
      ['place', 7, 'a'],
      ['place', 7, 'b'],
    ]);
  });

  it('names it on the board too', async () => {
    const { ops } = await run('pcbPlace', true, [own], [[0, 0]]);
    expect(ops).toEqual([expect.objectContaining({ op: 'placeFirst', component: 7 })]);
  });

  it('is done after one part when it was dragged, with every gate of it', async () => {
    expect(await run('pcbPlace', false, [{ ...own, once: true }], [[0, 0], [10.16, 0], [20.32, 0]])).toMatchObject({ ops: [{ gate: 'a' }, { gate: 'b' }], left: 1 });
    expect(await run('pcbPlace', true, [{ ...own, once: true }], [[0, 0], [10.16, 0]])).toMatchObject({ ops: [{ op: 'placeFirst' }], left: 1 });
  });

  const tray = (part: number) => ({ part, designator: `R${part}`, outline: [], component: 'R', waiting: 1, grid: 1 });

  it('goes on with the next part that waits on the board, saying which it placed, until Enter', async () => {
    const { asked, ops } = await run('pcbPlaceBoard', true, [tray(3), tray(5), tray(6)], [[0, 0], [10, 0]]);
    expect(asked).toEqual([
      { dialog: PCB_TRAY_DIALOG, data: { placed: [] } },
      { dialog: PCB_TRAY_DIALOG, data: { placed: [3] } },
      { dialog: PCB_TRAY_DIALOG, data: { placed: [3, 5] } },
    ]);
    expect(ops.map((op) => (op as Extract<PcbOp, { op: 'placeBoard' }>).part)).toEqual([3, 5]);
  });

  it('takes the one part that was dragged from the tray', async () => {
    const { asked, ops } = await run('pcbPlaceBoard', true, [{ ...tray(5), once: true }, tray(3)], [[0, 0], [10, 0]]);
    expect(asked).toHaveLength(1);
    expect(ops).toHaveLength(1);
  });
});

describe('PLACEBOARD names its part (followups PRD D21, #892)', () => {
  /** The point prompts a PLACEBOARD asked, the tray answering `choice`, and Enter at the first point. */
  async function prompts(choice: unknown): Promise<{ prompt: string; fills?: readonly string[] }[]> {
    const asked: { prompt: string; fills?: readonly string[] }[] = [];
    const io = new Proxy({} as CommandIo, {
      get: (_target, key) => {
        if (key === 'then') return undefined;
        if (key === 'dialog') return async () => choice;
        if (key === 'point')
          return async (request: { prompt: string; fills?: readonly string[] }) => {
            asked.push({ prompt: request.prompt, fills: request.fills });
            return null;
          };
        return () => {
          throw new Error(`asked ${String(key)}`);
        };
      },
    });
    await PCB_DESIGN_COMMANDS.find((command) => command.id === 'pcbPlaceBoard')!.run(io);
    return asked;
  }

  it('says which part, of which component, and how many more wait', async () => {
    const tray = { part: 3, designator: 'C1', outline: [], component: 'Demo capacitor 0805' };
    expect(await prompts({ ...tray, waiting: 3 })).toEqual([{ prompt: 'pcbPlaceBoardAt', fills: ['C1', 'Demo capacitor 0805', '3'] }]);
    expect((await prompts({ ...tray, waiting: 1 }))[0].prompt).toBe('pcbPlaceBoardAtOne');
    expect((await prompts({ ...tray, waiting: 0 }))[0].prompt).toBe('pcbPlaceBoardAtLast');
  });
});
