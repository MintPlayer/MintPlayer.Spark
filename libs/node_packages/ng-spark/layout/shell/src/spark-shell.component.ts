import { afterNextRender, ChangeDetectionStrategy, Component, computed, contentChild, contentChildren, ElementRef, inject, input, signal, TemplateRef, viewChild } from '@angular/core';
import { isShellOpen } from '@mintplayer/ui-core/shell';
import { NgTemplateOutlet } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRouteSnapshot, NavigationEnd, Router } from '@angular/router';
import { filter, map, startWith } from 'rxjs';
import { BsShellComponent, BsShellSidebarDirective, BsShellTopbarDirective, type ShellState, type ShellStateChange } from '@mintplayer/ng-bootstrap/shell';
import { BsNavbarTogglerComponent } from '@mintplayer/ng-bootstrap/navbar-toggler';
import { BsThemeService, BsThemeToggleComponent } from '@mintplayer/ng-bootstrap/theming';
import { useBootstrap } from '@mintplayer/ng-bootstrap/machine';
import { bootstrapNavPage } from '@mintplayer/ui-core/bootstrap/nav';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import type { Breakpoint } from '@mintplayer/ng-bootstrap';
import { SparkProgramUnitsComponent, SparkSidebarTab } from '@mintplayer/ng-spark/layout/program-units-accordion';
import { SparkLanguageSelectorComponent } from '@mintplayer/ng-spark/layout/language-selector';
import {
  SparkLayoutActionsDirective,
  SparkLayoutEndDirective,
  SparkLayoutMainHeaderDirective,
  sparkThemeModes,
} from '@mintplayer/ng-spark/layout/slots';
import {
  SparkShellSidebarFooterDirective,
  SparkShellSidebarHeaderDirective,
  SparkShellSidebarTopDirective,
  SparkShellTabDirective,
  SparkShellTopbarStartDirective,
} from './spark-shell-slots';

/**
 * The application frame: topbar + sidebar + main, wrapping ng-bootstrap's `bs-shell` (whose
 * `mp-shell` web component owns ALL responsive behavior — breakpoints, the overlay drawer,
 * dismiss-on-navigate — in CSS; nothing here re-derives a pixel width). The sidebar renders the
 * server-driven program-units menu; the host projects its `<router-outlet>` as the default
 * content and customizes the chrome through the slots: the shared `*sparkLayout*` ones and the
 * shell's own `*sparkShell*` ones (see `spark-shell-slots.ts` for the doctrine: an omitted slot
 * renders its default, and the menu itself is never a slot).
 *
 * `<spark-navbar>` (`@mintplayer/ng-spark/layout/navbar`) is the other frame: the same menu as
 * dropdowns in a top bar, and the same shared slots.
 *
 * ```html
 * <spark-shell title="My App">
 *   <spark-auth-bar *sparkLayoutEnd />
 *   <router-outlet />
 * </spark-shell>
 * ```
 *
 * The one piece of state the shell keeps is the toggler↔drawer mirror: the built-in hamburger is
 * hidden (`::part(hamburger)`) in favor of a `bs-navbar-toggler` in the topbar, so the shell
 * listens to `statechange` to keep the toggler's icon truthful in `auto` mode and only forces
 * `show`/`hide` on explicit toggles.
 *
 * Theming: the chrome colors are CSS custom properties —
 * `--spark-shell-{topbar,sidebar,main}-{bg,color}` — declared per colour scheme under
 * `[data-bs-theme=light]` / `[data-bs-theme=dark]` from Bootstrap tokens, so the whole shell follows
 * the page's theme. An app restyles it by overriding those tokens, globally per scheme or on the
 * `<spark-shell>` element.
 *
 * Colour mode: the shell injects `BsThemeService` itself, so 'auto' follows the OS live even when
 * the topbar toggle is hidden with `[themeToggle]="false"` (an app may then place its own
 * `<bs-theme-toggle>` elsewhere). The first paint is themed by `bs-theme-preboot.js` in the app's
 * `index.html`, not by anything here.
 */
