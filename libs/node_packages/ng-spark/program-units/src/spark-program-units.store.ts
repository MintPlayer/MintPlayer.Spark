import { effect, inject, Injectable, signal, untracked } from '@angular/core';
import { DOCUMENT, Location } from '@angular/common';
import { IsActiveMatchOptions, Router, UrlTree } from '@angular/router';
import { SPARK_AUTH_STATE } from '@mintplayer/ng-spark';
import { ProgramUnit, ProgramUnitGroup, SparkAppBase, sparkAppUrl } from '@mintplayer/ng-spark/models';
import { SparkService } from '@mintplayer/ng-spark/services';
import { RouterLinkPipe } from '@mintplayer/ng-spark/pipes';

/** A unit as a menu renders it, classified once when the units load: a router link, or an external `href`. */
export interface SparkMenuEntry {
  readonly unit: ProgramUnit;
  /** The router target: a query or persistentObject unit's commands, or an in-app url's tree (query and fragment kept). */
  readonly route?: readonly string[] | UrlTree;
  /** How `routerLinkActive` matches `route`. */
  readonly active?: { exact: boolean } | Partial<IsActiveMatchOptions>;
  /** An external url, as the browser parsed it: never the raw string from the file. */
  readonly href?: string;
}

/** A program-unit group with its units classified, in menu order. */
export interface SparkMenuGroup extends Omit<ProgramUnitGroup, 'programUnits'> {
  readonly entries: readonly SparkMenuEntry[];
}

/** A query or persistentObject unit: active on its page and below it, as before url units existed. */
const subset = { exact: false };
/** An in-app url: active on exactly its path, when the page's query holds the url's own, whatever the fragment. */
const exactPath: Partial<IsActiveMatchOptions> = { paths: 'exact', queryParams: 'subset', fragment: 'ignored', matrixParams: 'ignored' };
/** The commands of a query or persistentObject unit: the pipe stays the one mapping, and DI-free. */
const unitCommands = new RouterLinkPipe();

/**
 * The application's menu, fetched from `GET /spark/program-units`: the one source that every frame
 * (`<spark-shell>`'s accordion, `<spark-navbar>`'s dropdowns) and every page that needs the menu
 * (`SparkReturnNavigationService`) reads (#728 Dec6).
 *
 * The server has already filtered the response to what the caller's rights allow, so it is fetched again
 * whenever the caller changes: the store follows the optional `SPARK_AUTH_STATE` signal (supplied by
 * ng-spark/auth's `withAuth()`, or by the app's own auth stack). Without a provider it fetches once. A frame's
 * `reloadToken` input reaches it through {@link reloadProgramUnitsOn}, and {@link reload} is the imperative way.
 *
 * Both levels are sorted by `order`, and every unit is classified once against the application's base
 * (`sparkAppUrl`: the page's origin and the router's base href): a link into the application is a router link in
 * the same tab, any other http(s) link opens in a new tab, and anything else (`javascript:`, `data:`, …) is dropped.
 * A group left without a unit is not shown.
 *
 * Provided in root: on the server the root injector exists once per request, so one caller's menu never reaches
 * another. The fetch made during the server render is replayed on the client by Angular's HTTP transfer cache.
 */
@Injectable({ providedIn: 'root' })
export class SparkProgramUnitsStore {
  private readonly sparkService = inject(SparkService);
  private readonly authState = inject(SPARK_AUTH_STATE, { optional: true });
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly document = inject(DOCUMENT);

  readonly #groups = signal<readonly SparkMenuGroup[]>([]);
  /** The menu, in menu order; empty until the first load ends, and when the menu cannot be loaded. */
  readonly groups = this.#groups.asReadonly();

  /** Numbers the loads, so that only the latest one sets the menu. */
  #sequence = 0;
  /** The latest load, which {@link whenLoaded} hands out. */
  #latest: Promise<void> | null = null;

  constructor() {
    let first = true;
    effect(() => {
      this.authState?.();
      untracked(() => {
        // A page that asked first (whenLoaded) already started the first load.
        const skip = first && this.#latest !== null;
        first = false;
        // Caught: an unloadable menu stays empty rather than rejecting unhandled (fatal to the SSR process).
        if (!skip) this.reload().catch(() => undefined);
      });
    });
  }

  /** Fetches the menu again. A load that a later one overtook leaves the menu alone. */
  reload(): Promise<void> {
    const load = this.#load(++this.#sequence);
    this.#latest = load;
    // A failed load is not handed out again: the next whenLoaded() tries again.
    load.catch(() => {
      if (this.#latest === load) this.#latest = null;
    });
    return load;
  }

  /** Resolves once the latest load ends, starting the first load when none has started. */
  whenLoaded(): Promise<void> {
    return this.#latest ?? this.reload();
  }

  async #load(sequence: number): Promise<void> {
    const config = await this.sparkService.getProgramUnits();
    if (sequence !== this.#sequence) return;
    const base: SparkAppBase = { origin: this.document.location.origin, baseHref: this.location.prepareExternalUrl('/') };
    // Order is the server file's contract, but both levels are sorted here so the menu never
    // depends on JSON array order — groups were sorted, units were not (#324 F5).
    const groups = [...config.programUnitGroups]
      .sort((a, b) => a.order - b.order)
      .map(({ programUnits, ...group }) => ({
        ...group,
        entries: [...programUnits]
          .sort((a, b) => a.order - b.order)
          .map(unit => this.#entry(unit, base))
          .filter((entry): entry is SparkMenuEntry => entry !== null),
      }))
      .filter(group => group.entries.length > 0);
    this.#groups.set(groups);
  }

  /** How a unit renders; `null` for a url that is not http(s), which renders nothing. */
  #entry(unit: ProgramUnit, base: SparkAppBase): SparkMenuEntry | null {
    if (unit.type !== 'url') return { unit, route: unitCommands.transform(unit) ?? ['/'], active: subset };
    const target = sparkAppUrl(unit.url, base);
    if (!target) return null;
    return target.kind === 'internal'
      ? { unit, route: this.router.parseUrl(target.route), active: exactPath }
      : { unit, href: target.href };
  }
}

/**
 * Reloads the menu whenever `token` changes, after its first value: how a frame forwards its `reloadToken` input
 * (an app whose auth state is not a provided signal). Call it in an injection context, such as a constructor.
 */
export function reloadProgramUnitsOn(token: () => unknown): void {
  const store = inject(SparkProgramUnitsStore);
  let first = true;
  effect(() => {
    token();
    if (first) {
      first = false;
      return;
    }
    untracked(() => store.reload().catch(() => undefined));
  });
}
