import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { ParcelsDialogData } from '@mintplayer/mercator-snap';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsGridColumnDirective, BsGridComponent, BsGridRowDirective } from '@mintplayer/ng-bootstrap/grid';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import type { ParcelRow, ParcelsHost, ReportFormat } from './parcels-host';

/**
 * PARCELS' form (docs/mercator_surveying_PRD.md D23, D24): the parcels first, with a name each, their area and perimeter and the
 * total; below them each parcel's corners; then the two files. What the cadastral file still lacks is named at its field.
 */
@Component({
  selector: 'app-parcels-dialog',
  imports: [
    BsAlertComponent,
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
    BsTableComponent,
    FormsModule,
    TranslateKeyPipe,
  ],
  templateUrl: './parcels-dialog.component.html',
  styleUrl: './parcels-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ParcelsDialogComponent {
  private readonly lang = inject(SparkLanguageService);

  readonly open = input.required<boolean>();
  /** What the command says the form is about: the shapes that were chosen. */
  readonly data = input<unknown>(undefined);
  readonly host = input.required<ParcelsHost>();
  readonly dismissed = output<void>();

  protected readonly colors = Color;
  protected readonly format = signal<ReportFormat>('text');

  constructor() {
    // The form opens with a command's data: the shapes are read from the drawing each time.
    effect(() => {
      const data = this.data() as ParcelsDialogData | undefined;
      if (this.open() && data !== undefined) untracked(() => this.host().load(data.entities));
    });
  }

  /** What was left out, with a count each: `Left out: open polylines: 2, circles: 1.` Empty when nothing was. */
  protected readonly leftOut = computed(() => {
    const { open, circles, other } = this.host().leftOut();
    const parts = [
      open > 0 ? `${this.lang.t('app.parcelsLeftOutOpen')}: ${open}` : '',
      circles > 0 ? `${this.lang.t('app.parcelsLeftOutCircles')}: ${circles}` : '',
      other > 0 ? `${this.lang.t('app.parcelsLeftOutOther')}: ${other}` : '',
    ].filter((part) => part !== '');
    return parts.length === 0 ? '' : this.lang.t('app.parcelsLeftOut').replace('{0}', parts.join(', '));
  });

  protected cornerCount(row: ParcelRow): string {
    return this.lang.t('app.parcelsCornerCount').replace('{0}', String(row.corners.length));
  }

  protected problem(kind: 'missing' | 'system' | 'corners' | undefined): string {
    return kind === undefined ? '' : this.lang.t(kind === 'missing' ? 'app.parcelsMissing' : kind === 'system' ? 'app.parcelsSystemMissing' : 'app.parcelsFewCorners');
  }

  protected value(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  protected saveReport(): void {
    this.host().saveReport(this.format());
  }

  protected saveCadastral(): void {
    this.host().saveCadastral();
  }
}
