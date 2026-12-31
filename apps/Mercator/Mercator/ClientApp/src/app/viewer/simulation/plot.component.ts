import { ChangeDetectionStrategy, Component, effect, ElementRef, input, output, viewChild } from '@angular/core';

// The pictures of the instruments (docs/mercator_simulation_PRD.md D32, D33): traces as a filled bar in each column of pixels, or curves through points,
// on a canvas of their own. Every number in them stands as text beside them too.

export interface PlotTick {
  /** From 0, at the left or at the bottom, to 1. */
  readonly at: number;
  readonly text: string;
}

/** The least and the most in each column, drawn between two values: the ones at the bottom and at the top of its lane. */
export interface PlotBand {
  readonly slot: number;
  readonly low: Float64Array;
  readonly high: Float64Array;
  readonly bottom: number;
  readonly top: number;
  /** The part of the height it has, from the bottom; the whole of it when not given. */
  readonly lane?: readonly [number, number];
}

export interface PlotLine {
  readonly slot: number;
  /** x and y by turns, from 0 to 1. */
  readonly points: ArrayLike<number>;
}

export interface PlotScene {
  readonly across: readonly PlotTick[];
  readonly up: readonly PlotTick[];
  readonly bands: readonly PlotBand[];
  readonly lines: readonly PlotLine[];
  /** Upright lines, from 0 to 1: the cursors. */
  readonly marks: readonly number[];
  /** Where the trigger is, and its level; null for none. */
  readonly trigger?: { readonly x: number; readonly y: number } | null;
}

/** The colours of the traces, in the order they are given out; the same one always has the same. Checked for colour-blind eyes on both backgrounds. */
export const TRACE_COLORS = {
  light: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
  dark: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'],
} as const;
const INKS = {
  light: { surface: '#ffffff', ink: '#191919', faint: '#666666', grid: '#e2e2e2' },
  dark: { surface: '#191919', ink: '#efefef', faint: '#9c9c9c', grid: '#3a3a3a' },
} as const;

const LEFT = 52;
const BOTTOM = 20;
const EDGE = 8;

/** Whether an element stands on a dark background, by the page's own ink: light ink is for a dark one. */
export function onDark(element: Element): boolean {
  const [r = 0, g = 0, b = 0] = (getComputedStyle(element).color.match(/[\d.]+/g) ?? []).map(Number);
  return 0.3 * r + 0.6 * g + 0.1 * b > 128;
}

