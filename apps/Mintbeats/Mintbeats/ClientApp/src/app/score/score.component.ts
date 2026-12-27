import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, ElementRef, inject, input, output, signal, viewChild } from '@angular/core';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsThemeService } from '@mintplayer/ng-bootstrap/theming';
import type { Fraction, Song } from '@mintplayer/music-model';
import { fraction } from '@mintplayer/music-model';
import type { Cursor, Ghost, Hit, Selected } from '@mintplayer/music-notation';
import { DARK, LIGHT, loadMusicFont, ScoreView } from '@mintplayer/music-notation';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';

/** A place on the staff that was pointed at. */
export interface ScoreTap {
  readonly hit: Hit;
  readonly event: PointerEvent;
}

/** What a pointer that is down does: it can become a note, a frame around notes, or the page being moved. */
export type Gesture = 'press' | 'frame' | 'pan';

export interface Frame {
  readonly notes: readonly Selected[];
  /** Added to what is selected. */
  readonly adds: boolean;
}

interface Place {
  readonly track: string;
  readonly staff: number;
}

/** A pointer that moved less than this was put down, not dragged. */
const STILL = 6;
/** The playhead is kept this far from the bottom of what is in view. */
const FOLLOW_MARGIN = 40;

/**
 * The staff as an element: it draws the song, scrolls, and says what is pointed at. What a press means is the page's to say (`gestureOf`);
 * without that a tap is told and a drag scrolls, as on the page that only plays.
 */
