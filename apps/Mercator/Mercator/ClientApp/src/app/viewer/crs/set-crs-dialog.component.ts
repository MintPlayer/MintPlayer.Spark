import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { crsName } from '@mintplayer/mercator-core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsRadioComponent } from '@mintplayer/ng-bootstrap/radio';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { firstValueFrom } from 'rxjs';
import { apiRefusal } from '../../import/drawing-upload.service';
import { fill, KNOWN_SYSTEMS } from './crs-texts';

/**
 * "Set the coordinate system" (surveying PRD D25): it says which system the drawing's coordinates are in, and moves nothing.
 * Converting is another command, because confusing the two ruins a drawing. When the shapes lie where another system has its
 * coordinates, the form says so: then the choice is probably wrong.
 */
@Component({
  selector: 'app-set-crs-dialog',
  imports: [BsAlertComponent, BsButtonTypeDirective, BsFormComponent, BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective, BsRadioComponent, TranslateKeyPipe],
  templateUrl: './set-crs-dialog.component.html',
  styleUrl: './crs-dialogs.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SetCrsDialogComponent {
  private readonly http = inject(HttpClient);
  private readonly lang = inject(SparkLanguageService);

  readonly open = model(false);
  /** The drawing's key. */
  readonly key = input.required<string>();
  /** The system it says it is in now. */
  readonly crs = input.required<string>();
  /** The system in whose area the shapes lie; null when they lie in none, undefined for a drawing without shapes. */
  readonly liesIn = input<string | null | undefined>(undefined);
  /** Saves what waits: the drawing opens again afterwards, and would lose it. False when that doesn't get through. */
  readonly saved = input.required<() => Promise<boolean>>();
  /** It was set. */
  readonly changed = output<void>();

  protected readonly colors = Color;
  protected readonly systems = KNOWN_SYSTEMS;
  protected readonly chosen = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  /** What the shapes' place says against the choice, or null. */
  protected readonly doubt = computed(() => {
    const lies = this.liesIn();
    const chosen = this.chosen();
    if (lies === undefined || lies === chosen) return null;
    return lies === null ? fill(this.lang, 'app.crsLiesNowhere', crsName(chosen)) : fill(this.lang, 'app.crsLiesElsewhere', crsName(lies), crsName(chosen));
  });

  constructor() {
    effect(() => {
      if (!this.open()) return;
      untracked(() => {
        this.chosen.set(this.crs());
        this.error.set(null);
      });
    });
  }

  protected async apply(): Promise<void> {
    if (this.chosen() === this.crs()) {
      this.open.set(false);
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      if (!(await this.saved()())) throw new Error(this.lang.t('app.convertUnsaved'));
      await firstValueFrom(this.http.put(`/api/mercator/drawings/${encodeURIComponent(this.key())}/meta`, { crs: this.chosen() }));
      this.open.set(false);
      this.changed.emit();
    } catch (error) {
      this.error.set(apiRefusal(error, (key, fallback) => this.lang.t(key, fallback)));
    } finally {
      this.busy.set(false);
    }
  }
}
