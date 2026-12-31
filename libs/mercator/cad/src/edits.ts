import { BlockRecord } from './generated/blocks/blockrecord';
import { CadDocument } from './generated/document';
import { interpolateSpline } from '@mintplayer/mercator-core';
import { Ellipse, Ray, Spline, SplineFlags, SplineFlags1, XLine } from './generated/entities/curves';
import { Entity } from './generated/entities/entity';
import { Arc, Circle, Line, Point } from './generated/entities/line';
import { Seqend } from './generated/entities/insert';
import { Face3D } from './generated/entities/solid';
import { TextEntity } from './generated/entities/text';
import { LwPolyline, LwPolylineVertex } from './generated/entities/lwpolyline';
import { Polyline3D, PolylineFlags, Vertex3D } from './generated/entities/polyline';
import { XY, XYZ } from './generated/math/points';
import { Layer } from './generated/tables/layer';
import { setFaceCorners } from './face-corners';
import { PartEncoder, PartialDocument, referenceKey, type RecordObject, type RecordValue } from './records';
import { isSharedList, putsOn, removedBy } from './shared-lists';
import type { SurveyPointDraft } from './survey-points';
import { PcbLayerRole, PcbShape } from './generated/pcb/pcb';
import { PcbInstrument, PcbJunction, PcbLabel, PcbNoConnect, PcbPad, PcbPin, PcbSheetSymbol } from './generated/pcb/pcbentities';
import { LineWeightType } from './generated/lineweight';

// Editing (D12, PRD §5.33): a command is a list of operations on records, with their inverses, so one command is one
// undoable step. The same operations are what a save sends (M4).

/**
 * An edit of one record: put it (new, or in place of the one there), or remove it. A header edit changes members of the
 * document's header, which has no handle (styles PRD D37: the active coordinate system): `set` holds the members' new
 * values as the head stores them, `unset` the members that go back to their default.
 */
export type Operation =
  | { readonly op: 'put'; readonly handle: string; readonly record: RecordObject }
  | { readonly op: 'remove'; readonly handle: string }
  // `handle` is never set: it lets code that reads an operation's handle (a log, a test) compile over the union.
  | { readonly op: 'header'; readonly handle?: undefined; readonly set: { readonly [member: string]: RecordValue }; readonly unset: readonly string[] };

/** The header operation of `Operation`. */
export type HeaderOperation = Extract<Operation, { op: 'header' }>;

/** One undoable step: its name, its operations, and the operations that undo them. */
export interface Command {
  readonly name: string;
  readonly operations: readonly Operation[];
  readonly inverses: readonly Operation[];
}

/**
 * Where a new entity stands in its block's order: 2⁴⁰ plus its handle. An import numbers places from 0 in each block,
 * far below, so a new entity draws above everything imported, in creation order, with no counter to keep.
 */
export const NEW_PLACE_BASE = 2 ** 40;

/** The place of a new entity with this handle. */
export const newPlace = (handle: number): number => NEW_PLACE_BASE + handle;

/**
 * Applies operations to a partial document, in order. A put of a record already loaded replaces it (its object is
 * made again); consecutive puts load together, so an entity and the records that travel with it resolve each other.
 *
 * What consecutive operations take away goes together too, ahead of what they load: taking a record away, and loading one,
 * goes through all shapes of its sketch, so one at a time 4,000 points given a number among 100,000 took 4 s.
 */
export function applyOperations(partial: PartialDocument, operations: readonly Operation[]): void {
  let leaving: string[] = [];
  let puts: [string, RecordObject][] = [];
  // The batch's handles, so a second put of one is found without a scan: with `puts.some` a paste of 177,000 entities
  // compared every put with every earlier one and ran for minutes (styles PRD S7).
  let pending = new Set<string>();
  const flush = () => {
    if (leaving.length > 0) partial.remove(leaving);
    if (puts.length > 0) partial.load(puts);
    leaving = [];
    puts = [];
    pending = new Set();
  };
  for (const operation of operations) {
    if (operation.op === 'header') {
      flush();
      partial.setHeader(operation.set, operation.unset);
      continue;
    }
    if (operation.op === 'remove') {
      // After what was put before it: that may refer to it.
      if (puts.length > 0) flush();
      leaving.push(operation.handle);
      continue;
    }
    if (pending.has(operation.handle)) flush();
    if (partial.isLoaded(operation.handle)) leaving.push(operation.handle);
    puts.push([operation.handle, operation.record]);
    pending.add(operation.handle);
  }
  flush();
}

