import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { flipped, movedOn, numbersOf, stripOf, THINNEST_CUT, turnedRound, withNumbers, withThickness, type BoxCut, type Cut, type Vec3 } from '@mintplayer/mercator-view3d';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { SceneSection } from '../images/image-setup';
import { inMeasure, inScene, MILLIMETRES, unitName, type SceneCuts, type SceneMeasure } from './scene-cuts';
import type { SceneSections } from './scene-sections';
import { StripToolsComponent } from './strip-tools.component';

/** The planes through the middle of everything: one level, and two upright ones. */
export type MiddlePlane = 'level' | 'front' | 'side';

type FieldKey = 'position' | 'tilt' | 'turn' | 'thickness' | 'width' | 'depth' | 'height';

interface Field {
  readonly key: FieldKey;
  /** Null: empty. */
  readonly value: number | null;
  readonly angle: boolean;
  readonly disabled: boolean;
}

const SIDES: readonly FieldKey[] = ['width', 'depth', 'height'];
const round = (value: number, digits: number): number => Number(value.toFixed(digits)) + 0;
const field = (key: FieldKey, value: number | null, angle = false, disabled = false): Field => ({ key, value: value === null ? null : round(value, angle ? 2 : 3), angle, disabled });

function fieldsOf(cut: Cut): readonly Field[] {
  if (cut.kind === 'box') return [...SIDES.map((key, axis) => field(key, cut.size[axis])), field('turn', (cut.turn * 180) / Math.PI, true)];
  const { position, tilt, turn } = numbersOf(cut);
  // A level plane isn't turned to any side.
  return [field('position', position), field('tilt', tilt, true), field('turn', turn, true, tilt < 0.005), field('thickness', cut.kind === 'slice' ? cut.thickness : null)];
}

/** The cut with a number typed into one of its fields; null when it isn't one. */
function changed(cut: Cut, key: FieldKey, typed: number | null): Cut | null {
  if (cut.kind !== 'box' && key === 'thickness') return withThickness(cut, typed !== null && typed > 0 ? typed : null);
  if (typed === null) return null;
  if (cut.kind !== 'box') return withNumbers(cut, { [key]: typed });
  if (key === 'turn') return { ...cut, turn: (typed * Math.PI) / 180 };
  return { ...cut, size: cut.size.map((side, axis) => (SIDES[axis] === key ? Math.max(THINNEST_CUT, typed) : side)) as [number, number, number] as Vec3 };
}

/**
 * The cuts of a 3D window (docs/mercator_3d_views_PRD.md D34), under its picture: a plane on the face that is clicked next or through the middle, a box, the
 * list, and the numbers of the one that is chosen. With `sections`, a cut is kept with a name (D36), and those that were are listed.
 */
