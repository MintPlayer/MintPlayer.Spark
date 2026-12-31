import { ChangeDetectionStrategy, Component, computed, effect, ElementRef, input, linkedSignal, viewChild } from '@angular/core';
import type { SketchView } from '../sketch-view';
import type { SheetKnob, SimulationSheets } from './simulation-sheets';

/**
 * The canvas a run is drawn on, over a sheet (docs/mercator_simulation_PRD.md D12), and the slider of the potentiometer under the mouse (D13). What it
 * shows can be read in the Simulation window too, and every slider is there as well.
 */
@Component({
  selector: 'app-simulation-overlay',
  template: `
    <canvas #canvas aria-hidden="true" data-simulation-overlay></canvas>
    @if (part(); as one) {
      <div
        class="knob"
        [class.shown]="knob() !== null"
        [style.left.px]="last()?.x"
        [style.top.px]="last()?.y"
        (pointerenter)="enter($event)"
        (pointerleave)="mouse && $event.buttons === 0 && sheets().leaveKnob()"
        (pointerdown)="$event.stopPropagation()"
        (pointermove)="$event.stopPropagation()"
        (pointerup)="$event.stopPropagation()"
        (dblclick)="$event.stopPropagation()"
        (contextmenu)="$event.stopPropagation()"
      >
        <input
          #range
          type="range"
          min="0"
          max="100"
          data-own-keys="ArrowDown ArrowLeft ArrowRight ArrowUp End Home PageDown PageUp"
          [attr.aria-label]="one.designator"
          [title]="one.designator"
          [value]="sheets().desk.positionOf(one) * 100"
          (input)="turn($event)"
          (change)="settle(range)"
          [attr.data-simulation-knob]="one.designator"
        />
      </div>
    }
  `,
  styles: `
    :host,
    canvas {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      pointer-events: none;
    }

    :host {
      overflow: hidden;
    }

    .knob {
      position: absolute;
      display: flex;
      align-items: center;
      width: 10rem;
      height: 1.75rem;
      padding: 0 0.625rem;
      transform: translateX(-50%);
      border: 1px solid var(--bs-border-color);
      border-radius: 1rem;
      background: var(--bs-body-bg);
      opacity: 0;
      visibility: hidden;
      transition:
        opacity 0.18s,
        visibility 0.18s;

      &.shown {
        opacity: 1;
        visibility: visible;
        pointer-events: auto;

        @starting-style {
          opacity: 0;
        }
      }
    }

    input {
      width: 100%;
      margin: 0;
      accent-color: var(--bs-primary);
      touch-action: none;
    }

    @media (prefers-reduced-motion: reduce) {
      .knob {
        transition: none;
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SimulationOverlayComponent {
  readonly sketch = input.required<SketchView>();
  readonly sheets = input.required<SimulationSheets>();
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');

  protected readonly knob = computed(() => {
    const knob = this.sheets().knob();
    return knob?.sketch === this.sketch() ? knob : null;
  });
  /** The one that was shown last goes on standing there while it fades out. */
  protected readonly last = linkedSignal<SheetKnob | null, SheetKnob | null>({ source: this.knob, computation: (knob, before) => knob ?? before?.value ?? null });
  protected readonly part = computed(() => this.sheets().desk.operable().find(({ id }) => id === this.last()?.part) ?? null);

  private readonly shown = effect((onCleanup) => onCleanup(this.sheets().shown(this.sketch(), this.canvas().nativeElement)));

  protected turn(event: Event): void {
    const part = this.part();
    if (part !== null) this.sheets().desk.operate(part, Number((event.target as HTMLInputElement).value) / 100);
  }

  /** After a finger the slider stays, until a tap beside it. */
  protected mouse = false;
  protected enter(event: PointerEvent): void {
    this.mouse = event.pointerType === 'mouse';
    this.sheets().keepKnob();
  }

  /** A drag that ended beside the slider. */
  protected settle(range: HTMLInputElement): void {
    if (this.mouse && !range.matches(':hover')) this.sheets().leaveKnob();
  }
}
