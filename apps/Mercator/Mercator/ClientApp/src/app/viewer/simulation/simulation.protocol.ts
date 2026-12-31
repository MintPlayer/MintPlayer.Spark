import type { Fault, GaugeKind, Plan, SweepFault } from '@mintplayer/mercator-simulation';
import type { Trouble } from '@mintplayer/circuit-spice/problems';

// What the page and the engine's worker say to each other (docs/mercator_simulation_PRD.md D10, D26, D32). The samples stay in the worker: the page
// asks for what its panels show, one look at a time, and gets pictures of as many columns as they have pixels.

/** What a trace is of (`Gauge` of bench.pg). */
export interface TraceOf {
  readonly kind: GaugeKind;
  readonly a: number;
  readonly b: number;
}

/** What one panel wants to show. Instruments go by their place in the plan. */
export type PanelAsk =
  /** A meter's reading, or the current a source delivers. */
  | { readonly ask: 'reading'; readonly instrument: number }
  /** An oscilloscope with its own settings, or the lines of a logic analyser. `back`: how many seconds before now, for a look into the past. `marks`: moments whose values are read, as shares of the width. */
  | { readonly ask: 'scope'; readonly instrument: number; readonly columns: number; readonly back: number; readonly marks: readonly number[] }
  /** The traces the user made by clicking (D11), over the last `span` seconds. */
  | { readonly ask: 'traces'; readonly of: readonly TraceOf[]; readonly columns: number; readonly span: number; readonly back: number; readonly marks: readonly number[] };

/** What a meter makes of a stretch of time, over whole cycles when it has them (`Measured` of traces.pg). */
export interface Measure {
  readonly now: number;
  readonly mean: number;
  readonly rms: number;
  readonly ripple: number;
  readonly low: number;
  readonly high: number;
  /** 0 when it has no cycles. */
  readonly hertz: number;
}

/** A trace as a picture: in each column the least and the most; a column without samples has a low above its high. */
export interface TracePicture {
  readonly low: Float64Array;
  readonly high: Float64Array;
  readonly measured: Measure;
  /** Its values at the asked marks. */
  readonly marks: readonly number[];
}

export type PanelAnswer =
  | { readonly answer: 'reading'; readonly leads: readonly (Measure | null)[]; readonly feeds: readonly (number | null)[]; readonly watt: Measure | null }
  | {
      readonly answer: 'scope';
      /** The time at the left and at the right of the picture. */
      readonly from: number;
      readonly to: number;
      /** Where the trigger is; null when it waits for one, or runs without. */
      readonly trigger: number | null;
      /** Null for a channel that nothing is connected to. */
      readonly channels: readonly (TracePicture | null)[];
      /** Channel A against B, as pairs; empty unless the setting `view` is `xy`. */
      readonly xy: Float64Array;
      /** A logic analyser's lines as numbers at the marks, the first line the lowest bit. */
      readonly words: readonly number[];
    }
  | { readonly answer: 'traces'; readonly from: number; readonly to: number; readonly traces: readonly TracePicture[] };

/** What the page wants to know at one moment. */
export interface Look {
  readonly volts: boolean;
  readonly currents: boolean;
  /** Pins of chips whose state is asked for (D34), and the parts whose active blocks are. */
  readonly pins: readonly { readonly part: number; readonly pin: string }[];
  readonly flows: readonly number[];
  readonly panels: readonly PanelAsk[];
}

export interface Seen {
  readonly time: number;
  /** Circuit time over real time, lately; 0 while it stands still. */
  readonly speed: number;
  /** By net; empty when it wasn't asked for. */
  readonly volts: Float64Array;
  /** The lowest and the highest of each net since the last answer; empty with `volts`. */
  readonly low: Float64Array;
  readonly high: Float64Array;
  /** Into the parts, in the order of the pins given at the start; NaN for a pin that is not in the circuit. */
  readonly currents: Float64Array;
  /** Into the instruments, by instrument and terminal. */
  readonly terminals: readonly (readonly number[])[];
  /** PinState of each asked pin. */
  readonly pins: readonly number[];
  readonly flows: readonly (readonly string[])[];
  readonly panels: readonly PanelAnswer[];
}

/** Something wrong with a part or an instrument (`Flaw` of builder.pg); the one it is not about is -1. */
export interface FlawFound {
  readonly fault: Fault;
  readonly part: number;
  readonly instrument: number;
  readonly subject: string;
  readonly trouble: Trouble;
  readonly line: number;
}

