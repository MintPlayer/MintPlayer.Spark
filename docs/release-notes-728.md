# `<spark-navbar>`, a second application frame (#728)

**Packages:**
- npm `@mintplayer/ng-spark` gets a minor with breaking changes: the `/shell` entry point is replaced by `/layout/*`
  entry points, and the slots both frames share are renamed.
- NuGet `MintPlayer.Spark.Templates`, `MintPlayer.Spark.Cli` and `create-spark-app` get a minor: the template's
  `Layout` choice and `spark new --layout`.

The versioning engine computes the numbers from the tags. Everything ships once the merged pull request is backported to
`release/angular-22.x` and `release/dotnet-11.x`.

Guide: [guide-program-units.md, "The application frame"](guide-program-units.md#the-application-frame). Decisions and
evidence: [spark_navbar_PRD.md](spark_navbar_PRD.md).

---

## New

1. **`<spark-navbar>`** (`@mintplayer/ng-spark/layout/navbar`): the program-unit menu in a fixed top bar over
   ng-bootstrap's `bs-navbar`, one dropdown per group, collapsing behind a toggler below its `breakpoint`. The window
   scrolls under it; the bar's measured height is published as `--spark-chrome-top`, which the sticky action bar,
   `withFragmentScrolling()` and the root's `scroll-padding-top` read. Above the breakpoint a menu that doesn't fit
   wraps onto another row.
2. **Its own slots:** `*sparkNavbarBrand`, `*sparkNavbarMenuStart` and `*sparkNavbarMenuEnd`. A `<bs-dropdown-menu>` in
   a menu slot behaves like a generated group: a disclosure in the collapsed bar, with the same keyboard handling.
3. **Two flatten inputs**, both off by default and applied after the per-caller rights filter:
   `flattenSingleUnitGroups` shows a group with one unit as a plain link, and `flattenSingleGroup` shows the only
   group's units directly in the bar.
4. **`SparkProgramUnitsStore`** (`@mintplayer/ng-spark/program-units`): the menu, fetched once and shared by every
   frame and page, sorted, rights-filtered and classified (router `route` with its `active` options, or an external
   `href`). It reloads when `SPARK_AUTH_STATE` changes; `reloadProgramUnitsOn(token)` forwards a frame's `reloadToken`.
5. **`<spark-program-unit-label [entry]>`** (`/layout/program-unit-label`): a unit's icon and name, for a menu of your
   own.
6. **`spark new --layout navbar`**, and the template's `Layout` choice (`shell`, the default, or `navbar`).
7. **Fleet demo:** on the navbar, with its menu split into three groups and a slotted "Demo" dropdown.

## Breaking changes

8. **`@mintplayer/ng-spark/shell` is removed.** Import from the new entry points:

   | Was in `/shell` | Now in |
   |---|---|
   | `SparkShellComponent`, `SparkShellTopbarStartDirective`, `SparkShellSidebarHeaderDirective`, `SparkShellSidebarTopDirective`, `SparkShellSidebarFooterDirective`, `SparkShellTabDirective` | `/layout/shell` |
   | `SparkProgramUnitsComponent`, `SparkSidebarTab` | `/layout/program-units-accordion` |
   | `SparkLanguageSelectorComponent` | `/layout/language-selector` |

9. **The slots both frames share are renamed** and live in `/layout/slots`:

   | Was | Now |
   |---|---|
   | `*sparkShellTopbarEnd` (`SparkShellTopbarEndDirective`) | `*sparkLayoutEnd` (`SparkLayoutEndDirective`) |
   | `*sparkShellTopbarActions` (`SparkShellTopbarActionsDirective`) | `*sparkLayoutActions` (`SparkLayoutActionsDirective`) |
   | `*sparkShellMainHeader` (`SparkShellMainHeaderDirective`) | `*sparkLayoutMainHeader` (`SparkLayoutMainHeaderDirective`) |

   `<spark-shell>`'s matching `TemplateRef` inputs are renamed the same way: `topbarEndTemplate` → `endTemplate`,
   `topbarActionsTemplate` → `actionsTemplate`; `mainHeaderTemplate` keeps its name.
10. **`SparkReturnNavigationService` and `SPARK_RETURN_URL_STATE_KEY` moved** from `/services` to `/program-units`,
    next to the store they read.

## Known issue

11. **On a phone, a tap below an open dropdown in the collapsed navbar can misfire.** ng-bootstrap closes the open
    dropdown when the press starts. The menu below it moves up, and the tap lands on whatever is now under the finger.
    The fix belongs in ng-bootstrap: MintPlayer/mintplayer-ng-bootstrap#473. Until then, close the open group before
    tapping below it.
