// Spike S3: adds PcbInstrument to the throwaway copy. Counts what it touches.
import { readFileSync, writeFileSync } from 'node:fs';
const root = process.argv[2] + '/';
const W = 'apps/Mercator/Mercator/ClientApp/src/app/viewer/worker/';
const touched = new Map();
const edit = (file, pairs) => {
  let t = readFileSync(root + file, 'utf8').replaceAll('\r\n', '\n');
  for (const [from, to] of pairs) { if (t.split(from).length !== 2) throw new Error(`${file}: ${t.split(from).length - 1} times: ${from.slice(0, 80)}`); t = t.replace(from, () => to); }
  writeFileSync(root + file, t); touched.set(file, pairs.length);
};
edit('libs/mercator/cad/Mercator.Cad/pg/pcb/pcbentities.pg', [['class PcbBoardSymbol : Entity {', `enum PcbInstrumentKind {
  Supply = 0,
  Voltmeter = 1,
  Ammeter = 2,
  Ohmmeter = 3,
  Oscilloscope = 4
}

// An instrument on a sheet (docs/mercator_simulation_PRD.md D2): no part, so nothing that reads parts sees it. A multimeter is one instrument whose
// function is its kind.
class PcbInstrument : Entity {
  var location: XYZ = xyzZero
  var rotation: f64 = 0.0
  var kind: PcbInstrumentKind = PcbInstrumentKind.Voltmeter
  var name: string = ""
  var level: f64 = 0.0

  override fn objectType(): ObjectType => ObjectType.UNLISTED
  override fn objectName(): string => "MERCATOR_PCB_INSTRUMENT"
}

class PcbBoardSymbol : Entity {`]]);
edit('libs/mercator/cad/src/pcb-schematic-marks.ts', [
  ['import { PcbBoardSymbol,', 'import { PcbBoardSymbol, PcbInstrument, PcbInstrumentKind,'],
  ['/** The mark of any of the', `/** Where an instrument's terminals are: plus, minus, and an oscilloscope's ground. */
export function instrumentEnds({ location, rotation, kind }: PcbInstrument): (readonly [number, number])[] {
  const [c, s] = [Math.cos(rotation), Math.sin(rotation)];
  const own: [number, number][] = kind === PcbInstrumentKind.Oscilloscope ? [[-5.08, -7.62], [0, -7.62], [5.08, -7.62]] : [[-5.08, 0], [5.08, 0]];
  return own.map(([x, y]) => [location.x + c * x - s * y, location.y + s * x + c * y]);
}

const LETTERS = ['=', 'V', 'A', 'R', '~'];
function instrumentMark(instrument: PcbInstrument): SchematicMark {
  const { x, y } = instrument.location;
  const lines = instrumentEnds(instrument).map(([ex, ey]): MarkLine => { const d = Math.hypot(ex - x, ey - y); return [ex, ey, x + ((ex - x) * 2.54) / d, y + ((ey - y) * 2.54) / d]; });
  return { lines, circles: [{ x, y, radius: 2.54 }], dots: [], texts: [runningText(LETTERS[instrument.kind], x, y, 0, 1.27, 'middle')] };
}

/** The mark of any of the`],
  ['  if (entity instanceof PcbBoardSymbol) return boardSymbolMark(entity);', '  if (entity instanceof PcbBoardSymbol) return boardSymbolMark(entity);\n  if (entity instanceof PcbInstrument) return instrumentMark(entity);'],
]);
edit('libs/mercator/cad/src/pcb-xrecord.ts', [['  PcbBoardSymbol,\n', '  PcbBoardSymbol,\n  PcbInstrument,\n'],
  ["test: (entity) => entity instanceof PcbBoardSymbol },\n", "test: (entity) => entity instanceof PcbBoardSymbol },\n  { name: 'instrument', make: () => new PcbInstrument(), test: (entity) => entity instanceof PcbInstrument },\n"]]);
edit('libs/mercator/cad/src/transform.ts', [['PcbBoardSymbol, PcbJunction,', 'PcbBoardSymbol, PcbInstrument, PcbJunction,'],
  ['entity instanceof PcbSheetSymbol || entity instanceof PcbBoardSymbol) return null;', 'entity instanceof PcbSheetSymbol || entity instanceof PcbBoardSymbol || entity instanceof PcbInstrument) return null;'],
  ['entity instanceof PcbSheetSymbol || entity instanceof PcbBoardSymbol || entity.pcb !== null', 'entity instanceof PcbSheetSymbol || entity instanceof PcbBoardSymbol || entity instanceof PcbInstrument || entity.pcb !== null'],
  ['  } else if (entity instanceof PcbPin) {\n', '  } else if (entity instanceof PcbPin || entity instanceof PcbInstrument) {\n']]);
