import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { QUICK_SELECT_TYPES, quickSelectQueryProperties, type QueryOperator, type QuickSelectMode, type QuickSelectRequest } from '@mintplayer/mercator-snap';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';

/** The operators, with the key of the name each is shown by. */
const OPERATORS: readonly { operator: QueryOperator; name: string }[] = [
  { operator: 'equals', name: 'app.quickSelectOpEquals' },
  { operator: 'notEquals', name: 'app.quickSelectOpNotEquals' },
  { operator: 'greater', name: 'app.quickSelectOpGreater' },
  { operator: 'less', name: 'app.quickSelectOpLess' },
  { operator: 'wildcard', name: 'app.quickSelectOpWildcard' },
  // Styles PRD D42: "Comment contains" finds a shape by a part of its comment.
  { operator: 'contains', name: 'app.quickSelectOpContains' },
];

const MODES: readonly { mode: QuickSelectMode; name: string }[] = [
  { mode: 'replace', name: 'app.quickSelectReplace' },
  { mode: 'add', name: 'app.quickSelectAdd' },
  { mode: 'exclude', name: 'app.quickSelectExclude' },
];

/**
 * QSELECT's form (PRD §5.38, M6): the entity type (or any), a property, an operator, a value, and whether the result
 * replaces the selection, joins it or is taken out of it. The command that shows it evaluates the answer.
 */
@Component({
  selector: 'app-quick-select',
  imports: [
    BsButtonTypeDirective,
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
  templateUrl: './quick-select.component.html',
  styleUrl: './quick-select.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class QuickSelectComponent {
  readonly open = input.required<boolean>();
  readonly submitted = output<QuickSelectRequest>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly types = QUICK_SELECT_TYPES;
  protected readonly operators = OPERATORS;
  protected readonly modes = MODES;
  /** The type chosen: its name, or null for any. */
  protected readonly type = signal<string | null>(null);
  /** The property compared, or null to select by type alone. */
  protected readonly property = signal<string | null>(null);
  protected readonly operator = signal<QueryOperator>('equals');
  protected readonly value = signal('');
  protected readonly mode = signal<QuickSelectMode>('replace');
  // A board item's Net too (followups PRD D7, #884), which is a query's alone.
  protected readonly properties = computed(() => quickSelectQueryProperties(this.type()));

  protected chooseType(name: string | null): void {
    this.type.set(name);
    // A property the new type lacks is let go.
    if (this.property() !== null && !this.properties().some((p) => p.key === this.property())) this.property.set(null);
  }

  protected chooseProperty(key: string | null): void {
    this.property.set(key);
  }

  protected label(key: string): string {
    return `app.prop${key.charAt(0).toUpperCase()}${key.slice(1)}`;
  }

  protected apply(): void {
    this.submitted.emit({
      query: { type: this.type(), property: this.property(), operator: this.operator(), value: this.value() },
      mode: this.mode(),
    });
  }
}
