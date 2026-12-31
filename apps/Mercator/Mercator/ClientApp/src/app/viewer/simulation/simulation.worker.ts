/// <reference lib="webworker" />
import { SimulationEngine } from './simulation-engine';
import type { SimulationRequest, SimulationResponse } from './simulation.protocol';

// The simulation's engine beside the page (docs/mercator_simulation_PRD.md D26, D30): loaded at the first run, and ended when it does not answer.

const post = (message: SimulationResponse): void => postMessage(message);
const failed = (error: unknown): void => post({ type: 'failed', error: error instanceof Error ? error.message : String(error) });
const engine = new SimulationEngine(post);

/** Counts the turns that were asked for: only the last one asked is taken, or two of them would run side by side. */
let asked = 0;
// A timer of 0 ms is held back to 4 after a few in a row; a message to oneself is not, and lets those of the page go first.
const channel = new MessageChannel();
channel.port1.onmessage = ({ data }: MessageEvent<number>) => turn(data);

function next(wait: number): void {
  const turnAsked = ++asked;
  if (wait === 0) channel.port2.postMessage(turnAsked);
  else setTimeout(() => turn(turnAsked), wait);
}

function turn(turnAsked: number): void {
  if (turnAsked !== asked) return;
  try {
    const wait = engine.slice();
    if (wait !== null) next(wait);
  } catch (error) {
    failed(error);
  }
}

addEventListener('message', ({ data }: MessageEvent<SimulationRequest>) => {
  try {
    engine.take(data);
  } catch (error) {
    failed(error);
    return;
  }
  if (data.type === 'start' || data.type === 'resume' || data.type === 'pace') next(0);
});
