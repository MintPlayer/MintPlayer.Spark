import { ChangeDetectionStrategy, Component, effect, ElementRef, input, output, signal, viewChild } from '@angular/core';
import { frameOf, goesAcross, handleAt, knobAt, placeOf, shareAt, type PlotFrame, type PlotHandle } from './plot-handles';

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
  /** Upright lines, from 0 to 1: where the user points. */
  readonly marks: readonly number[];
  /** When the trigger was, from 0 to 1; null for none. */
  readonly trigger?: number | null;
  /** What the user can take hold of. */
  readonly handles?: readonly PlotHandle[];
}

/** A handle that is on its way. `done`: let go; `at` null: the drag was broken off, and it stands where it stood. */
export interface PlotDrag {
  readonly id: string;
  readonly at: number | null;
  readonly done: boolean;
}

/** The wheel over a scale: one step of its knob, up or down. */
export interface PlotTurn {
  readonly turns: 'time' | 'scale';
  readonly ground: string | null;
  readonly by: 1 | -1;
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

const NONE: readonly PlotHandle[] = [];
/** So much of the wheel's way is one step; a touchpad sends many small ones. */
const NOTCH = 50;
/** The room that the level cursors' words take at the right: an upright one there has its own at its left. */
const LEVEL_WORDS = 76;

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
    (pointerup)="up($event)"
    (pointercancel)="broken()"
    (pointerleave)="leave($event)"
    (wheel)="wheel($event)"
    (keydown)="key($event)"
    (focus)="focused.set(true)"
    (blur)="focused.set(false)"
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
  // The arrows move what was taken, or the place that is pointed at, and the space bar takes the next; the rest is the drawing's.
  host: { 'data-own-keys': 'ArrowDown ArrowLeft ArrowRight ArrowUp Space' },
})
export class SimulationPlotComponent {
  readonly scene = input.required<PlotScene>();
  readonly label = input.required<string>();
  /** How many columns of pixels the picture has: as many are asked for. */
  readonly columns = output<number>();
  /** Where the user points, from 0 to 1; null when the mouse left. `pressed`: by a press, or by the arrows. */
  readonly pointed = output<{ readonly at: number | null; readonly pressed: boolean }>();
  readonly dragged = output<PlotDrag>();
  /** Whether the wheel turns the scales' knobs. */
  readonly knobs = input(false);
  readonly turned = output<PlotTurn>();

  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private last = 0.5;
  protected readonly focused = signal(false);
  /** The handle that the arrows move. */
  private readonly taken = signal<string | null>(null);
  /** The one under the pointer's button, and how far beside it the press was. */
  private drag: { readonly id: string; readonly beside: number } | null = null;
  private wheeled = 0;
  private told = 0;

  private readonly sized = effect((onCleanup) => {
    const canvas = this.canvas().nativeElement;
    const observer = new ResizeObserver(() => {
      this.tell();
      this.paint();
    });
    observer.observe(canvas);
    // A finger on a handle moves it; anywhere else it scrolls the window. The browser decides that before the pointer's own event.
    const touched = (e: TouchEvent): void => {
      const [touch] = e.touches;
      if (e.touches.length === 1 && this.under(touch, true) !== null) e.preventDefault();
    };
    canvas.addEventListener('touchstart', touched, { passive: false });
    onCleanup(() => {
      observer.disconnect();
      canvas.removeEventListener('touchstart', touched);
    });
  });
  private readonly painted = effect(() => {
    this.scene();
    this.taken();
    this.focused();
    this.tell();
    this.paint();
  });

  private handles(): readonly PlotHandle[] {
    return this.scene().handles ?? NONE;
  }

  private frame(): PlotFrame {
    const canvas = this.canvas().nativeElement;
    return frameOf(this.handles(), canvas.clientWidth, canvas.clientHeight);
  }

  /** The columns there is room for, when that changed. */
  private tell(): void {
    if (this.canvas().nativeElement.clientWidth === 0) return;
    const columns = Math.floor(this.frame().width);
    if (columns === this.told) return;
    this.told = columns;
    this.columns.emit(columns);
  }

