import { NgTemplateOutlet } from '@angular/common';
import { afterNextRender, ChangeDetectionStrategy, Component, DestroyRef, effect, ElementRef, inject, Injector, input, output, signal, untracked, viewChild } from '@angular/core';
import { formatDrawingLength, METRIC_SCALE, type LengthScale } from '@mintplayer/mercator-core';
import type { HeightBox, PanelField, PointPanel, PanelFieldState } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { typesItself } from './command-line.component';

/** The part of the command session the panel types into (point-on-shape PRD D17): a fake in the spec. */
export interface PanelSession {
  typePanel(field: PanelField, text: string): boolean;
  placeHeld(options?: { readonly split?: boolean }): boolean;
  releaseHeld(): boolean;
  typeHeight(text: string): boolean;
  placeHeight(): boolean;
}

/** The letter each box carries on the panel (D10: D and L share one place, the letter says which it is). */
const LETTERS: Readonly<Record<PanelField, string>> = { near: 'A', far: 'B', perpendicular: 'D', length: 'L', delta: 'Δ', total: 'L', x: 'X', y: 'Y' };
const TITLES: Readonly<Record<PanelField, string>> = {
  near: 'app.panelNearTitle',
  far: 'app.panelFarTitle',
  perpendicular: 'app.panelPerpendicularTitle',
  length: 'app.panelLengthTitle',
  // Extend (line tools PRD D19): the signed change and the new total, each following the other.
  delta: 'app.panelDeltaTitle',
  total: 'app.panelTotalTitle',
  // Point confirmation (docs/mercator_point_confirmation_PRD.md D1): the coordinates of a point held on a free spot.
  x: 'app.panelXTitle',
  y: 'app.panelYTitle',
};

/**
 * The panel at the cursor (point-on-shape PRD D11, D18), one for DYN on or off. While the cursor hovers a shape it follows
 * the cursor and shows the distances to the shape's neighbouring points; once a click holds a point (D1) it is pinned
 * beside it, its first box is focused, and the boxes type through the session (D17). Off a shape it is dynamic input
 * (PRD §5.39): the prompt and an input box, or a distance and an angle with Tab between them. A field that was typed is
 * locked while the cursor moves the other. Enter accepts, in the forms of §5.34: relative by default (as AutoCAD's
 * DYNPICOORDS 0), `#` for absolute. A `#` before a number alone is a survey point's. Anything that is no number (an option, `END`) goes to the page as typed.
 */
