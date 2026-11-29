import { ChangeDetectionStrategy, Component, inject, input, TemplateRef } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { BsAccordionComponent, BsAccordionTabComponent, BsAccordionTabHeaderDirective } from '@mintplayer/ng-bootstrap/accordion';
import { reloadProgramUnitsOn, SparkProgramUnitsStore } from '@mintplayer/ng-spark/program-units';
import { SparkProgramUnitLabelComponent } from '@mintplayer/ng-spark/layout/program-unit-label';
import { IconNamePipe, ResolveTranslationPipe } from '@mintplayer/ng-spark/pipes';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';

/**
 * A sidebar accordion tab in the shape the menu renders it. Hosts normally contribute tabs with
 * `*sparkShellTab`; this is the same thing as data, for a host that computes its tabs.
 */
export interface SparkSidebarTab {
  readonly header: string;
  readonly icon?: string;
  readonly headerTemplate?: TemplateRef<unknown> | null;
  readonly content: TemplateRef<unknown>;
}

/**
 * The server-driven navigation menu as an accordion: one tab per program-unit group, rendered from
 * {@link SparkProgramUnitsStore} (`GET /spark/program-units`, which the server has already filtered to what the
 * caller's rights allow). Hosts write ZERO router links for navigation — every group, unit, icon, label and link
 * comes from `programUnits.json`; content around the menu belongs in `<spark-shell>`'s slots, and a host tempted to
 * hand-write a unit anchor should add a unit to `programUnits.json` instead.
 *
 * The store fetches the menu again whenever the caller changes (`SPARK_AUTH_STATE`). `reloadToken` is the manual
 * escape hatch (any changed value triggers a reload), and `reload()` the imperative one.
 *
 * Usually rendered by `<spark-shell>`; exported standalone for hosts that own their own layout. `<spark-navbar>` shows
 * the same units as dropdowns, each with the same {@link SparkProgramUnitLabelComponent}.
 */
@Component({
  selector: 'spark-program-units',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    NgTemplateOutlet,
    RouterLink, RouterLinkActive,
    BsAccordionComponent, BsAccordionTabComponent, BsAccordionTabHeaderDirective,
    SparkIconComponent, SparkProgramUnitLabelComponent, ResolveTranslationPipe, IconNamePipe,
  ],
  templateUrl: './spark-program-units.component.html',
  styleUrl: './spark-program-units.component.scss',
})
export class SparkProgramUnitsComponent {
  private readonly store = inject(SparkProgramUnitsStore);

  /** Any changed value triggers a reload — for apps whose auth state isn't a provided signal. */
  readonly reloadToken = input<unknown>(null);

  /**
   * Extra tabs to render after the generated groups, normally forwarded by `<spark-shell>` from
   * its `*sparkShellTab` directives. They must be rendered by THIS template — see
   * `SparkShellTabDirective` for why a host-declared `<bs-accordion-tab>` cannot work.
   */
  readonly extraTabs = input<readonly SparkSidebarTab[]>([]);

  protected readonly groups = this.store.groups;

  constructor() {
    reloadProgramUnitsOn(this.reloadToken);
  }

  /** Re-fetches the menu, for every frame on the page. The response is already rights-filtered per caller. */
  reload(): Promise<void> {
    return this.store.reload();
  }
}
