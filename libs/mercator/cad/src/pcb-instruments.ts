import { PcbParameter } from './generated/pcb/pcb';
import { PcbInstrumentKind, type PcbInstrument } from './generated/pcb/pcbentities';

// The instruments of the simulation on a sheet (docs/mercator_simulation_PRD.md D2, D4, D7): where their terminals are, what each looks like, and
// what they are for the board, which is nothing, or a wire where a current goes through one.

/** What a multimeter measures (D4). */
export type MeterFunction = 'voltDc' | 'voltAc' | 'ampereDc' | 'ampereAc' | 'ohm';
export const METER_FUNCTIONS: readonly MeterFunction[] = ['voltDc', 'voltAc', 'ampereDc', 'ampereAc', 'ohm'];

/** The settings each kind has, with their usual value. A setting that is not here is nothing of the kind's. */
export const INSTRUMENT_SETTINGS: Readonly<Record<PcbInstrumentKind, Readonly<Record<string, string>>>> = {
  [PcbInstrumentKind.Supply]: { volt: '5V' },
  [PcbInstrumentKind.Multimeter]: { function: 'voltDc' },
  [PcbInstrumentKind.Probe]: {},
  [PcbInstrumentKind.Oscilloscope]: { channels: '2', time: '1ms', voltA: '1V', voltB: '1V', voltC: '1V', voltD: '1V', offsetA: '0V', offsetB: '0V', offsetC: '0V', offsetD: '0V', trigger: 'A', level: '0V', slope: 'rising', mode: 'auto', view: 'time' },
  [PcbInstrumentKind.Generator]: { wave: 'sine', frequency: '1kHz', volt: '1V', offset: '0V', duty: '50' },
  [PcbInstrumentKind.Source]: { wave: 'sine', frequency: '50Hz', volt: '10V', offset: '0V', duty: '50' },
  [PcbInstrumentKind.Bode]: { from: '10Hz', to: '1MHz' },
  [PcbInstrumentKind.Wattmeter]: {},
  [PcbInstrumentKind.LogicAnalyser]: { time: '1ms', level: '2.5V' },
  [PcbInstrumentKind.Clock]: { frequency: '1kHz', volt: '5V', duty: '50' },
  [PcbInstrumentKind.WordGenerator]: { frequency: '1kHz', volt: '5V', words: '' },
};

/** What an instrument's designator starts with. */
export const INSTRUMENT_PREFIX: Readonly<Record<PcbInstrumentKind, string>> = {
  [PcbInstrumentKind.Supply]: 'VS',
  [PcbInstrumentKind.Multimeter]: 'XMM',
  [PcbInstrumentKind.Probe]: 'XP',
  [PcbInstrumentKind.Oscilloscope]: 'XSC',
  [PcbInstrumentKind.Generator]: 'XFG',
  [PcbInstrumentKind.Source]: 'VG',
  [PcbInstrumentKind.Bode]: 'XBP',
  [PcbInstrumentKind.Wattmeter]: 'XWM',
  [PcbInstrumentKind.LogicAnalyser]: 'XLA',
  [PcbInstrumentKind.Clock]: 'XCK',
  [PcbInstrumentKind.WordGenerator]: 'XWG',
};

/** An instrument's setting, or its usual value; '' for one its kind has not. */
export const instrumentSetting = ({ kind, settings }: Pick<PcbInstrument, 'kind' | 'settings'>, name: string): string =>
  settings.find((setting) => setting.name === name)?.value ?? INSTRUMENT_SETTINGS[kind]?.[name] ?? '';

/** Gives an instrument a setting. */
export function setInstrumentSetting(instrument: PcbInstrument, name: string, value: string): void {
  const others = instrument.settings.filter((setting) => setting.name !== name);
  instrument.settings = [...others, Object.assign(new PcbParameter(), { name, value })];
}

export const meterFunction = (instrument: Pick<PcbInstrument, 'kind' | 'settings'>): MeterFunction => {
  const set = instrumentSetting(instrument, 'function');
  return METER_FUNCTIONS.find((each) => each === set) ?? 'voltDc';
};

const isAmpere = (instrument: PcbInstrument): boolean => instrument.kind === PcbInstrumentKind.Multimeter && meterFunction(instrument).startsWith('ampere');

type Named = readonly [name: string, x: number, y: number];

const PITCH = 5.08;
const LOGIC_LINES = 8;

/** Terminals side by side under a box. */
const under = (...names: readonly string[]): Named[] => names.map((name, i) => [name, (i - (names.length - 1) / 2) * PITCH, -7.62]);
/** The lines of a digital instrument, the first on top. */
const beside = (x: number): Named[] => Array.from({ length: LOGIC_LINES }, (_, i): Named => [`${i}`, x, ((LOGIC_LINES - 1) / 2 - i) * 2.54]);

