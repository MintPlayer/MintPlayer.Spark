import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { ImageExportController } from './image-export.controller';
import { ImageExportPanelComponent } from './image-export-panel.component';

/** The image exports in a dialog of their own, for a page without a plot dialog: a project's (docs/mercator_3d_views_PRD.md D9). */
@Component({
  selector: 'app-image-export-dialog',
  imports: [BsButtonTypeDirective, BsFormComponent, BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective, ImageExportPanelComponent, TranslateKeyPipe],
  template: `
    <bs-modal [(open)]="open" size="xl" scrollable>
      <ng-container *bsModalHeader>{{ 'app.imgModeImages' | t }}</ng-container>
      @if (open()) {
        <!-- bs-modal renders at the end of <body>: the fields need their own <bs-form> for their styles. -->
        <bs-form data-image-dialog>
          <app-image-export-panel [controller]="controller()" />
        </bs-form>
      }
      <ng-container *bsModalFooter>
        <button type="button" [color]="colors.secondary" (click)="open.set(false)" data-image-dialog-close>{{ 'app.plotClose' | t }}</button>
      </ng-container>
    </bs-modal>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ImageExportDialogComponent {
  readonly controller = input.required<ImageExportController>();
  readonly open = model(false);
  protected readonly colors = Color;
}