@Component({
  selector: 'app-score',
  imports: [BsAlertComponent, TranslateKeyPipe],
  templateUrl: './score.component.html',
  styleUrl: './score.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ScoreComponent {
  readonly song = input.required<Song>();
  readonly playhead = input<number | null>(null);
  readonly sounding = input<ReadonlySet<string>>(new Set());
  readonly sung = input<ReadonlySet<string>>(new Set());
  readonly selection = input<ReadonlySet<string>>(new Set());
  readonly ghost = input<Ghost | null>(null);
  readonly cursors = input<readonly Cursor[]>([]);
  /** Tracks that somebody else is writing in. */
  readonly dimmed = input<ReadonlySet<string>>(new Set());
  readonly zoom = input(1);
  readonly barsPerLine = input<number | null>(null);
  /** The grid and the voice that a press falls on. */
  readonly gridOf = input<() => { readonly grid: Fraction; readonly voice: number }>(() => ({ grid: fraction(1, 4), voice: 0 }));
  /** What a press does. Null: a finger scrolls as everywhere, by the browser itself. */
  readonly gestureOf = input<((tap: ScoreTap) => Gesture) | null>(null);
  /** Dragging a mouse makes a frame around notes. */
  readonly frames = input(false);

  readonly tapped = output<ScoreTap>();
  /** A press that goes on: where the pointer is now, or null when it was given up. */
  readonly pressing = output<ScoreTap | null>();
  readonly pressed = output<ScoreTap>();
  /** A mouse that moves over the staff with no button down; null when it left. */
  readonly hovered = output<ScoreTap | null>();
  readonly framed = output<Frame>();

  private readonly host = viewChild.required<ElementRef<HTMLElement>>('host');
  private readonly theme = inject(BsThemeService);
  private readonly fontReady = signal(false);
  protected readonly fontFailed = signal(false);
  private readonly colors = computed(() => (this.theme.effectiveMode() === 'dark' ? DARK : LIGHT));
  private view: ScoreView | null = null;
  private followed = -1;
  /** The staff that is worked on, which is also the one that is kept in view while the song plays. */
  private place: Place | null = null;
  /** The bar that was asked for before there was a score to show it in. */
  private wanted: number | null = null;

  protected readonly frame = signal<{ readonly x: number; readonly y: number; readonly w: number; readonly h: number } | null>(null);
  private readonly pointers = new Map<number, PointerEvent>();
  private first: PointerEvent | null = null;
  private gesture: Gesture | null = null;
  private moved = false;

  constructor() {
    loadMusicFont(new URL('fonts/bravura.woff2', document.baseURI).href).then(
      () => this.fontReady.set(true),
      () => this.fontFailed.set(true),
    );
    effect(() => {
      if (!this.fontReady()) return;
      const options = { zoom: this.zoom(), barsPerLine: this.barsPerLine(), colors: this.colors() };
      if (this.view === null) this.view = new ScoreView(this.host().nativeElement, options);
      else this.view.configure(options);
    });
    effect(() => {
      const song = this.song();
      if (!this.fontReady() || this.view === null) return;
      this.view.update(song);
      if (this.wanted !== null) this.reveal(this.wanted);
      this.wanted = null;
    });
    effect(() => {
      const state = {
        playhead: this.playhead(),
        sounding: this.sounding(),
        sung: this.sung(),
        selection: this.selection(),
        ghost: this.ghost(),
        cursors: this.cursors(),
        dimmed: this.dimmed(),
      };
      if (!this.fontReady() || this.view === null) return;
      this.view.overlay(state);
      this.followPlayhead(state.playhead);
    });
    inject(DestroyRef).onDestroy(() => this.view?.destroy());
  }

  /** The score as it is laid out, for walking through it from the keyboard. */
  get score() {
    return this.view?.score ?? null;
  }

  /** Brings a bar into view; of a line that is higher than the view, the staff that is worked on. */
  reveal(bar: number, place: Place | null = this.place): void {
    this.place = place;
    if (this.view === null) {
      this.wanted = bar;
      return;
    }
    const host = this.host().nativeElement;
    const line = this.view?.boxOfBar(bar) ?? null;
    if (line === null) return;
    const box = line.h <= host.clientHeight ? line : ((place && this.view?.boxOfStaff(bar, place.track, place.staff)) ?? { ...line, h: Math.max(0, host.clientHeight - 2 * FOLLOW_MARGIN) });
    if (box.y < host.scrollTop) host.scrollTop = Math.max(0, box.y - FOLLOW_MARGIN);
    else if (box.y + box.h > host.scrollTop + host.clientHeight) host.scrollTop = box.y + box.h - host.clientHeight + FOLLOW_MARGIN;
    if (box.x < host.scrollLeft) host.scrollLeft = Math.max(0, box.x - FOLLOW_MARGIN);
    else if (box.x + box.w > host.scrollLeft + host.clientWidth) host.scrollLeft = box.x - FOLLOW_MARGIN;
  }

  private followPlayhead(playhead: number | null): void {
    const score = this.view?.score;
    if (playhead === null || score === undefined) {
      this.followed = -1;
      return;
    }
    const bar = score.bars.findLastIndex((b) => b.start[0] / b.start[1] <= playhead + 1e-6);
    if (bar === this.followed || bar < 0) return;
    this.followed = bar;
    this.reveal(bar);
  }

  private tapAt(event: PointerEvent): ScoreTap | null {
    const hit = this.view?.hit(event.clientX, event.clientY, { ...this.gridOf()(), touch: event.pointerType !== 'mouse' }) ?? null;
    return hit === null ? null : { hit, event };
  }

  protected down(event: PointerEvent): void {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    this.pointers.set(event.pointerId, event);
    if (this.pointers.size > 1) {
      // A second finger: the page is moved, and what the first one began is given up.
      if (this.gesture === 'press') this.pressing.emit(null);
      this.gesture = 'pan';
      this.moved = true;
      return;
    }
    const tap = this.tapAt(event);
    this.first = event;
    this.moved = false;
    this.gesture = tap === null ? 'pan' : (this.gestureOf()?.(tap) ?? (event.pointerType === 'mouse' && this.frames() ? 'frame' : 'pan'));
    // So that a drag that leaves the staff goes on, and its end is heard.
    this.host().nativeElement.setPointerCapture(event.pointerId);
    if (this.gesture === 'press' && tap !== null) this.pressing.emit(tap);
  }

  protected move(event: PointerEvent): void {
    const last = this.pointers.get(event.pointerId);
    if (last === undefined) {
      if (event.pointerType === 'mouse') this.hovered.emit(this.tapAt(event));
      return;
    }
    this.pointers.set(event.pointerId, event);
    if (this.first !== null && Math.hypot(event.clientX - this.first.clientX, event.clientY - this.first.clientY) > STILL) this.moved = true;
    if (this.gesture === 'press') this.pressing.emit(this.tapAt(event));
    else if (this.gesture === 'pan' && this.moved && (event.pointerType === 'mouse' || this.gestureOf() !== null)) {
      const host = this.host().nativeElement;
      const fingers = this.pointers.size;
      host.scrollLeft -= (event.clientX - last.clientX) / fingers;
      host.scrollTop -= (event.clientY - last.clientY) / fingers;
    } else if (this.gesture === 'frame' && this.moved && this.first !== null) {
      const box = this.host().nativeElement.getBoundingClientRect();
      this.frame.set({
        x: Math.min(event.clientX, this.first.clientX) - box.left,
        y: Math.min(event.clientY, this.first.clientY) - box.top,
        w: Math.abs(event.clientX - this.first.clientX),
        h: Math.abs(event.clientY - this.first.clientY),
      });
    }
  }

  protected up(event: PointerEvent): void {
    if (!this.pointers.delete(event.pointerId)) return;
    if (this.pointers.size > 0) return;
    const { gesture, moved, first } = this;
    this.gesture = null;
    this.first = null;
    this.frame.set(null);
    const tap = this.tapAt(event);
    if (gesture === 'press') {
      if (tap === null) this.pressing.emit(null);
      else this.pressed.emit(tap);
    } else if (gesture === 'frame' && moved && first !== null) {
      this.framed.emit({ notes: this.view?.select(first, event) ?? [], adds: event.shiftKey || event.ctrlKey || event.metaKey });
    } else if (!moved && tap !== null) this.tapped.emit(tap);
  }

  protected cancel(event: PointerEvent): void {
    this.pointers.delete(event.pointerId);
    if (this.gesture === 'press') this.pressing.emit(null);
    if (this.pointers.size === 0) this.gesture = null;
    this.frame.set(null);
  }

  protected left(): void {
    this.hovered.emit(null);
  }
}
