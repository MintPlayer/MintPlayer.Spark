import { PcbLayerRole, pinDirection, type Draft, type PcbDraft, type PcbPad, type PcbPin } from '@mintplayer/mercator-cad';
import type { Vec2 } from '@mintplayer/mercator-core';
import { isPoint, type CommandOption, type CommandRun } from './command-session';
import type { DraftingCommand } from './drafting-commands';
import { body3dCommand } from './pcb-body3d';

// The tools of a symbol and of a footprint drawing (docs/mercator_pcb_PRD.md §5.4 L6, D10, D18, D19): a pin, a pad, the placeholders
// and the pin 1 marker. Each draws its entity through a point draft that carries a `PcbDraft`, so it is one undoable command like any
// shape. The forms for a pin's and a pad's members are the page's (`PCB_PIN_DIALOG`, `PCB_PAD_DIALOG`).

/** The form a Pin asks, by the name the page knows it by. */
export const PCB_PIN_DIALOG = 'pcbPin';
/** The form a Pad asks. */
export const PCB_PAD_DIALOG = 'pcbPad';

/** Pins always snap to the schematic grid, 50 mil (D10). */
export const PIN_GRID = 1.27;
/** A footprint's default grid, in mm (D10). */
export const FOOTPRINT_GRID = 0.05;
/** The grids a footprint offers (D10), in mm. */
export const FOOTPRINT_GRIDS: readonly number[] = [0.05, 0.1, 0.25, 0.5, 1.27];

/** What the Pin form answers: the pin's members, and its place's grid is always {@link PIN_GRID}. */
export interface PcbPinChoice {
  readonly number: string;
  readonly name: string;
  readonly pinType: PcbPin['pinType'];
  /** In mm. */
  readonly length: number;
  /** The direction from the body to the pin's free end, in radians. */
  readonly rotation: number;
}

/** What the Pad form answers: the pad's members but its place, and the grid its place snaps to (0 for none). */
export interface PcbPadChoice {
  readonly grid: number;
  readonly members: Partial<Omit<PcbPad, 'location'>>;
}

/** The placeholders a symbol or a footprint holds (D19), which the placed part fills in. */
export const PCB_PLACEHOLDERS: readonly string[] = ['{Designator}', '{Value}'];

const option = (key: string, alias: string): CommandOption => ({ key, alias });

/** A point on a grid of `step` (0: where it is). */
export const onGrid = (point: Vec2, step: number): Vec2 => (step > 0 ? [Math.round(point[0] / step) * step, Math.round(point[1] / step) * step] : point);

/** The pin's free end: where a wire joins. */
export const pinEnd = (location: Vec2, rotation: number, length: number): Vec2 => {
  const [dx, dy] = pinDirection(rotation);
  return [location[0] + dx * length, location[1] + dy * length];
};

/** Whether a value lies on a grid, within a nanometre (the document keeps 1 nm, D10). */
export const isOnGrid = (value: number, step: number): boolean => {
  const steps = value / step;
  return Math.abs(steps - Math.round(steps)) * step < 1e-6;
};

/** The pins whose free end is off the 50 mil grid, as the check lists them. */
export interface PinOffGrid {
  readonly number: string;
  readonly name: string;
  readonly x: number;
  readonly y: number;
}

/** The pins of `pins` whose free end is off the grid of `step` mm. */
export function pinsOffGrid(pins: readonly { number: string; name: string; location: { x: number; y: number }; rotation: number; length: number }[], step = PIN_GRID): PinOffGrid[] {
  const off: PinOffGrid[] = [];
  for (const pin of pins) {
    const [x, y] = pinEnd([pin.location.x, pin.location.y], pin.rotation, pin.length);
    if (!isOnGrid(x, step) || !isOnGrid(y, step)) off.push({ number: pin.number, name: pin.name, x, y });
  }
  return off;
}

/** The number after `current`: a whole number plus one, a name with a trailing number (`A9`) its number plus one, else the same. */
export function nextNumber(current: string): string {
  const tail = /^(.*?)(\d+)$/u.exec(current);
  return tail === null ? current : `${tail[1]}${String(Number(tail[2]) + 1).padStart(tail[2].length, '0')}`;
}

const point = (at: Vec2, pcb: PcbDraft): Draft => ({ kind: 'point', at: [at[0], at[1]], pcb });