@Component({
  selector: 'app-dynamic-input',
  imports: [BsButtonTypeDirective, BsFormComponent, BsFormControlDirective, NgTemplateOutlet, TranslateKeyPipe],
  templateUrl: './dynamic-input.component.html',
  styleUrl: './dynamic-input.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DynamicInputComponent {
  /** The box's place, in CSS pixels from the canvas's corner. */
  readonly x = input(0);
  readonly y = input(0);
  /** The panel sits left of / above its point instead of right of / below it, near the canvas's edges (D20). */
  /** The length unit and the drawing's unit: the panel's boxes show their values in it (line tools PRD D22). */
  readonly scale = input<LengthScale>(METRIC_SCALE);
  readonly flipX = input(false);
  readonly flipY = input(false);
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
  /** The panel's state, while the cursor is on a shape or a point is held; null for dynamic input alone. */
  readonly panel = input<PointPanel | null>(null);
  /** Whether dynamic input's own fields show too (DYN on, nothing held). */
  readonly dyn = input(true);
  /** The point's height (docs/mercator_leftovers_PRD.md D29): what it gets where the cursor is, or what was typed; null where none is asked. */
  readonly height = input<HeightBox | null>(null);
  /** What the panel types into. */
  readonly session = input<PanelSession | null>(null);
  /** Something changed in the session: the page measures again. */
  readonly changed = output<void>();

  protected readonly colors = Color;
  protected readonly letters = LETTERS;
  protected readonly titles = TITLES;
  protected readonly distance = signal('');
  protected readonly angle = signal('');
  protected readonly value = signal('');
  /** What the user typed in each panel box since the point was held, and the boxes whose text gave no point. */
  protected readonly texts = signal<Partial<Record<PanelField, string>>>({});
  protected readonly invalid = signal<ReadonlySet<PanelField>>(new Set());
  /** The text typed in the Z box, and whether it gave no height. */
  protected readonly heightTyped = signal('');
  protected readonly heightInvalid = signal(false);
  private readonly first = viewChild<ElementRef<HTMLInputElement>>('first');
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private wasHeld = false;
  private heldAt: readonly [number, number] | null = null;
  private turn: number | undefined;

  constructor() {
    const destroyRef = inject(DestroyRef);
    // A new prompt starts with empty fields.
    effect(() => {
      this.prompt();
      untracked(() => this.clear());
    });
    // A click that holds a point focuses the first box (D17): on the hold, and when a click elsewhere holds again.
    effect(() => {
      const panel = this.panel();
      untracked(() => {
        const held = panel?.held === true;
        const moved = held && this.heldAt !== null && (panel!.point[0] !== this.heldAt[0] || panel!.point[1] !== this.heldAt[1]);
        const retyped = panel?.fields.some((f) => f.typed) === true;
        if (!held) {
          this.texts.set({});
          this.invalid.set(new Set());
        }
        // A second click on the same free spot moves nothing, but the canvas took the focus with it.
        const asked = panel?.turn !== this.turn;
        this.turn = panel?.turn;
        if (held && (!this.wasHeld || asked || (moved && !retyped))) {
          this.texts.set({});
          this.invalid.set(new Set());
          afterNextRender(() => this.focusBox(panel!.first), { injector: this.injector });
        }
        this.wasHeld = held;
        this.heldAt = held ? [panel!.point[0], panel!.point[1]] : null;
      });
    });
    afterNextRender(() => {
      // Typing outside a field goes into the box, as the command line takes it otherwise.
      const steer = (e: KeyboardEvent): void => {
        if (e.defaultPrevented || e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey || typesItself(e.target, e.key)) return;
        // Outside a box, a digit is still for the point that is asked for: on the command line a lone number is a distance.
        const panel = this.panel();
        if (panel?.free === true) this.focusBox(panel.first);
        else this.first()?.nativeElement.focus();
      };
      document.addEventListener('keydown', steer);
      destroyRef.onDestroy(() => document.removeEventListener('keydown', steer));
    });
  }

  /** A box's text: what the user typed in it, or else the live value in the length unit (DV's readout). */
  protected textOf(state: PanelFieldState): string {
    const text = this.texts()[state.field];
    return text !== undefined && (state.typed || this.invalid().has(state.field)) ? text : formatDrawingLength(state.value, this.scale());
  }

  protected isInvalid(field: PanelField): boolean {
    return this.invalid().has(field);
  }

  /** Typing in a box moves the point live; text that gives no point marks the box and leaves the point (D17). */
  protected panelTyped(field: PanelField, e: Event): void {
    const text = (e.target as HTMLInputElement).value;
    this.texts.update((t) => ({ ...t, [field]: text }));
    const ok = this.session()?.typePanel(field, text) ?? false;
    this.invalid.update((set) => {
      // X and Y are two halves of one point; a length replaces both, and either of them replaces a length.
      const kept = this.panel()?.free === true && ok ? [...set].filter((one) => (one === 'length') === (field === 'length')) : set;
      const next = new Set(kept);
      if (ok) next.delete(field);
      else next.add(field);
      return next;
    });
    this.changed.emit();
  }

  protected panelKey(field: PanelField, e: KeyboardEvent): void {
    const panel = this.panel();
    if (panel === null || !panel.held) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      // Point confirmation D3: Enter goes from a typed X to Y; anywhere else it places, so Enter alone accepts the click.
      if (panel.free === true && field === 'x' && !this.isInvalid('x') && panel.fields.some((f) => f.field === 'x' && f.typed)) this.focusBox('y');
      else this.place(e.ctrlKey && panel.splits);
    } else if (e.key === 'Escape') {
      // The panel takes the key, so the page's Escape does not also end the command (D17).
      if (this.session()?.releaseHeld() === true) {
        e.preventDefault();
        e.stopPropagation();
        (e.target as HTMLElement).blur();
        this.changed.emit();
      }
    } else if (e.key === 'Tab') this.nextBox(e);
  }

  /** Tab stays in the held panel: its enabled boxes, then Z, and round again. */
  private nextBox(e: KeyboardEvent): void {
    e.preventDefault();
    e.stopPropagation();
    const boxes = [...this.host.nativeElement.querySelectorAll<HTMLInputElement>('[data-viewer-panel-field], [data-viewer-dyn-height]')].filter((box) => !box.disabled);
    const at = boxes.indexOf(e.target as HTMLInputElement);
    const next = boxes[(at + (e.shiftKey ? -1 : 1) + boxes.length) % boxes.length];
    next?.focus();
    next?.select();
  }

  protected hasLength(panel: PointPanel): boolean {
    return panel.fields.some((f) => f.field === 'length');
  }

  /** The Z box's text: what was typed for this point, or the height it gets as it is. */
  protected heightText(box: HeightBox): string {
    if (box.typed || this.heightInvalid()) return this.heightTyped();
    return box.height === null ? '' : formatDrawingLength(box.height, this.scale());
  }

  /** Typing in the Z box holds the height for this point (D29); emptied, the point has none. */
  protected typeHeight(e: Event): void {
    const text = (e.target as HTMLInputElement).value;
    this.heightTyped.set(text);
    this.heightInvalid.set(this.session()?.typeHeight(text) !== true);
    this.changed.emit();
  }

  /**
   * Enter in the Z box: the point goes where the other boxes say, or a held one where it is held; a corner that stays in its
   * place gets the height (D30). Otherwise the height waits for the click, and typing goes on in the first box.
   */
  protected heightKey(e: KeyboardEvent): void {
    const held = this.panel()?.held === true;
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      if (this.heightInvalid()) return;
      if (held) this.place(false);
      else if (this.line() !== '') this.accept();
      else if (this.session()?.placeHeight() === true) this.changed.emit();
      else if (this.first() !== undefined) this.first()?.nativeElement.focus();
      else (e.target as HTMLElement).blur();
    } else if (e.key === 'Tab' && held) {
      this.nextBox(e);
    } else if (e.key === 'Escape' && this.session()?.releaseHeld() === true) {
      e.preventDefault();
      e.stopPropagation();
      (e.target as HTMLElement).blur();
      this.changed.emit();
    }
  }

  protected place(split: boolean): void {
    // A coordinate that is no number is not placed as something else (point confirmation D3).
    if (this.panel()?.free === true && (this.invalid().size > 0 || this.heightInvalid())) return;
    if (this.session()?.placeHeld(split ? { split: true } : {}) === true) this.changed.emit();
  }

  private focusBox(field: PanelField): void {
    const box = this.host.nativeElement.querySelector<HTMLInputElement>(`[data-viewer-panel-field="${field}"]`);
    if (box === null) return;
    box.focus();
    box.select();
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
    // `#3,4` and `#3<45` are absolute; `#12` is the survey point with that number (surveying PRD D6).
    if (/^#.*[,<]/u.test(v)) return v.slice(1);
    // A relative pair is read from the previous point; a lone number or a word is left alone.
    return this.relative() && v.includes(',') && !v.startsWith('@') ? `@${v}` : v;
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