/**
 * Route data that lets a page fill the shell's main area, as a drawing or a map does: `main` keeps no page padding and
 * does not scroll, and the page sizes itself to it (`flex: 1 1 auto; min-height: 0` on its own host, `main` being a
 * flex column). The topbar and the sidebar stay. Set on the page's route, or any route above it:
 *
 * ```ts
 * { path: 'd/:id', loadComponent: …, data: { [SPARK_SHELL_FILL]: true } }
 * ```
 */
export const SPARK_SHELL_FILL = 'sparkShellFill';

function fillsShell(route: ActivatedRouteSnapshot | null): boolean {
  for (let at = route; at !== null; at = at.firstChild) {
    if (at.data[SPARK_SHELL_FILL] === true) return true;
  }
  return false;
}

@Component({
  selector: 'spark-shell',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    NgTemplateOutlet,
    BsShellComponent, BsShellSidebarDirective, BsShellTopbarDirective, BsNavbarTogglerComponent, BsThemeToggleComponent,
    SparkProgramUnitsComponent, SparkLanguageSelectorComponent,
  ],
  templateUrl: './spark-shell.component.html',
  styleUrl: './spark-shell.component.scss',
})
export class SparkShellComponent {
  /** The sidebar heading. Ignored when a `*sparkShellSidebarHeader` slot is supplied. */
  readonly title = input('');

  /** Forwarded to `bs-shell`: below it the sidebar is an overlay drawer. */
  readonly breakpoint = input<Breakpoint>('md');

  /**
   * Render the Auto / Light / Dark `bs-theme-toggle` in the topbar. `false` hides it; the theme
   * service stays live either way.
   */
  readonly themeToggle = input(true);

