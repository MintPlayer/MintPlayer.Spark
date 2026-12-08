import { afterNextRender, ChangeDetectionStrategy, Component, DestroyRef, effect, ElementRef, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { StationField } from '@mintplayer/mercator-snap';
import { typesItself } from './command-line.component';

/**
 * Dynamic input (DYN, PRD §5.39): the prompt and an input box at the cursor. While it is on, typing goes here instead of
 * the command line. A point after the first has two fields, a distance and an angle, with Tab between them: a field that
 * was typed is locked while the cursor moves the other. Enter accepts, in the forms of §5.34: relative by default (as
 * AutoCAD's DYNPICOORDS 0), `#` for absolute. Anything that is no number (an option, `END`) goes to the page as typed.
 */
@Component({
  selector: 'app-dynamic-input',
  imports: [BsFormComponent, BsFormControlDirective, TranslateKeyPipe],
  templateUrl: './dynamic-input.component.html',
  styleUrl: './dynamic-input.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DynamicInputComponent {
  /** The box's place, in CSS pixels from the canvas's corner. */
  readonly x = input(0);
  readonly y = input(0);
  /** The command's prompt, translated. */
  readonly prompt = input('');
  /** The point after a first one: the distance and angle fields; otherwise one field. */
  readonly polar = input(false);
  /** Whether the point is relative to a previous one, so a typed `x,y` is read as `@x,y`. */
  readonly relative = input(false);
  /** The cursor's distance and angle, shown in the fields not yet typed. */
  readonly liveDistance = input('');
  readonly liveAngle = input('');
  readonly submitted = output<string>();
  /**
   * Styles PRD D40: at a PAR or PERP start on a line, the three station fields (the perpendicular distance, and the
   * distance from the line's nearer and from its other end), with Tab between them. Empty elsewhere.
   */
  readonly stations = input<readonly StationField[]>([]);
  readonly stationTyped = output<{ field: StationField; text: string }>();

  protected readonly distance = signal('');
  protected readonly stationLabels: Readonly<Record<StationField, string>> = {
    perpendicular: 'app.stationPerpendicular',
    fromNear: 'app.stationFromNear',
    fromFar: 'app.stationFromFar',
  };
  protected readonly stationTitles: Readonly<Record<StationField, string>> = {
    perpendicular: 'app.dynStationPerpendicularTitle',
    fromNear: 'app.dynStationFromNearTitle',
    fromFar: 'app.dynStationFromFarTitle',
  };
  protected readonly angle = signal('');
  protected readonly value = signal('');
  private readonly first = viewChild<ElementRef<HTMLInputElement>>('first');

  constructor() {
    const destroyRef = inject(DestroyRef);
    // A new prompt starts with empty fields.
    effect(() => {
      this.prompt();
      untracked(() => this.clear());
    });
    afterNextRender(() => {
      // Typing outside a field goes into the box, as the command line takes it otherwise.
      const steer = (e: KeyboardEvent): void => {
        if (e.defaultPrevented || e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey || typesItself(e.target)) return;
        this.first()?.nativeElement.focus();
      };
      document.addEventListener('keydown', steer);
      destroyRef.onDestroy(() => document.removeEventListener('keydown', steer));
    });
  }

  protected key(e: KeyboardEvent): void {
    if (e.key === 'Enter' || (e.key === ' ' && !this.polar() && this.value().trim() === '')) {
      e.preventDefault();
      this.accept();
    } else if (e.key === 'Escape') {
      this.clear();
      (e.target as HTMLElement).blur();
    }
  }

  /** What the fields say, as one line the page's point parser reads (§5.34). */
  line(): string {
    const d = this.distance().trim();
    const a = this.angle().trim();
    if (this.polar()) {
      if (d !== '' && a !== '') return `@${d}<${a}`;
      if (d !== '') return d;
      if (a !== '') return `@${this.liveDistance()}<${a}`;
      return this.value().trim();
    }
    const v = this.value().trim();
    if (v.startsWith('#')) return v.slice(1);
    // A relative pair is read from the previous point; a lone number or a word is left alone.
    return this.relative() && v.includes(',') && !v.startsWith('@') ? `@${v}` : v;
  }

  /** Enter in a station field puts the start there; an empty field does nothing. */
  protected acceptStation(field: StationField, e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      this.key(e);
      return;
    }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const text = (e.target as HTMLInputElement).value.trim();
    if (text !== '') this.stationTyped.emit({ field, text });
  }

  protected accept(): void {
    const text = this.line();
    this.clear();
    this.submitted.emit(text);
  }

  private clear(): void {
    this.distance.set('');
    this.angle.set('');
    this.value.set('');
  }

  protected typed(which: 'distance' | 'angle' | 'value', e: Event): void {
    this[which].set((e.target as HTMLInputElement).value);
  }
}
