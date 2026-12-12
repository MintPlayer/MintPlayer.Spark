import { Directive, inject, TemplateRef } from '@angular/core';

/**
 * The slots both frames read (#728 Dec3): `<spark-shell>` and `<spark-navbar>` have the same trailing edge, the same
 * actions beside it and the same region above the page, so an app moves between them without renaming its slots.
 * A frame's own regions keep that frame's prefix (`*sparkShellSidebarTop`, `*sparkNavbarMenuEnd`, …).
 *
 * Each directive marks a template that REPLACES one region (or fills an empty one). An omitted slot is not an empty
 * slot: the frame renders its default, so a host that supplies nothing still gets a complete frame.
 *
 * The menu itself is deliberately NOT a slot. Navigation is sourced entirely from `programUnits.json` through the
 * rights-filtered `/spark/program-units` endpoint; slots exist for the content AROUND the menu.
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
 */

/**
 * The trailing edge of the bar. Default: the language selector (which hides itself when the app has one language).
 * This is where an auth bar goes — a frame cannot ship one itself, since the non-auth entry points of
 * `@mintplayer/ng-spark` do not (and must not) import `@mintplayer/ng-spark/auth/*`.
 *
 * The theme toggle stays when this slot is supplied. In `<spark-navbar>` a `<bs-dropdown-menu>` here is a popup menu,
 * not a navbar disclosure: put a menu in `*sparkNavbarMenuEnd`.
 */
@Directive({ selector: '[sparkLayoutEnd]' })
export class SparkLayoutEndDirective {
  readonly templateRef = inject<TemplateRef<unknown>>(TemplateRef);
}

/**
 * The trailing edge, **beside** the default chrome rather than instead of it — rendered before the theme toggle and
 * the trailing edge, which stay.
 *
 * ## Why this is not just `*sparkLayoutEnd`
 *
 * That slot REPLACES the region, which is right for an auth bar (a host taking over the trailing edge wholesale) and
 * wrong for a page-level action button. A host that only wanted to add a button had to re-render the language
 * selector itself to keep it — which means importing it, knowing it hides itself in a single-language app, and
 * keeping that copy in step with the frame.
 *
 * Pairs with `SparkQueryActionsService`: that service resolves a query's custom actions without the grid, and this is
 * where a page-level one goes.
 *
 * ```html
 * <button *sparkLayoutActions class="btn btn-primary" (click)="publish()">Publish</button>
 * ```
 *
 * Supplying both slots is allowed and does what it says: `*sparkLayoutEnd` replaces the default chrome, and these
 * actions still render ahead of whatever it put there.
 */
@Directive({ selector: '[sparkLayoutActions]' })
export class SparkLayoutActionsDirective {
  readonly templateRef = inject<TemplateRef<unknown>>(TemplateRef);
}

/** The main region, above the projected content (the host's `<router-outlet>`). No default. */
@Directive({ selector: '[sparkLayoutMainHeader]' })
export class SparkLayoutMainHeaderDirective {
  readonly templateRef = inject<TemplateRef<unknown>>(TemplateRef);
}
