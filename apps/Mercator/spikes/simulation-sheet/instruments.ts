// Spike S3: does the board stay the same with instruments on the sheet?
import * as Cad from '@mintplayer/mercator-cad';
import { netlist } from '@mintplayer/mercator-pcb';
import { CHAIN, LADDER, NAMED, OpenDesign } from '../sheet/apps/Mercator/Mercator/ClientApp/src/app/viewer/worker/pcb-design-test-kit';
import { designSchematic, netFacts, pcbBoardState } from '../sheet/apps/Mercator/Mercator/ClientApp/src/app/viewer/worker/pcb-board';
import { pcbCheck } from '../sheet/apps/Mercator/Mercator/ClientApp/src/app/viewer/worker/pcb-check';
import { pcbBom } from '../sheet/apps/Mercator/Mercator/ClientApp/src/app/viewer/worker/pcb-fab';
import { pcbKicadProject } from '../sheet/apps/Mercator/Mercator/ClientApp/src/app/viewer/worker/pcb-kicad';
import { sheetItems } from '../sheet/apps/Mercator/Mercator/ClientApp/src/app/viewer/worker/pcb-sheet';
import { copiesOf } from '../sheet/apps/Mercator/Mercator/ClientApp/src/app/viewer/worker/pcb-board-edits';

const { PcbInstrument, PcbInstrumentKind, Line, XYZ, newEntitiesCommand, instrumentEnds } = Cad as any;
const any = (o: OpenDesign): any => o as any;
const sheet = (o: OpenDesign): string => [...o.host.view.sheetOwners].find((owner) => true)!;
let next = 0x900000;

async function owner(o: OpenDesign): Promise<any> {
  const [first] = [...(await sheetItems(o.host, sheet(o))).values()];
  return first.entity;
}
/** Shapes put on the first sheet, as a drawing tool does, with what follows in the same step. */
async function put(o: OpenDesign, ...entities: any[]): Promise<void> {
  const like = await owner(o);
  for (const e of entities) { e.handle = next++; e.owner = like.owner; e.layer = like.layer; }
  await any(o).run(sheet(o), newEntitiesCommand('Place', entities));
}
const wire = (a: readonly [number, number], b: readonly [number, number]): any => { const l = new Line(); l.startPoint = new XYZ(a[0], a[1], 0); l.endPoint = new XYZ(b[0], b[1], 0); l.pcb = Object.assign(new (Cad as any).PcbShape(), { wire: true }); return l; };
const instrument = (kind: number, name: string, x: number, y: number): any => Object.assign(new PcbInstrument(), { kind, name, location: new XYZ(x, y, 0) });

/** All a board is made from. */
async function facts(o: OpenDesign): Promise<Record<string, string>> {
  const { schematic, parts } = await designSchematic(o.host, o.document);
  const name = new Map([...parts.values()].map((p) => [p.id, p.designator]));
  const nets = netFacts(schematic, netlist(schematic).nets).filter((n) => n.pins.length > 0).map((n) => `${n.name}: ${n.pins.map((p) => `${name.get(p.part)}.${p.number}`).sort().join(' ')}`).sort();
  const board = o.design.boards[0];
  const state = await pcbBoardState(o.host, board);
  const kicad = await pcbKicadProject(o.host, o.document, o.design, board, 'x');
  const footprints = (await o.read(board)).footprints.map(({ part }) => `${part.designator} ${JSON.stringify(part.padNets)}`).sort();
  return {
    nets: nets.join('\n'), checks: JSON.stringify((await pcbCheck(o.host)).map((m) => [m.code, m.severity, m.args]).sort()), bom: JSON.stringify(await pcbBom(o.host, o.document, o.design, board)),
    tray: JSON.stringify(state.unplaced), 'pads on the board': footprints.join('\n'), 'KiCad board': (kicad as any[]).filter((f) => /pcb$/.test(f.name)).map((f) => String(f.text)).join('').replace(/"[0-9a-f-]{36}"/g, '""'),
    designNets: o.design.nets.map((n) => `${n.id} ${n.name}`).join(', '),
  };
}
const compare = (label: string, a: Record<string, string>, b: Record<string, string>): void => { const bad = Object.keys(a).filter((k) => a[k] !== b[k]); console.log(`${label}: ${bad.length === 0 ? `the same in all ${Object.keys(a).length}` : `DIFFERS in ${bad.join(', ')}`}`); for (const k of bad.slice(0, 3)) console.log(`   ${k}\n     before ${a[k].slice(0, 260).replaceAll('\n', ' | ')}\n     after  ${b[k].slice(0, 260).replaceAll('\n', ' | ')}`); };

