import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { ActivatedRoute, Router } from '@angular/router';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { firstValueFrom } from 'rxjs';

/**
 * The page a mailed invitation opens. Joining takes a click: a GET that acts would be followed by mail scanners.
 */
@Component({
  selector: 'app-invitation',
  imports: [BsAlertComponent, BsButtonTypeDirective, TranslateKeyPipe],
  template: `
    <section class="py-4">
      <h1>{{ 'app.invitationTitle' | t }}</h1>
      @if (failed()) {
        <bs-alert color="warning">{{ 'app.invitationFailed' | t }}</bs-alert>
      } @else {
        <p>{{ 'app.invitationText' | t }}</p>
        <button type="button" [color]="colors.primary" [disabled]="busy()" (click)="accept()">{{ 'app.invitationAccept' | t }}</button>
      }
    </section>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class InvitationComponent {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  protected readonly colors = Color;
  protected readonly busy = signal(false);
  protected readonly failed = signal(false);

  protected async accept(): Promise<void> {
    this.busy.set(true);
    try {
      const joined = await firstValueFrom(
        this.http.post<{ key: string }>('/api/songs/invitations/accept', {
          id: this.route.snapshot.queryParamMap.get('id'),
          token: this.route.snapshot.paramMap.get('token'),
        }),
      );
      await this.router.navigate(['/songs', joined.key]);
    } catch {
      this.failed.set(true);
    } finally {
      this.busy.set(false);
    }
  }
}
