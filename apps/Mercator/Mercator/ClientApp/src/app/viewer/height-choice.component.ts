import { afterNextRender, ChangeDetectionStrategy, Component, ElementRef, input, output, viewChild } from '@angular/core';
import { formatDrawingLength, METRIC_SCALE, type LengthScale } from '@mintplayer/mercator-core';
import type { HeightChoice, PlaceHeight } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsDropdownDirective, BsDropdownItemComponent, BsDropdownMenuComponent } from '@mintplayer/ng-bootstrap/dropdown';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';

/**
 * Which height is meant (docs/mercator_leftovers_PRD.md D28): a click where points or corners lie above each other opens the list of
 * their heights there, a survey point with its number and its code. The list opens by itself; closed without a choice, its
 * button stays at the click to open it again, and Escape or a click elsewhere takes the click back.
 */
@Component({
  selector: 'app-height-choice',
  imports: [BsButtonTypeDirective, BsDropdownDirective, BsDropdownItemComponent, BsDropdownMenuComponent, TranslateKeyPipe],
  templateUrl: './height-choice.component.html',
  styleUrl: './height-choice.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HeightChoiceComponent {
  /** The click, in CSS pixels from the canvas's corner. */
  readonly x = input(0);
  readonly y = input(0);
  readonly choice = input.required<HeightChoice>();
  /** The user's length unit and the drawing's: the heights are shown in it. */
  readonly scale = input<LengthScale>(METRIC_SCALE);
  /** The chosen height, by its place in the list. */
  readonly chosen = output<number>();

  protected readonly colors = Color;
  private readonly trigger = viewChild.required<ElementRef<HTMLButtonElement>>('trigger');

  constructor() {
    afterNextRender(() => this.trigger().nativeElement.click());
  }

  protected choose(value: unknown): void {
    if (typeof value === 'number') this.chosen.emit(value);
  }

  protected heightOf(place: PlaceHeight): string {
    return formatDrawingLength(place.height, this.scale());
  }

  /** A survey point's number and code, to tell it from the others. */
  protected nameOf(place: PlaceHeight): string {
    return [place.number, place.code].filter((part) => part !== undefined && part !== '').join(' ');
  }
}