/** PCBPIN: asks the pin's members, then places one at each point, on the 50 mil grid, numbering on. Enter ends. */
const pin: CommandRun = async (io) => {
  let choice: PcbPinChoice | null = await io.dialog<PcbPinChoice>({ prompt: 'pcbPin', dialog: PCB_PIN_DIALOG });
  if (choice === null) return;
  for (;;) {
    const current: PcbPinChoice = choice;
    const answer = await io.point({
      prompt: 'pcbPinAt',
      indicates: true,
      enter: true,
      preview: (cursor) => {
        const at = onGrid(cursor, PIN_GRID);
        return [{ kind: 'line', from: at, to: pinEnd(at, current.rotation, current.length) }];
      },
    });
    if (!isPoint(answer)) return;
    const at = onGrid(answer, PIN_GRID);
    io.draw('pcbPin', [point(at, { kind: 'pin', members: { number: current.number, name: current.name, pinType: current.pinType, rotation: current.rotation, length: current.length } })]);
    choice = { ...current, number: nextNumber(current.number) };
  }
};

/** PCBPAD: asks the pad's members (kind, shape, stack, expansions), then places one at each point, numbering on. Enter ends. */
const pad: CommandRun = async (io) => {
  let choice: PcbPadChoice | null = await io.dialog<PcbPadChoice>({ prompt: 'pcbPad', dialog: PCB_PAD_DIALOG });
  if (choice === null) return;
  for (;;) {
    const current: PcbPadChoice = choice;
    const answer = await io.point({ prompt: 'pcbPadAt', enter: true });
    if (!isPoint(answer)) return;
    // A bottom pad goes on the bottom copper layer (`copper: -1`), any other on the top one.
    const bottom = current.members.bottom === true;
    io.draw('pcbPad', [point(onGrid(answer, current.grid), { kind: 'pad', members: current.members, copper: bottom ? -1 : 0 })]);
    choice = { ...current, members: { ...current.members, number: nextNumber(current.members.number ?? '1') } };
  }
};

const DESIGNATOR = option('designator', 'D');
const VALUE = option('value', 'V');

/** PCBPLACEHOLDER: a text `{Designator}` or `{Value}` at a point, which the placed part fills in (D19). Enter ends. */
const placeholder: CommandRun = async (io) => {
  const which = await io.choice({ prompt: 'pcbPlaceholder', options: [DESIGNATOR, VALUE], default: 'designator' });
  if (which === null) return;
  const value = PCB_PLACEHOLDERS[which === 'value' ? 1 : 0];
  for (;;) {
    const answer = await io.point({ prompt: 'pcbPlaceholderAt', enter: true });
    if (!isPoint(answer)) return;
    io.draw('pcbPlaceholder', [point(answer, { kind: 'text', value, height: 1.27, role: PcbLayerRole.Schematic })]);
  }
};

/** The pin 1 marker's radius, in mm. */
export const PIN1_MARKER_RADIUS = 0.25;

/** PCBPIN1: the pin 1 marker, a small circle on the top silk (D7), at a point. */
const pin1: CommandRun = async (io) => {
  const answer = await io.point({ prompt: 'pcbPin1At', enter: true });
  if (!isPoint(answer)) return;
  io.draw('pcbPin1', [point(answer, { kind: 'marker', radius: PIN1_MARKER_RADIUS })]);
};

/** The commands of the PCB part drawings (the page shows each in its own kind only: `PCB_PART_TOOLS`). */
export const PCB_COMMANDS: readonly DraftingCommand[] = [
  { id: 'pcbPin', group: 'draw', aliases: ['PIN'], run: pin },
  { id: 'pcbPad', group: 'draw', aliases: ['PAD'], run: pad },
  { id: 'pcbPlaceholder', group: 'draw', aliases: ['PLACEHOLDER'], run: placeholder },
  { id: 'pcbPin1', group: 'draw', aliases: ['PIN1'], run: pin1 },
  // §5.10 T6: the footprint's 3D body.
  { id: 'pcbBody3d', group: 'draw', aliases: ['BODY3D'], run: body3dCommand },
];

/** The page's own check, which lists the pins off the grid (it reads the drawing's pins from the worker). */
export const PCB_PINS_ON_GRID = 'pcbPinsOnGrid';

/** Which tools each part kind shows (the others are hidden there), by the drawing kind. A design shows none: its tools come with P2. */
export const PCB_PART_TOOLS: Readonly<Record<'PcbSymbol' | 'PcbFootprint', readonly string[]>> = {
  PcbSymbol: ['pcbPin', 'pcbPlaceholder', PCB_PINS_ON_GRID],
  PcbFootprint: ['pcbPad', 'pcbPlaceholder', 'pcbPin1', 'pcbBody3d'],
};

/** Every PCB part tool: hidden in any other kind of drawing. */
export const PCB_PART_TOOL_IDS: ReadonlySet<string> = new Set([...PCB_PART_TOOLS.PcbSymbol, ...PCB_PART_TOOLS.PcbFootprint]);
