import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { csvHead, csvSeparatorOf, saveCsv } from './csv-file';

/** What COORDCSV gives its last form: the finished text and how many rows it has. */
export interface CoordinatesCsvData {
  readonly csv: string;
  readonly rows: number;
}

/** The lines the form shows of the file. */
const SHOWN_LINES = 6;

/**
 * COORDCSV's last form (annotation PRD D8, surveying PRD F5): the first lines of the file as it will be written, the separator that the
 * decimal sign gave it, and the button that saves it. The file is the command's text: nothing is made again here.
 */
@Component({
  selector: 'app-coordinates-csv-dialog',
  imports: [BsButtonTypeDirective, BsFormComponent, BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective, TranslateKeyPipe],
  templateUrl: './coordinates-csv-dialog.component.html',
  styleUrl: './coordinates-csv-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CoordinatesCsvDialogComponent {
  readonly open = input.required<boolean>();
  readonly data = input<CoordinatesCsvData | undefined>(undefined);
  /** The file name offered to the browser. */
  readonly fileName = input('coordinates.csv');
  /** The file was handed to the browser. */
  readonly saved = output<void>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly head = computed(() => csvHead(this.data()?.csv ?? '', SHOWN_LINES));
  protected readonly separator = computed(() => csvSeparatorOf(this.data()?.csv ?? ''));

  protected save(): void {
    const data = this.data();
    if (data === undefined) return;
    saveCsv(data.csv, this.fileName());
    this.saved.emit();
  }
}
