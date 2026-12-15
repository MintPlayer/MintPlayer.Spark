import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { attributeSpec, type AttributeSpec, type TextStyleInfo } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { attributeFormProblem, FIELD_CHOICES, formOfAttribute, specOfForm, type AttributeForm } from './annotation-forms';
import type { AnnotationHost } from './annotation-host';

/** What the command gives: a new definition's starting spec, or the handle of the one that is edited. */
export interface AttributeDefinitionData {
  readonly spec?: AttributeSpec;
  readonly handle?: string;
  readonly styles: readonly TextStyleInfo[];
  readonly owner: string | null;
}

/**
 * The attribute definition's form (ATTDEF, annotation PRD F1, D11): the tag, what is asked, the default, the text style and height,
 * the modes, and what it fills itself in with. A new definition answers the whole spec; an edit answers only what changed.
 */
@Component({
  selector: 'app-attribute-definition-dialog',
  imports: [
    BsButtonTypeDirective,
    BsCheckboxComponent,
    BsFormComponent,
    BsFormControlDirective,
    BsGridColumnDirective,
    BsGridComponent,
    BsGridRowDirective,
    BsModalComponent,
    BsModalFooterDirective,
    BsModalHeaderDirective,
    BsSelectComponent,
    BsSelectOption,
    FormsModule,
    TranslateKeyPipe,
  ],
  templateUrl: './attribute-definition-dialog.component.html',
  styleUrl: '../quick-select.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AttributeDefinitionDialogComponent {
  readonly open = input.required<boolean>();
  readonly data = input<AttributeDefinitionData | undefined>(undefined);
  readonly host = input.required<AnnotationHost>();
  readonly submitted = output<AttributeSpec | Partial<AttributeSpec>>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly fieldChoices = FIELD_CHOICES;
  /** The spec the form started from; null while an edit's definition is being read. */
  private readonly base = signal<AttributeSpec | null>(null);
  protected readonly form = signal<AttributeForm | null>(null);
  protected readonly styles = computed(() => this.data()?.styles ?? []);
  protected readonly problem = computed(() => {
    const form = this.form();
    return form === null ? 'tag' : attributeFormProblem(form);
  });

  constructor() {
    effect(() => {
      const data = this.data();
      if (!this.open() || data === undefined) return;
      untracked(() => {
        this.base.set(null);
        this.form.set(null);
        if (data.spec !== undefined) this.start(data.spec);
        else if (data.handle !== undefined) void this.host().ask({ kind: 'definition', handle: data.handle }).then((answer) => answer.spec !== null && this.start(answer.spec));
        else this.start(attributeSpec());
      });
    });
  }

  private start(spec: AttributeSpec): void {
    this.base.set(spec);
    this.form.set(formOfAttribute(spec));
  }

  protected set<K extends keyof AttributeForm>(key: K, value: AttributeForm[K]): void {
    this.form.update((form) => (form === null ? form : { ...form, [key]: value }));
  }

  protected apply(): void {
    const [base, form] = [this.base(), this.form()];
    if (base === null || form === null || this.problem() !== null) return;
    const next = specOfForm(base, form);
    // The command takes the whole spec (sheet-dialogs.ts); an edit changes only what differs from the definition.
    this.submitted.emit(next);
  }
}
