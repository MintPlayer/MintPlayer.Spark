import { signal, untracked } from '@angular/core';
import type { Vec2 } from '@mintplayer/mercator-core';
import { cssMapper, worldAt } from '@mintplayer/mercator-render';
import { GaugeKind } from '@mintplayer/mercator-simulation';
import type { SketchElements, SketchView } from '../sketch-view';
import { amount, beside } from './amounts';
import type { SimulationDesk } from './simulation-desk';
import type { SheetBox, SimulatedInstrument, SimulatedPart, SimulatedPin, SimulatedWire } from './simulation-input';
import { markText } from './simulation-words';

// A run on the sheets (docs/mercator_simulation_PRD.md D11 to D13): the voltages beside the nets, the wires in the colour of theirs, the currents as moving
// dots, what the user measures by clicking, and the switches and sliders. It draws on a canvas of its own over each sheet, and takes the presses that
// start on a wire, a pin or something to operate; with Shift, Ctrl or a running command they are the drawing's, as every other press is.

/** How near a press must be, in CSS pixels, with a mouse and with a finger. */
const NEAR = { mouse: 7, touch: 18 };
/** A press that moves less than this is a click. */
const SLOP = 5;
const DOT_SPACING = 16;
/** Currents below this don't move: the engine's rounding, and what a voltmeter lets through. */
const LEAST_AMPERE = 1e-7;

export type SheetHit =
  | { readonly on: 'pin'; readonly pin: SimulatedPin }
  | { readonly on: 'part'; readonly part: SimulatedPart; readonly box: SheetBox }
  | { readonly on: 'wire'; readonly wire: SimulatedWire };

const distanceTo = ([x0, y0, x1, y1]: SimulatedWire['ends'], [x, y]: Vec2): number => {
  const [dx, dy] = [x1 - x0, y1 - y0];
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / length));
  return Math.hypot(x0 + t * dx - x, y0 + t * dy - y);
};

/** The instrument whose drawing is at a point of a sheet, or within `reach` of it. */
export function instrumentAt(instruments: readonly SimulatedInstrument[], owner: string, [x, y]: Vec2, reach: number): SimulatedInstrument | null {
  const at = (more: number) =>
    instruments.find(({ owner: own, box }) => own === owner && x >= box[0] - more && x <= box[2] + more && y >= box[1] - more && y <= box[3] + more) ?? null;
  return at(0) ?? at(reach);
}

/** Two taps on one instrument within this many ms open its window. */
const TWICE = 450;

/** Finds the second of two taps on one instrument: a phone's browser sends no `dblclick` of its own on a canvas that keeps its touches. */
export class InstrumentTaps {
  private last: { readonly handle: string; readonly when: number } | null = null;
  second(handle: string | null, when: number): boolean {
    const twice = handle !== null && this.last?.handle === handle && when - this.last.when <= TWICE;
    this.last = handle === null || twice ? null : { handle, when };
    return twice;
  }
}

/** What of the circuit is at a point of a sheet. A pin goes before its part, unless the middle of the part is nearer, and a switch before the wire that ends
 * at it. On an instrument it is nothing: a press there is the instrument's, however near a finger is to its wires. */
export function hitAt(desk: Pick<SimulationDesk, 'input' | 'operable'>, owner: string, at: Vec2, reach: number): SheetHit | null {
  const input = desk.input();
  if (input === null || instrumentAt(input.instruments, owner, at, 0) !== null) return null;
  const nearest = <T>(all: readonly T[], distance: (one: T) => number, most: number): T | null => {
    let [found, least]: [T | null, number] = [null, most];
    for (const one of all) {
      const d = distance(one);
      if (d <= least) [found, least] = [one, d];
    }
    return found;
  };
  // A pin's end is where its wire begins: only close to it is it the pin that is meant.
  const pin = nearest(input.pins, (each) => (each.owner === owner ? Math.hypot(each.x - at[0], each.y - at[1]) : Infinity), reach * 0.7);
  const toPin = pin === null ? Infinity : Math.hypot(pin.x - at[0], pin.y - at[1]);
  for (const part of desk.operable()) {
    for (const { owner: own, box } of part.places) {
      if (own === owner && at[0] >= box[0] - reach / 2 && at[0] <= box[2] + reach / 2 && at[1] >= box[1] - reach / 2 && at[1] <= box[3] + reach / 2) {
        // On a small symbol a finger reaches the pins from anywhere.
        if (Math.hypot((box[0] + box[2]) / 2 - at[0], (box[1] + box[3]) / 2 - at[1]) < toPin) return { on: 'part', part, box };
      }
    }
  }
  if (pin !== null) return { on: 'pin', pin };
  const wire = nearest(input.wires, (each) => (each.owner === owner && each.net >= 0 ? distanceTo(each.ends, at) : Infinity), reach);
  return wire === null ? null : { on: 'wire', wire };
}