// 1. A voltmeter, a supply and an oscilloscope with their wires, on three designs.
for (const [label, design] of Object.entries({ CHAIN, LADDER, NAMED })) {
  const o = new OpenDesign(design); await o.placeAll(); const before = await facts(o);
  const meter = instrument(PcbInstrumentKind.Voltmeter, 'XMM1', 20, 20), supply = instrument(PcbInstrumentKind.Supply, 'XV1', 60, 20), scope = instrument(PcbInstrumentKind.Oscilloscope, 'XSC1', 100, 80);
  const [m1, m2] = instrumentEnds(meter), [s1] = instrumentEnds(supply), [c1] = instrumentEnds(scope);
  await put(o, meter, supply, scope, wire(m1, [14.92, 50]), wire(m2, [25.08, 50]), wire(s1, [14.92, 50]), wire(c1, [25.08, 50]));
  compare(`${label} with a voltmeter, a supply and an oscilloscope`, before, await facts(o));
}

// 2. A meter in series, set to current: the wire from R2 to R3 is replaced by the meter.
async function series(cuts: boolean): Promise<void> {
  (globalThis as any).ammeterCuts = cuts;
  const o = new OpenDesign(CHAIN); await o.placeAll(); const before = await facts(o);
  const b = [...(await sheetItems(o.host, sheet(o)))].filter(([, { entity }]) => entity instanceof Line && Math.min((entity as any).startPoint.x, (entity as any).endPoint.x) > 64 && Math.max((entity as any).startPoint.x, (entity as any).endPoint.x) < 96);
  const copies = await copiesOf(o.host, b.map(([handle, { cell }]) => ({ handle, cell })));
  await any(o).run(sheet(o), (Cad as any).eraseCommand('Erase', copies.map(({ records }: any) => records)));
  const meter = instrument(PcbInstrumentKind.Ammeter, 'XMM1', 80, 50); const [a1, a2] = instrumentEnds(meter);
  await put(o, meter, wire([65.08, 50], a1), wire(a2, [94.92, 50]));
  compare(`CHAIN with a current meter in series${cuts ? ', WITHOUT counting it as a wire (the trap)' : ''}`, before, await facts(o));
  if (cuts) return;
  // 3. The same meter set to voltage and back, moved with its wires, undone.
  const change = async (kind: number): Promise<void> => { const copies = await copiesOf(o.host, [...(await sheetItems(o.host, sheet(o)))].filter(([, { entity }]) => entity instanceof PcbInstrument).map(([handle, { cell }]) => ({ handle, cell }))); for (const { entity } of copies as any[]) entity.kind = kind; await any(o).run(sheet(o), (Cad as any).replaceCommand('Function', copies)); };
  await change(PcbInstrumentKind.Voltmeter); const parted = await facts(o); console.log(`Set to voltage, the board has ${parted.nets.split('\n').length} nets (before ${before.nets.split('\n').length}): ${parted.nets.replaceAll('\n', ' | ')}`);
  await change(PcbInstrumentKind.Ammeter); compare('Set back to current', before, await facts(o));
  const copies2 = await copiesOf(o.host, [...(await sheetItems(o.host, sheet(o)))].filter(([, { entity }]) => entity instanceof PcbInstrument).map(([handle, { cell }]) => ({ handle, cell })));
  for (const { entity } of copies2 as any[]) (Cad as any).transformEntity(entity, (Cad as any).translation(0, 20));
  await any(o).run(sheet(o), (Cad as any).replaceCommand('Move', copies2)); compare('Moved 20 mm, its wires following', before, await facts(o));
  await o.undo(); compare('Undone', before, await facts(o));
  // 4. Saved and read back.
  const records = await o.records(); const again = (Cad as any).fromRecords(records);
  const found = [...again.blockRecords.entries()].flatMap((r: any) => (r[1]?.entities ?? r.entities ?? []) as any[]).filter((e) => e instanceof PcbInstrument);
  console.log(`Read back from records: ${found.map((e) => `${e.name} kind ${e.kind} at ${e.location.x},${e.location.y}`).join('; ') || 'NOT FOUND'}`);
  (globalThis as any).savedRecords = records;
  const writer = Object.keys(Cad).filter((k) => /dxf/i.test(k)); console.log(`DXF functions: ${writer.join(' ')}`);
}
await series(false); await series(true);
process.exit(0);
