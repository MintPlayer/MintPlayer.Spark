import { ChangeDetectionStrategy, Component, inject, input, OnInit, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsSelectComponent, BsSelectOption } from '@mintplayer/ng-bootstrap/select';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkModerationService } from './spark-moderation.service';

/** What a moderator states when removing content. */
export interface SparkRemoval {
  ground: string;
  reason: string;
}

/** The ground and reason of a removal, in the review queue and the moderator panel. It removes nothing itself. */
@Component({
  selector: 'spark-remove-form',
  imports: [FormsModule, BsButtonTypeDirective, BsFormComponent, BsFormControlDirective, BsSelectComponent, BsSelectOption, TranslateKeyPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <bs-form (submitted)="submit()">
      <label for="spark-remove-ground">{{ 'moderation.ground.label' | t }}</label>
      <bs-select id="spark-remove-ground" class="d-block mb-2 spark-remove-ground" [title]="'moderation.ground.label' | t"
                 [ngModel]="ground()" (ngModelChange)="ground.set($event)" [ngModelOptions]="{ standalone: true }">
        @for (code of grounds(); track code) {
          <option [ngValue]="code">{{ 'moderation.ground.' + code | t }}</option>
        }
      </bs-select>
      <label for="spark-remove-reason">{{ 'moderation.removeReason' | t }}</label>
      <textarea id="spark-remove-reason" name="reason" rows="3" maxlength="5000" [ngModel]="reason()" (ngModelChange)="reason.set($event)"></textarea>
      <button type="submit" class="mt-2 spark-remove-confirm" [color]="colors.danger"
              [disabled]="busy() || !ground() || !reason().trim()">{{ 'moderation.remove' | t }}</button>
    </bs-form>
  `,
})
export class SparkRemoveFormComponent implements OnInit {
  private readonly moderation = inject(SparkModerationService);

  busy = input(false);
  removal = output<SparkRemoval>();

  protected readonly colors = Color;
  protected readonly grounds = signal<string[]>([]);
  readonly ground = signal('');
  readonly reason = signal('');

  async ngOnInit(): Promise<void> {
    const grounds = await this.moderation.grounds().catch(() => [] as string[]);
    this.grounds.set(grounds);
    if (!this.ground()) this.ground.set(grounds[0] ?? '');
  }

  submit(): void {
    if (!this.ground() || !this.reason().trim()) return;
    this.removal.emit({ ground: this.ground(), reason: this.reason().trim() });
  }
}
