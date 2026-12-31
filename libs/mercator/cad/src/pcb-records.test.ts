import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  Layer,
  PartialDocument,
  PcbBoard,
  PcbComponent,
  PcbDesign,
  PcbImplementation,
  PcbLayer,
  PcbLayerRole,
  PcbModelKind,
  PcbModelPin,
  PcbModelText,
  PcbNet,
  PcbSimulation,
  addFirstBoard,
  applyOperations,
  designCommandAsRecords,
  designPieceMember,
  fromRecords,
  isDesignPiece,
  readDxf,
  recordSchema,
  recordValueOf,
  toRecords,
  type CadDocument,
  type CadRecords,
  type Command,
  type DesignRecords,
  type RecordObject,
} from './index';

// A design's nets, components, implementations, boards and model texts as records of their own (docs/mercator_multi_board_PRD.md D40, S11), and a
// design of before it had boards (D2).

const template = (): CadDocument => readDxf(new Uint8Array(readFileSync(join(__dirname, '..', 'templates', 'new-drawing.dxf')))).document;
const clone = <T>(value: T): T => structuredClone(value);

function designDocument(): CadDocument {
  const document = template();
  ['F.Cu', 'In1.Cu', 'B.Cu'].forEach((name, copper) => {
    const layer = new Layer(name);
    layer.handle = document.header.handleSeed++;
    layer.pcb = Object.assign(new PcbLayer(), { role: PcbLayerRole.Copper, copper });
    document.layers.add(layer);
  });
  const pcb = Object.assign(new PcbDesign(), { kind: 'Design', nextId: 20, grid: 0.5 });
  pcb.nets = [Object.assign(new PcbNet(), { id: 1, name: 'GND' }), Object.assign(new PcbNet(), { id: 12, name: 'VCC' })];
  const simulation = Object.assign(new PcbSimulation(), { kind: PcbModelKind.Text, model: 5, pins: [Object.assign(new PcbModelPin(), { node: 'p', gate: 'A', pin: '1' })] });
  pcb.components = [Object.assign(new PcbComponent(), { id: 3, name: 'Resistor', simulation })];
  pcb.models = [Object.assign(new PcbModelText(), { id: 5, name: 'Mine', entry: 'mine', text: '.subckt mine p n\nr1 p n 1k\n.ends' })];
  addFirstBoard(pcb, 3);
  document.header.pcb = pcb;
  return document;
}

const pcbOf = (records: CadRecords): RecordObject => (records.document['header'] as RecordObject)['pcb'] as RecordObject;

/** The design as a head's records stand. */
const stored = (records: CadRecords): DesignRecords => ({
  base: pcbOf(records),
  pieces: new Map([...records.records].filter(([handle]) => isDesignPiece(handle))),
});

/** A command that states the design whole, as whoever changes it builds one. */
const stating = (document: CadDocument, change: (design: PcbDesign) => void): Command => {
  const before = recordValueOf(document.header.pcb);
  change(document.header.pcb!);
  const after = recordValueOf(document.header.pcb);
  return { name: 'test', operations: [{ op: 'header', set: { pcb: after }, unset: [] }], inverses: [{ op: 'header', set: { pcb: before }, unset: [] }] };
};

describe('the records of a design', () => {
  it('are one for each net, component, implementation, board and model text, under a key of their own', () => {
    const records = toRecords(designDocument());
    const pieces = [...records.records].filter(([handle]) => isDesignPiece(handle));
    expect(pieces.map(([handle, record]) => [handle, record.$t])).toEqual([
      ['1F100000000001', 'PcbNet'],
      ['1F10000000000C', 'PcbNet'],
      ['1F200000000003', 'PcbComponent'],
      ['1F300000000015', 'PcbImplementation'],
      ['1F400000000014', 'PcbBoard'],
      ['1F500000000005', 'PcbModelText'],
    ]);
    // The handle form the server takes (`GeometryRecordStore`).
    for (const [handle] of pieces) expect(handle).toMatch(/^[1-9A-F][0-9A-F]{0,15}$/);
    expect(pieces.map(([handle]) => designPieceMember(handle))).toEqual(['nets', 'nets', 'components', 'implementations', 'boards', 'models']);
    const base = pcbOf(records);
    expect([base['grid'], 'nets' in base, 'boards' in base]).toEqual([0.5, false, false]);
  });

  it('come back as the same design, its lists in the order of their ids', () => {
    const document = designDocument();
    const read = fromRecords(clone(toRecords(document)));
    expect(read.header.pcb).toEqual(document.header.pcb);
    expect(read.header.pcb!.boards[0]).toBeInstanceOf(PcbBoard);
    expect(read.header.pcb!.implementations[0]).toBeInstanceOf(PcbImplementation);
    expect(read.header.pcb!.components[0].simulation!.pins[0]).toBeInstanceOf(PcbModelPin);
  });

  it('leave no handle behind that a new shape could take', () => {
    expect(isDesignPiece('1F100000000001')).toBe(true);
    for (const handle of ['1F1', '1F600000000001', '2F100000000001', '1F1000000000012']) expect(isDesignPiece(handle)).toBe(false);
  });

  it('cannot be two with one id', () => {
    const document = designDocument();
    document.header.pcb!.nets[1].id = 1;
    expect(() => toRecords(document)).toThrow('two nets with the id 1');
  });
});

