import type { Song } from '@mintplayer/music-model';
import { Element } from 'vexflow/core';
import type { BreakOptions } from './breaking';
import { ScoreLayout } from './layout';
import { METRICS } from './metrics.testing';
import { recordGlyphs, type Ink } from './overlap.testing';
import { LIGHT } from './overlay';
import { vexFlowEngraver } from './vexflow/engraver';

// Draws a score in Node, with no canvas: a context that records what is asked of it, and measures text from a table.

const WIDE = [0.5, 0, 0.5, 0.35, 0];

function measureText(font: string, text: string) {
  const match = /([\d.]+)(px|pt)/.exec(font);
  const size = match === null ? 10 : Number(match[1]) * (match[2] === 'pt' ? 4 / 3 : 1);
  const whole = METRICS[text];
  // A text that isn't in the table is measured character by character.
  const parts = whole === undefined ? [...text].map((c) => METRICS[c] ?? WIDE) : [whole];
  const width = parts.reduce((sum, p) => sum + p[0], 0) * size;
  return {
    width,
    actualBoundingBoxLeft: (parts[0]?.[1] ?? 0) * size,
    actualBoundingBoxRight: whole === undefined ? width : whole[2] * size,
    actualBoundingBoxAscent: Math.max(0, ...parts.map((p) => p[3])) * size,
    actualBoundingBoxDescent: Math.max(0, ...parts.map((p) => p[4])) * size,
    fontBoundingBoxAscent: size,
    fontBoundingBoxDescent: size / 4,
  };
}

export interface Call {
  readonly name: string;
  readonly args: readonly unknown[];
}

/** A canvas context that draws nothing and remembers every call. */
export function fakeContext(calls: Call[] = []): CanvasRenderingContext2D {
  const state: Record<string | symbol, unknown> = { font: '10px serif', canvas: { width: 0, height: 0 } };
  const methods = new Map<string | symbol, (...args: unknown[]) => unknown>();
  return new Proxy(state, {
    get(target, property) {
      if (property in target) return target[property];
      let method = methods.get(property);
      if (method === undefined) {
        method = (...args: unknown[]) => {
          calls.push({ name: String(property), args });
          if (property === 'measureText') return measureText(String(target['font']), String(args[0]));
          return property === 'getLineDash' ? [] : undefined;
        };
        methods.set(property, method);
      }
      return method;
    },
    set(target, property, value) {
      target[property] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

export const useFakeMeasurement = (): void =>
  Element.setTextMeasurementCanvas({ getContext: () => fakeContext() } as unknown as HTMLCanvasElement);

export interface Drawn {
  readonly layout: ScoreLayout;
  /** Per line. */
  readonly glyphs: Ink[][];
  readonly calls: Call[][];
  update(song: Song, options: BreakOptions): void;
}

/** A layout with every line drawn. Lines that stay the same are not drawn again, as on the page. */
export function drawScore(song: Song, options: BreakOptions = { width: 900 }): Drawn {
  useFakeMeasurement();
  const glyphs: Ink[][] = [];
  const calls: Call[][] = [];
  const draw = (index: number) => {
    calls[index] = [];
    glyphs[index] = [];
    const context = fakeContext(calls[index]);
    recordGlyphs(context, glyphs[index]);
    const geometry = vexFlowEngraver.engrave(layout.score, layout.systems[index], context, LIGHT);
    layout.record(index, geometry);
    return geometry;
  };
  const layout: ScoreLayout = new ScoreLayout(vexFlowEngraver, draw);
  const update = (next: Song, chosen: BreakOptions) => {
    layout.update(next, chosen);
    layout.systems.forEach((_, i) => layout.geometry(i));
  };
  update(song, options);
  return { layout, glyphs, calls, update };
}