/** What the check before a run found (D18, D23). */
export interface CircuitReport {
  readonly ready: boolean;
  readonly grounded: boolean;
  readonly powered: boolean;
  readonly flaws: readonly FlawFound[];
  readonly islands: readonly { readonly nets: readonly number[]; readonly pins: readonly number[]; readonly stuck: boolean }[];
  /** `supplies` are pin supplies (PinSupply.id), and `instruments` both the sources and the current meters in the loop. */
  readonly clashes: readonly { readonly parts: readonly number[]; readonly supplies: readonly number[]; readonly instruments: readonly number[]; readonly volt: number }[];
  /** The highest voltage a source gives (D27). */
  readonly highest: number;
}

export interface Curves {
  readonly fault: SweepFault;
  readonly along: readonly number[];
  readonly curves: readonly (readonly number[])[];
}

export type Analysis =
  /** Gain and phase over the frequency, of a Bode plotter. */
  | { readonly kind: 'bode'; readonly instrument: number }
  /** The voltages of nets while a supply goes from one voltage to another. */
  | { readonly kind: 'supply'; readonly instrument: number; readonly from: number; readonly to: number; readonly nets: readonly number[] }
  /** The resistance a multimeter sees with every supply off (D4); one number, or none when it is more than a meter shows. */
  | { readonly kind: 'ohm'; readonly instrument: number };

/** The samples of an instrument's channels as they were taken, for a file (D33). */
export interface Samples {
  readonly times: Float64Array;
  readonly channels: readonly (Float64Array | null)[];
}

export interface RunSettings {
  /** Whether it starts as if the power is switched on now, or from the circuit's resting point (D25). */
  readonly zero: boolean;
  /** Circuit seconds a real second, at most; null for as fast as it goes (D10). */
  readonly pace: number | null;
  /** Less exact, for a circuit that got stuck (D24). */
  readonly tolerant: boolean;
  /** Where it stops by itself, in circuit seconds; 0 for the resting point alone, null for nowhere (D9). */
  readonly until: number | null;
}

export type SimulationRequest =
  /** `pins`: PlacedPin.id of the pins whose current the page can ask for. */
  | { readonly type: 'load'; readonly plan: Plan; readonly pins: readonly number[] }
  | { readonly type: 'start'; readonly run: RunSettings }
  | { readonly type: 'pause' }
  | { readonly type: 'resume' }
  | { readonly type: 'pace'; readonly pace: number | null }
  | { readonly type: 'operate'; readonly part: number; readonly position: number }
  | { readonly type: 'revalue'; readonly seq: number; readonly part: number; readonly value: string }
  | { readonly type: 'adjust'; readonly seq: number; readonly instrument: number; readonly name: string; readonly value: string }
  /** Another setting of a chip whose pins the user gives a behaviour (D34). */
  | { readonly type: 'pinSetting'; readonly seq: number; readonly part: number; readonly name: string; readonly value: string }
  /** An oscilloscope that found its single trigger waits for the next. */
  | { readonly type: 'arm'; readonly instrument: number }
  | { readonly type: 'flip'; readonly part: number; readonly pin: string; readonly state: number }
  | { readonly type: 'look'; readonly seq: number; readonly look: Look }
  | { readonly type: 'analyse'; readonly seq: number; readonly analysis: Analysis }
  | { readonly type: 'samples'; readonly seq: number; readonly instrument: number };

export type SimulationResponse =
  | { readonly type: 'loaded'; readonly report: CircuitReport }
  /** How it began (`Start` of engine.pg): at rest, at rest after the power went on, or from nothing. */
  | { readonly type: 'started'; readonly how: number }
  /** It came to where it had to stop. */
  | { readonly type: 'done' }
  /** D24: it found no answer at this moment, for this part or instrument; both are -1 when nobody knows which. */
  | { readonly type: 'stuck'; readonly time: number; readonly part: number; readonly instrument: number }
  | { readonly type: 'changed'; readonly seq: number; readonly ok: boolean }
  | { readonly type: 'seen'; readonly seq: number; readonly seen: Seen }
  | { readonly type: 'analysed'; readonly seq: number; readonly curves: Curves }
  | { readonly type: 'samples'; readonly seq: number; readonly samples: Samples }
  | { readonly type: 'failed'; readonly error: string };