function ownTerminals(instrument: PcbInstrument): Named[] {
  switch (instrument.kind) {
    case PcbInstrumentKind.Supply:
    case PcbInstrumentKind.Source:
      return [['+', 0, 5.08], ['-', 0, -5.08]];
    case PcbInstrumentKind.Multimeter:
      return [['+', -5.08, 0], ['-', 5.08, 0]];
    case PcbInstrumentKind.Probe:
      return [['', 0, 0]];
    case PcbInstrumentKind.Oscilloscope:
      return instrumentSetting(instrument, 'channels') === '4' ? under('A', 'B', 'C', 'D', 'G') : under('A', 'B', 'G');
    case PcbInstrumentKind.Generator:
      return under('+', 'COM', '-');
    case PcbInstrumentKind.Bode:
      return under('IN+', 'IN-', 'OUT+', 'OUT-');
    case PcbInstrumentKind.Wattmeter:
      return under('V+', 'V-', 'I+', 'I-');
    case PcbInstrumentKind.LogicAnalyser:
      return beside(-10.16);
    case PcbInstrumentKind.Clock:
      return [['', 5.08, 0]];
    case PcbInstrumentKind.WordGenerator:
      return beside(10.16);
    // A kind of a newer version of Mercator: it is kept, and joins nothing here.
    default:
      return [];
  }
}

/** Where a point of the instrument's own drawing is on the sheet. */
function placing({ location, rotation, mirrored }: PcbInstrument): (x: number, y: number) => readonly [number, number] {
  // A quarter turn is exact, or a terminal would miss its wire by a rounding (pinAngle).
  const quarter = Math.round(rotation / (Math.PI / 2));
  const exact = Math.abs(rotation - (quarter * Math.PI) / 2) < 1e-6;
  const [cos, sin] = exact ? [[1, 0], [0, 1], [-1, 0], [0, -1]][((quarter % 4) + 4) % 4] : [Math.cos(rotation), Math.sin(rotation)];
  return (x, own) => {
    const y = mirrored ? -own : own;
    return [location.x + cos * x - sin * y, location.y + sin * x + cos * y];
  };
}

/** An instrument's terminals, where wires join it, each with its name. */
export function instrumentTerminals(instrument: PcbInstrument): { readonly name: string; readonly at: readonly [number, number] }[] {
  const at = placing(instrument);
  return ownTerminals(instrument).map(([name, x, y]) => ({ name, at: at(x, y) }));
}

/**
 * The pairs of terminals a current goes through the instrument between, by their places in `instrumentTerminals`. For the board each is a wire (D4):
 * without it, a meter in series would leave the net open on the made board.
 */
export function instrumentWays(instrument: PcbInstrument): (readonly [number, number])[] {
  if (isAmpere(instrument)) return [[0, 1]];
  return instrument.kind === PcbInstrumentKind.Wattmeter ? [[2, 3]] : [];
}

/** An instrument's drawing in its own coordinates, and where a point of it is on the sheet. */
export interface InstrumentShape {
  readonly lines: readonly (readonly [number, number, number, number])[];
  readonly circles: readonly (readonly [x: number, y: number, radius: number])[];
  /** Each centred on its point. */
  readonly texts: readonly (readonly [value: string, x: number, y: number, height: number])[];
  readonly at: (x: number, y: number) => readonly [number, number];
}

type Lines = (readonly [number, number, number, number])[];

const joined = (points: readonly (readonly [number, number])[]): Lines => points.slice(1).map(([x, y], i) => [points[i][0], points[i][1], x, y]);
const box = (w: number, h: number): Lines => joined([[-w, -h], [w, -h], [w, h], [-w, h], [-w, -h]]);
const sine = (x: number, y: number, width: number, height: number): Lines =>
  joined(Array.from({ length: 13 }, (_, i) => [x + (i / 12 - 0.5) * width, y + Math.sin((i / 6) * Math.PI) * height]));
const square = (x: number, y: number, width: number, height: number): Lines => {
  const [l, m, r] = [x - width / 2, x, x + width / 2];
  return joined([[l, y - height], [l, y + height], [m, y + height], [m, y - height], [r, y - height], [r, y + height]]);
};
const waveOf = (instrument: PcbInstrument, x: number, y: number, width: number, height: number): Lines =>
  (instrumentSetting(instrument, 'wave') === 'sine' ? sine : square)(x, y, width, height);

const LETTERS: Readonly<Record<MeterFunction, string>> = { voltDc: 'V', voltAc: 'V~', ampereDc: 'A', ampereAc: 'A~', ohm: 'Ω' };
const TEXT = 1.27;
const SMALL = 1;