@Component({
  selector: 'app-simulation-plot',
  template: `<canvas
    #canvas
    tabindex="0"
    role="img"
    [attr.aria-label]="label()"
    (pointerdown)="down($event)"
    (pointermove)="move($event)"
    (pointerleave)="leave($event)"
    (keydown)="key($event)"
    data-simulation-plot
  ></canvas>`,
  styles: `
    :host {
      display: block;
      position: relative;
      flex: 1 1 10rem;
      min-width: 0;
      min-height: 9rem;
    }

    canvas {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      touch-action: pan-y;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  // The arrows move the cursor; the rest is the drawing's.
  host: { 'data-own-keys': 'ArrowLeft ArrowRight' },
})
export class SimulationPlotComponent {
  readonly scene = input.required<PlotScene>();
  readonly label = input.required<string>();
  /** How many columns of pixels the picture has: as many are asked for. */
  readonly columns = output<number>();
  /** Where the user points, from 0 to 1; null when the mouse left. `pressed`: by a press, or by the arrows. */
  readonly pointed = output<{ readonly at: number | null; readonly pressed: boolean }>();

  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private last = 0.5;

  private readonly sized = effect((onCleanup) => {
    const canvas = this.canvas().nativeElement;
    const observer = new ResizeObserver(() => {
      const width = Math.max(1, Math.floor(canvas.clientWidth - LEFT - EDGE));
      this.columns.emit(width);
      this.paint();
    });
    observer.observe(canvas);
    onCleanup(() => observer.disconnect());
  });
  private readonly painted = effect(() => {
    this.scene();
    this.paint();
  });

  /** The picture as a file. */
  picture(): Promise<Blob | null> {
    return new Promise((resolve) => this.canvas().nativeElement.toBlob(resolve, 'image/png'));
  }

  private at(e: PointerEvent): number {
    const rect = this.canvas().nativeElement.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - rect.left - LEFT) / Math.max(1, rect.width - LEFT - EDGE)));
  }

  protected down(e: PointerEvent): void {
    if (e.button !== 0) return;
    this.canvas().nativeElement.setPointerCapture(e.pointerId);
    this.pointed.emit({ at: (this.last = this.at(e)), pressed: true });
  }

  protected move(e: PointerEvent): void {
    this.pointed.emit({ at: (this.last = this.at(e)), pressed: e.buttons === 1 });
  }

  protected leave(e: PointerEvent): void {
    if (e.pointerType === 'mouse') this.pointed.emit({ at: null, pressed: false });
  }

  protected key(e: KeyboardEvent): void {
    const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
    if (step === 0) return;
    e.preventDefault();
    this.last = Math.max(0, Math.min(1, this.last + step * (e.shiftKey ? 0.1 : 0.01)));
    this.pointed.emit({ at: this.last, pressed: true });
  }

  private paint(): void {
    const canvas = this.canvas().nativeElement;
    const context = canvas.getContext('2d');
    if (context === null || canvas.clientWidth === 0) return;
    const ratio = window.devicePixelRatio || 1;
    const [w, h] = [canvas.clientWidth, canvas.clientHeight];
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    const mode = onDark(canvas) ? 'dark' : 'light';
    const inks = INKS[mode];
    const colors = TRACE_COLORS[mode];
    context.fillStyle = inks.surface;
    context.fillRect(0, 0, w, h);
    const { across, up, bands, lines, marks, trigger } = this.scene();
    const [width, height] = [w - LEFT - EDGE, h - BOTTOM - EDGE];
    const x = (share: number): number => LEFT + share * width;
    const y = (share: number): number => EDGE + (1 - share) * height;

    context.lineWidth = 1;
    context.strokeStyle = inks.grid;
    context.fillStyle = inks.faint;
    context.font = '11px system-ui, sans-serif';
    context.textBaseline = 'middle';
    context.textAlign = 'right';
    const line = (x0: number, y0: number, x1: number, y1: number): void => {
      context.beginPath();
      context.moveTo(x0, y0);
      context.lineTo(x1, y1);
      context.stroke();
    };
    for (const { at, text } of up) {
      line(LEFT, Math.round(y(at)) + 0.5, w - EDGE, Math.round(y(at)) + 0.5);
      context.fillText(text, LEFT - 5, Math.max(EDGE + 4, Math.min(h - BOTTOM - 4, y(at))));
    }
    // A text that would run into the one before it is left out; its line stays.
    let free = -Infinity;
    for (const { at, text } of across) {
      line(Math.round(x(at)) + 0.5, EDGE, Math.round(x(at)) + 0.5, h - BOTTOM);
      const half = context.measureText(text).width / 2;
      const middle = Math.max(half, Math.min(w - half - 2, x(at)));
      if (text === '' || middle - half < free + 6) continue;
      context.textAlign = 'center';
      context.fillText(text, middle, h - BOTTOM / 2);
      free = middle + half;
    }

    context.save();
    context.beginPath();
    context.rect(LEFT, EDGE, width, height);
    context.clip();
    for (const { slot, low, high, bottom, top, lane = [0, 1] } of bands) {
      context.fillStyle = colors[slot % colors.length];
      const share = (value: number): number => lane[0] + ((value - bottom) / (top - bottom)) * (lane[1] - lane[0]);
      const step = width / low.length;
      for (let i = 0; i < low.length; i++) {
        if (low[i] > high[i]) continue;
        const [from, to] = [y(share(high[i])), y(share(low[i]))];
        context.fillRect(LEFT + i * step, from - 1, Math.max(1, step), Math.max(2, to - from + 2));
      }
    }
    context.lineWidth = 2;
    context.lineJoin = 'round';
    for (const { slot, points } of lines) {
      context.strokeStyle = colors[slot % colors.length];
      context.beginPath();
      for (let i = 0; i + 1 < points.length; i += 2) {
        if (i === 0) context.moveTo(x(points[i]), y(points[i + 1]));
        else context.lineTo(x(points[i]), y(points[i + 1]));
      }
      context.stroke();
    }
    context.lineWidth = 1;
    context.strokeStyle = inks.ink;
    marks.forEach((at) => line(Math.round(x(at)) + 0.5, EDGE, Math.round(x(at)) + 0.5, h - BOTTOM));
    if (trigger) {
      context.fillStyle = inks.ink;
      const level = Math.max(EDGE + 5, Math.min(h - BOTTOM - 5, y(trigger.y)));
      context.beginPath();
      context.moveTo(LEFT, level - 5);
      context.lineTo(LEFT + 8, level);
      context.lineTo(LEFT, level + 5);
      context.fill();
      context.beginPath();
      context.moveTo(x(trigger.x) - 5, EDGE);
      context.lineTo(x(trigger.x), EDGE + 8);
      context.lineTo(x(trigger.x) + 5, EDGE);
      context.fill();
    }
    context.restore();
  }
}