/**
 * The block records whose entities a command puts, removes or puts back, by handle: the edit layers it changes (PRD
 * §5.33). A remove names no owner, but its inverse, or the put it undoes, does.
 */
export function ownersOf(command: Command): string[] {
  const owners = new Set<string>();
  for (const operation of [...command.operations, ...command.inverses]) {
    if (operation.op !== 'put' || typeof operation.record['$k'] !== 'number') continue;
    const owner = referenceKey(operation.record['owner']);
    if (owner !== undefined) owners.add(owner);
  }
  return [...owners];
}

/** The commands done and undone (D12): a new command clears what was undone. */
export class EditHistory {
  private readonly done: Command[] = [];
  private readonly undone: Command[] = [];

  /** A command just done. */
  record(command: Command): void {
    this.done.push(command);
    this.undone.length = 0;
  }

  /** The command to undo (apply its inverses), now undone; null when there is none. */
  undo(): Command | null {
    const command = this.done.pop();
    if (command === undefined) return null;
    this.undone.push(command);
    return command;
  }

  /** The command to redo (apply its operations), now done again; null when there is none. */
  redo(): Command | null {
    const command = this.undone.pop();
    if (command === undefined) return null;
    this.done.push(command);
    return command;
  }

  /**
   * Forgets the commands that changed what these operations changed (multi-board PRD F27). They come from another tab, and a command's
   * inverses hold its records as they were before both: an undo would put them back and take the other tab's work away. The commands that can
   * only be undone, or done again, after such a one go with it; the ones before it stay. True when it forgot any.
   *
   * A list of layers or blocks is no such record: an undo takes the command's own entries out of it (`rebasedLists`).
   */
  forgetOver(operations: readonly Operation[]): boolean {
    if (this.done.length + this.undone.length === 0) return false;
    const handles = new Set<string>();
    const members = new Set<string>();
    const removed = removedBy(operations);
    for (const operation of operations) {
      if (operation.op === 'header') for (const member of [...Object.keys(operation.set), ...operation.unset]) members.add(member);
      else if (operation.op !== 'put' || !isSharedList(operation.record)) handles.add(operation.handle);
    }
    const touches = (operation: Operation): boolean =>
      operation.op === 'header'
        ? Object.keys(operation.set).some((member) => members.has(member)) || operation.unset.some((member) => members.has(member))
        : handles.has(operation.handle);
    // One that puts something on what is gone now (an erased footprint back on a board that was deleted since) can't be done either.
    const goes = (command: Command): boolean => command.operations.some(touches) || putsOn(command.operations, removed) || putsOn(command.inverses, removed);
    // Both lists end with the command whose turn is next.
    let forgot = false;
    for (const commands of [this.done, this.undone]) {
      let gone = commands.length;
      while (gone > 0 && !goes(commands[gone - 1])) gone--;
      commands.splice(0, gone);
      forgot ||= gone > 0;
    }
    return forgot;
  }

  /** Forgets every command. */
  clear(): void {
    this.done.length = 0;
    this.undone.length = 0;
  }

  /** The command done last was refused: it is taken back (apply its inverses) and can't be done again. Null when there is none. */
  withdraw(): Command | null {
    return this.done.pop() ?? null;
  }

  /** The command an undo would undo; null when there is none. */
  get last(): Command | null {
    return this.done.at(-1) ?? null;
  }

  /** The command a redo would do again; null when there is none. */
  get next(): Command | null {
    return this.undone.at(-1) ?? null;
  }

  get canUndo(): boolean {
    return this.done.length > 0;
  }

  get canRedo(): boolean {
    return this.undone.length > 0;
  }

  /**
   * How many commands an undo can go back. It changes with every edit, undo and redo, and not with an edit that was refused or changed
   * nothing, so a page that keeps its own history beside this one (#850's image zones) can tell a real step from a notice.
   */
  get depth(): number {
    return this.done.length;
  }

