import { Directive, inject, input, TemplateRef } from '@angular/core';

/**
 * Region slots of `<spark-shell>` that only the shell has. The trailing edge, the actions beside it and the
 * region above the page are shared with `<spark-navbar>`: `*sparkLayoutEnd`, `*sparkLayoutActions` and
 * `*sparkLayoutMainHeader`, from `@mintplayer/ng-spark/layout/slots` (#728 Dec3).
 *
 * Each directive marks a template that REPLACES one region of the shell chrome (or fills an
 * empty one). An omitted slot is not an empty slot: the shell renders its default — the toggler,
 * the language selector, the title heading — so a host that supplies nothing still gets a
 * complete working shell, and a host that supplies one slot leaves the rest alone.
 *
 * The menu itself is deliberately NOT a slot. Navigation is sourced entirely from
 * `programUnits.json` through the rights-filtered `/spark/program-units` endpoint and re-fetched
 * on sign-in/out; a host that finds itself writing unit anchors in a slot should be adding units
 * to `programUnits.json` instead. Slots exist for the content AROUND the menu: an auth bar, a
 * user chip, branding, a one-off extra link, an alert strip above the routed content.
 *
 * Naming follows the house convention (prefix, component, slot — see `*sparkQueryIcon` in
 * `@mintplayer/ng-spark/grid`): `sparkShell` + region. Every slot also exists as a `TemplateRef`
 * input on `SparkShellComponent` for hosts that cannot use content projection.
 *
 * ```html
 * <spark-shell title="My App">
 *   <spark-auth-bar *sparkLayoutEnd />
 *   <div *sparkShellSidebarTop>
 *     <a routerLink="/github-projects" class="d-block px-3 py-2 text-decoration-none nav-link">GitHub projects</a>
 *   </div>
 *   <router-outlet />
 * </spark-shell>
 * ```
 */

/** Topbar, leading edge. Default: a `bs-navbar-toggler` mirroring the shell's open state. */
@Directive({ selector: '[sparkShellTopbarStart]' })
export class SparkShellTopbarStartDirective {
  readonly templateRef = inject<TemplateRef<unknown>>(TemplateRef);
}

/** Sidebar, above everything. Default: `<h5>{{ title }}</h5>`. */
@Directive({ selector: '[sparkShellSidebarHeader]' })
export class SparkShellSidebarHeaderDirective {
  readonly templateRef = inject<TemplateRef<unknown>>(TemplateRef);
}

/** Sidebar, between the header and the program-units menu. No default. */
@Directive({ selector: '[sparkShellSidebarTop]' })
export class SparkShellSidebarTopDirective {
  readonly templateRef = inject<TemplateRef<unknown>>(TemplateRef);
}

/**
 * An extra accordion tab in the sidebar menu, rendered after the generated program-unit groups
 * and sharing their single-open behavior.
 *
 * A tab is contributed as DATA (header + body template), not as markup, and that is load-bearing:
 * `bs-accordion` discovers its tabs with an Angular content query, which matches by declaration
 * view, so a `<bs-accordion-tab>` written in a host's template and inserted into the library's
 * accordion is never registered — it would land at index -1, get no hoisted header and no slot.
 * Declaring a second `<bs-accordion>` instead is what puts the tab in its own exclusivity group:
 * `mp-accordion` enforces single-open per element, over children it owns and over
 * `<details name>`, whose grouping cannot cross a shadow root. So the tab element must be created
 * by the menu itself, from what this directive carries.
 *
 * ```html
 * <ng-container *sparkShellTab="'Component demos'; icon: 'palette'">
 *   <a routerLink="/query-slots" routerLinkActive="active" class="d-block px-3 py-2 text-decoration-none nav-link">Query card slots</a>
 * </ng-container>
 * ```
 *
 * Navigation still belongs in `programUnits.json` — this is for pages the model cannot describe
 * (client-side demos, external tools). For sidebar content that is NOT an accordion tab, use
 * `*sparkShellSidebarTop` or `*sparkShellSidebarFooter`. `<spark-navbar>` has no counterpart: a
 * `<bs-dropdown-menu>` in its `*sparkNavbarMenuEnd` slot is already a dropdown of the bar.
 */
@Directive({ selector: '[sparkShellTab]' })
export class SparkShellTabDirective {
  readonly templateRef = inject<TemplateRef<unknown>>(TemplateRef);

  /** The tab's header label. */
  readonly header = input.required<string>({ alias: 'sparkShellTab' });

  /** Bootstrap icon name for the header, as in `programUnits.json`. Defaults to a folder. */
  readonly icon = input<string | undefined>(undefined, { alias: 'sparkShellTabIcon' });

  /** Replaces the icon+label header entirely, for a header that needs its own markup. */
  readonly headerTemplate = input<TemplateRef<unknown> | null>(null, { alias: 'sparkShellTabHeader' });
}

/** Sidebar, at the very bottom: pinned to the sidebar's bottom edge however short the menu is. No default. */
@Directive({ selector: '[sparkShellSidebarFooter]' })
export class SparkShellSidebarFooterDirective {
  readonly templateRef = inject<TemplateRef<unknown>>(TemplateRef);
}