@Component({
  selector: 'app-cut-tools',
  imports: [BsButtonTypeDirective, BsFormComponent, BsFormControlDirective, SparkIconComponent, StripToolsComponent, TranslateKeyPipe],
  templateUrl: './cut-tools.component.html',
  styleUrl: './cut-tools.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CutToolsComponent {
  readonly cuts = input.required<SceneCuts>();
  /** What its numbers are in. */
  readonly measure = input<SceneMeasure>(MILLIMETRES);
  /** Whether there is something to see. */
  readonly ready = input(false);
  /** What is cut and can't be filled, because it isn't closed. */
  readonly unfilled = input<readonly string[]>([]);
  /** Those that were kept with a name; null where nothing can be kept. */
  readonly sections = input<SceneSections | null>(null);
  /** The ones that this window can be cut by. */
  readonly listed = input<readonly SceneSection[]>([]);
  /** The chosen one has other numbers. */
  readonly moved = output();
  /** The chosen one is to be kept as a section. */
  readonly keep = output();
  /** The window is to be cut by this one, or no longer. */
  readonly use = output<SceneSection>();
  readonly discard = output<SceneSection>();
  /** A plane through the middle is wanted. */
  readonly middle = output<MiddlePlane>();
  /** A box round everything is wanted. */
  readonly around = output();
  /** The window has a point cloud, so a box is a strip of it (D43). */
  readonly strips = input(false);
  /** A strip is to be drawn, from above. */
  readonly stripDrawn = output();
  /** A level strip of everything is wanted, for a floor plan. */
  readonly levelStrip = output();
  /** The view is to look straight at the chosen one. */
  readonly facing = output();

  protected readonly colors = Color;
  protected readonly middles: readonly MiddlePlane[] = ['level', 'front', 'side'];
  protected readonly unit = computed(() => unitName(this.measure()));
  /** The sections are listed. */
  protected readonly open = signal(false);
  private readonly named = computed(() => new Map(this.listed().map((section) => [section.id, section])));
  /** The section that each cut is, and the one that is chosen. */
  protected readonly kept = computed(() => this.cuts().sections().map((id) => (id === null ? null : (this.named().get(id) ?? null))));
  protected readonly chosen = computed(() => this.kept()[this.cuts().chosen()] ?? null);
  protected readonly fields = computed<readonly Field[]>(() => {
    const cut = this.cuts().cut();
    return cut === null || this.cuts().off() ? [] : fieldsOf(inMeasure(cut, this.measure()));
  });

  /** The chosen one as a strip. */
  protected readonly strip = computed(() => {
    const cut = this.cuts().cut();
    return cut?.kind === 'box' && this.strips() ? stripOf(cut) : null;
  });
  /** How far the next strip is, as it was typed; null: as thick as this one is. */
  private readonly typedStep = signal<number | null>(null);
  protected readonly step = computed(() => {
    const strip = this.strip();
    return this.typedStep() ?? (strip === null ? 0 : round(strip.box.size[strip.level ? 2 : 1] / this.measure().unit, 3));
  });

  protected setStep(event: Event): void {
    const input = event.target as HTMLInputElement;
    const typed = Number.parseFloat(input.value);
    this.typedStep.set(typed > 0 ? typed : null);
    input.value = `${this.step()}`;
  }

  protected stepStrip(times: number): void {
    const strip = this.strip();
    if (strip === null) return;
    this.cuts().change(movedOn(strip.box, times * this.step() * this.measure().unit, strip.level));
    this.moved.emit();
  }

  /** Its drawing belongs to the section. */
  protected readonly keepStrip = (): SceneSection | null => {
    this.keep.emit();
    // `listed` has it at the next round only.
    const id = this.cuts().section();
    return this.sections()?.all().find((section) => section.id === id) ?? null;
  };

  protected drawStrip(): void {
    const cuts = this.cuts();
    if (cuts.strip() !== null) return cuts.cancel();
    cuts.waiting.set(false);
    this.stripDrawn.emit();
  }

  protected set(key: FieldKey, event: Event): void {
    const input = event.target as HTMLInputElement;
    const [cuts, typed] = [this.cuts(), Number.parseFloat(input.value)];
    const cut = cuts.cut();
    const next = cut === null ? null : changed(inMeasure(cut, this.measure()), key, Number.isFinite(typed) ? typed : null);
    if (next !== null) {
      cuts.change(inScene(next, this.measure()));
      this.moved.emit();
    }
    // What was refused or rounded shows what it is now.
    input.value = `${this.fields().find((one) => one.key === key)?.value ?? ''}`;
  }

  protected flip(): void {
    const cut = this.cuts().cut();
    if (cut === null) return;
    this.cuts().change(cut.kind === 'box' ? turnedRound(stripOf(cut).box) : flipped(cut));
    this.moved.emit();
  }

  protected turn(box: BoxCut): void {
    this.cuts().change(box);
    this.moved.emit();
  }

  protected rename(section: SceneSection, event: Event): void {
    const input = event.target as HTMLInputElement;
    this.sections()?.rename(section.id, input.value.trim());
    // A name that was refused shows what it is now.
    input.value = this.chosen()?.name ?? '';
  }
}
