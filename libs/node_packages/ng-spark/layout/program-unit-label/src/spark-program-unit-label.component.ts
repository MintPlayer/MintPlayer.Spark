import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { SparkMenuEntry } from '@mintplayer/ng-spark/program-units';
import { IconNamePipe, ResolveTranslationPipe, TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';

/**
 * How a program unit is shown inside its link, in every frame (#728 Part A): the unit's icon, its translated name,
 * and for a link to another site the external mark and the screen-reader text "opens in a new tab".
 *
 * It renders no link itself, on purpose. The `<a>` stays inline in each menu's own template, with the entry's
 * `routerLink` or `href` and its match options: a `RouterLink` in a child component's view is invisible to
 * `bs-dropdown-menu`'s `RouterLinkActive` content query, so the dropdown's trigger would never be marked (S2).
 *
 * ```html
 * <a [routerLink]="entry.route" routerLinkActive="active" [routerLinkActiveOptions]="entry.active">
 *   <spark-program-unit-label [entry]="entry" />
 * </a>
 * ```
 */
@Component({
  selector: 'spark-program-unit-label',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SparkIconComponent, ResolveTranslationPipe, IconNamePipe, TranslateKeyPipe],
  templateUrl: './spark-program-unit-label.component.html',
  styleUrl: './spark-program-unit-label.component.scss',
})
export class SparkProgramUnitLabelComponent {
  /** The unit, as the store classified it. */
  readonly entry = input.required<SparkMenuEntry>();

  /** A link to another site, which opens in a new tab. */
  protected readonly external = computed(() => !!this.entry().href);
}
