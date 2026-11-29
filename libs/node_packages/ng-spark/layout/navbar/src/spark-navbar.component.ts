import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  contentChild,
  DestroyRef,
  ElementRef,
  inject,
  input,
  TemplateRef,
  viewChild,
} from '@angular/core';
import { DOCUMENT, NgTemplateOutlet } from '@angular/common';
import { RouterLink, RouterLinkActive } from '@angular/router';
import type { Breakpoint } from '@mintplayer/ng-bootstrap';
import {
  BsNavbarBrandDirective,
  BsNavbarComponent,
  BsNavbarContentDirective,
  BsNavbarItemComponent,
  BsNavbarLinkDirective,
  BsNavbarNavComponent,
} from '@mintplayer/ng-bootstrap/navbar';
import { BsDropdownItemComponent, BsDropdownMenuComponent, BsDropdownMenuLabelTemplateDirective } from '@mintplayer/ng-bootstrap/dropdown';
import { BsThemeService, BsThemeToggleComponent } from '@mintplayer/ng-bootstrap/theming';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { reloadProgramUnitsOn, SparkMenuEntry, SparkMenuGroup, SparkProgramUnitsStore } from '@mintplayer/ng-spark/program-units';
import { SparkProgramUnitLabelComponent } from '@mintplayer/ng-spark/layout/program-unit-label';
import { SparkLanguageSelectorComponent } from '@mintplayer/ng-spark/layout/language-selector';
import {
  SparkLayoutActionsDirective,
  SparkLayoutEndDirective,
  SparkLayoutMainHeaderDirective,
  sparkThemeModes,
} from '@mintplayer/ng-spark/layout/slots';
import { IconNamePipe, ResolveTranslationPipe } from '@mintplayer/ng-spark/pipes';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { SparkNavbarBrandDirective, SparkNavbarMenuEndDirective, SparkNavbarMenuStartDirective } from './spark-navbar-slots';

/** The root element's custom property that holds the bar's height (read by the fragment scroller and the action bar). */
const CHROME_TOP = '--spark-chrome-top';

/** One item of the bar: a group as a dropdown, or a unit on its own (a flattened group). */
type SparkNavbarItem =
  | { readonly key: string; readonly group: SparkMenuGroup; readonly entry?: undefined }
  | { readonly key: string; readonly entry: SparkMenuEntry; readonly group?: undefined };

/**
 * The application frame as a top bar: ng-bootstrap's `bs-navbar`, fixed to the top of a scrolling window, with the
 * server-driven program units as its dropdowns (#728). It is the other frame next to `<spark-shell>`: the same menu
 * from {@link SparkProgramUnitsStore}, each unit shown with the same {@link SparkProgramUnitLabelComponent}, and the same
 * shared slots (`*sparkLayoutEnd`, `*sparkLayoutActions`, `*sparkLayoutMainHeader`).
 *
 * ```html
 * <spark-navbar title="My App">
 *   <ng-container *sparkLayoutEnd>
 *     <spark-language-selector />
 *     <spark-auth-bar />
 *   </ng-container>
 *   <router-outlet />
 * </spark-navbar>
 * ```
 *
 * - **The menu.** Each program-unit group is a dropdown, and each unit a link in it. The `<a>` stays in this template,
 *   so `bs-dropdown-menu` marks its trigger when a unit's page is open (#728 S2). `flattenSingleUnitGroups` and
 *   `flattenSingleGroup` put units on the bar itself.
 * - **The layout.** The bar is fixed and the window scrolls (#728 Dec8). `[bsNavbarContent]` pads the page by the bar's
 *   live height, and the bar's height is published as `--spark-chrome-top` on the root element, so the sticky action
 *   bar rests flush under it and a `#fragment` link lands below it. Above the breakpoint the bar wraps onto more rows
 *   rather than scrolling the page sideways (Dec10); below it, ng-bootstrap caps the open collapse at the screen's
 *   height, so every item stays reachable.
 * - **Colour mode.** The navbar injects `BsThemeService` itself, so 'auto' follows the OS live even with
 *   `[themeToggle]="false"`.
 */
@Component({
  selector: 'spark-navbar',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    NgTemplateOutlet,
    RouterLink, RouterLinkActive,
    BsNavbarComponent, BsNavbarBrandDirective, BsNavbarNavComponent, BsNavbarItemComponent, BsNavbarLinkDirective,
    BsNavbarContentDirective,
    BsDropdownMenuComponent, BsDropdownMenuLabelTemplateDirective, BsDropdownItemComponent,
    BsThemeToggleComponent,
    SparkIconComponent, SparkProgramUnitLabelComponent, SparkLanguageSelectorComponent,
    ResolveTranslationPipe, IconNamePipe,
  ],
  templateUrl: './spark-navbar.component.html',
  styleUrl: './spark-navbar.component.scss',
})
export class SparkNavbarComponent {
  private readonly store = inject(SparkProgramUnitsStore);

  /** The brand's text, a link to the start page. Ignored when a `*sparkNavbarBrand` slot is supplied. */
  readonly title = input('');

  /** Forwarded to `bs-navbar`: below it the menu folds into the toggler's collapse. */
  readonly breakpoint = input<Breakpoint>('md');

  /** Forwarded to `bs-navbar`: the bar's background, as a Bootstrap colour (`bg-<color>`). */
  readonly color = input<string>('body-tertiary');

