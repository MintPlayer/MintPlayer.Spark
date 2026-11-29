import { Directive, inject, signal, TemplateRef } from '@angular/core';
import { provideCoreContext } from '@mintplayer/ng-bootstrap/machine';
import { DROPDOWN_NESTING, NAVIGATION_NESTING } from '@mintplayer/ui-core/dropdown';

/**
 * Region slots that only `<spark-navbar>` has. The trailing edge, the actions beside it and the region above the
 * page are shared with `<spark-shell>`: `*sparkLayoutEnd`, `*sparkLayoutActions` and `*sparkLayoutMainHeader`, from
 * `@mintplayer/ng-spark/layout/slots` (#728 Dec3).
 *
 * The menu itself is deliberately NOT a slot: every group and unit comes from `programUnits.json`. The menu slots are
 * for what the model cannot describe — a client-side page, an external tool, a menu of your own.
 *
 * ```html
 * <spark-navbar title="My App">
 *   <ng-container *sparkNavbarMenuEnd>
 *     <bs-dropdown-menu label="Tools">
 *       <bs-dropdown-item><a routerLink="/tools/export">Export</a></bs-dropdown-item>
 *     </bs-dropdown-menu>
 *   </ng-container>
 *   <router-outlet />
 * </spark-navbar>
 * ```
 */

/** The brand, at the bar's leading edge. Default: the `title` as a link to the start page. */
@Directive({ selector: '[sparkNavbarBrand]' })
export class SparkNavbarBrandDirective {
  readonly templateRef = inject<TemplateRef<unknown>>(TemplateRef);
}

/**
 * Nav items before the generated groups: `<bs-navbar-item>`s and `<bs-dropdown-menu>`s. No default.
 *
 * A `<bs-dropdown-menu>` here is one of the bar's dropdowns, like a generated group: a disclosure that opens with
 * JavaScript off, with the arrow keys and Escape. `bs-navbar-nav` hands its content that context through DI, and a
 * template takes the injector of the place it is declared, so the slot directive provides it itself (#728 S5).
 */
@Directive({
  selector: '[sparkNavbarMenuStart]',
  providers: [provideCoreContext(DROPDOWN_NESTING, SparkNavbarMenuStartDirective)],
})
export class SparkNavbarMenuStartDirective {
  readonly templateRef = inject<TemplateRef<unknown>>(TemplateRef);
  /** The navbar's dropdown nesting, handed to the slot's content. */
  readonly provided = signal(NAVIGATION_NESTING).asReadonly();
}

/** Nav items after the generated groups, like {@link SparkNavbarMenuStartDirective}. No default. */
@Directive({
  selector: '[sparkNavbarMenuEnd]',
  providers: [provideCoreContext(DROPDOWN_NESTING, SparkNavbarMenuEndDirective)],
})
export class SparkNavbarMenuEndDirective {
  readonly templateRef = inject<TemplateRef<unknown>>(TemplateRef);
  /** The navbar's dropdown nesting, handed to the slot's content. */
  readonly provided = signal(NAVIGATION_NESTING).asReadonly();
}