/** A voltage's colour between the lowest and the highest there are: blue below ground, grey at it, red above. */
export function voltColor(volt: number, low: number, high: number): string {
  const most = Math.max(Math.abs(low), Math.abs(high), 1e-6);
  const share = Math.max(-1, Math.min(1, volt / most));
  // Up steeply from nothing, so that 0.6 V beside 12 V is not grey.
  const strength = Math.sqrt(Math.abs(share));
  const mix = (from: number, to: number): number => Math.round(from + (to - from) * strength);
  return share >= 0 ? `rgb(${mix(130, 230)} ${mix(130, 60)} ${mix(130, 30)})` : `rgb(${mix(130, 40)} ${mix(130, 110)} ${mix(130, 235)})`;
}

interface Drag {
  readonly sketch: SketchView;
  readonly pointer: number;
  readonly from: readonly [number, number];
  readonly start: Vec2;
  readonly hit: SheetHit;
  readonly position: number;
  moved: boolean;
  to: Vec2;
}

/** The slider beside a potentiometer on a sheet, and where its top's middle stands, in CSS pixels. */
export interface SheetKnob {
  readonly sketch: SketchView;
  readonly part: number;
  readonly box: SheetBox;
  readonly x: number;
  readonly y: number;
}
/** Under the symbol and what is written there of its position. */
const KNOB_BELOW = 24;
/** So long it stays when the mouse has left, in ms: enough to go from the symbol to the slider. */
const KNOB_STAYS = 450;

export interface SimulationSheetsHost {
  readonly desk: SimulationDesk;
  /** Whether a press may be the simulation's: this sketch is the active one, and no command runs. */
  idle(sketch: SketchView): boolean;
  text(key: string): string;
  language(): string;
}

