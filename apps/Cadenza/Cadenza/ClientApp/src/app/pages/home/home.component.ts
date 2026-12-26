import { ChangeDetectionStrategy, Component, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { SparkAuthService } from '@mintplayer/ng-spark/auth/core';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkService } from '@mintplayer/ng-spark/services';

@Component({
  selector: 'app-home',
  imports: [BsButtonTypeDirective, RouterLink, TranslateKeyPipe],
  template: `
    <section class="py-4">
      <h1>{{ 'app.welcomeTitle' | t }}</h1>
      <p class="lead">{{ 'app.welcomeSubtitle' | t }}</p>
      @if (auth.isAuthenticated()) {
        <p><a [color]="colors.primary" routerLink="/query/songs" queryParamsHandling="preserve">{{ 'app.mySongs' | t }}</a></p>
      } @else {
        <p>{{ 'app.signInToStart' | t }}</p>
      }
      @if (gallery.hasValue()) {
        <p><a [color]="colors.secondary" routerLink="/gallery" queryParamsHandling="preserve" data-home-gallery>{{ 'app.gallery.title' | t }}</a></p>
      }
    </section>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class HomeComponent {
  private readonly spark = inject(SparkService);
  protected readonly auth = inject(SparkAuthService);
  /** Only there while the gallery is open: the server lists the queries that the reader may use. */
  protected readonly gallery = resource({ loader: () => this.spark.getQueryByName('GetPublications') });
  protected readonly colors = Color;
}
