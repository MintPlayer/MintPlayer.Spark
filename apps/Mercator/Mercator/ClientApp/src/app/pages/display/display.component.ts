import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsRadioComponent } from '@mintplayer/ng-bootstrap/radio';
import { LINE_WEIGHT_DISPLAYS, type LineWeightDisplay } from '@mintplayer/mercator-render';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { DisplayPreferencesService } from '../../preferences/display-preferences.service';

/**
 * The Display page, in Spark's account area (styles PRD D55): how the user's drawings look on screen. A choice is saved
 * at once, and every open editor follows it.
 */
@Component({
  selector: 'app-display',
  imports: [BsAlertComponent, BsFormComponent, BsRadioComponent, TranslateKeyPipe],
  templateUrl: './display.component.html',
  styleUrl: './display.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class DisplayComponent {
  private readonly service = inject(DisplayPreferencesService);

  protected readonly choices = LINE_WEIGHT_DISPLAYS;
  protected readonly lineWeights = this.service.lineWeights;
  protected readonly status = signal<'idle' | 'saving' | 'saved' | 'failed'>('idle');

  protected async chooseLineWeights(display: LineWeightDisplay): Promise<void> {
    if (display === this.lineWeights()) return;
    this.status.set('saving');
    try {
      await this.service.saveLineWeights(display);
      this.status.set('saved');
    } catch {
      this.status.set('failed');
    }
  }
}
