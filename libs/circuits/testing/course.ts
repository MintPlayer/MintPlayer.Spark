import { readFileSync } from 'node:fs';
import type { Engine } from '@mintplayer/circuit-solver/engine';
import { Circuit } from '@mintplayer/circuit-spice/circuit';
import { Library } from '@mintplayer/circuit-spice/library';

// What the tests of the circuit packages share. The C# tests (tests/MintPlayer.Circuits.Tests) read the same fixtures.

export const fixture = <T>(name: string): T => JSON.parse(readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8')) as T;

/** The circuit of a text, set up. Fails when the reader names a problem. */
export function circuitOf(text: string): { circuit: Circuit; engine: Engine } {
  const circuit = new Circuit(Library.read(text));
  circuit.whole();
  const engine = circuit.finish();
  expect(circuit.problems.map((p) => `${p.kind} ${p.subject} in ${p.path}`)).toEqual([]);
  return { circuit, engine };
}

/** What a run has seen: the moments, and every variable at each of them. */
export interface Course {
  readonly t: number[];
  volt(node: string): number[];
}

/** Starts a circuit and runs it to its end. */
export function run(text: string, until: number, step: number): Course {
  const { circuit, engine } = circuitOf(text);
  engine.largestStep = step;
  engine.start();
  const t = [0];
  const x = [Array.from(engine.x)];
  while (engine.t < until * (1 - 1e-9)) {
    if (!engine.step(until)) throw new Error(`stuck at ${engine.t}, at ${engine.unsettled}`);
    t.push(engine.t);
    x.push(Array.from(engine.x));
  }
  return { t, volt: (node) => x.map((all) => all[circuit.node(node)]) };
}

/** The voltage at a moment, on the line between two steps. */
export function at(t: readonly number[], v: readonly number[], when: number): number {
  const i = Math.max(1, t.findIndex((x) => x >= when));
  return v[i - 1] + ((v[i] - v[i - 1]) * (when - t[i - 1])) / (t[i] - t[i - 1]);
}

/** The first moment after another one at which the voltage crosses a level, upwards or downwards. */
export function crossing(t: readonly number[], v: readonly number[], level: number, after: number, up: boolean): number {
  for (let i = 1; i < t.length; i++) {
    if (t[i] > after && (v[i - 1] - level) * (v[i] - level) <= 0 && v[i] !== v[i - 1] && v[i] > v[i - 1] === up) {
      return t[i - 1] + ((t[i] - t[i - 1]) * (level - v[i - 1])) / (v[i] - v[i - 1]);
    }
  }
  return NaN;
}
