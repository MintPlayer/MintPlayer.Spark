import { ChangeDetectionStrategy, Component, computed, effect, ElementRef, input, signal, viewChild } from '@angular/core';
import { AnimationEasing, AnimationProperty } from '@mintplayer/mercator-cad';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsDropdownDirective, BsDropdownItemComponent, BsDropdownMenuComponent } from '@mintplayer/ng-bootstrap/dropdown';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { inject } from '@angular/core';
import { freshClipName } from '../../viewer/animation/clip-edits';
import { keyName, TIMELINE_FPS, type AnimationController } from '../../viewer/animation/animation-controller';
import { labelsFitting, rulerTicks } from './timeline-geometry';

/** The easings of the key menu, in the menu's order, with the text key of each (D17). */
export const EASINGS: readonly { readonly easing: number; readonly label: string }[] = [
  { easing: AnimationEasing.Linear, label: 'app.easingLinear' },
  { easing: AnimationEasing.EaseIn, label: 'app.easingEaseIn' },
  { easing: AnimationEasing.EaseOut, label: 'app.easingEaseOut' },
  { easing: AnimationEasing.EaseInOut, label: 'app.easingEaseInOut' },
  { easing: AnimationEasing.Step, label: 'app.easingStep' },
];

const PROPERTY_LABELS: Readonly<Record<number, string>> = {
  [AnimationProperty.Move]: 'app.animationMove',
  [AnimationProperty.Rotate]: 'app.animationRotate',
  [AnimationProperty.Scale]: 'app.animationScale',
  [AnimationProperty.Colour]: 'app.animationColour',
  [AnimationProperty.Opacity]: 'app.animationOpacity',
  [AnimationProperty.Vertex]: 'app.animationVertex',
};

/** A key being dragged: where the pointer went down, and how far it has moved, in seconds. */
interface Drag {
  readonly x: number;
  readonly width: number;
}

/**
 * The Timeline window (docs/mercator_image_icon_export_PRD.md D17, M7): the clip picker with new, rename and delete, the clip's length
 * and loop, play and the time, the Animate mode, and a row per animated shape and layer with its keys as diamonds. A drag retimes the
 * keys (snapped to frames), a click selects one (Shift adds), and the selected keys take an easing, copy, paste and delete. The worker
 * holds the animation; this window asks (`AnimationController`).
 */
