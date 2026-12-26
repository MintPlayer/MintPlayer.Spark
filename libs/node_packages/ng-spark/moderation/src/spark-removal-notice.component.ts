import { ChangeDetectionStrategy, Component, effect, inject, input, signal, untracked } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkModerationService } from './spark-moderation.service';
import { ModerationRemovalStatement } from './spark-moderation.models';
import { describeModerationError } from './spark-vote.component';

/**
 * The statement of reasons the author of removed content sees: what was removed when, the ground and
 * reason, and the one appeal or its outcome. Renders nothing without a standing removal, signed out,
 * or for a caller who may not see the statement.
 */
@Component({
  selector: 'spark-removal-notice',
  imports: [DatePipe, FormsModule, BsAlertComponent, BsButtonTypeDirective, BsFormComponent, BsFormControlDirective, TranslateKeyPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (statement(); as s) {
      <bs-alert [color]="'warning'" class="d-block spark-removal-notice">
        <strong>{{ 'moderation.removedTitle' | t }}</strong>
        <div class="small">{{ 'moderation.removedOn' | t }} {{ s.removedAtUtc | date: 'medium' }}</div>
        <div class="spark-removal-ground">{{ 'moderation.ground.' + s.ground | t }}</div>
        <div class="spark-removal-reason">{{ 'moderation.reason' | t }}: {{ s.reason }}</div>
        @if (s.status === 'appealed') {
          <div class="mt-2 spark-appeal-pending">{{ 'moderation.appealPending' | t }}</div>
        }
        @if (s.status === 'appeal-declined') {
          <div class="mt-2 spark-appeal-declined">{{ 'moderation.appealDeclined' | t }}</div>
          <div class="small">{{ 'moderation.appealDecisionReason' | t }}: {{ s.appealDecisionReason }}</div>
        }
        @if (s.canAppeal) {
          <bs-form class="mt-2">
            <label for="spark-appeal-text">{{ 'moderation.appealText' | t }}</label>
            <textarea id="spark-appeal-text" rows="3" maxlength="5000" [ngModel]="text()" (ngModelChange)="text.set($event)"></textarea>
          </bs-form>
          <button type="button" class="mt-2 spark-send-appeal" [color]="colors.primary" [disabled]="busy() || !text().trim()" (click)="appeal()">
            {{ 'moderation.sendAppeal' | t }}
          </button>
        }
        @if (error(); as message) { <div class="small text-danger mt-2" role="alert">{{ message }}</div> }
      </bs-alert>
    }
  `,
})
export class SparkRemovalNoticeComponent {
  private readonly moderation = inject(SparkModerationService);

  objectTypeId = input.required<string>();
  id = input.required<string>();

  protected readonly colors = Color;
  protected readonly statement = signal<ModerationRemovalStatement | null>(null);
  readonly text = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  constructor() {
    effect(() => {
      const type = this.objectTypeId();
      const id = this.id();
      // A sign-in or sign-out changes who is asking.
      this.moderation.ownReputationChanged();
      untracked(() => void this.load(type, id));
    });
  }

  async appeal(): Promise<void> {
    const text = this.text().trim();
    if (!text) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.moderation.appeal(this.objectTypeId(), this.id(), text);
      this.text.set('');
      await this.load(this.objectTypeId(), this.id());
    } catch (e) {
      this.error.set(describeModerationError(e));
    } finally {
      this.busy.set(false);
    }
  }

  private async load(type: string, id: string): Promise<void> {
    let statement: ModerationRemovalStatement | null = null;
    try {
      // Signed out there is nothing to ask: the refusal would send the app to the sign-in page.
      if (await this.moderation.ownReputation()) statement = await this.moderation.removal(type, id);
    } catch {
      // Not the author, or not visible: nothing to show.
    }
    // The inputs moved on while this one loaded.
    if (type === this.objectTypeId() && id === this.id()) this.statement.set(statement);
  }
}