  /** The name of the command an undo would undo, and of the one a redo would redo. */
  get names(): { undo: string | null; redo: string | null } {
    return { undo: this.done.at(-1)?.name ?? null, redo: this.undone.at(-1)?.name ?? null };
  }
}

/**
 * New handles from the header's HANDSEED (D32): never given back, as in AutoCAD.
 *
 * Tabs that work on one drawing at the same time each have a range of their own (docs/mercator_multi_board_PRD.md §8.2 item 6), which the
 * server gives out. The seed in the header stays above every handle that any of them gave.
 */
export class HandleSeed {
  private highest: number;
  private end: number | null = null;
  private ranged = false;

  constructor(private next: number) {
    this.highest = next;
  }

  /** The next handle, which the seed then passes. */
  take(): number {
    if (this.end !== null && this.next >= this.end) throw new Error('This tab has no handles left. Open the drawing again.');
    const handle = this.next++;
    if (this.next > this.highest) this.highest = this.next;
    return handle;
  }

  /** The handle that `take` gives next. */
  get upcoming(): number {
    return this.next;
  }

  /** Handles below `next` were given out by someone else, from `upcoming` on: a plan on a document of its own. */
  passed(next: number): void {
    if (next > this.next) this.next = next;
    if (next > this.highest) this.highest = next;
  }

  /** The seed as the header stores it: above every handle given. */
  get value(): number {
    return this.highest;
  }

  /** Raises the seed to another tab's, whose save took the handles below it (§5.36); a lower one changes nothing. */
  raise(seed: number): void {
    if (seed > this.highest) this.highest = seed;
    // With a range of its own the tab goes on in it: what the other gave is outside.
    if (!this.ranged && seed > this.next) this.next = seed;
  }

  /** The tab's own range: its handles from `from` on, below `end` when another tab's range begins there. */
  range(from: number, end: number | null): void {
    this.ranged = true;
    this.end = end;
    this.passed(from);
  }

  /** What the server hears when it gives out the ranges. */
  get state(): HandleState {
    return { next: this.next, end: this.end, seed: this.highest };
  }
}

/** A tab's next handle, where its range ends (null: nowhere), and the drawing's seed as the tab knows it. */
export interface HandleState {
  readonly next: number;
  readonly end: number | null;
  readonly seed: number;
}

/**
 * What a PCB part's tool makes at a point (docs/mercator_pcb_PRD.md §5.4 L6): a symbol's pin, a footprint's pad, a text (a placeholder
 * such as `{Designator}`) or the pin 1 marker. `members` are the entity's own members but its place, which is the draft's `at`.
 * `role` (and for copper `copper`, 0 for the top and -1 for the bottom) names the layer it goes on, by the layer's PCB role, whatever
 * the current layer is.
 */
export type PcbDraft =
  | { readonly kind: 'pin'; readonly members: Partial<Omit<PcbPin, 'location'>> }
  | { readonly kind: 'pad'; readonly members: Partial<Omit<PcbPad, 'location'>>; readonly copper: number }
  | { readonly kind: 'text'; readonly value: string; readonly height: number; readonly role: PcbLayerRole }
  | { readonly kind: 'marker'; readonly radius: number }
  // The schematic's own (§5.5 C1): a junction, a no-connect flag, a label or power port.
  | { readonly kind: 'junction' }
  | { readonly kind: 'noConnect' }
  | { readonly kind: 'label'; readonly members: Partial<Omit<PcbLabel, 'location'>> }
  // A wire (§5.5 C4): a LINE from the point to `to`, marked `pcb.wire`, on the wires' layer.
  | { readonly kind: 'wire'; readonly to: readonly [number, number] }
  // A bus (§5.9 A9): a LINE marked `pcb.bus`, on the wires' layer; it joins nothing by itself.
  | { readonly kind: 'bus'; readonly to: readonly [number, number] }
  // A sheet symbol (§5.9 A9) with its bottom-left corner at the point.
  | { readonly kind: 'sheetSymbol'; readonly members: Partial<Omit<PcbSheetSymbol, 'location'>> }
  // An instrument of the simulation (docs/mercator_simulation_PRD.md D2).
  | { readonly kind: 'instrument'; readonly members: Partial<Omit<PcbInstrument, 'location'>> };