@Component({
  selector: 'app-timeline',
  imports: [BsButtonTypeDirective, BsDropdownDirective, BsDropdownItemComponent, BsDropdownMenuComponent, BsFormComponent, BsFormControlDirective, SparkIconComponent, TranslateKeyPipe],
  templateUrl: './timeline.component.html',
  styleUrl: './timeline.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TimelineComponent {
  readonly host = input.required<AnimationController>();
  /** Whether this tab may change the drawing. */
  readonly editable = input(true);

  private readonly lang = inject(SparkLanguageService);
  protected readonly colors = Color;
  protected readonly easings = EASINGS;
  protected readonly fps = TIMELINE_FPS;
  protected readonly keyName = keyName;
  protected readonly lane = viewChild<ElementRef<HTMLElement>>('lane');

  /** The clip's name being typed: for a new clip, or a rename; null when no name is being asked. */
  protected readonly naming = signal<{ readonly mode: 'new' | 'rename'; readonly text: string } | null>(null);
  protected readonly refused = signal<string | null>(null);
  /** Keys being dragged: how far, in seconds, before the drop. */
  protected readonly dragged = signal(0);
  private drag: Drag | null = null;
  private dragMoved = false;
  private scrubbing = false;

  protected readonly duration = computed(() => this.host().duration());
  private readonly ruler = viewChild<ElementRef<HTMLElement>>('ruler');
  /** The ruler's width in CSS pixels: it takes as many labels as fit, so the end's label never runs into the one before it. */
  private readonly rulerWidth = signal(0);
  protected readonly ticks = computed(() => rulerTicks(this.duration(), TIMELINE_FPS, labelsFitting(this.rulerWidth())));

  constructor() {
    effect((onCleanup) => {
      const ruler = this.ruler()?.nativeElement;
      if (ruler === undefined || typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver((entries) => this.rulerWidth.set(entries[0]?.contentRect.width ?? 0));
      observer.observe(ruler);
      onCleanup(() => observer.disconnect());
    });
  }
  protected readonly timeText = computed(() => {
    const time = this.host().time();
    return `${time.toFixed(2)} s · ${Math.round(time * TIMELINE_FPS)}`;
  });
  protected readonly hasSelection = computed(() => this.host().selection().size > 0);

  /** A key's place along the lane, in percent. */
  protected percent(time: number): number {
    const duration = this.duration();
    return duration > 0 ? Math.min(100, Math.max(0, (time / duration) * 100)) : 0;
  }

  protected propertyLabel(property: number, vertex: number): string {
    const label = this.lang.t(PROPERTY_LABELS[property] ?? 'app.animationMove');
    return property === AnimationProperty.Vertex ? `${label} ${vertex + 1}` : label;
  }

  // ---- Clips ----

  protected pickClip(value: unknown): void {
    this.host().open(value === null || value === undefined || value === '' ? null : Number(value));
  }

  protected askNew(): void {
    this.refused.set(null);
    this.naming.set({ mode: 'new', text: freshClipName(this.host().clips(), this.lang.t('app.animationClipName', 'Clip')) });
  }

  protected askRename(): void {
    const clip = this.host().clip();
    if (clip === null) return;
    this.refused.set(null);
    this.naming.set({ mode: 'rename', text: clip.name });
  }

  protected typed(event: Event): void {
    const naming = this.naming();
    if (naming !== null) this.naming.set({ ...naming, text: (event.target as HTMLInputElement).value });
  }

  protected async confirmName(): Promise<void> {
    const naming = this.naming();
    const clip = this.host().clip();
    if (naming === null) return;
    const refusal = naming.mode === 'new' ? await this.host().newClip(naming.text) : clip === null ? null : await this.host().renameClip(clip.id, naming.text);
    if (refusal === null) {
      this.naming.set(null);
      this.refused.set(null);
    } else this.refused.set(refusal);
  }

  protected cancelName(): void {
    this.naming.set(null);
    this.refused.set(null);
  }

  protected async removeClip(): Promise<void> {
    const clip = this.host().clip();
    if (clip !== null) await this.host().deleteClip(clip.id);
  }

  protected async lengthTyped(event: Event): Promise<void> {
    const clip = this.host().clip();
    const seconds = Number.parseFloat((event.target as HTMLInputElement).value);
    if (clip === null || !Number.isFinite(seconds)) return;
    const refusal = await this.host().setDuration(clip.id, seconds);
    this.refused.set(refusal);
  }

  protected loopToggled(): void {
    const clip = this.host().clip();
    if (clip !== null) void this.host().setLoops(clip.id, !clip.loops);
  }

  // ---- The scrubber ----

  private timeAt(event: PointerEvent, element: HTMLElement): number {
    const box = element.getBoundingClientRect();
    return box.width > 0 ? ((event.clientX - box.left) / box.width) * this.duration() : 0;
  }

  protected scrubDown(event: PointerEvent): void {
    if (this.host().clip() === null) return;
    const element = event.currentTarget as HTMLElement;
    element.setPointerCapture(event.pointerId);
    this.scrubbing = true;
    this.host().pause();
    this.host().seek(this.timeAt(event, element));
  }

  protected scrubMove(event: PointerEvent): void {
    if (this.scrubbing) this.host().seek(this.timeAt(event, event.currentTarget as HTMLElement));
  }

  protected scrubUp(): void {
    this.scrubbing = false;
  }

  protected step(frames: number): void {
    this.host().pause();
    this.host().seek(this.host().time() + frames / TIMELINE_FPS);
  }

  protected playPause(): void {
    if (this.host().playing()) this.host().pause();
    else this.host().play();
  }

  // ---- Keys ----

  protected keyDown(event: PointerEvent, name: string): void {
    event.stopPropagation();
    const host = this.host();
    // A key outside the selection becomes it (Shift adds); one inside it stays, so that the group is dragged together.
    if (!host.selection().has(name) || event.shiftKey) host.select(name, event.shiftKey);
    const lane = event.currentTarget as HTMLElement;
    lane.setPointerCapture(event.pointerId);
    this.drag = { x: event.clientX, width: lane.parentElement?.getBoundingClientRect().width ?? 1 };
    this.dragMoved = false;
    this.dragged.set(0);
  }

  protected keyMove(event: PointerEvent): void {
    if (this.drag === null) return;
    const seconds = ((event.clientX - this.drag.x) / this.drag.width) * this.duration();
    if (Math.abs(seconds) * TIMELINE_FPS >= 0.5) this.dragMoved = true;
    this.dragged.set(Math.round(seconds * TIMELINE_FPS) / TIMELINE_FPS);
  }

  protected keyUp(): void {
    if (this.drag === null) return;
    const delta = this.dragged();
    this.drag = null;
    this.dragged.set(0);
    if (this.dragMoved && delta !== 0 && this.editable()) this.host().retime(delta);
  }

  protected rowDown(event: PointerEvent): void {
    // A click on empty lane: nothing selected, and the playhead goes there.
    this.host().clearSelection();
    if (this.host().clip() !== null) {
      const lane = (event.currentTarget as HTMLElement).querySelector<HTMLElement>('[data-lane]');
      if (lane !== null) this.host().seek(this.timeAt(event, lane));
    }
  }

  protected keysKey(event: KeyboardEvent): void {
    if (event.key === 'Delete' || event.key === 'Backspace') {
      this.host().deleteSelected();
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c') {
      this.host().copySelected();
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'v') {
      this.host().paste(null);
    } else if (event.key === ' ') {
      this.playPause();
    } else if (event.key === 'ArrowLeft') {
      this.step(-1);
    } else if (event.key === 'ArrowRight') {
      this.step(1);
    } else {
      return;
    }
    event.preventDefault();
  }

  protected easingChosen(value: unknown): void {
    this.host().setEasing(Number(value));
  }
}
