import { Schematic, SheetBus, SheetBusSegment, SheetJunction, SheetLabel, SheetLabelKind, SheetNoConnect, SheetPin, SheetSymbol, SheetSymbolPin, SheetTerminal, SheetWire } from './index';

// Builders of a schematic's wires, pins, labels, junctions and no-connect flags, shared by the netlist and ERC tests.

let nextId = 1;

export function wire(s: Schematic, sheet: number, x0: number, y0: number, x1: number, y1: number): number {
  const w = new SheetWire();
  Object.assign(w, { id: nextId++, sheet, x0, y0, x1, y1 });
  s.wires.push(w);
  return w.id;
}

export function pin(s: Schematic, sheet: number, x: number, y: number, designator: string, number: string, pinType = 0, part = 0): number {
  const p = new SheetPin();
  Object.assign(p, { id: nextId++, sheet, x, y, part: part || designator.charCodeAt(0) * 1000 + designator.length, designator, number, name: `P${number}`, pinType });
  s.pins.push(p);
  return p.id;
}

export function label(s: Schematic, sheet: number, x: number, y: number, name: string, kind = SheetLabelKind.Local, ground = false): number {
  const l = new SheetLabel();
  Object.assign(l, { id: nextId++, sheet, x, y, name, kind, ground });
  s.labels.push(l);
  return l.id;
}

export function junction(s: Schematic, sheet: number, x: number, y: number): number {
  const j = new SheetJunction();
  Object.assign(j, { id: nextId++, sheet, x, y });
  s.junctions.push(j);
  return j.id;
}

// A terminal of an instrument: a place where a wire may end.
export const terminal = (s: Schematic, sheet: number, x: number, y: number): void => void s.terminals.push(Object.assign(new SheetTerminal(), { sheet, x, y }));

// A sheet symbol on `sheet` standing for `child`, with pins given as [name, x, y]; returns its id and its pins' ids.
export function sheetSymbol(s: Schematic, sheet: number, child: number, pins: [string, number, number][]): { id: number; pins: number[] } {
  const symbol = new SheetSymbol();
  Object.assign(symbol, { id: nextId++, sheet, child, x: pins.length ? pins[0][1] : 0, y: pins.length ? pins[0][2] : 0 });
  const ids: number[] = [];
  for (const [name, x, y] of pins) {
    const p = new SheetSymbolPin();
    Object.assign(p, { id: nextId++, name, x, y });
    symbol.pins.push(p);
    ids.push(p.id);
  }
  s.symbols.push(symbol);
  return { id: symbol.id, pins: ids };
}

// A bus on `sheet` through the points [x0, y0, x1, y1, ...] segments.
export function bus(s: Schematic, sheet: number, segments: [number, number, number, number][]): number {
  const b = new SheetBus();
  b.id = nextId++;
  b.sheet = sheet;
  for (const [x0, y0, x1, y1] of segments) {
    const seg = new SheetBusSegment();
    Object.assign(seg, { x0, y0, x1, y1 });
    b.segments.push(seg);
  }
  s.buses.push(b);
  return b.id;
}

export function noConnect(s: Schematic, sheet: number, x: number, y: number): number {
  const n = new SheetNoConnect();
  Object.assign(n, { id: nextId++, sheet, x, y });
  s.noConnects.push(n);
  return n.id;
}