describe('a command that states the design', () => {
  it('becomes the records it changes, and undoes to what there was', () => {
    const document = designDocument();
    const before = clone(toRecords(document));
    const partial = PartialDocument.open(clone(before));
    const command = designCommandAsRecords(
      stating(partial.document, (design) => {
        design.nets[0].name = 'GND2';
        design.nets = design.nets.filter(({ id }) => id !== 12);
        design.nets.push(Object.assign(new PcbNet(), { id: 25, name: 'SDA' }));
        design.boards[0].frozen = true;
      }),
      stored(before),
    );
    expect(command.operations.map((operation) => [operation.op, operation.op === 'header' ? null : operation.handle])).toEqual([
      ['put', '1F100000000001'],
      ['put', '1F100000000019'],
      ['put', '1F400000000014'],
      ['remove', '1F10000000000C'],
    ]);
    const other = PartialDocument.open(clone(before));
    applyOperations(other, command.operations);
    expect(other.document.header.pcb!.nets.map(({ id, name }) => [id, name])).toEqual([[1, 'GND2'], [25, 'SDA']]);
    expect(other.document.header.pcb!.boards[0].frozen).toBe(true);
    applyOperations(other, command.inverses);
    expect(recordValueOf(other.document.header.pcb)).toEqual(recordValueOf(document.header.pcb));
  });

  it('states the rest of the design in the header, when that changed', () => {
    const document = designDocument();
    const before = clone(toRecords(document));
    const command = designCommandAsRecords(stating(document, (design) => (design.grid = 1)), stored(before));
    expect(command.operations).toHaveLength(1);
    const [operation] = command.operations;
    expect(operation.op === 'header' && (operation.set['pcb'] as RecordObject)['grid']).toBe(1);
    expect(operation.op === 'header' && 'nets' in (operation.set['pcb'] as RecordObject)).toBe(false);
    const other = PartialDocument.open(clone(before));
    applyOperations(other, command.operations);
    expect([other.document.header.pcb!.grid, other.document.header.pcb!.nets.length]).toEqual([1, 2]);
  });

  it('takes the last of several, and keeps what else the command does', () => {
    const document = designDocument();
    const before = clone(toRecords(document));
    const first = stating(document, (design) => (design.nets[0].name = 'A'));
    const second = stating(document, (design) => (design.nets[0].name = 'B'));
    const joined: Command = {
      name: 'test',
      operations: [...first.operations, { op: 'header', set: { currentLayerName: 'F.Cu' }, unset: [] }, { op: 'remove', handle: 'AB' }, ...second.operations],
      inverses: [],
    };
    const command = designCommandAsRecords(joined, stored(before));
    expect(command.operations).toEqual([
      { op: 'header', set: { currentLayerName: 'F.Cu' }, unset: [] },
      { op: 'remove', handle: 'AB' },
      { op: 'put', handle: '1F100000000001', record: { $t: 'PcbNet', id: 1, name: 'B' } },
    ]);
  });

  it('comes back as it is when it states none, or only what the header keeps', () => {
    const document = designDocument();
    const before = clone(toRecords(document));
    const plain: Command = { name: 'test', operations: [{ op: 'remove', handle: 'AB' }], inverses: [] };
    expect(designCommandAsRecords(plain, stored(before))).toBe(plain);
    // A command that went through here once, applied again (a redo, another tab's change): the items it doesn't name stay.
    const once = designCommandAsRecords(stating(document, (design) => (design.grid = 1)), stored(before));
    expect(designCommandAsRecords(once, stored(before))).toBe(once);
  });
});

describe('a design of before it had boards', () => {
  /** The records a design was saved as then: everything in the header, the board's settings on the design itself. */
  function earlier(): CadRecords {
    const records = clone(toRecords(designDocument()));
    const design = pcbOf(records) as { [member: string]: unknown };
    for (const [handle, record] of [...records.records]) {
      if (!isDesignPiece(handle)) continue;
      records.records.delete(handle);
      const member = designPieceMember(handle);
      if (member === 'nets' || member === 'components') design[member] = [...((design[member] as RecordObject[] | undefined) ?? []), record];
    }
    design['nextId'] = 20;
    design['rules'] = { $t: 'PcbRules', makerName: 'JLCPCB, 4 layers', minClearance: 0.2 };
    design['frozen'] = true;
    design['fab'] = 'pcbway';
    design['links'] = [{ $t: 'PcbOutlineLink', sourceId: 'drawings/1' }];
    design['exclusions'] = [{ $t: 'PcbExclusion', key: 'clearance|1|2', reason: 'Fine' }];
    return { ...records, schema: 4 };
  }

  it('opens as one implementation with one board, in model space, that has what the design held of it', () => {
    const records = earlier();
    const { document } = PartialDocument.open(records);
    const pcb = document.header.pcb!;
    expect(records.schema).toBe(recordSchema);
    expect(pcb.boards).toHaveLength(1);
    const [board] = pcb.boards;
    expect(board).toMatchObject({ id: 20, layout: '', copperLayers: 3, frozen: true, fab: 'pcbway' });
    expect([board.rules.makerName, board.rules.minClearance, board.links[0].sourceId, board.exclusions[0].reason]).toEqual(['JLCPCB, 4 layers', 0.2, 'drawings/1', 'Fine']);
    expect(pcb.implementations.map(({ id, boards }) => ({ id, boards }))).toEqual([{ id: 21, boards: [20] }]);
    expect([pcb.nextId, pcb.nets.length, pcb.components.length]).toEqual([22, 2, 1]);
    for (const member of ['rules', 'frozen', 'fab', 'links']) expect(member in pcb).toBe(false);
    // Whoever keeps the head keeps it as it is saved from now on.
    expect([...records.records.keys()].filter(isDesignPiece)).toHaveLength(5);
  });

  it('is left alone when it has boards, and a drawing that is no design always', () => {
    const records = clone(toRecords(designDocument()));
    const before = clone(records);
    PartialDocument.open(records);
    expect(records).toEqual(before);
    const survey = { ...clone(toRecords(template())), schema: 4 };
    expect(PartialDocument.open(survey).document.header.pcb).toBeNull();
  });
});