  private spot({ clientX, clientY }: { readonly clientX: number; readonly clientY: number }): readonly [number, number] {
    const rect = this.canvas().nativeElement.getBoundingClientRect();
    return [clientX - rect.left, clientY - rect.top];
  }

  private under(e: { readonly clientX: number; readonly clientY: number }, finger: boolean): PlotHandle | null {
    return handleAt(this.handles(), this.frame(), ...this.spot(e), finger);
  }

  /** The picture as a file. */
  picture(): Promise<Blob | null> {
    return new Promise((resolve) => this.canvas().nativeElement.toBlob(resolve, 'image/png'));
  }

  private at(e: PointerEvent): number {
    const { left, width } = this.frame();
    return Math.max(0, Math.min(1, (this.spot(e)[0] - left) / width));
  }

  protected down(e: PointerEvent): void {
    if (e.button !== 0) return;
    this.canvas().nativeElement.setPointerCapture(e.pointerId);
    const handle = this.under(e, e.pointerType !== 'mouse');
    this.taken.set(handle?.id ?? null);
    if (handle !== null) {
      this.drag = { id: handle.id, beside: Math.max(0, Math.min(1, handle.at)) - shareAt(handle, this.frame(), ...this.spot(e)) };
      this.pointed.emit({ at: null, pressed: false });
      return;
    }
    this.pointed.emit({ at: (this.last = this.at(e)), pressed: true });
  }

  /** Where the handle that is dragged is by now. */
  private along(e: PointerEvent): number | null {
    const handle = this.handles().find(({ id }) => id === this.drag?.id);
    return handle === undefined || this.drag === null ? null : Math.max(0, Math.min(1, shareAt(handle, this.frame(), ...this.spot(e)) + this.drag.beside));
  }

  protected up(e: PointerEvent): void {
    if (this.drag === null) return;
    const at = this.along(e);
    const { id } = this.drag;
    this.drag = null;
    this.dragged.emit({ id, at, done: true });
  }

  protected broken(): void {
    if (this.drag === null) return;
    this.dragged.emit({ id: this.drag.id, at: null, done: true });
    this.drag = null;
  }

  protected wheel(e: WheelEvent): void {
    if (!this.knobs() || e.ctrlKey) return;
    const knob = knobAt(this.handles(), this.frame(), ...this.spot(e));
    if (knob === null) return;
    e.preventDefault();
    this.wheeled += e.deltaMode === 0 ? e.deltaY : e.deltaY * NOTCH;
    if (Math.abs(this.wheeled) < NOTCH) return;
    // Away from the user comes nearer: less time or voltage for a division.
    this.turned.emit({ ...knob, by: this.wheeled < 0 ? -1 : 1 });
    this.wheeled = 0;
  }

  protected move(e: PointerEvent): void {
    if (this.drag !== null) {
      const at = this.along(e);
      if (at !== null) this.dragged.emit({ id: this.drag.id, at, done: false });
      return;
    }
    if (e.pointerType === 'mouse') {
      const handle = this.under(e, false);
      this.canvas().nativeElement.style.cursor = handle === null ? '' : goesAcross(handle) ? 'ew-resize' : 'ns-resize';
    }
    this.pointed.emit({ at: (this.last = this.at(e)), pressed: e.buttons === 1 });
  }

  protected leave(e: PointerEvent): void {
    if (e.pointerType === 'mouse') this.pointed.emit({ at: null, pressed: false });
  }