/** The layer a design's wires go on: one of the schematic's role of its own, so they can be shown and coloured apart (§5.5 C2). */
export const PCB_WIRE_LAYER = 'Wires';

/** The role of the layer a PCB draft goes on. */
export function pcbDraftRole(draft: PcbDraft): PcbLayerRole {
  switch (draft.kind) {
    case 'pin':
    case 'junction':
    case 'noConnect':
    case 'label':
    case 'wire':
    case 'bus':
    case 'sheetSymbol':
    case 'instrument':
      return PcbLayerRole.Schematic;
    case 'pad':
      return PcbLayerRole.Copper;
    case 'text':
      return draft.role;
    case 'marker':
      return PcbLayerRole.SilkTop;
  }
}

/**
 * What a drawing tool makes, in drawing units and radians (counter-clockwise from +x), as plain data a worker message
 * carries. An arc runs counter-clockwise from `start` to `end`, as DXF stores one; a polyline's vertex holds the bulge
 * of the segment that starts there.
 */
export type Draft =
  // With `survey`, a survey point (docs/mercator_surveying_PRD.md D1): whoever draws it has the block and the labels' layers,
  // and makes the INSERT. `draftEntity` alone gives the POINT both are drawn as.
  // With `pcb`, a PCB part's own entity at the point (a pin, a pad, a placeholder text, a marker): see `PcbDraft`.
  | { readonly kind: 'point'; readonly at: readonly [number, number]; readonly survey?: SurveyPointDraft; readonly pcb?: PcbDraft }
  | { readonly kind: 'line'; readonly from: readonly [number, number]; readonly to: readonly [number, number] }
  | { readonly kind: 'circle'; readonly center: readonly [number, number]; readonly radius: number }
  | { readonly kind: 'arc'; readonly center: readonly [number, number]; readonly radius: number; readonly start: number; readonly end: number }
  | { readonly kind: 'polyline'; readonly vertices: readonly (readonly [number, number, number])[]; readonly closed: boolean }
  | { readonly kind: 'ray'; readonly from: readonly [number, number]; readonly direction: readonly [number, number] }
  | { readonly kind: 'xline'; readonly through: readonly [number, number]; readonly direction: readonly [number, number] }
  // An ellipse as DXF stores it: `major` is the major axis as a vector from the centre to its end, `ratio` the minor
  // radius over the major, `start` and `end` the parameters of the arc (0 and 2π: the whole ellipse).
  | { readonly kind: 'ellipse'; readonly center: readonly [number, number]; readonly major: readonly [number, number]; readonly ratio: number; readonly start: number; readonly end: number }
  // A cubic spline through its fit points; the control points and knots come from them (`draftEntity`).
  | { readonly kind: 'spline'; readonly fit: readonly (readonly [number, number])[]; readonly closed: boolean }
  // A surface of three or four corners.
  | { readonly kind: 'face'; readonly corners: readonly (readonly [number, number])[] };

/**
 * The layer of a PCB role (and for copper, the stack place: a negative one is the bottom-most copper layer); null when the drawing has
 * none. A pin, a pad and a pin 1 marker go on the layer of their role, whatever the current layer is.
 */
export function layerOfRole(document: CadDocument, role: PcbLayerRole, copper = -1): Layer | null {
  const roled = document.layers.entries().filter((layer) => layer.pcb?.role === role);
  if (role !== PcbLayerRole.Copper) return roled[0] ?? null;
  if (copper >= 0) return roled.find((layer) => layer.pcb?.copper === copper) ?? null;
  return roled.reduce<Layer | null>((last, layer) => (last === null || (layer.pcb?.copper ?? 0) > (last.pcb?.copper ?? 0) ? layer : last), null);
}

/** The layer a draft goes on by its PCB role, or null when it is no PCB draft or the drawing has no such layer. */
export function pcbDraftLayer(document: CadDocument, draft: Draft): Layer | null {
  if (draft.kind !== 'point' || draft.pcb === undefined) return null;
  if (draft.pcb.kind === 'wire' || draft.pcb.kind === 'bus') {
    const wires = document.layers.get(PCB_WIRE_LAYER);
    if (wires !== null) return wires;
  }
  return layerOfRole(document, pcbDraftRole(draft.pcb), draft.pcb.kind === 'pad' ? draft.pcb.copper : -1);
}

