import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { SparkAuthService } from '@mintplayer/ng-spark/auth/core';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';

@Component({
  selector: 'app-home',
  imports: [BsButtonTypeDirective, RouterLink, TranslateKeyPipe],
  template: `
    <section class="py-4">
      <h1>{{ 'app.welcomeTitle' | t }}</h1>
      <p class="lead">{{ 'app.welcomeSubtitle' | t }}</p>
      @if (auth.isAuthenticated()) {
        <a [color]="colors.primary" routerLink="/query/songs">{{ 'app.mySongs' | t }}</a>
      } @else {
        <p>{{ 'app.signInToStart' | t }}</p>
      }
    </section>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class HomeComponent {
  protected readonly auth = inject(SparkAuthService);
  protected readonly colors = Color;
}