  protected key(e: KeyboardEvent): void {
    const handles = this.handles();
    if (e.key === ' ') {
      e.preventDefault();
      // One after the other, and then none.
      this.taken.set(handles[handles.findIndex(({ id }) => id === this.taken()) + 1]?.id ?? null);
      return;
    }
    const handle = handles.find(({ id }) => id === this.taken());
    const [less, more] = handle === undefined || goesAcross(handle) ? ['ArrowLeft', 'ArrowRight'] : ['ArrowDown', 'ArrowUp'];
    const step = e.key === less ? -1 : e.key === more ? 1 : 0;
    if (step === 0) return;
    e.preventDefault();
    if (handle !== undefined) {
      this.dragged.emit({ id: handle.id, at: Math.max(0, Math.min(1, handle.at + step * (e.shiftKey ? 0.1 : 0.01))), done: true });
      return;
    }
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
    const handles = this.handles();
    const frame = frameOf(handles, w, h);
    const { left, top: edge, width, height } = frame;
    const [right, floor] = [left + width, edge + height];
    const x = (share: number): number => left + share * width;
    const y = (share: number): number => edge + (1 - share) * height;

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
      line(left, Math.round(y(at)) + 0.5, right, Math.round(y(at)) + 0.5);
      context.fillText(text, left - 5, Math.max(edge + 4, Math.min(floor - 4, y(at))));
    }
    // A text that would run into the one before it is left out; its line stays.
    let free = -Infinity;
    for (const { at, text } of across) {
      line(Math.round(x(at)) + 0.5, edge, Math.round(x(at)) + 0.5, floor);
      const half = context.measureText(text).width / 2;
      const middle = Math.max(half, Math.min(w - half - 2, x(at)));
      if (text === '' || middle - half < free + 6) continue;
      context.textAlign = 'center';
      context.fillText(text, middle, (floor + h) / 2);
      free = middle + half;
    }

    context.save();
    context.beginPath();
    context.rect(left, edge, width, height);
    context.clip();
    for (const { slot, low, high, bottom, top, lane = [0, 1] } of bands) {
      context.fillStyle = colors[slot % colors.length];
      const share = (value: number): number => lane[0] + ((value - bottom) / (top - bottom)) * (lane[1] - lane[0]);
      const step = width / low.length;
      for (let i = 0; i < low.length; i++) {
        if (low[i] > high[i]) continue;
        const [from, to] = [y(share(high[i])), y(share(low[i]))];
        context.fillRect(left + i * step, from - 1, Math.max(1, step), Math.max(2, to - from + 2));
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
    marks.forEach((at) => line(Math.round(x(at)) + 0.5, edge, Math.round(x(at)) + 0.5, floor));
    if (trigger !== undefined && trigger !== null) {
      context.fillStyle = inks.ink;
      context.beginPath();
      context.moveTo(x(trigger) - 5, edge);
      context.lineTo(x(trigger), edge + 8);
      context.lineTo(x(trigger) + 5, edge);
      context.fill();
    }
    context.restore();

    let row = 0;
    for (const handle of handles) {
      const [hx, hy] = placeOf(handle, handles, frame).map((value) => Math.round(value) + 0.5);
      const color = handle.slot === null ? inks.ink : colors[handle.slot % colors.length];
      const taken = handle.id === this.taken() && this.focused();
      context.strokeStyle = context.fillStyle = color;
      context.lineWidth = taken ? 2.5 : 1.5;
      if (handle.kind === 'ground') {
        // The sign of a schematic, with its wire's end on the height of 0 volt, and the channel's letter over it.
        for (const [half, down] of [[6, 0], [4, 3], [2, 6]]) line(hx - half, hy + down, hx + half, hy + down);
        context.textAlign = 'center';
        context.fillText(handle.text, hx, hy < edge + 14 ? hy + 14 : hy - 8);
      } else if (handle.kind === 'level') {
        context.beginPath();
        context.moveTo(right + 1, hy);
        context.lineTo(right + 10, hy - 6);
        context.lineTo(right + 10, hy + 6);
        context.fill();
        // While it is moved, its height among the traces.
        if (this.drag?.id === handle.id || taken) {
          context.setLineDash([2, 3]);
          line(left, hy, right, hy);
          context.setLineDash([]);
        }
      } else {
        context.setLineDash([6, 4]);
        if (goesAcross(handle)) line(hx, edge, hx, floor);
        else line(left, hy, right, hy);
        context.setLineDash([]);
        const room = context.measureText(handle.text).width + 8;
        // The upright ones have their words one under the other, so two near each other can both be read, and clear of the level ones'.
        const [tx, ty] = goesAcross(handle) ? [hx + room > right - LEVEL_WORDS ? hx - room : hx, edge + 14 * row++] : [right - room, Math.max(edge, hy < edge + 45 ? hy + 2 : hy - 16)];
        context.fillStyle = inks.surface;
        context.fillRect(tx, ty, room, 14);
        context.fillStyle = inks.ink;
        context.textAlign = 'left';
        context.fillText(handle.text, tx + 4, ty + 7);
      }
    }
  }
}