/** The entity of a PCB draft at `at`: a pin, a pad, a text or a circle for the pin 1 marker. */
function pcbEntity(draft: PcbDraft, at: XYZ): Entity {
  switch (draft.kind) {
    case 'pin':
      return Object.assign(new PcbPin(), draft.members, { location: at });
    case 'pad':
      return Object.assign(new PcbPad(), draft.members, { location: at });
    case 'text': {
      const text = new TextEntity();
      text.value = draft.value;
      text.height = draft.height;
      text.insertPoint = at;
      return text;
    }
    case 'marker': {
      const circle = new Circle();
      circle.center = at;
      circle.radius = draft.radius;
      return circle;
    }
    case 'junction':
      return Object.assign(new PcbJunction(), { location: at });
    case 'noConnect':
      return Object.assign(new PcbNoConnect(), { location: at });
    case 'label':
      return Object.assign(new PcbLabel(), draft.members, { location: at });
    case 'wire': {
      const line = new Line();
      line.startPoint = at;
      line.endPoint = new XYZ(draft.to[0], draft.to[1], 0);
      line.pcb = Object.assign(new PcbShape(), { wire: true });
      return line;
    }
    case 'bus': {
      const line = new Line();
      line.startPoint = at;
      line.endPoint = new XYZ(draft.to[0], draft.to[1], 0);
      line.pcb = Object.assign(new PcbShape(), { bus: true });
      // Drawn heavier than a wire, as every schematic editor draws a bus.
      line.lineWeight = LineWeightType.W70;
      return line;
    }
    case 'sheetSymbol':
      return Object.assign(new PcbSheetSymbol(), draft.members, { location: at });
    case 'instrument':
      return Object.assign(new PcbInstrument(), draft.members, { location: at });
  }
}

/** The library's entity for a draft, without handle, owner or layer. */
export function draftEntity(draft: Draft): Entity {
  const xyz = (p: readonly [number, number]) => new XYZ(p[0], p[1], 0);
  switch (draft.kind) {
    case 'point': {
      if (draft.pcb !== undefined) return pcbEntity(draft.pcb, xyz(draft.at));
      const point = new Point();
      point.location = xyz(draft.at);
      return point;
    }
    case 'line': {
      const line = new Line();
      line.startPoint = xyz(draft.from);
      line.endPoint = xyz(draft.to);
      return line;
    }
    case 'circle': {
      const circle = new Circle();
      circle.center = xyz(draft.center);
      circle.radius = draft.radius;
      return circle;
    }
    case 'arc': {
      const arc = new Arc();
      arc.center = xyz(draft.center);
      arc.radius = draft.radius;
      arc.startAngle = draft.start;
      arc.endAngle = draft.end;
      return arc;
    }
    case 'polyline': {
      const polyline = new LwPolyline();
      polyline.vertices = draft.vertices.map(([x, y, bulge]) => {
        const vertex = new LwPolylineVertex(new XY(x, y));
        vertex.bulge = bulge;
        return vertex;
      });
      polyline.isClosed = draft.closed;
      return polyline;
    }
    case 'ray': {
      const ray = new Ray();
      ray.startPoint = xyz(draft.from);
      ray.direction = unit(draft.direction);
      return ray;
    }
    case 'xline': {
      const xline = new XLine();
      xline.firstPoint = xyz(draft.through);
      xline.direction = unit(draft.direction);
      return xline;
    }
    case 'ellipse': {
      const ellipse = new Ellipse();
      ellipse.center = xyz(draft.center);
      ellipse.majorAxisEndPoint = xyz(draft.major);
      ellipse.radiusRatio = draft.ratio;
      ellipse.startParameter = draft.start;
      ellipse.endParameter = draft.end;
      return ellipse;
    }
    case 'spline': {
      const through = interpolateSpline(draft.fit, draft.closed);
      const spline = new Spline();
      spline.degree = through.degree;
      spline.knots = [...through.knots];
      spline.controlPoints = through.controlPoints.map((p) => xyz(p as [number, number]));
      spline.fitPoints = draft.fit.map(xyz);
      // The flags AutoCAD writes for a planar fit spline; a closed one is periodic, whose first and last control
      // points wrap (`interpolateSpline` gives it that from three points).
      const closed = draft.closed && draft.fit.length >= 3;
      spline.flags = SplineFlags.Planar | (closed ? SplineFlags.Closed | SplineFlags.Periodic : 0);
      spline.flags1 = SplineFlags1.MethodFitPoints | (closed ? SplineFlags1.Closed : 0);
      return spline;
    }
    case 'face': {
      const face = new Face3D();
      setFaceCorners(face, draft.corners.map(xyz));
      return face;
    }
  }
}

