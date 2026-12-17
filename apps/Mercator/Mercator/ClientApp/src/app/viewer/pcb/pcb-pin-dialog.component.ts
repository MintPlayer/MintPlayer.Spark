import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PcbPinType } from '@mintplayer/mercator-cad';
import { PCB_PIN_TYPES, type PcbPinChoice } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';

/** The directions a pin leaves its body in, in degrees counter-clockwise from +x: the pin's rotation. */
const ORIENTATIONS: readonly { readonly degrees: number; readonly name: string }[] = [
  { degrees: 0, name: 'app.pcbOrientationRight' },
  { degrees: 90, name: 'app.pcbOrientationUp' },
  { degrees: 180, name: 'app.pcbOrientationLeft' },
  { degrees: 270, name: 'app.pcbOrientationDown' },
];

const length = (text: string): number | null => (/^\d+([.,]\d+)?$/u.test(text.trim()) && Number(text.trim().replace(',', '.')) > 0 ? Number(text.trim().replace(',', '.')) : null);

/**
 * The Pin tool's form (docs/mercator_pcb_PRD.md §5.4 L6, D2, D13): the pin's number, name, electrical type, length and the direction it
 * leaves the body in. The tool then places pins on the 50 mil grid, the number counting on. What was filled in last is there again.
 */
@Component({
  selector: 'app-pcb-pin-dialog',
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
  templateUrl: './pcb-pin-dialog.component.html',
  styleUrl: '../quick-select.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcbPinDialogComponent {
  readonly open = input.required<boolean>();
  readonly submitted = output<PcbPinChoice>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly types = PCB_PIN_TYPES.map((name, value) => ({ value, name }));
  protected readonly orientations = ORIENTATIONS;
  protected readonly number = signal('1');
  protected readonly name = signal('');
  protected readonly pinType = signal<number>(PcbPinType.Passive);
  protected readonly length = signal('2.54');
  protected readonly orientation = signal(180);

  /** The answer the fields make; null while the length is no length. */
  protected readonly choice = computed<PcbPinChoice | null>(() => {
    const long = length(this.length());
    return long === null ? null : { number: this.number().trim(), name: this.name().trim(), pinType: this.pinType(), length: long, rotation: (this.orientation() * Math.PI) / 180 };
  });

  protected apply(): void {
    const choice = this.choice();
    if (choice !== null) this.submitted.emit(choice);
  }
}