export class SimulationSheets {
  private readonly canvases = new Map<SketchView, HTMLCanvasElement>();
  private drag: Drag | null = null;
  /** How far the dots of each piece have gone, in CSS pixels, and when they last moved. */
  private readonly gone = new Map<number, number>();
  private last = 0;
  private readonly still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  private readonly shownKnob = signal<SheetKnob | null>(null);
  /** The slider that is shown (D13): with the mouse over a potentiometer, or after a tap on it. */
  readonly knob = this.shownKnob.asReadonly();
  private leaving: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly host: SimulationSheetsHost) {}

  get desk(): SimulationDesk {
    return this.host.desk;
  }

  keepKnob(): void {
    clearTimeout(this.leaving);
    this.leaving = undefined;
  }

  leaveKnob(): void {
    if (this.shownKnob() === null || this.leaving !== undefined) return;
    this.leaving = setTimeout(() => this.hideKnob(), KNOB_STAYS);
  }

  private hideKnob(): void {
    this.keepKnob();
    this.shownKnob.set(null);
  }

  private showKnob(sketch: SketchView, part: number, box: SheetBox): void {
    this.keepKnob();
    const [x, y] = cssMapper(sketch.getView(), sketch.elements!.canvas)([(box[0] + box[2]) / 2, box[1]]);
    const before = untracked(this.shownKnob);
    if (before?.sketch === sketch && before.part === part && before.x === x && before.y === y + KNOB_BELOW) return;
    this.shownKnob.set({ sketch, part, box, x, y: y + KNOB_BELOW });
  }

  /** The mouse over the sheet, with no button down. */
  private over(sketch: SketchView, e: PointerEvent): void {
    if (e.pointerType !== 'mouse' || e.buttons !== 0 || e.target !== sketch.elements?.canvas || !this.host.desk.active()) return;
    const { world, unit } = this.pointOf(sketch, e);
    const hit = this.host.idle(sketch) ? hitAt(this.host.desk, sketch.layout?.owner ?? '', world, NEAR.mouse * unit) : null;
    if (hit?.on === 'part' && hit.part.operated === 'slider') this.showKnob(sketch, hit.part.id, hit.box);
    else this.leaveKnob();
  }

  /** A sheet's canvas is on the page, until what this answers is called. */
  shown(sketch: SketchView, canvas: HTMLCanvasElement): () => void {
    this.canvases.set(sketch, canvas);
    this.draw(sketch);
    return () => {
      if (this.canvases.get(sketch) === canvas) this.canvases.delete(sketch);
    };
  }

  attach(sketch: SketchView, { host }: SketchElements): () => void {
    const stop = new AbortController();
    const options = { capture: true, signal: stop.signal };
    host.addEventListener('pointerdown', (e) => this.down(sketch, e), options);
    host.addEventListener('pointermove', (e) => this.move(sketch, e), options);
    host.addEventListener('pointerup', (e) => this.up(sketch, e), options);
    host.addEventListener('pointercancel', () => this.cancel(), options);
    host.addEventListener('keydown', (e) => this.key(sketch, e), options);
    return () => {
      stop.abort();
      if (this.drag?.sketch === sketch) this.drag = null;
    };
  }

  // ---- Presses ----

  private pointOf(sketch: SketchView, e: { clientX: number; clientY: number }): { css: readonly [number, number]; world: Vec2; unit: number } {
    const { canvas } = sketch.elements!;
    const rect = canvas.getBoundingClientRect();
    const css: [number, number] = [e.clientX - rect.left, e.clientY - rect.top];
    const view = sketch.getView();
    const ratio = canvas.clientWidth === 0 ? 1 : canvas.width / canvas.clientWidth;
    return { css, world: worldAt(view, canvas, css), unit: view.pixel * ratio };
  }

  private down(sketch: SketchView, e: PointerEvent): void {
    const { desk } = this.host;
    // A press beside it puts it away; one on its potentiometer shows it again.
    if (e.target === sketch.elements?.canvas) this.hideKnob();
    if (!e.isPrimary || e.button !== 0 || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!desk.active() || e.target !== sketch.elements?.canvas || !this.host.idle(sketch)) return;
    const { css, world, unit } = this.pointOf(sketch, e);
    const hit = hitAt(desk, sketch.layout?.owner ?? '', world, (e.pointerType === 'mouse' ? NEAR.mouse : NEAR.touch) * unit);
    if (hit === null) return;
    this.take(e);
    sketch.elements?.host.setPointerCapture?.(e.pointerId);
    this.drag = { sketch, pointer: e.pointerId, from: css, start: world, hit, position: hit.on === 'part' ? desk.positionOf(hit.part) : 0, moved: false, to: world };
  }

  private move(sketch: SketchView, e: PointerEvent): void {
    const drag = this.drag;
    if (drag === null) this.over(sketch, e);
    if (drag === null || drag.sketch !== sketch || drag.pointer !== e.pointerId) return;
    this.take(e);
    const { css, world } = this.pointOf(sketch, e);
    if (!drag.moved && Math.hypot(css[0] - drag.from[0], css[1] - drag.from[1]) < SLOP) return;
    drag.moved = true;
    drag.to = world;
    if (drag.hit.on === 'part' && drag.hit.part.operated === 'slider') {
      const { box, part } = drag.hit;
      // The whole way of the slider is as long as the symbol, sideways or up.
      const size = Math.max(box[2] - box[0], box[3] - box[1], 1e-6);
      const way = world[0] - drag.start[0] + (world[1] - drag.start[1]);
      this.host.desk.operate(part, Math.max(0, Math.min(1, drag.position + way / size)));
    }
    this.draw(sketch);
  }

  private up(sketch: SketchView, e: PointerEvent): void {
    const drag = this.drag;
    if (drag === null || drag.sketch !== sketch || drag.pointer !== e.pointerId) return;
    this.take(e);
    this.drag = null;
    const { desk } = this.host;
    const owner = sketch.layout?.owner ?? '';
    const { hit } = drag;
    if (hit.on === 'part') {
      if (hit.part.operated === 'slider') this.showKnob(sketch, hit.part.id, hit.box);
      else if (!drag.moved) desk.operate(hit.part, desk.positionOf(hit.part) > 0.5 ? 0 : 1);
    } else if (!drag.moved) {
      if (hit.on === 'pin') desk.mark({ kind: GaugeKind.Pin, a: hit.pin.id, b: -1 }, { owner, x: hit.pin.x, y: hit.pin.y });
      else desk.mark({ kind: GaugeKind.Volt, a: hit.wire.net, b: -1 }, { owner, x: drag.start[0], y: drag.start[1] });
    } else {
      const { world, unit } = this.pointOf(sketch, e);
      const end = hitAt(desk, owner, world, (e.pointerType === 'mouse' ? NEAR.mouse : NEAR.touch) * unit);
      const [a, b] = [netOf(hit), end === null ? -1 : netOf(end)];
      if (a >= 0 && b >= 0 && a !== b) desk.mark({ kind: GaugeKind.Volt, a, b }, { owner, x: (drag.start[0] + world[0]) / 2, y: (drag.start[1] + world[1]) / 2 });
    }
    this.draw(sketch);
  }

  private cancel(): void {
    const sketch = this.drag?.sketch;
    this.drag = null;
    if (sketch !== undefined) this.draw(sketch);
  }

  private key(sketch: SketchView, e: KeyboardEvent): void {
    if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1 || e.target !== sketch.elements?.canvas || !this.host.idle(sketch)) return;
    if (this.host.desk.key(e.key)) this.take(e);
  }

  private take(e: Event): void {
    e.stopPropagation();
    e.preventDefault();
  }

  // ---- The drawing ----

  drawAll(): void {
    for (const sketch of this.canvases.keys()) this.draw(sketch);
  }

  draw(sketch: SketchView): void {
    const canvas = this.canvases.get(sketch);
    const context = canvas?.getContext('2d') ?? null;
    if (canvas === undefined || context === null || !sketch.isShown()) return;
    const ratio = window.devicePixelRatio || 1;
    const [width, height] = [canvas.clientWidth, canvas.clientHeight];
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    const { desk } = this.host;
    const [input, seen, owner] = [desk.input(), desk.seen(), sketch.layout?.owner];
    const knob = untracked(this.shownKnob);
    if (!desk.active() || input === null || seen === null || owner === undefined) {
      if (knob?.sketch === sketch) this.hideKnob();
      return;
    }
    // The sheet may have been moved or zoomed under it.
    if (knob?.sketch === sketch && this.leaving === undefined) this.showKnob(sketch, knob.part, knob.box);
    const css = cssMapper(sketch.getView(), sketch.elements!.canvas);
    const view = desk.view();
    context.lineCap = 'round';
    if (view.colors && seen.volts.length > 0) {
      const [low, high] = [seen.volts.reduce((a, b) => Math.min(a, b), 0), seen.volts.reduce((a, b) => Math.max(a, b), 0)];
      context.lineWidth = 3;
      for (const wire of input.wires) {
        if (wire.owner !== owner || wire.net < 0) continue;
        const [from, to] = [css([wire.ends[0], wire.ends[1]]), css([wire.ends[2], wire.ends[3]])];
        context.strokeStyle = voltColor(seen.volts[wire.net], low, high);
        context.beginPath();
        context.moveTo(from[0], from[1]);
        context.lineTo(to[0], to[1]);
        context.stroke();
      }
    }
    if (view.dots) this.dots(context, owner, css);
    context.font = '600 12px system-ui, sans-serif';
    context.textBaseline = 'middle';
    const inside = ([x, y]: readonly [number, number]): boolean => x > -100 && y > -20 && x < width + 100 && y < height + 20;
    // Zoomed out they would cover each other and the circuit. What the user measured goes first, then what can be operated, then the voltages; one that
    // finds its place taken is left out.
    const taken: Room[] = [];
    const label = (text: string, x: number, y: number, fill: string): void => {
      const half = context.measureText(text).width / 2 + 5;
      const room: Room = [x - half, y - 9, x + half, y + 9];
      if (taken.some(([x0, y0, x1, y1]) => room[0] < x1 && room[2] > x0 && room[1] < y1 && room[3] > y0)) return;
      taken.push(room);
      pill(context, text, room, fill, '#ffffff');
    };
    const measured = desk.answers().get('marks');
    desk.marks().forEach((mark, i) => {
      if (mark.owner !== owner) return;
      const place = css([mark.x, mark.y]);
      const trace = measured?.answer === 'traces' ? measured.traces[i] : undefined;
      context.fillStyle = '#b35c00';
      context.beginPath();
      context.arc(place[0], place[1], 4, 0, 2 * Math.PI);
      context.fill();
      label(trace === undefined ? '…' : markText(trace.measured, mark.unit, this.host.language()), place[0], place[1] - 16, '#b35c00');
    });
    for (const part of desk.operable()) {
      for (const { owner: own, box } of part.places) {
        if (own !== owner) continue;
        const place = css([(box[0] + box[2]) / 2, box[1]]);
        const position = desk.positionOf(part);
        const state = part.operated === 'slider' ? `${Math.round(position * 100)} %` : this.host.text(part.operated === 'change' ? (position > 0.5 ? 'app.simSecond' : 'app.simFirst') : position > 0.5 ? 'app.simClosed' : 'app.simOpen');
        const key = part.settings['key'] ?? '';
        if (inside(place)) label(key === '' ? state : `${state} [${key.toUpperCase()}]`, place[0], place[1] + 12, '#4b3a8f');
      }
    }
    if (view.volts && seen.volts.length > 0) {
      const most = [...seen.volts, ...seen.low, ...seen.high].reduce((size, volt) => Math.max(size, Math.abs(volt)), 0);
      for (const [net, at] of this.places(owner)) {
        const place = css(at);
        if (!inside(place)) continue;
        const range = desk.range(net);
        const text = (range ?? [seen.volts[net]]).map((volt) => amount(beside(volt, most), 'V', 3, this.host.language())).join(' … ');
        label(text, place[0], place[1] - 11, '#0b5d3b');
      }
    }
    const drag = this.drag;
    if (drag?.moved === true && drag.sketch === sketch && drag.hit.on !== 'part') {
      const [from, to] = [css(drag.start), css(drag.to)];
      context.strokeStyle = '#b35c00';
      context.lineWidth = 2;
      context.setLineDash([5, 4]);
      context.beginPath();
      context.moveTo(from[0], from[1]);
      context.lineTo(to[0], to[1]);
      context.stroke();
      context.setLineDash([]);
    }
  }

  /** Where each net's voltage stands on a sheet: at the middle of its longest wire. */
  private places(owner: string): ReadonlyMap<number, Vec2> {
    const input = this.host.desk.input();
    if (input === null) return new Map();
    let known = this.placed.get(input);
    if (known === undefined) this.placed.set(input, (known = new Map()));
    const found = known.get(owner);
    if (found !== undefined) return found;
    const longest = new Map<number, { length: number; at: Vec2 }>();
    for (const { owner: own, net, ends } of input.wires) {
      if (own !== owner || net < 0) continue;
      const length = Math.hypot(ends[2] - ends[0], ends[3] - ends[1]);
      if (length > (longest.get(net)?.length ?? -1)) longest.set(net, { length, at: [(ends[0] + ends[2]) / 2, (ends[1] + ends[3]) / 2] });
    }
    const places = new Map([...longest].map(([net, { at }]) => [net, at] as const));
    known.set(owner, places);
    return places;
  }
  private readonly placed = new WeakMap<object, Map<string, ReadonlyMap<number, Vec2>>>();

  private dots(context: CanvasRenderingContext2D, owner: string, css: (at: Vec2) => readonly [number, number]): void {
    const flow = this.host.desk.flow();
    if (flow === null) return;
    const now = performance.now();
    const passed = this.host.desk.phase() === 'running' ? Math.min(0.1, (now - this.last) / 1000) : 0;
    this.last = now;
    context.fillStyle = '#e0a100';
    flow.pieces.forEach((piece, i) => {
      const ampere = flow.currents[i];
      const size = Math.abs(ampere);
      if (size < LEAST_AMPERE) return;
      // Ten times the current is a step faster, or a microampere beside an ampere would stand still.
      const speed = 12 + 14 * Math.max(0, Math.log10(size / LEAST_AMPERE));
      const gone = ((this.gone.get(i) ?? 0) + Math.sign(ampere) * (this.still ? 0 : speed * passed)) % DOT_SPACING;
      this.gone.set(i, gone);
      if (piece.owner !== owner) return;
      const [from, to] = [css([piece.ends[0], piece.ends[1]]), css([piece.ends[2], piece.ends[3]])];
      const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
      if (length < 4 || length > 20000) return;
      const [ux, uy] = [((to[0] - from[0]) / length) * Math.sign(ampere), ((to[1] - from[1]) / length) * Math.sign(ampere)];
      for (let at = (gone + DOT_SPACING) % DOT_SPACING; at < length; at += DOT_SPACING) {
        const [x, y] = [from[0] + ((to[0] - from[0]) * at) / length, from[1] + ((to[1] - from[1]) * at) / length];
        context.beginPath();
        if (this.still) {
          // Without movement, arrows say which way.
          context.moveTo(x + 5 * ux, y + 5 * uy);
          context.lineTo(x - 3 * ux - 3 * uy, y - 3 * uy + 3 * ux);
          context.lineTo(x - 3 * ux + 3 * uy, y - 3 * uy - 3 * ux);
        } else context.arc(x, y, 2.5, 0, 2 * Math.PI);
        context.fill();
      }
    });
  }
}

const netOf = (hit: SheetHit): number => (hit.on === 'wire' ? hit.wire.net : hit.on === 'pin' ? hit.pin.net : -1);

/** What a label covers: least x and y, greatest x and y. */
type Room = readonly [number, number, number, number];

function pill(context: CanvasRenderingContext2D, text: string, [x0, y0, x1, y1]: Room, fill: string, ink: string): void {
  context.fillStyle = fill;
  context.beginPath();
  context.roundRect(x0, y0, x1 - x0, y1 - y0, 5);
  context.fill();
  context.fillStyle = ink;
  context.textAlign = 'center';
  context.fillText(text, (x0 + x1) / 2, (y0 + y1) / 2 + 0.5);
}