  /**
   * Instantiated here, not only through the toggle (PRD D3): without it, `[themeToggle]="false"`
   * would leave 'auto' with no live `prefers-color-scheme` listener in Angular's view.
   */
  protected readonly theme = inject(BsThemeService);
  protected readonly lang = inject(SparkLanguageService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly router = inject(Router);

  /** Whether the current page fills the main area ({@link SPARK_SHELL_FILL}). */
  protected readonly fill = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      startWith(null),
      map(() => fillsShell(this.router.routerState.snapshot.root)),
    ),
    { initialValue: false },
  );

  constructor() {
    // The side menu's links (spark-program-units, the sidebar slots, an app's own entries) are plain
    // .nav-links outside any .nav root. Since ng-bootstrap 22.32 (#452) a part styles only its own stamped
    // components and their descendants (#458), so raw markup like this needs the page variant.
    useBootstrap(bootstrapNavPage);

    // The state the shell starts in, read once it has rendered (nothing on the server: it has no screen).
    afterNextRender(() => {
      const root = this.shell()?.elementRef.nativeElement;
      if (root !== undefined) this.startedOpen.set(isShellOpen(root));
    });
  }

  /** The toggle's cycle with Spark's translated labels (`theme.*` keys); icons stay ng-bootstrap's. */
  protected readonly themeModes = sparkThemeModes();

  /** Forwarded to the menu: any changed value re-fetches the program units. */
  readonly reloadToken = input<unknown>(null);

  /** Extra sidebar tabs as data, for hosts that compute them; `*sparkShellTab` is the usual way. */
  readonly sidebarTabs = input<readonly SparkSidebarTab[]>([]);

  // One TemplateRef input per slot, for hosts that cannot use content projection
  // (the spark-query-card precedent). The projected directive wins when both are present.
  readonly topbarStartTemplate = input<TemplateRef<unknown> | null>(null);
  /** The trailing edge (`*sparkLayoutEnd`). */
  readonly endTemplate = input<TemplateRef<unknown> | null>(null);
  /** Beside the trailing edge (`*sparkLayoutActions`). */
  readonly actionsTemplate = input<TemplateRef<unknown> | null>(null);
  readonly sidebarHeaderTemplate = input<TemplateRef<unknown> | null>(null);
  readonly sidebarTopTemplate = input<TemplateRef<unknown> | null>(null);
  readonly sidebarFooterTemplate = input<TemplateRef<unknown> | null>(null);
  /** Above the page (`*sparkLayoutMainHeader`). */
  readonly mainHeaderTemplate = input<TemplateRef<unknown> | null>(null);

  private readonly topbarStartSlot = contentChild(SparkShellTopbarStartDirective);
  private readonly endSlot = contentChild(SparkLayoutEndDirective);
  private readonly actionsSlot = contentChild(SparkLayoutActionsDirective);
  private readonly sidebarHeaderSlot = contentChild(SparkShellSidebarHeaderDirective);
  private readonly sidebarTopSlot = contentChild(SparkShellSidebarTopDirective);
  private readonly sidebarFooterSlot = contentChild(SparkShellSidebarFooterDirective);
  private readonly mainHeaderSlot = contentChild(SparkLayoutMainHeaderDirective);

  protected readonly topbarStartTpl = computed(() => this.topbarStartSlot()?.templateRef ?? this.topbarStartTemplate());
  protected readonly endTpl = computed(() => this.endSlot()?.templateRef ?? this.endTemplate());
  protected readonly actionsTpl = computed(() => this.actionsSlot()?.templateRef ?? this.actionsTemplate());
  protected readonly sidebarHeaderTpl = computed(() => this.sidebarHeaderSlot()?.templateRef ?? this.sidebarHeaderTemplate());
  protected readonly sidebarTopTpl = computed(() => this.sidebarTopSlot()?.templateRef ?? this.sidebarTopTemplate());
  protected readonly sidebarFooterTpl = computed(() => this.sidebarFooterSlot()?.templateRef ?? this.sidebarFooterTemplate());
  protected readonly mainHeaderTpl = computed(() => this.mainHeaderSlot()?.templateRef ?? this.mainHeaderTemplate());

  /**
   * Extra accordion tabs, forwarded to the menu so IT creates the `<bs-accordion-tab>` elements —
   * the only way they share the generated groups' single-open behavior (see
   * `SparkShellTabDirective`). Data-supplied tabs come first, then projected ones in declaration
   * order.
   */
  private readonly tabSlots = contentChildren(SparkShellTabDirective);

  protected readonly tabs = computed<readonly SparkSidebarTab[]>(() => [
    ...this.sidebarTabs(),
    ...this.tabSlots().map(slot => ({
      header: slot.header(),
      icon: slot.icon(),
      headerTemplate: slot.headerTemplate(),
      content: slot.templateRef,
    })),
  ]);

  protected readonly shellState = signal<ShellState>('auto');

  /**
   * The shell's own screen: `bs-shell` reports changes made THROUGH it, never the state it starts in, so the
   * toggler read "closed" while a wide screen's sidebar stood open and its first click "opened" it (#899).
   * `ui-core`'s `isShellOpen` reads what the media queries resolved (nothing here re-derives a width).
   */
  private readonly shell = viewChild(BsShellComponent);
  private readonly startedOpen = signal(false);
  /** The state the last toggle left the sidebar in; null until the user (or the shell) has toggled it. */
  private readonly toggled = signal<boolean | null>(null);
  protected readonly isSidebarVisible = computed(() => this.toggled() ?? this.startedOpen());

  // Explicit toggles force show/hide; 'auto' responsive behavior is otherwise preserved by
  // never writing state on our own. The mirror below keeps the toggler icon truthful when the
  // shell opens/closes itself at the breakpoint.
  protected toggleSidebar(open: boolean): void {
    this.toggled.set(open);
    this.shellState.set(open ? 'show' : 'hide');
  }

  protected onShellToggle(detail: ShellStateChange): void {
    this.toggled.set(detail.open);
  }

  /** The skip link: focus the main area in place (a #fragment would resolve against <base href> and leave the page). */
  protected skipToMain(event: Event): void {
    event.preventDefault();
    this.host.nativeElement.querySelector<HTMLElement>('#spark-main')?.focus();
  }
}
