import { ChangeDetectionStrategy, Component, computed, input, model, output, signal } from '@angular/core';
import { POLAR_INCREMENTS, type SnapKind } from '@mintplayer/mercator-snap';
import type { AngleUnit } from '@mintplayer/mercator-core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsToggleButtonComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsDropdownDirective, BsDropdownItemComponent, BsDropdownMenuComponent } from '@mintplayer/ng-bootstrap/dropdown';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsOffcanvasComponent, BsOffcanvasHeaderDirective } from '@mintplayer/ng-bootstrap/offcanvas';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { AID_KINDS, AID_TOGGLES, LINK_TOGGLE, type AidToggle, type DraftingAids } from './drafting-aids';

/** How long a finger holds a toggle to open its settings, as a right click does (§5.29, §5.39). */
const LONG_PRESS_MS = 500;

/**
 * The status bar's drafting toggles (PRD §5.39): GRID, SNAP, ORTHO, POLAR, OSNAP, OTRACK and DYN, each with its function
 * key. A right click (or a long press) opens the toggle's settings: the snap kinds, the polar step, the spacings. ORTHO
 * and POLAR turn each other off, as in AutoCAD.
 */
@Component({
  selector: 'app-drafting-toggles',
  imports: [
    BsButtonTypeDirective,
    BsDropdownDirective,
    BsDropdownItemComponent,
    BsDropdownMenuComponent,
    BsFormComponent, BsFormControlDirective,
    BsOffcanvasComponent,
    BsOffcanvasHeaderDirective,
    BsToggleButtonComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './drafting-toggles.component.html',
  styleUrl: './drafting-toggles.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DraftingTogglesComponent {
  readonly aids = model.required<DraftingAids>();
  /** The readout's unit: the polar steps are offered in it. */
  readonly angleUnit = input<AngleUnit | 'dms'>('gon');
  readonly changed = output<DraftingAids>();
  /** LINK (§5.42) is the drawing's, not the browser's: its mode, and the user's default for drawings without one. */
  readonly link = input(true);
  readonly linkedByDefault = input(true);
  readonly linkChange = output<boolean>();
  readonly linkedByDefaultChange = output<boolean>();

  protected readonly colors = Color;
  protected readonly toggles = AID_TOGGLES;
  protected readonly linkToggle = LINK_TOGGLE;
  /** The key each toggle shows, from the live keymap (D22); the page gives them. */
  readonly keys = input<Readonly<Record<string, string>>>({});
  protected keyFor(id: string): string {
    return this.keys()[id] ?? '';
  }
  protected readonly kinds = AID_KINDS;
  /** The toggle whose settings are open. */
  protected readonly settingsFor = signal<AidToggle | 'link' | null>(null);
  protected readonly open = computed(() => this.settingsFor() !== null);
  protected readonly steps = computed(() => POLAR_INCREMENTS[this.angleUnit() === 'dms' ? 'deg' : (this.angleUnit() as AngleUnit)]);
  private press: ReturnType<typeof setTimeout> | undefined;

  protected labelOf(kind: SnapKind): string {
    return `app.snap${kind[0].toUpperCase()}${kind.slice(1)}`;
  }

  /** The key of what an aid's button does, for its tooltip: `app.aidGridTitle` … `app.aidLinkTitle`. */
  protected titleOf(id: string): string {
    return `app.aid${id[0].toUpperCase()}${id.slice(1)}Title`;
  }

  /** The key of what a snap mode's button does, for its tooltip: `app.snapEndpointTitle` … */
  protected kindTitleOf(kind: SnapKind): string {
    return `${this.labelOf(kind)}Title`;
  }

  protected toggle(id: AidToggle, on: boolean): void {
    this.set(id, on);
  }

  /** Sets a toggle; ORTHO and POLAR exclude each other. Also what the function keys call. */
  set(id: AidToggle, on: boolean): void {
    const next: DraftingAids = { ...this.aids(), [id]: on };
    if (on && id === 'ortho') next.polar = false;
    if (on && id === 'polar') next.ortho = false;
    this.update(next);
  }

  protected update(next: DraftingAids): void {
    this.aids.set(next);
    this.changed.emit(next);
  }

  protected openSettings(e: Event | null, id: AidToggle | 'link'): void {
    e?.preventDefault();
    this.settingsFor.set(id);
  }

  protected holdStart(id: AidToggle | 'link', e: PointerEvent): void {
    if (e.pointerType !== 'touch') return;
    this.press = setTimeout(() => this.openSettings(null, id), LONG_PRESS_MS);
  }

  protected holdEnd(): void {
    clearTimeout(this.press);
  }

  protected setKind(kind: SnapKind, on: boolean): void {
    const kinds = this.aids().kinds.filter((k) => k !== kind);
    if (on) kinds.push(kind);
    this.update({ ...this.aids(), kinds });
  }

  protected setConfirm(on: boolean): void {
    this.update({ ...this.aids(), confirm: on });
  }

  protected setNumber(key: 'gridSpacing' | 'snapSpacing', text: string): void {
    const value = Number(text.replace(',', '.'));
    if (value > 0) this.update({ ...this.aids(), [key]: value });
  }

  protected setStep(step: unknown): void {
    if (typeof step === 'number') this.update({ ...this.aids(), polarStep: step });
  }

  protected close(): void {
    this.settingsFor.set(null);
  }
}
