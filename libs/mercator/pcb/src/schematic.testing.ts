import { Schematic, SheetJunction, SheetLabel, SheetLabelKind, SheetNoConnect, SheetPin, SheetWire } from './index';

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

export function label(s: Schematic, sheet: number, x: number, y: number, name: string, kind = SheetLabelKind.Local): number {
  const l = new SheetLabel();
  Object.assign(l, { id: nextId++, sheet, x, y, name, kind });
  s.labels.push(l);
  return l.id;
}

export function junction(s: Schematic, sheet: number, x: number, y: number): number {
  const j = new SheetJunction();
  Object.assign(j, { id: nextId++, sheet, x, y });
  s.junctions.push(j);
  return j.id;
}

export function noConnect(s: Schematic, sheet: number, x: number, y: number): number {
  const n = new SheetNoConnect();
  Object.assign(n, { id: nextId++, sheet, x, y });
  s.noConnects.push(n);
  return n.id;
}