  /**
   * Render the Auto / Light / Dark `bs-theme-toggle` in the bar. `false` hides it; the theme service stays live
   * either way.
   */
  readonly themeToggle = input(true);

  /** Any changed value re-fetches the program units — for apps whose auth state isn't a provided signal. */
  readonly reloadToken = input<unknown>(null);

  /**
   * A group with one unit becomes that unit on the bar itself: its icon and name, no dropdown, and the group's name is
   * not shown. The rule applies to what the caller may see, after the rights filter, so the bar's shape can change
   * with the user's rights.
   */
  readonly flattenSingleUnitGroups = input(false);

  /**
   * When the menu has exactly one group, its units go on the bar itself, without the group's dropdown. The rule applies
   * to what the caller may see, after the rights filter, so the bar's shape can change with the user's rights.
   */
  readonly flattenSingleGroup = input(false);

  // One TemplateRef input per slot, for hosts that cannot use content projection (the spark-query-card precedent).
  // The projected directive wins when both are present. A `<bs-dropdown-menu>` in a menu template is a navbar
  // dropdown only when the template is declared with `sparkNavbarMenuStart` / `sparkNavbarMenuEnd` (see there).
  readonly brandTemplate = input<TemplateRef<unknown> | null>(null);
  readonly menuStartTemplate = input<TemplateRef<unknown> | null>(null);
  readonly menuEndTemplate = input<TemplateRef<unknown> | null>(null);
  /** The trailing edge (`*sparkLayoutEnd`). */
  readonly endTemplate = input<TemplateRef<unknown> | null>(null);
  /** Beside the trailing edge (`*sparkLayoutActions`). */
  readonly actionsTemplate = input<TemplateRef<unknown> | null>(null);
  /** Above the page (`*sparkLayoutMainHeader`). */
  readonly mainHeaderTemplate = input<TemplateRef<unknown> | null>(null);

  private readonly brandSlot = contentChild(SparkNavbarBrandDirective);
  private readonly menuStartSlot = contentChild(SparkNavbarMenuStartDirective);
  private readonly menuEndSlot = contentChild(SparkNavbarMenuEndDirective);
  private readonly endSlot = contentChild(SparkLayoutEndDirective);
  private readonly actionsSlot = contentChild(SparkLayoutActionsDirective);
  private readonly mainHeaderSlot = contentChild(SparkLayoutMainHeaderDirective);

  protected readonly brandTpl = computed(() => this.brandSlot()?.templateRef ?? this.brandTemplate());
  protected readonly menuStartTpl = computed(() => this.menuStartSlot()?.templateRef ?? this.menuStartTemplate());
  protected readonly menuEndTpl = computed(() => this.menuEndSlot()?.templateRef ?? this.menuEndTemplate());
  protected readonly endTpl = computed(() => this.endSlot()?.templateRef ?? this.endTemplate());
  protected readonly actionsTpl = computed(() => this.actionsSlot()?.templateRef ?? this.actionsTemplate());
  protected readonly mainHeaderTpl = computed(() => this.mainHeaderSlot()?.templateRef ?? this.mainHeaderTemplate());

  /**
   * Instantiated here, not only through the toggle: without it, `[themeToggle]="false"` would leave 'auto' with no
   * live `prefers-color-scheme` listener in Angular's view.
   */
  protected readonly theme = inject(BsThemeService);
  protected readonly lang = inject(SparkLanguageService);

  /** The toggle's cycle with Spark's translated labels (`theme.*` keys); icons stay ng-bootstrap's. */
  protected readonly themeModes = sparkThemeModes();

  /** The bar's items: the store's groups, after the two flatten rules (Dec4). */
  protected readonly items = computed<readonly SparkNavbarItem[]>(() => {
    const groups = this.store.groups();
    if (this.flattenSingleGroup() && groups.length === 1)
      return groups[0].entries.map(entry => ({ key: `unit:${entry.unit.id}`, entry }));
    return groups.map(group => this.flattenSingleUnitGroups() && group.entries.length === 1
      ? { key: `unit:${group.entries[0].unit.id}`, entry: group.entries[0] }
      : { key: `group:${group.id}`, group });
  });

  private readonly bar = viewChild.required(BsNavbarComponent, { read: ElementRef<HTMLElement> });

  constructor() {
    reloadProgramUnitsOn(this.reloadToken);

    // The bar's live height on the root element, where the fragment scroller reads it and the page's styles inherit
    // it. Client only: on the server, and before the first measurement, the CSS fallbacks hold Bootstrap's 3.5rem.
    // The root's scroll padding follows it, so whatever the browser scrolls into view for focus (the skip link's
    // target, the next field on Tab) lands below the bar rather than under it.
    const document = inject(DOCUMENT);
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const root = document.documentElement;
      const bar = this.bar().nativeElement;
      const publish = () => root.style.setProperty(CHROME_TOP, `${bar.offsetHeight}px`);
      publish();
      root.style.setProperty('scroll-padding-top', `var(${CHROME_TOP})`);
      const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(publish);
      observer?.observe(bar);
      destroyRef.onDestroy(() => {
        observer?.disconnect();
        root.style.removeProperty(CHROME_TOP);
        root.style.removeProperty('scroll-padding-top');
      });
    });
  }

  /**
   * The skip link: focus the main area in place (a #fragment would resolve against <base href> and leave the page).
   * The root's scroll padding keeps it clear of the bar.
   */
  protected skipToMain(event: Event, main: HTMLElement): void {
    event.preventDefault();
    main.focus();
  }
}
