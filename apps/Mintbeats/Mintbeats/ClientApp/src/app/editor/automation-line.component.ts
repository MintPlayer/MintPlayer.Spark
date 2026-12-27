import { ChangeDetectionStrategy, Component, computed, ElementRef, inject, input, signal } from '@angular/core';
import type { Automated, AutomationPoint, Fraction, Track } from '@mintplayer/music-model';
import { add, compare, earliest, latest, nearest, rangeOf, removePoint, setPoint, subtract, toNumber, withoutPoint, withPoint, ZERO } from '@mintplayer/music-model';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { SongStore } from '../song/song-store';
import { placeOf, valueText } from './automation';
import { fill } from './words';

const GRID: Fraction = [1, 16];
/** Room above and below the line, so that a point at either end can be taken hold of. */
const EDGE = 8;
const STILL = 3;

interface Drag {
  readonly pointer: number;
  readonly x: number;
  readonly y: number;
  /** The point that is moved; null: a new one. */
  readonly from: AutomationPoint | null;
  readonly point: AutomationPoint;
}

/** The line of one track in the arrangement: for its volume, its pan, or what it sends to the reverb or the delay (docs/mintbeats_PRD.md D67). */
@Component({
  selector: 'app-automation-line',
  templateUrl: './automation-line.component.html',
  styleUrl: './automation-line.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AutomationLineComponent {
  readonly track = input.required<Track>();
  readonly what = input.required<Automated>();
  /** Pixels for a whole note. */
  readonly scale = input.required<number>();
  readonly width = input.required<number>();
  readonly height = input.required<number>();
  /** The end of the song. */
  readonly end = input.required<Fraction>();

  protected readonly store = inject(SongStore);
  private readonly language = inject(SparkLanguageService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly drag = signal<Drag | null>(null);
  /** The points that the last two presses began on; null: beside the points. */
  private pressed: readonly (AutomationPoint | null)[] = [];

  private readonly own = computed(() => this.track().automation[this.what()]);
  private readonly points = computed(() => {
    const drag = this.drag();
    if (drag === null) return this.own();
    return withPoint(drag.from === null ? this.own() : withoutPoint(this.own(), drag.from.at), drag.point);
  });
  protected readonly isLevel = computed(() => this.points().length === 0);

  protected readonly dots = computed(() => {
    const [what, song] = [this.what(), this.store.song()];
    const [low, high] = rangeOf(what);
    return this.points().map((point) => {
      const text = valueText(what, point.value);
      return {
        point,
        x: toNumber(point.at) * this.scale(),
        y: this.toY(point.value),
        low: Math.round(low * 100),
        high: Math.round(high * 100),
        now: Math.round(point.value * 100),
        text,
        label: fill(this.language.t('app.line.point'), { track: this.track().name, what: this.language.t(`app.line.${what}`), ...placeOf(song, point.at) }),
      };
    });
  });

  protected readonly path = computed(() => {
    const dots = this.dots();
    const width = this.width();
    if (dots.length === 0) {
      const y = this.toY(this.slider());
      return `M0 ${y}H${width}`;
    }
    return `M0 ${dots[0].y}${dots.map((d) => `L${d.x.toFixed(1)} ${d.y.toFixed(1)}`).join('')}H${width}`;
  });

  /** What the track has without a line. */
  private slider(): number {
    const { volume, pan, effects } = this.track();
    return { volume, pan, reverb: effects.reverb, delay: effects.delay }[this.what()];
  }

  private toY(value: number): number {
    const [low, high] = rangeOf(this.what());
    return EDGE + ((high - value) / (high - low)) * (this.height() - 2 * EDGE);
  }

  private pointAt(event: PointerEvent): AutomationPoint {
    const box = this.host.nativeElement.getBoundingClientRect();
    const [low, high] = rangeOf(this.what());
    const share = Math.min(1, Math.max(0, (event.clientY - box.top - EDGE) / (this.height() - 2 * EDGE)));
    return {
      at: this.inside(nearest(Math.max(0, (event.clientX - box.left) / this.scale()), GRID)),
      value: Math.round((high - share * (high - low)) * 100) / 100,
    };
  }

  private inside(at: Fraction): Fraction {
    return latest(ZERO, earliest(at, this.end()));
  }

  protected down(event: PointerEvent, from: AutomationPoint | null): void {
    event.stopPropagation();
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    this.pressed = [this.pressed.at(-1) ?? null, from];
    this.store.activate(this.track().id);
    if (!this.store.mayEdit()) return;
    // The area, which listens: a point that is held can be drawn anew.
    (event.currentTarget as Element).closest('[data-line]')?.setPointerCapture(event.pointerId);
    this.drag.set({ pointer: event.pointerId, x: event.clientX, y: event.clientY, from, point: from ?? this.pointAt(event) });
  }

  protected move(event: PointerEvent): void {
    const drag = this.drag();
    if (drag === null || drag.pointer !== event.pointerId) return;
    // A point stays where it is until the pointer really moves.
    if (drag.from === drag.point && Math.abs(event.clientX - drag.x) <= STILL && Math.abs(event.clientY - drag.y) <= STILL) return;
    this.drag.set({ ...drag, point: this.pointAt(event) });
  }

  protected up(event: PointerEvent): void {
    const drag = this.drag();
    if (drag === null || drag.pointer !== event.pointerId) return;
    this.drag.set(null);
    this.put(drag.point, drag.from);
  }

  protected cancel(): void {
    this.drag.set(null);
  }

  private put(point: AutomationPoint, from: AutomationPoint | null): void {
    const [track, what] = [this.track().id, this.what()];
    void this.store.run('changeLine', (song) => setPoint(song, track, what, point, from?.at ?? null));
  }

  /** The area gets it, since that captured the pointer. A double press beside the points only makes one. */
  protected doubleClick(): void {
    const [first, second] = this.pressed;
    if (first && second && compare(first.at, second.at) === 0) this.remove(second);
  }

  private remove(point: AutomationPoint): void {
    const [track, what] = [this.track().id, this.what()];
    void this.store.run('changeLine', (song) => removePoint(song, track, what, point.at));
  }

  protected keydown(event: KeyboardEvent, point: AutomationPoint): void {
    if (event.key === 'Delete' || event.key === 'Backspace') this.remove(point);
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const at = this.inside(event.key === 'ArrowLeft' ? subtract(point.at, GRID) : add(point.at, GRID));
      // Not over the point next to it: that one would be gone.
      if (!this.own().some((p) => compare(p.at, at) === 0)) this.put({ ...point, at }, point);
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      const by = (event.shiftKey ? 0.01 : 0.05) * (event.key === 'ArrowUp' ? 1 : -1);
      this.put({ ...point, value: Math.round((point.value + by) * 100) / 100 }, point);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }
}