/**
 * A 3D polyline through the corners, without handle, owner or layer. Its corners and its end mark are objects with a handle of
 * their own, which {@link numberParts} gives them when the polyline is stored.
 */
export function polyline3D(corners: readonly XYZ[], closed: boolean): Polyline3D {
  const polyline = new Polyline3D();
  for (const corner of corners) {
    const vertex = new Vertex3D();
    vertex.location = corner;
    vertex.owner = polyline;
    polyline.vertices.push(vertex);
  }
  if (closed) polyline.setFlags(PolylineFlags.ClosedPolylineOrClosedPolygonMeshInM);
  polyline.seqend = new Seqend();
  polyline.seqend.owner = polyline;
  return polyline;
}

/** Gives the parts of a new 3D polyline that have no handle yet one, and its layer. Any other entity has no such parts. */
export function numberParts(entity: Entity, seed: HandleSeed): void {
  if (!(entity instanceof Polyline3D)) return;
  for (const part of [...entity.vertices, entity.seqend]) {
    if (part === null || part.handle !== 0) continue;
    part.handle = seed.take();
    part.layer = entity.layer;
  }
}

function unit(direction: readonly [number, number]): XYZ {
  const length = Math.hypot(direction[0], direction[1]);
  if (!(length > 0)) throw new Error('A direction needs a length.');
  return new XYZ(direction[0] / length, direction[1] / length, 0);
}

/** The drawing's current layer (`CLAYER`), or layer 0 when the header names none it has. */
export function currentLayer(document: CadDocument): Layer | null {
  return document.layers.get(document.header.currentLayerName) ?? document.layers.get('0');
}

/**
 * The handles of an entity's records, its own first, then every record that travels with it (an extension dictionary,
 * an insert's attributes): the records an import stores in the entity's cell, which an erase removes together (§5.37).
 */
export function entityRecordHandles(entity: Entity): string[] {
  return new PartEncoder().entity(entity, 0).map(([handle]) => handle);
}

/**
 * The command that changes members of the header (styles PRD D37): `header` is the head's header record as it stands (a
 * default header may have none: pass `undefined`), `set` the new values, `unset` the members that return to their
 * default. Its inverses restore what the header held, member by member.
 */
export function headerCommand(name: string, header: RecordObject | undefined, set: { readonly [member: string]: RecordValue }, unset: readonly string[]): Command {
  const before = header ?? { $t: 'CadHeader' };
  const restore: { [member: string]: RecordValue } = {};
  const forget: string[] = [];
  for (const member of [...Object.keys(set), ...unset]) {
    if (member in before) restore[member] = before[member];
    else forget.push(member);
  }
  return {
    name,
    operations: [{ op: 'header', set, unset }],
    inverses: [{ op: 'header', set: restore, unset: forget }],
  };
}

/** The head's document record with a header operation applied: what the next save sends, and what an export reads. */
export function headerWith(document: RecordObject, operation: HeaderOperation): RecordObject {
  const header: RecordObject = { ...((document['header'] as RecordObject | undefined) ?? { $t: 'CadHeader' }), ...operation.set };
  for (const member of operation.unset) delete header[member];
  return { ...document, header };
}

/**
 * What another tab's save changed in the header (multi-board PRD F27): `before` is this tab's header record, `after` the saved one's.
 * Null when nothing did. The handle seed is left out: each tab counts its own, and raises it to the other's (`HandleSeed.raise`).
 */
