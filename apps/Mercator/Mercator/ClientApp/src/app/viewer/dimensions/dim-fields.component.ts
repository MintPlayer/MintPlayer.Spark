import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { DimStyle } from '@mintplayer/mercator-annotate';
import type { DimStyleField } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import {
  ARROW_CHOICES,
  arrowChoiceOf,
  arrowLabelKey,
  choiceLabelKey,
  DIM_FIELD_GROUPS,
  fieldLabelKey,
  fieldPatch,
  fieldsOfGroup,
  fieldValue,
  groupLabelKey,
  parseNumber,
  type FieldValue,
} from './dim-fields';

/**
 * The fields of a dimension style in their groups (lines, arrows, text, fit, numbers, units), shared by the style form and the form of
 * one dimension's own values (annotation PRD D4, M10). Sizes are mm on paper. With a `base` (the style a dimension has) a field that
 * differs from it is marked, and has "as in the style" to put it back.
 */
@Component({
  selector: 'app-dim-fields',
  // The fields sit in the dialog's own <bs-form>; the directive styles this template's inputs.
  imports: [BsButtonTypeDirective, BsCheckboxComponent, BsFormControlDirective, BsGridColumnDirective, BsGridComponent, BsGridRowDirective, BsSelectComponent, BsSelectOption, FormsModule, TranslateKeyPipe],
  templateUrl: './dim-fields.component.html',
  styleUrl: './dim-fields.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DimFieldsComponent {
  readonly fields = input.required<readonly DimStyleField[]>();
  /** The values shown. */
  readonly style = input.required<DimStyle>();
  /** The style the values are compared with; null for the style form itself. */
  readonly base = input<DimStyle | null>(null);
  readonly unitsPerMetre = input(1);
  /** The drawing's scale n of 1:n: what a size in mm on paper is read at (D1). */
  readonly scale = input<number | null>(null);
  /** A short prefix for the ids and marks of the fields, so two forms never share an id. */
  readonly prefix = input('dim');
  /** One field changed: the change in the style's own terms. */
  readonly changed = output<Partial<DimStyle>>();
  /** One field goes back to the style's value (`base`). */
  readonly reset = output<keyof DimStyle>();

  protected readonly colors = Color;
  protected readonly arrows = ARROW_CHOICES;
  protected readonly arrowLabelKey = arrowLabelKey;
  protected readonly fieldLabelKey = fieldLabelKey;
  protected readonly choiceLabelKey = choiceLabelKey;
  /** Fields whose typed text is no number: the text stays and says so. */
  protected readonly invalid = signal<ReadonlySet<string>>(new Set());

  protected readonly groups = computed(() =>
    DIM_FIELD_GROUPS.map((group) => ({ group, label: groupLabelKey(group), fields: fieldsOfGroup(this.fields(), group) })).filter((g) => g.fields.length > 0),
  );

  protected value(field: DimStyleField): FieldValue {
    return fieldValue(this.style(), field, this.unitsPerMetre(), this.scale());
  }

  protected text(field: DimStyleField): string {
    return String(this.value(field));
  }

  protected flag(field: DimStyleField): boolean {
    return this.value(field) === true;
  }

  /** The value of a field differs from the style's. */
  protected differs(field: DimStyleField): boolean {
    const base = this.base();
    return base !== null && base[field.key] !== this.style()[field.key];
  }

  /** The block name of an arrow the drawing has of its own: a name the list does not know is shown as it is. */
  protected ownArrow(field: DimStyleField): string | null {
    const name = String(this.style()[field.key]);
    return arrowChoiceOf(name) === null ? name : null;
  }

  protected set(field: DimStyleField, value: FieldValue): void {
    const patch = fieldPatch(field, value, this.unitsPerMetre(), this.style(), this.scale());
    this.invalid.update((set) => {
      const next = new Set(set);
      if (patch === null) next.add(field.key);
      else next.delete(field.key);
      return next;
    });
    if (patch !== null) this.changed.emit(patch);
  }

  /** A typed number: a comma counts as the decimal point. */
  protected typed(field: DimStyleField, text: string): void {
    this.set(field, field.kind === 'text' ? text : parseNumber(text));
  }

  protected choice(field: DimStyleField, value: unknown): void {
    this.set(field, field.kind === 'arrow' ? String(value) : Number(value));
  }
}
