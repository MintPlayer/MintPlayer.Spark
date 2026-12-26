import { ChangeDetectionStrategy, Component, effect, inject, input, model, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsCheckboxComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkModerationService } from './spark-moderation.service';
import { describeModerationError } from './spark-vote.component';

/**
 * Report content with a ground and an explanation, also without an account
 * (`/spark/moderation/notice`, needs `Notice/T`). Signed out it also asks a name and an e-mail
 * address. Place it anywhere and open it with `[(open)]`.
 */
@Component({
  selector: 'spark-report-dialog',
  imports: [
    FormsModule, BsAlertComponent, BsButtonTypeDirective, BsCheckboxComponent, BsFormComponent, BsFormControlDirective,
    BsModalComponent, BsModalHeaderDirective, BsModalFooterDirective, BsSelectComponent, BsSelectOption, TranslateKeyPipe,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <bs-modal [open]="open()" (openChange)="!$event && open.set(false)">
      <ng-container *bsModalHeader>{{ 'moderation.reportTitle' | t }}</ng-container>
      @if (open()) {
        <div class="spark-report-dialog">
          @if (error(); as message) { <bs-alert [color]="'danger'" [announce]="true" class="d-block spark-report-error">{{ message }}</bs-alert> }
          @if (sent()) {
            <p class="spark-report-thanks">{{ 'moderation.reported' | t }}</p>
          } @else {
            <bs-form>
              <label for="spark-report-ground">{{ 'moderation.ground.label' | t }}</label>
              <bs-select id="spark-report-ground" class="d-block mb-2 spark-report-ground" [title]="'moderation.ground.label' | t"
                         [ngModel]="ground()" (ngModelChange)="ground.set($event)" [ngModelOptions]="{ standalone: true }">
                @for (code of grounds(); track code) {
                  <option [ngValue]="code">{{ 'moderation.ground.' + code | t }}</option>
                }
              </bs-select>
              <label for="spark-report-explanation">{{ 'moderation.explanation' | t }}</label>
              <textarea id="spark-report-explanation" name="explanation" rows="4" maxlength="5000"
                        [ngModel]="explanation()" (ngModelChange)="explanation.set($event)"></textarea>
              @if (!signedIn()) {
                <label for="spark-report-name">{{ 'moderation.reporterName' | t }}</label>
                <input type="text" id="spark-report-name" name="name" maxlength="200" autocomplete="name"
                       [ngModel]="name()" (ngModelChange)="name.set($event)" />
                <label for="spark-report-email">{{ 'moderation.reporterEmail' | t }}</label>
                <input type="email" id="spark-report-email" name="email" maxlength="254" autocomplete="email"
                       [ngModel]="email()" (ngModelChange)="email.set($event)" />
              }
              <bs-checkbox class="d-block mt-2 spark-report-good-faith" [type]="'checkbox'" [name]="'sparkReportGoodFaith'"
                           [checked]="goodFaith()" (checkedChange)="goodFaith.set($event === true)">{{ 'moderation.goodFaith' | t }}</bs-checkbox>
            </bs-form>
          }
        </div>
      }
      <ng-container *bsModalFooter>
        <button type="button" class="spark-report-cancel" [color]="colors.secondary" (click)="open.set(false)">{{ 'common.cancel' | t }}</button>
        @if (!sent()) {
          <button type="button" class="spark-report-send" [color]="colors.primary" [disabled]="!canSend()" (click)="send()">
            {{ 'moderation.sendReport' | t }}
          </button>
        }
      </ng-container>
    </bs-modal>
  `,
})
export class SparkReportDialogComponent {
  private readonly moderation = inject(SparkModerationService);

  objectTypeId = input.required<string>();
  id = input.required<string>();
  open = model(false);

  protected readonly colors = Color;
  protected readonly grounds = signal<string[]>([]);
  readonly ground = signal('');
  readonly explanation = signal('');
  readonly name = signal('');
  readonly email = signal('');
  readonly goodFaith = signal(false);
  readonly signedIn = signal(false);
  protected readonly busy = signal(false);
  protected readonly sent = signal(false);
  protected readonly error = signal<string | null>(null);

  constructor() {
    effect(() => {
      // Each opening, and another target, starts an empty form.
      this.objectTypeId();
      this.id();
      if (this.open()) untracked(() => void this.prepare());
    });
  }

  canSend(): boolean {
    return !this.busy() && !!this.ground() && !!this.explanation().trim() && this.goodFaith()
      && (this.signedIn() || !!this.email().trim());
  }

  async send(): Promise<void> {
    if (!this.canSend()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.moderation.notice(this.objectTypeId(), this.id(), {
        ground: this.ground(),
        explanation: this.explanation().trim(),
        // Signed in, the account says who reports: nothing more is sent.
        ...(this.signedIn() ? {} : { name: this.name().trim(), email: this.email().trim() }),
        goodFaith: this.goodFaith(),
      });
      this.sent.set(true);
    } catch (e) {
      this.error.set(describeModerationError(e));
    } finally {
      this.busy.set(false);
    }
  }

  private async prepare(): Promise<void> {
    this.sent.set(false);
    this.error.set(null);
    this.explanation.set('');
    this.goodFaith.set(false);
    try {
      const [grounds, own] = await Promise.all([this.moderation.grounds(), this.moderation.ownReputation()]);
      this.signedIn.set(!!own);
      this.grounds.set(grounds);
      this.ground.set(grounds[0] ?? '');
    } catch (e) {
      this.error.set(describeModerationError(e));
    }
  }
}