export function headerChange(before: RecordObject | undefined, after: RecordObject | undefined): HeaderOperation | null {
  const was = before ?? { $t: 'CadHeader' };
  const is = after ?? { $t: 'CadHeader' };
  const own = (member: string): boolean => member !== '$t' && member !== 'handleSeed';
  const set: { [member: string]: RecordValue } = {};
  for (const member of Object.keys(is)) {
    if (own(member) && JSON.stringify(is[member]) !== JSON.stringify(was[member])) set[member] = is[member];
  }
  const unset = Object.keys(was).filter((member) => own(member) && !(member in is));
  return Object.keys(set).length + unset.length === 0 ? null : { op: 'header', set, unset };
}

/**
 * The command that erases entities (§5.37): each group is an entity's records as they stand (`entityRecordHandles`),
 * its own first. Its operations remove them; its inverses put the same records back, each group together, so the
 * entity returns to its place and its draw order.
 */
export function eraseCommand(name: string, groups: readonly (readonly (readonly [string, RecordObject])[])[]): Command {
  const operations: Operation[] = [];
  const inverses: Operation[] = [];
  for (const group of groups) {
    for (const [handle, record] of group) {
      operations.push({ op: 'remove', handle });
      inverses.push({ op: 'put', handle, record });
    }
  }
  return { name, operations, inverses };
}

/**
 * The command that changes entities in place (§5.37): each pair is an entity's records as they stand (its own first)
 * and the entity changed, a detached copy with the same handle (`PartialDocument.detached`). Its operations put the
 * changed entity's records at the old place, which keeps its draw order, and remove any old record it no longer has;
 * its inverses take away what it added and put the old records back.
 */
export function replaceCommand(name: string, pairs: readonly { readonly records: readonly (readonly [string, RecordObject])[]; readonly entity: Entity }[]): Command {
  const encoder = new PartEncoder();
  const operations: Operation[] = [];
  const inverses: Operation[] = [];
  for (const { records, entity } of pairs) {
    const place = records[0]?.[1]['$k'];
    if (typeof place !== 'number') throw new Error(`The record ${records[0]?.[0]} is no entity at a place.`);
    const changed = encoder.entity(entity, place);
    const now = new Set(changed.map(([handle]) => handle));
    const before = new Set(records.map(([handle]) => handle));
    for (const [handle, record] of changed) operations.push({ op: 'put', handle, record });
    for (const [handle] of records) if (!now.has(handle)) operations.push({ op: 'remove', handle });
    for (const [handle] of changed) if (!before.has(handle)) inverses.push({ op: 'remove', handle });
    for (const [handle, record] of records) inverses.push({ op: 'put', handle, record });
  }
  return { name, operations, inverses };
}

/**
 * The command that adds entities which have their handles, owners and layers already (COPY's copies, §5.37), each at
 * the place above everything (2⁴⁰ + its handle). Its operations put each entity's records (with what travels with
 * it); its inverses remove them.
 */
export function newEntitiesCommand(name: string, entities: readonly Entity[]): Command {
  const encoder = new PartEncoder();
  const operations: Operation[] = [];
  const inverses: Operation[] = [];
  for (const entity of entities) {
    for (const [handle, record] of encoder.entity(entity, newPlace(entity.handle))) {
      operations.push({ op: 'put', handle, record });
      inverses.push({ op: 'remove', handle });
    }
  }
  // The last record goes first. Turned around once: `unshift` for each would move the whole list for every record, which
  // took minutes for the 400,000 records of 100,000 points (surveying PRD S2).
  return { name, operations, inverses: inverses.reverse() };
}

/**
 * The command that adds entities to a block record (model space, a layout, a block): each takes the next handle and the
 * place above everything (2⁴⁰ + its handle), on `layer`, colour, linetype and lineweight ByLayer. Its operations put
 * each entity's records (with what travels with it); its inverses remove them.
 */
export function addEntitiesCommand(name: string, entities: readonly Entity[], owner: BlockRecord, layer: Layer | null, seed: HandleSeed): Command {
  for (const entity of entities) {
    entity.handle = seed.take();
    entity.owner = owner;
    entity.layer = layer;
    numberParts(entity, seed);
  }
  return newEntitiesCommand(name, entities);
}
