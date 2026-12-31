import {
  fromRecords,
  instrumentTerminals,
  PcbInstrument,
  PcbInstrumentKind,
  setInstrumentSetting,
  transformEntity,
  translation,
  XYZ,
  type Entity,
  type MeterFunction,
} from '@mintplayer/mercator-cad';
import { netlist } from '@mintplayer/mercator-pcb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { designSchematic, netFacts, pcbBoardState } from './pcb-board';
import { pcbCheck, pcbDangling } from './pcb-check';
import { CHAIN, LADDER, LEADED, NAMED, OpenDesign, wireOf } from './pcb-design-test-kit';
import { pcbBom, pcbFab } from './pcb-fab';
import { pcbKicadProject } from './pcb-kicad';
import { isWire } from './pcb-sheet';

// The instruments of the simulation on a sheet (docs/mercator_simulation_PRD.md D2 to D6): nothing of them reaches the board.

const instrument = (kind: PcbInstrumentKind, x: number, y: number, measures?: MeterFunction): PcbInstrument => {
  const made = Object.assign(new PcbInstrument(), { kind, designator: `X${kind}`, location: new XYZ(x, y, 0) });
  if (measures !== undefined) setInstrumentSetting(made, 'function', measures);
  return made;
};
const ends = (of: PcbInstrument) => instrumentTerminals(of).map(({ at }) => at);
const isInstrument = (entity: Entity): entity is PcbInstrument => entity instanceof PcbInstrument;

const EVERYTHING = { fab: 'jlcpcb' as const, name: 'Test', date: '2026-12-31T10:00:00Z', version: '1', job: true, bom: true, cpl: true, ipcD356: true, gerberX3: true, ipc2581: true, rotationOffsets: {}, bottomParts: '' as const };

/** All that a board is made from: the nets with their pins, the checks, the parts list, what is on the board, and every file for the maker. */
async function made(open: OpenDesign): Promise<Record<string, unknown>> {
  const { schematic } = await designSchematic(open.host, open.document);
  const board = open.board('');
  const files = await pcbFab(open.host, open.document, open.design, board, EVERYTHING);
  const kicad = await pcbKicadProject(open.host, open.document, open.design, board, 'Test');
  return {
    nets: netFacts(schematic, netlist(schematic).nets).filter(({ pins }) => pins.length > 0),
    checks: (await pcbCheck(open.host)).map(({ code, severity, args, x, y }) => [code, severity, args, x, y]),
    bom: await pcbBom(open.host, open.document, open.design, board),
    waiting: (await pcbBoardState(open.host, board)).unplaced,
    footprints: (await open.read(board)).footprints.map(({ part }) => [part.designator, part.padNets]),
    designNets: open.design.nets.map(({ id, name }) => [id, name]),
    files: files.map(({ name, text }) => [name, text]),
    kicad: kicad.filter(({ name }) => name.endsWith('.kicad_pcb')).map(({ text }) => text.replace(/"[0-9a-f-]{36}"/g, '""')),
  };
}

/** CHAIN with a meter in the place of the wire between R2 and R3. */
async function inSeries(measures: MeterFunction): Promise<{ open: OpenDesign; before: Record<string, unknown> }> {
  const open = new OpenDesign(CHAIN);
  await open.placeAll();
  const before = await made(open);
  await open.onSheets((entity) => isWire(entity) && Math.min(entity.startPoint.x, entity.endPoint.x) > 64 && Math.max(entity.startPoint.x, entity.endPoint.x) < 96, () => false);
  const meter = instrument(PcbInstrumentKind.Multimeter, 80, 50, measures);
  const [plus, minus] = ends(meter);
  await open.put([meter, wireOf([65.08, 50], plus), wireOf(minus, [94.92, 50])]);
  return { open, before };
}

afterEach(() => vi.unstubAllGlobals());

describe('a design with instruments', () => {
  for (const [name, design] of Object.entries({ CHAIN, LADDER, NAMED, LEADED })) {
    it(`gives the same board and the same files for the maker as without them (${name})`, async () => {
      const open = new OpenDesign(design);
      await open.placeAll();
      const before = await made(open);
      const meter = instrument(PcbInstrumentKind.Multimeter, 20, 20);
      const supply = instrument(PcbInstrumentKind.Supply, 50, 20);
      const scope = instrument(PcbInstrumentKind.Oscilloscope, 100, 130);
      const [[m1, m2], [s1, s2], [c1]] = [ends(meter), ends(supply), ends(scope)];
      await open.put([meter, supply, scope, wireOf(m1, [14.92, 50]), wireOf(m2, [25.08, 50]), wireOf(s1, [14.92, 50]), wireOf(s2, m2), wireOf(c1, [25.08, 50])]);
      expect(await made(open)).toEqual(before);
      expect((await pcbDangling(open.host, [...open.host.view.sheetOwners][0])).ends).toEqual([]);
    });
  }

  it('gives the same board with a current meter in the place of a piece of wire', async () => {
    const { open, before } = await inSeries('ampereDc');
    expect(await made(open)).toEqual(before);
    const { schematic } = await designSchematic(open.host, open.document);
    expect(schematic.wires.filter(({ through }) => through)).toHaveLength(1);
  });

  it('has the net in two where a meter in series measures a voltage, until it measures a current; undo and a move keep the board', async () => {
    const { open, before } = await inSeries('voltDc');
    const count = (all: Record<string, unknown>): number => (all['nets'] as unknown[]).length;
    expect(count(await made(open))).toBe(count(before) + 1);
    await open.onSheets(isInstrument, (entity) => setInstrumentSetting(entity as PcbInstrument, 'function', 'ampereAc'));
    const joined = await made(open);
    expect(count(joined)).toBe(count(before));
    await open.undo();
    expect(count(await made(open))).toBe(count(before) + 1);
    await open.redo();
    // The wires on its terminals follow it.
    await open.onSheets(isInstrument, (entity) => transformEntity(entity, translation(0, 20)));
    expect(await made(open)).toEqual(joined);
  });

  it('has the terminals in the circuit for the simulation, and the nets keep their names', async () => {
    const { open } = await inSeries('ampereDc');
    const board = await designSchematic(open.host, open.document);
    expect([board.index.instruments.size, board.schematic.terminals.length]).toEqual([0, 2]);
    const { schematic, index } = await designSchematic(open.host, open.document, new Map(), true);
    const { nets } = netlist(schematic);
    const [{ terminals }] = [...index.instruments.values()];
    const names = terminals.map((id) => nets.find(({ junctions }) => junctions.includes(id))!.name);
    expect(new Set(names).size).toBe(2);
    expect(names).toContain('B');
  });

  it('is kept with its settings', async () => {
    const { open } = await inSeries('ohm');
    const again = fromRecords(await open.records());
    const kept = again.blockRecords.entries().flatMap(({ entities }) => entities.filter(isInstrument));
    expect(kept.map(({ kind, designator, settings }) => [kind, designator, settings.map(({ name, value }) => [name, value])])).toEqual([[PcbInstrumentKind.Multimeter, 'X1', [['function', 'ohm']]]]);
  });
});
