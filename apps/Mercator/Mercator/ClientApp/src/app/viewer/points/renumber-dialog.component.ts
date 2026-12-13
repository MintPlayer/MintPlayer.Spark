import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { ExistingNumbers } from '@mintplayer/mercator-cad';
import type { RenumberChoice } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';

/** What the numbers come from: counted over the points, counted around a shape, or the old ones with an amount added. */
type RenumberHow = 'count' | 'around' | 'offset';

const HOWS: readonly { readonly how: RenumberHow; readonly name: string }[] = [
  { how: 'count', name: 'app.renumberHowCount' },
  { how: 'around', name: 'app.renumberHowAround' },
  { how: 'offset', name: 'app.renumberHowOffset' },
];

const whole = (text: string): number | null => (/^[+-]?\d{1,15}$/u.test(text.trim()) ? Number(text) : null);

/**
 * RENUMBER's form (docs/mercator_surveying_PRD.md D5): it says how, and the command then asks for the points, or for the shape
 * whose corners they stand on. What was filled in last is there again the next time.
 */
@Component({
  selector: 'app-renumber-dialog',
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
  templateUrl: './renumber-dialog.component.html',
  // The fields stand as in Quick select.
  styleUrl: '../quick-select.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RenumberDialogComponent {
  readonly open = input.required<boolean>();
  /** Whether the points are chosen already: then the form is all there is to do. */
  readonly chosen = input(false);
  readonly submitted = output<RenumberChoice>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly hows = HOWS;
  protected readonly how = signal<RenumberHow>('count');
  protected readonly first = signal('1');
  protected readonly step = signal('1');
  protected readonly offset = signal('1000');
  protected readonly order = signal<'number' | 'drawn'>('number');
  protected readonly direction = signal<'clockwise' | 'counterclockwise'>('clockwise');
  protected readonly existing = signal<ExistingNumbers>('skip');

  /** The answer the fields make; null while one of them is no whole number, or the numbers would not change. */
  protected readonly choice = computed<RenumberChoice | null>(() => {
    const existing = this.existing();
    const how = this.how();
    if (how === 'offset') {
      const offset = whole(this.offset());
      return offset === null || offset === 0 ? null : { rule: { by: 'offset', offset, existing }, order: 'number' };
    }
    const first = this.first().trim();
    const step = whole(this.step());
    if (first === '' || step === null || step < 1) return null;
    return { rule: { by: 'count', first, step, existing }, order: how === 'around' ? this.direction() : this.order() };
  });

  protected readonly next = computed(() => (this.how() === 'around' ? 'app.renumberPickShape' : this.chosen() ? 'app.renumberApply' : 'app.renumberPickPoints'));

  protected apply(): void {
    const choice = this.choice();
    if (choice !== null) this.submitted.emit(choice);
  }
}