/** A box with its terminals under it: the box, the stubs and the terminals' names. */
function boxed(terminals: readonly Named[], width: number): { lines: Lines; texts: [string, number, number, number][] } {
  return {
    lines: [...box(width, 5.08), ...terminals.map(([, x]): [number, number, number, number] => [x, -5.08, x, -7.62])],
    texts: terminals.map(([name, x]) => [name, x, -4, SMALL]),
  };
}

export function instrumentShape(instrument: PcbInstrument): InstrumentShape {
  const at = placing(instrument);
  const { designator } = instrument;
  const terminals = ownTerminals(instrument);
  const setting = (name: string): string => instrumentSetting(instrument, name);
  const under = (width: number, inside: Lines, ...texts: [string, number, number, number][]): InstrumentShape => {
    const own = boxed(terminals, width);
    return { lines: [...own.lines, ...inside], circles: [], texts: [...own.texts, ...texts, [designator, 0, 6.4, TEXT]], at };
  };
  switch (instrument.kind) {
    case PcbInstrumentKind.Supply:
      return {
        lines: [[0, 5.08, 0, 0.64], [-2.54, 0.64, 2.54, 0.64], [-1.27, -0.64, 1.27, -0.64], [0, -0.64, 0, -5.08], [-2.2, 1.9, -1.2, 1.9], [-1.7, 1.4, -1.7, 2.4]],
        circles: [],
        texts: [[designator, 5.08, 1.27, TEXT], [setting('volt'), 5.08, -1.27, TEXT]],
        at,
      };
    case PcbInstrumentKind.Source:
      return {
        lines: [[0, 5.08, 0, 2.54], [0, -2.54, 0, -5.08], ...waveOf(instrument, 0, 0, 3, 0.9), [-2, 3.6, -1, 3.6], [-1.5, 3.1, -1.5, 4.1]],
        circles: [[0, 0, 2.54]],
        texts: [[designator, 6.35, 2.54, TEXT], [setting('volt'), 6.35, 0, TEXT], [setting('frequency'), 6.35, -2.54, TEXT]],
        at,
      };
    case PcbInstrumentKind.Multimeter:
      return {
        lines: [[-5.08, 0, -2.54, 0], [2.54, 0, 5.08, 0], [-4.3, 1, -3.3, 1], [-3.8, 0.5, -3.8, 1.5]],
        circles: [[0, 0, 2.54]],
        texts: [[LETTERS[meterFunction(instrument)], 0, 0, 1.8], [designator, 0, 3.81, TEXT]],
        at,
      };
    case PcbInstrumentKind.Probe:
      return { lines: [[0, 0, 0, 2.54]], circles: [[0, 5.08, 2.54]], texts: [['V', 0, 5.08, 1.8], [designator, 0, 8.89, TEXT]], at };
    case PcbInstrumentKind.Oscilloscope: {
      const width = ((terminals.length - 1) / 2) * PITCH + 2.54;
      return under(width, [...sine(0, 1.27, width, 2), [-width + 1, 1.27, width - 1, 1.27]]);
    }
    case PcbInstrumentKind.Generator:
      return under(7.62, waveOf(instrument, 0, 1.27, 6, 1.6));
    case PcbInstrumentKind.Bode:
      return under(10.16, joined([[-5, 2.8], [0, 2.8], [2, 2], [5, -1]]));
    case PcbInstrumentKind.Wattmeter:
      return under(10.16, [], ['W', 0, 1.27, 2.4]);
    case PcbInstrumentKind.LogicAnalyser:
    case PcbInstrumentKind.WordGenerator: {
      const side = instrument.kind === PcbInstrumentKind.LogicAnalyser ? -1 : 1;
      return {
        lines: [...box(7.62, 10.16), ...terminals.map(([, x, y]): [number, number, number, number] => [side * 7.62, y, x, y]), ...square(0, 0, 6, 1.6)],
        circles: [],
        texts: [...terminals.map(([name, , y]): [string, number, number, number] => [name, side * 6.6, y, SMALL]), [designator, 0, 11.5, TEXT]],
        at,
      };
    }
    case PcbInstrumentKind.Clock:
      return { lines: [...box(2.54, 2.54), [2.54, 0, 5.08, 0], ...square(0, 0, 3, 0.9)], circles: [], texts: [[designator, 0, 3.81, TEXT], [setting('frequency'), 0, -3.81, TEXT]], at };
    default:
      return { lines: box(2.54, 2.54), circles: [], texts: [[designator, 0, 3.81, TEXT]], at };
  }
}
