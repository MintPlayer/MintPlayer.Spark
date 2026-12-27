// Sliders as data: what each one turns, and how it shows it.

export interface Knob<T> {
  /** That of its label, under the texts that the sliders are given. */
  readonly key: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly read: (from: T) => number;
  readonly turn: (from: T, value: number) => T;
  readonly text: (value: number) => string;
}

/** A slider as it is shown, and what it does when it is moved or let go. */
export interface KnobRow {
  readonly key: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly value: number;
  readonly text: string;
  /** A line in the arrangement sets it (D67). */
  readonly isLine: boolean;
  readonly turn: (value: number, isDone: boolean) => void;
}

/** What a slider does to the newest of what it turns: something else in it can have changed since the slider was drawn. */
export type Edit<T> = (newest: T) => T;

export const rowsOf = <T>(knobs: readonly Knob<T>[], from: T, change: (edit: Edit<T>, isDone: boolean) => void): readonly KnobRow[] =>
  knobs.map(({ key, min, max, step, read, turn, text }) => {
    const value = read(from);
    return { key, min, max, step, value, text: text(value), isLine: false, turn: (to, isDone) => change((newest) => turn(newest, to), isDone) };
  });

/** The same slider for a part of something. */
export const inside = <T, K extends keyof T>(part: K, knobs: readonly Knob<T[K]>[]): readonly Knob<T>[] =>
  knobs.map((knob) => ({ ...knob, read: (from) => knob.read(from[part]), turn: (from, value) => ({ ...from, [part]: knob.turn(from[part], value) }) }));

export const percent = (value: number): string => `${value}%`;
export const share = (value: number): number => Math.round(value * 100);
