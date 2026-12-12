import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';

@Component({
  selector: 'app-home',
  imports: [BsButtonTypeDirective, RouterLink, TranslateKeyPipe],
  template: `
    <section class="py-4">
      <h1>{{ 'app.title' | t }}</h1>
      <p class="lead">{{ 'app.lead' | t }}</p>
      <a [color]="colors.primary" [title]="'app.homeMyDrawingsTitle' | t" routerLink="/query/my-drawings">{{ 'programUnits.myDrawings' | t }}</a>
    </section>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush
})
export default class HomeComponent {
  protected readonly colors = Color;
}
