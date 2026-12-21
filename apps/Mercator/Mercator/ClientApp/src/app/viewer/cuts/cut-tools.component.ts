import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { flipped, numbersOf, THINNEST_CUT, withNumbers, withThickness, type Cut, type Vec3 } from '@mintplayer/mercator-view3d';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { inMeasure, inScene, MILLIMETRES, unitName, type SceneCuts, type SceneMeasure } from './scene-cuts';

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
 * list, and the numbers of the one that is chosen.
 */
@Component({
  selector: 'app-cut-tools',
  imports: [BsButtonTypeDirective, BsFormComponent, BsFormControlDirective, SparkIconComponent, TranslateKeyPipe],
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
  /** A plane through the middle is wanted. */
  readonly middle = output<MiddlePlane>();
  /** A box round everything is wanted. */
  readonly around = output();
  /** The view is to look straight at the chosen one. */
  readonly facing = output();

  protected readonly colors = Color;
  protected readonly middles: readonly MiddlePlane[] = ['level', 'front', 'side'];
  protected readonly unit = computed(() => unitName(this.measure()));
  protected readonly fields = computed<readonly Field[]>(() => {
    const cut = this.cuts().cut();
    return cut === null || this.cuts().off() ? [] : fieldsOf(inMeasure(cut, this.measure()));
  });

  protected set(key: FieldKey, event: Event): void {
    const input = event.target as HTMLInputElement;
    const [cuts, typed] = [this.cuts(), Number.parseFloat(input.value)];
    const cut = cuts.cut();
    const next = cut === null ? null : changed(inMeasure(cut, this.measure()), key, Number.isFinite(typed) ? typed : null);
    if (next !== null) cuts.change(inScene(next, this.measure()));
    // What was refused or rounded shows what it is now.
    input.value = `${this.fields().find((one) => one.key === key)?.value ?? ''}`;
  }

  protected flip(): void {
    const cut = this.cuts().cut();
    if (cut !== null) this.cuts().change(flipped(cut));
  }
}
