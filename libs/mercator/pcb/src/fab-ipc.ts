import { GerberWriter } from './generated/gerber';
import { Ipc356Writer } from './generated/ipc356';
import { Ipc2581BomItem, Ipc2581Writer } from './generated/ipc2581';
import { copperOnSide, sideOfCopper, type FabBoard, type FabPad, type FabPart, type FabVia } from './fab-board';

// The three files of the fab job that are a choice (docs/mercator_pcb_PRD.md §5.7, D15, D16): the IPC-D-356A netlist, Gerber X3's
// component layers and IPC-2581 revision C. The formats are Polyglot (generated/ipc356, gerber, ipc2581); this file feeds them.

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const onLayer = (pad: FabPad, layer: number) => layer >= 0 && (pad.layers & (1 << layer)) !== 0;

/** The corners of a pad's copper: its polygon when it is one, else its rectangle turned about its centre. */
function padCorners(pad: FabPad): number[] {
  if (pad.shape === 'polygon' && pad.polygon.length >= 6) return [...pad.polygon];
  const a = (pad.rotation * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  const out: number[] = [];
  for (const [cx, cy] of [
    [-pad.w / 2, -pad.h / 2],
    [pad.w / 2, -pad.h / 2],
    [pad.w / 2, pad.h / 2],
    [-pad.w / 2, pad.h / 2]
  ]) {
    out.push(pad.x + cx * c - cy * s, pad.y + cx * s + cy * c);
  }
  return out;
}

function boxOf(points: readonly number[]): Box {
  const b: Box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (let i = 0; i + 1 < points.length; i += 2) {
    b.x0 = Math.min(b.x0, points[i]);
    b.x1 = Math.max(b.x1, points[i]);
    b.y0 = Math.min(b.y0, points[i + 1]);
    b.y1 = Math.max(b.y1, points[i + 1]);
  }
  return b;
}

/** The size of a pad as the netlist and the shapes report it: its box (a polygon's own box, a rectangle before its turn). */
function padSize(pad: FabPad): { w: number; h: number; rotation: number } {
  if (pad.shape === 'polygon') {
    const b = boxOf(pad.polygon);
    return { w: b.x1 - b.x0, h: b.y1 - b.y0, rotation: 0 };
  }
  return { w: pad.w, h: pad.shape === 'circle' ? pad.w : pad.h, rotation: pad.rotation };
}

/** The part's pads: the ones with a number, which are its pins. */
function pinsOf(board: FabBoard, part: FabPart): FabPad[] {
  return board.pads.filter((p) => p.designator === part.designator && p.number !== '');
}

/** How a part is mounted: as its reader says, else by whether a pin of it has a hole. */
export function mountOf(part: FabPart, pins: readonly FabPad[]): 'TH' | 'SMD' | 'Other' {
  if (part.mount) return part.mount;
  if (pins.some((p) => p.drill > 0)) return 'TH';
  return pins.length > 0 ? 'SMD' : 'Other';
}

/** The part's outline: the body when the reader gave it, else the box of its pins; and which of the two it is. */
function outlineOf(part: FabPart, pins: readonly FabPad[]): { points: number[]; role: 'Body' | 'Footprint' } | null {
  if (part.outline && part.outline.length >= 6) return { points: [...part.outline], role: 'Body' };
  if (pins.length === 0) return null;
  const b = boxOf(pins.flatMap(padCorners));
  return { points: [b.x0, b.y0, b.x1, b.y0, b.x1, b.y1, b.x0, b.y1], role: 'Footprint' };
}

/** IPC-D-356A: one record per pad with copper on an outer layer and per via that reaches one (a hole without copper is not tested). */
export function fabIpc356(board: FabBoard, stem: string, software: string, version: string): string {
  const w = new Ipc356Writer();
  w.job = stem;
  w.software = software;
  w.version = version;
  const [first, last] = [copperOnSide(board, 0), copperOnSide(board, 1)];
  // The access code: 1 the top, 2 the bottom, 0 both.
  const access = (top: boolean, bottom: boolean) => (top && bottom ? 0 : top ? 1 : 2);
  for (const p of board.pads) {
    const top = onLayer(p, first);
    const bottom = onLayer(p, last);
    if (!top && !bottom) continue;
    const size = padSize(p);
    w.add(p.net, p.designator === '' ? 'PAD' : p.designator, p.number, p.x, p.y, p.drill, p.plated, access(top, bottom), size.w, size.h, size.rotation, false);
  }
  for (const v of board.vias) {
    const top = v.from === first;
    const bottom = v.to === last;
    if (!top && !bottom) continue;
    w.add(v.net, 'VIA', '', v.x, v.y, v.drill, true, access(top, bottom), v.diameter, v.diameter, 0, true);
  }
  return w.text();
}

/** Gerber X3's component layer of a side: the file's text, or null when no populated part is on that side. */
export function fabComponentLayer(board: FabBoard, side: number, make: () => GerberWriter): string | null {
  const parts = board.parts.filter((p) => p.side === side && !p.dnp && p.bare !== true);
  if (parts.length === 0) return null;
  const g = make();
  for (const part of parts) {
    const pins = pinsOf(board, part);
    g.componentBegin(part.designator, part.x, part.y, part.rotation, part.value, part.footprint, mountOf(part, pins), part.height ?? 0);
    const outline = outlineOf(part, pins);
    if (outline) g.componentOutline(outline.points, outline.role);
    for (const pin of pins) {
      const size = padSize(pin);
      g.componentPin(part.designator, pin.number, pin.x, pin.y, Math.max(0.01, Math.min(size.w, size.h)));
    }
    g.componentEnd();
  }
  return g.text();
}

/** A point of the absolute board in a part's own coordinates (mirrored in x for a part on the bottom). */
function toLocal(part: FabPart, x: number, y: number): [number, number] {
  const a = (-part.rotation * Math.PI) / 180;
  const [dx, dy] = [x - part.x, y - part.y];
  const lx = dx * Math.cos(a) - dy * Math.sin(a);
  const ly = dx * Math.sin(a) + dy * Math.cos(a);
  return [part.side === 1 ? -lx : lx, ly];
}

const naturalCompare = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });

/** IPC-2581 revision C. */
export function fabIpc2581(board: FabBoard, stem: string, software: string, version: string, date: string): string {
  const w = new Ipc2581Writer();
  w.software = software;
  w.version = version;
  w.date = date;
  w.projectName = stem;
  w.boardThickness = board.thickness;
  const n = board.copperCount;
  const OUNCE_MM = 0.035;

  const copper: number[] = [];
  const nameOf = (k: number): string => ['top', 'bottom'][sideOfCopper(board, k) ?? 2] ?? `inner${k}`;
  for (let k = 0; k < n; k++) {
    const name = nameOf(k);
    const side = ['TOP', 'BOTTOM'][sideOfCopper(board, k) ?? 2] ?? 'INTERNAL';
    copper.push(w.layer(name, 'CONDUCTOR', side, (side !== 'INTERNAL' ? board.outerCopperOz : board.innerCopperOz) * OUNCE_MM));
  }
  const silk = [w.layer('silk_top', 'SILKSCREEN', 'TOP', 0), w.layer('silk_bottom', 'SILKSCREEN', 'BOTTOM', 0)];
  // A drill layer for each span, as the drill files have (docs/mercator_pcb_quality_PRD.md Q-D11): a blind hole is not one through the board.
  const through = (v: FabVia): boolean => Math.min(v.from, v.to) === 0 && Math.max(v.from, v.to) === n - 1;
  const platedHoles = board.pads.some((p) => p.drill > 0 && p.plated) || board.vias.some(through);
  const drillPlated = platedHoles ? w.drillLayer('drill_plated', nameOf(0), nameOf(n - 1)) : -1;
  const drillOpen = board.pads.some((p) => p.drill > 0 && !p.plated) ? w.drillLayer('drill_nonplated', nameOf(0), nameOf(n - 1)) : -1;
  const drillOf = (v: FabVia): number => {
    if (through(v)) return drillPlated;
    const [from, to] = [Math.min(v.from, v.to), Math.max(v.from, v.to)];
    return w.drillLayer(`drill_${from + 1}_${to + 1}`, nameOf(from), nameOf(to));
  };
  for (const v of board.vias) drillOf(v);
  const net = (name: string) => (name === '' ? 'NoNet' : name);

  const edge = board.outlines[0];
  if (edge && edge.length >= 6) w.setProfile([...edge]);

  // The features of each layer.
  const padOn = (layer: number, p: FabPad) => {
    const kind = p.shape === 'polygon' ? 'poly' : p.shape;
    w.pad(layer, net(p.net), p.x, p.y, kind, p.w, p.shape === 'circle' ? p.w : p.h, p.rotation, p.shape === 'polygon' ? [...p.polygon] : []);
  };
  for (let k = 0; k < n; k++) {
    for (const p of board.pads) if (onLayer(p, k)) padOn(copper[k], p);
    for (const v of board.vias) if (k >= v.from && k <= v.to) w.pad(copper[k], net(v.net), v.x, v.y, 'circle', v.diameter, v.diameter, 0, []);
    for (const t of board.tracks) if (t.layer === k) w.track(copper[k], net(t.net), t.width, [...t.points]);
    for (const r of board.regions) if (r.layer === k) w.region(copper[k], net(r.net), [...r.points]);
  }
  for (const s of board.strokes) if (s.layer === 'silk') w.track(silk[s.side], 'NoNet', s.width, [s.x0, s.y0, s.x1, s.y1]);
  for (const f of board.fills) if (f.layer === 'silk') w.region(silk[f.side], 'NoNet', [...f.points]);
  for (const p of board.pads) {
    if (p.drill <= 0) continue;
    w.hole(p.plated ? drillPlated : drillOpen, net(p.net), p.x, p.y, p.drill, p.plated);
  }
  for (const v of board.vias) w.hole(drillOf(v), net(v.net), v.x, v.y, v.drill, true);

  // The packages, from the first part of each footprint, in the package's own coordinates.
  const parts = [...board.parts].sort((a, b) => naturalCompare(a.designator, b.designator));
  for (const part of parts) {
    if (part.footprint === '') continue;
    const pins = pinsOf(board, part);
    const outline = outlineOf(part, pins);
    const local = (points: readonly number[]) => points.length >= 2 ? Array.from({ length: points.length / 2 }, (_, i) => toLocal(part, points[i * 2], points[i * 2 + 1])).flat() : [];
    if (!w.beginPackage(part.footprint, outline ? local(outline.points) : [])) continue;
    for (const pin of pins) {
      const [lx, ly] = toLocal(part, pin.x, pin.y);
      const kind = pin.shape === 'polygon' ? 'poly' : pin.shape;
      const turn = part.side === 1 ? -(pin.rotation - part.rotation) : pin.rotation - part.rotation;
      w.packagePin(pin.number, lx, ly, kind, pin.w, pin.shape === 'circle' ? pin.w : pin.h, turn, pin.shape === 'polygon' ? local(pin.polygon) : []);
    }
  }

  // The BOM: parts that share a value, a footprint and an LCSC number; a part that is not to be populated is listed, not populated.
  const groups = new Map<string, { item: Ipc2581BomItem; id: string }>();
  for (const part of parts) {
    const lcsc = Object.entries(part.parameters).find(([k]) => ['lcsc #', 'lcsc', 'lcsc part #'].includes(k.trim().toLowerCase()))?.[1].trim() ?? '';
    const id = [part.footprint, part.value, lcsc].filter((s) => s !== '').join('_');
    let group = groups.get(id);
    if (!group) {
      const item = new Ipc2581BomItem();
      item.partNumber = id;
      item.description = part.value;
      item.packageName = part.footprint;
      group = { item, id };
      groups.set(id, group);
      w.bom.push(item);
    }
    group.item.designators.push(part.designator);
    group.item.bottom.push(part.side === 1);
    group.item.populate.push(!part.dnp && part.bare !== true);
    const pins = pinsOf(board, part);
    const mount = mountOf(part, pins);
    w.component(part.designator, part.footprint, part.side === 1, part.x, part.y, part.rotation, id, mount === 'TH' ? 'THMT' : mount === 'SMD' ? 'SMT' : 'OTHER');
  }
  for (const p of board.pads) if (p.net !== '' && p.designator !== '' && p.number !== '') w.netPin(p.net, p.designator, p.number);
  return w.text();
}