edit('libs/mercator/render/src/draw.ts', [['boardSignalEnds, copperLayersOf, PcbBoardSymbol,', 'boardSignalEnds, copperLayersOf, instrumentEnds, PcbBoardSymbol, PcbInstrument,'],
  ['entity instanceof PcbSheetSymbol || entity instanceof PcbBoardSymbol) {\n    schematicEntity', 'entity instanceof PcbSheetSymbol || entity instanceof PcbBoardSymbol || entity instanceof PcbInstrument) {\n    schematicEntity'],
  ['PcbLabel | PcbSheetSymbol | PcbBoardSymbol, sink', 'PcbLabel | PcbSheetSymbol | PcbBoardSymbol | PcbInstrument, sink'],
  ['  if (entity instanceof PcbBoardSymbol) {\n    for', '  if (entity instanceof PcbInstrument) {\n    for (const [x, y] of instrumentEnds(entity)) sink.point(apply(m, x, y), style);\n    return;\n  }\n  if (entity instanceof PcbBoardSymbol) {\n    for']]);
edit(`${W}pcb-sheet.ts`, [
  ['  if (entity instanceof PcbBoardSymbol) return boardSignalEnds', '  if (entity instanceof PcbInstrument) return instrumentEnds(entity).map(([x, y]) => [x, y] as const);\n  if (entity instanceof PcbBoardSymbol) return boardSignalEnds'],
  ['  readonly symbols: Map<string, number[]>;\n', '  readonly symbols: Map<string, number[]>;\n  /** The simulation only: each instrument\'s terminals, and the labels that are a ground. */\n  readonly instruments: Map<string, { entity: PcbInstrument; pins: number[] }>;\n  readonly grounds: Set<number>;\n'],
  ['({ handles: new Map(), symbols: new Map() })', '({ handles: new Map(), symbols: new Map(), instruments: new Map(), grounds: new Set() })'],
  ['  sheetOf: (name: string) => number | null = () => null,\n): void {', '  sheetOf: (name: string) => number | null = () => null,\n  simulate = false,\n): void {'],
  ['    } else if (entity instanceof PcbBoardSymbol) {\n      // Each of its signals', `    } else if (entity instanceof PcbInstrument) {
      const ends = instrumentEnds(entity);
      if (simulate) {
        const pins = ends.map(([x, y], at) => { const pin = Object.assign(new SheetPin(), { id: take(handle), sheet, x, y, part: -1, designator: entity.name, gate: '', number: String(at + 1), name: '', pinType: 0 }); schematic.pins.push(pin); return pin.id; });
        index.instruments.set(handle, { entity, pins });
      } else if (entity.kind === PcbInstrumentKind.Ammeter && !(globalThis as { ammeterCuts?: boolean }).ammeterCuts) {
        schematic.wires.push(Object.assign(new SheetWire(), { id: take(handle), sheet, x0: ends[0][0], y0: ends[0][1], x1: ends[1][0], y1: ends[1][1] }));
      } else {
        // A place where a wire may end.
        for (const [x, y] of ends) schematic.junctions.push(Object.assign(new SheetJunction(), { id: take(handle), sheet, x, y }));
      }
    } else if (entity instanceof PcbBoardSymbol) {
      // Each of its signals`],
  ['      schematic.labels.push(item);', '      if (entity.kind === PcbLabelKind.Power && entity.style === PcbPowerStyle.Ground) index.grounds.add(item.id);\n      schematic.labels.push(item);'],
  ['  entity instanceof PcbSheetSymbol ||\n  entity instanceof PcbBoardSymbol;', '  entity instanceof PcbSheetSymbol ||\n  entity instanceof PcbInstrument ||\n  entity instanceof PcbBoardSymbol;'],
]);
{ // Its imports, whatever their form.
  const file = root + W + 'pcb-sheet.ts'; const t = readFileSync(file, 'utf8');
  writeFileSync(file, `import { instrumentEnds, PcbInstrument, PcbInstrumentKind, PcbPowerStyle } from '@mintplayer/mercator-cad';\n${t}`);
}
edit(`${W}pcb-board.ts`, [['overlay: Overlay = new Map()): Promise<DesignSheets> {', 'overlay: Overlay = new Map(), simulate = false): Promise<DesignSheets> {'],
  ['addSheet(schematic, at + 1, entities, index, undefined, sheetOf);', 'addSheet(schematic, at + 1, entities, index, undefined, sheetOf, simulate);']]);
edit(`${W}pcb-kicad.ts`, [['    } else if (entity instanceof PcbBoardSymbol) {\n      // KiCad has', '    } else if (entity instanceof PcbInstrument) {\n      if (entity.kind === PcbInstrumentKind.Ammeter) { const [[x0, y0], [x1, y1]] = connectionPoints(entity); sheet.wires.push(assign(new KicadOutWire(), { x0, y0, x1, y1 })); }\n    } else if (entity instanceof PcbBoardSymbol) {\n      // KiCad has'],
  ['  PcbBoardSymbol,\n', '  PcbBoardSymbol,\n  PcbInstrument,\n  PcbInstrumentKind,\n']]);
edit(`${W}pcb-followers.ts`, [["'PcbSheetSymbol', 'PcbBoardSymbol'", "'PcbSheetSymbol', 'PcbInstrument', 'PcbBoardSymbol'"]]);
console.log(`${touched.size} files, ${[...touched.values()].reduce((a, b) => a + b, 0)} places`); for (const [f, n] of touched) console.log(`  ${n} ${f.split('/').slice(-2).join('/')}`);
