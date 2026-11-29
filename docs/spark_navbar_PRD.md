# Spark navbar: the program units in a top navbar, next to the shell (#728) — PRD and plan

Issue #728 (enhancement). One pull request. This file holds the findings, the options, the owner's questions, the spikes and the
milestones; the decisions and the log follow as they are made.

Paths:
- `ng/` is `libs/node_packages/ng-spark/`.
- `nb/` is the ng-bootstrap checkout, `C:\Repos\mintplayer-ng-bootstrap\`.
- Every other path is relative to this repository's root.

Status: **draft, 2026-11-29.** §2 holds the findings of three read-only investigations, checked against the code. The
owner answered Q2–Q7 in a grilling round (Dec1–Dec7, §5.1). Spikes S1–S5 have run (§6.1). They amend Part A, Part E and
Dec5, and they add Q9. The second round answered the rest:
- Q1: D2, a fixed navbar over a scrolling window (Dec8);
- Q8: the trigger's matching is intended (Dec9);
- Q9: the bar wraps (Dec10).

Every question is answered. **M1–M6 are implemented (2026-11-29)** in the pull request that carries this file; the log
lists what the implementation and the browser check changed or found. One defect is open outside Spark: in the
collapsed bar, a tap below an open dropdown misfires (MintPlayer/mintplayer-ng-bootstrap#473).

## 1. The request

`@mintplayer/ng-spark` ships one application frame, `<spark-shell>` (`ng/shell`). It is built on ng-bootstrap's
`<bs-shell>`: a topbar, plus a side drawer whose menu is the program units.

Some applications want a top navbar instead of a drawer. The library should ship both, `<spark-shell>` and
`<spark-navbar>`, and present the program units in a similar way in both. That means the same:
- groups, order and links;
- rights filtering and active marking;
- translations.

## 2. Findings (2026-11-28)

### F1. The menu logic does not depend on the template, but it lives inside the accordion component

`SparkProgramUnitsComponent` (`ng/shell/src/spark-program-units.component.ts`) does all of the work:
- **Fetches** `GET /spark/program-units` through `SparkService.getProgramUnits()` (`ng/services/src/spark.service.ts:242`).
- **Sorts** the groups and the units by `order` (:96-111).
- **Maps** each unit to a menu entry (:114-121):
  - A query or persistentObject unit becomes a router link. It is active on its page and below it (`{ exact: false }`, :28).
  - `sparkAppUrl` (`ng/models/src/spark-app-url.ts:33`) classifies each `url` unit:
    - A link into the application becomes a router link, active only on exactly its own path (`exactPath`, :30).
    - Any other http(s) link becomes an `href` that opens in a new tab.
    - Anything else (`javascript:`, `data:`) is dropped.
- **Reloads** on every change of the optional `SPARK_AUTH_STATE` and of `reloadToken` (:86-93). A language change fetches
  nothing: the names re-translate through the impure `resolveTranslation` pipe.

Only the `groups` signal's consumer, the template, is specific to the accordion. The types `SparkMenuGroup` and
`SparkMenuEntry` (:13-25) are private to the file. `SparkReturnNavigationService` fetches the same endpoint a second time
(`ng/services/src/spark-return-navigation.service.ts:67`).

### F2. Pages depend on the shell's `<main>`, not just on the shell

- **`<main id="spark-main">` is the scrollport** (`ng/shell/src/spark-shell.component.scss:95-121`, `overflow: auto`). It
  carries the page padding and publishes:
  - `--spark-main-padding` (1.5rem);
  - `--spark-content-inset-block` and `--spark-content-inset-inline`;
  - `--spark-shell-main-bg` and `--spark-shell-main-color`.
- **The sticky action bar** of the query list and the PO detail page (`ng/styles/_actionbar.scss:21-39`) uses
  `top: calc(-1 * inset)`. That assumes the scrollport begins directly below the top bar.
- **`SparkViewportScroller`** (#721) scrolls `#spark-main` when it is on the page, and the window otherwise
  (`ng/fragment-scrolling/src/spark-viewport-scroller.ts:5-6, 24-34, 40-41`). It parks the section it scrolls to below
  the sticky action bar.
- **The skip link** targets `#spark-main` through a click handler (`ng/shell/src/spark-shell.component.html:1-3`).

A navbar that keeps the same `<main>` contract gets all of this for free. A navbar where the window scrolls breaks the
action bar's offset and changes the scroller's path (F7).

### F3. The shell's surface

- **Inputs** (`ng/shell/src/spark-shell.component.ts:69-116`):
  - `title`;
  - `breakpoint` (default `md`);
  - `themeToggle`;
  - `reloadToken`;
  - `sidebarTabs`;
  - seven `*Template` inputs.

  It has no outputs.
- **Slot directives** (`ng/shell/src/spark-shell-slots.ts`):

  | Slot | Line | What it does |
  |---|---|---|
  | TopbarStart | :33 | replaces the hamburger |
  | TopbarEnd | :43 | replaces the default language selector |
  | TopbarActions | :70 | additive, before the theme toggle |
  | SidebarHeader | :76 | replaces the title |
  | SidebarTop | :82 | between the header and the menu |
  | Tab | :110 | an extra accordion tab |
  | SidebarFooter | :136 | the bottom of the sidebar |
  | MainHeader | :142 | above the page content |
- **`useBootstrap(bootstrapNavPage)`** is called in the constructor (:88-93). The menu's links are raw `.nav-link` markup
  outside a `.nav` root, and ng-bootstrap 22.32 and later no longer styles such markup without this call.
- **The shell entry cannot import `ng-spark/auth`.** The auth bar is therefore always slotted by the app
  (`docs/guide-program-units.md`, the comment in the example below the slot table).
- **The guide's slot table is incomplete.** `docs/guide-program-units.md:195-296` documents the shell, but its slot table
  (:210-219) leaves out TopbarActions and Tab.

### F4. Every app uses the shell, and nearly all of them fill the same slot

All files are `apps/<App>/<App>/ClientApp/src/app/shell/shell.component.html`.

| App | Slots it fills |
|---|---|
| Fleet, HR, QnA, SqlDemo, SeoTester | TopbarEnd: the language selector and the auth bar (and the notification bell) |
| MintPlayer | TopbarEnd: the same, plus search and the queue |
| SparkId | TopbarEnd; SidebarTop: links |
| CodeCoverage | SidebarTop: the language selector; TopbarEnd: the bell and the auth bar; MainHeader |
| DemoApp | `*sparkShellTab` ("Component demos") |
| `libs/templates/MintPlayer.Spark.Templates/content/SparkApp/.../shell/shell.component.ts:35` | TopbarEnd, without a language selector or auth bar |

`spark-auth-bar` assumes a topbar that is one line high (`ng/auth/auth-bar/src/spark-auth-bar.component.ts:24-31`,
`flex-shrink: 0`, "the bar lives in a fixed-height topbar").

### F5. ng-bootstrap 22.35.0 already has everything a navbar needs

Spark depends on `^22.35.0` (`package.json:42`, `ng/package.json:22`). 22.35.0 is installed, and it is ng-bootstrap's
newest tag. Its `navbar` and `dropdown` entries contain the following (paths under
`nb/libs/mintplayer-ng-bootstrap/`):

- **`bs-navbar`** (`navbar/src/generated/navbar.component.generated.ts:10-61`):
  - inputs: `breakpoint` (default `md`), `color`, `[(expanded)]`, `positioning` (only `'fixed'`) and `labels`;
  - a `toggle()` method;
  - the slots `*bsNavbarBrand` and `*bsNavbarToggler`.
- **`bs-navbar-nav`** with `align: 'start' | 'end'`, and **`bs-navbar-item`** with `active` and `disabled`.
- **`BsNavbarLinkDirective`** (selector `a, button`) adds `.nav-link` inside an item (`navbar/src/navbar-link.directive.ts:14-21`).
  A component that does not import it renders its links unstyled (`nb/CHANGELOG.md:159-163`).
- **`[bsNavbarContent]="nav"`** pads the content below a fixed bar: 3.5rem on the server, then the measured height on
  the client (`navbar/src/navbar-content/navbar-content.directive.ts:43-77`).
- **`bs-dropdown-menu label`** inside a `bs-navbar-nav` is one group.
  - `*bsDropdownMenuLabelTemplate` puts an icon in its trigger.
  - It is a native `<details>`, and it nests to any depth.
  - Keyboard: Escape, the arrow keys, Home and End. Clicking a link closes the dropdowns and the collapse
    (`nb/libs/mintplayer-ui-core/navbar/src/navbar.ts:355-431`).
- **Light DOM, rendered by SSR.** The collapse is a CSS checkbox, so it works without JavaScript
  (`nb/docs/prd/navbar-noscript.md:82-101`).

**The reference is ng-bootstrap's own demo layout** (`nb/apps/ng-bootstrap-demo/src/app/app.component.html:1-162`). It
has:
- a fixed `bs-navbar`;
- three levels of `bs-dropdown-menu`;
- an `align="end"` nav holding `bs-theme-toggle`;
- `[bsNavbarContent]` around the router outlet.

Its menu is written by hand. ng-bootstrap's React demo goes the other way: a data-driven list rendered into a `BsShell`
sidebar.

No ng-bootstrap release is needed first, unless S2 finds a gap.

### F6. The accordion and a navbar dropdown mark the active page differently

- **The accordion** puts `routerLinkActive="active"` and `ariaCurrentWhenActive="page"` on each unit's `<a>`, with that
  entry's match options (`ng/shell/src/spark-program-units.component.html:23-27`).
- **`bs-dropdown-menu` marks its own trigger** through a `RouterLinkActive` host directive over the links inside it. The
  directive uses the default options, `exact: false`
  (`nb/libs/mintplayer-ng-bootstrap/dropdown/src/dropdown-menu.angular.ts:15-26`). For an in-app url unit matched with
  `exactPath`, the group can therefore be marked while the item is not, or the other way round. Query parameters are
  where they can differ.
- **Dropdown items do not follow the route.** `bs-dropdown-item [active]` is set by hand
  (`dropdown/src/generated/dropdown-item.component.generated.ts:18`).
  - ng-bootstrap's demo has its own directive for nav items
    (`nb/apps/ng-bootstrap-demo/src/app/directives/navbar-routerlink-active/navbar-router-link-active.directive.ts:13`).
  - ng-bootstrap's plan lists per-item highlighting as open (`nb/docs/prd/navbar-dropdown-menu-wc-plan.md:124`).
- **Styling is unknown.** It is not known whether `.active` on Spark's own `<a>` inside a `bs-dropdown-item` is styled at
  all (see the raw-markup rule in F3). S2 answers this.

### F7. The shell and the navbar are alternatives, and they scroll differently

- **They do not nest.** No ng-bootstrap code or demo puts one inside the other.
  - The shell's topbar is a `role=banner` bar with its own hamburger.
  - The navbar is a `role=navigation` bar with its own checkbox collapse.
- **The shell never scrolls the window.** ng-bootstrap's navbar demo does: `positioning="fixed"` plus the
  `bsNavbarContent` padding. Under that layout:
  - Spark's action bar would come to rest under the fixed navbar (F2).
  - The scroller's window path would have to subtract the navbar's height.

### F8. Host tabs only fit an accordion

`*sparkShellTab` (`SparkSidebarTab`: a header or a header template, an icon and a content template) adds an accordion tab
after the generated groups. It must be rendered by `spark-program-units`' own template
(`ng/shell/src/spark-program-units.component.html:35-49`).

Its navbar counterpart would be an extra dropdown with free content. But `bs-dropdown-menu` is a menu over
`bs-dropdown-item`s with roving focus (`nb/libs/mintplayer-ng-bootstrap/dropdown/src/generated/dropdown-menu.component.generated.ts:16`),
so free content may not fit. Only DemoApp uses host tabs.

### F9. The package shape

- Each entry point is a folder with an `ng-package.json` and an `index.ts` (`ng/shell/ng-package.json`).
- The path mapping is in `tsconfig.base.json:6`.
- The README lists the entries (`ng/README.md:68`).

`spark-language-selector` lives in `ng/shell`. A navbar in its own entry would therefore have to import the shell's
entry to use it.

## 3. Goals and non-goals

**Goals**
- **G1.** `<spark-navbar>` in ng-spark, a peer of `<spark-shell>`. It has:
  - a brand;
  - the program units as dropdowns;
  - the theme toggle and the language selector;
  - end slots;
  - a collapse below a breakpoint.
- **G2. One menu model.** Both frames render the same groups from one store, with:
  - the same entry rules (F1);
  - the same link markup: icon, external mark, the "opens in a new tab" text and `aria-current`;
  - one fetch.
- **G3. Pages need no change.** The action bar, `#fragment` links, the skip link and the padding variables behave the same
  in both frames.
- **G4.** Switching frames is a small edit in an app's `shell.component.html`.
- **G5. SSR and no-JS work.** The prerendered page contains the menu, and the collapse and the dropdowns work before
  hydration.

**Non-goals**
- No change to `programUnits.json`, the server model or the endpoint. Groups stay one level deep; nobody has asked for
  deeper nesting.
- No "More" overflow (`bs-priority-nav`) and no mega menu in this pass.
- No switch between the shell and the navbar for the end user at runtime.
- No change to ng-bootstrap from this repository (the rule for other repositories). A gap becomes an issue there.

## 4. Options

### Part A: one menu model (F1)

- **A1 (recommended): a store.** `SparkProgramUnitsStore`, provided in root, holds:
  - the `groups` signal and `reload()`;
  - the effect on the auth state and `reloadToken`;
  - the sort and `entry()`.

  It exports `SparkMenuGroup` and `SparkMenuEntry`.
  - Both renderers read from it, and the accordion keeps its selector and inputs.
  - Each frame's `reloadToken` input forwards to the store.
  - Both menus share one fetch, and `SparkReturnNavigationService` can read the store too (Q7).
- **A2: one component with two templates** (`<spark-program-units variant="navbar">`). Not recommended: one component
  would import both the accordion and the navbar parts, and the two layouts' inputs would mix.
- **A3: a headless directive** that exposes `groups` to a host template. More flexible, but more API to document, and
  nothing asks for a third layout.

**In every option, the two menus share how a unit is shown**, so they cannot drift apart on the icon, the external mark
or the screen-reader text.

*Amended by S2 (§6.1):* the shared piece is **a label component inside the `<a>`**, not a component that renders the
`<a>`. The `<a>` stays inline in each renderer, with its `routerLink`, `href`, `routerLinkActive` and match options taken
from the store's entry. A `RouterLink` in a child component's view is invisible to `bs-dropdown-menu`'s
`RouterLinkActive` host directive: the trigger was never marked and the active item was not styled. The label
(`spark-program-unit-label`: the icon, the translated name, the external mark and the visually hidden text) has no
links, so nothing it renders can hide from a content query. Dec2's `layout/program-unit-link` becomes
`layout/program-unit-label`.

### Part B: where it lives (F9)

- **B1 (recommended): new entries.**
  - `@mintplayer/ng-spark/program-units`: the store, the types and the link component.
  - `@mintplayer/ng-spark/navbar`: `spark-navbar`, its menu renderer and its slots.
  - `spark-language-selector` moves out of `shell` into `@mintplayer/ng-spark/language-selector`, so that `navbar` does
    not import `shell` (or `bs-shell`).
    - Apps that import it from `ng-spark/shell` change that import in the same pull request, with no shim (the preview
      rule).
    - It ships as a minor with a release note (the versioning rule).
- **B2: everything in `ng-spark/shell`.** No import moves. But the entry's name no longer fits, and one entry declares
  both the `bs-shell` and the `bs-navbar` parts (tree-shaking still drops what an app does not use).

### Part C: slots (F3, F4, G4)

How each shell slot maps onto the navbar:

| Shell slot | Navbar |
|---|---|
| TopbarStart (replaces the hamburger) | none: the toggler belongs to `bs-navbar`, and `*bsNavbarToggler` replaces only its glyph |
| SidebarHeader (replaces the title) | the brand (`*bsNavbarBrand`; default: `title`) |
| SidebarTop / SidebarFooter | menu start / menu end: nav items before and after the generated groups |
| Tab | an extra dropdown (Q5, S5) |
| TopbarActions | the end nav, before the theme toggle |
| TopbarEnd (default: the language selector) | the end nav, last (default: the language selector) |
| MainHeader | MainHeader |

- **C1: the navbar gets its own directives** (`*sparkNavbarBrand`, `*sparkNavbarEnd`, and so on).
  - This only adds API.
  - Switching frames means renaming every slot.
- **C2 (recommended): shared directives for the shared slots**, read by both frames.
  - The shared slots are End, Actions and MainHeader, e.g. `*sparkChromeEnd`, `*sparkChromeActions` and
    `*sparkMainHeader`.
  - The slots that exist in only one frame keep that frame's prefix: `*sparkShell…` and `*sparkNavbarBrand`.
  - Switching frames then means changing one element.
  - The cost: the shell's TopbarEnd, TopbarActions and MainHeader directives are renamed in all eight apps and the
    template, in the same pull request.

### Part D: layout and scrolling (F2, F7)

- **D1 (recommended): an application frame.** `spark-navbar` is a full-height flex column.
  - The bar is static, not `fixed`.
  - Below the bar is the same `<main id="spark-main">` as in the shell: the scrollport, with the same padding and
    variables. The styles of `<main>` move to a shared partial that both frames use.
  - The action bar, the scroller and the skip link stay unchanged.
  - The cost:
    - The window never scrolls, as in the shell today, so a phone's address bar never collapses.
    - With many groups, the expanded collapse needs its own maximum height and scrolling (S4).
- **D2: the window scrolls.** `positioning="fixed"` plus `[bsNavbarContent]`, the usual Bootstrap site.
  - The navbar publishes its height as a variable, e.g. `--spark-chrome-top`.
  - The action bar adds that height to its `top`.
  - The scroller's window path subtracts it.
  - `#spark-main` stops being a scrollport, so the scroller has to decide by scrollability instead of by id.

  This has more moving parts, but it is how public sites usually feel.
- **D3: both, chosen by an input.** Only if Q1 asks for it.

S3 measured both (§6.1). D1 passed every case with no change to pages, the action bar, the scroller or the skip link. D2
needed three fixes. *Corrected on 2026-11-29:* S3 also said that D2 cannot follow a bar that wraps onto more rows. That
is wrong on the client: `[bsNavbarContent]` measures the bar (Dec8). The owner chose D2 (Dec8).

### Part E: the navbar menu

- **Markup.** A group becomes a `<bs-dropdown-menu>` with `*bsDropdownMenuLabelTemplate` (the icon and the translated
  name). A unit becomes a `<bs-dropdown-item>` that holds the shared link.
- **A group with one unit.** Either a dropdown (consistent with the accordion) or a plain nav item (one click fewer).
  This is Q4.
- **A group with no entry left** (every one of its url units dropped, F1). The accordion renders an empty tab today, and
  the navbar should not render an empty dropdown. Proposal: the store drops empty groups for both frames.
  - S1: the server already drops a group that the rights filter empties, and it always shows url units. A group can
    end up empty only on the client, when `sparkAppUrl` rejects every one of its units. The rule stays, for that rare
    case.
- **Breakpoint.** The default is `md`, the same as the shell and `bs-navbar`. The collapse takes over below it.
- **Width (S4).** Above the breakpoint the bar never wraps. With Fleet's ten dropdowns and its end nav, the bar's content
  is 1446 px wide, so every narrower screen scrolls sideways. That is Q9.

## 5. Questions for the owner

- **Q1. Layout.** D1 (an application frame where `<main>` scrolls; recommended), D2 (the window scrolls, with a fixed
  bar), or both? *Answered: D2 (Dec8).*
- **Q2. Slots.** C2 (shared names, renaming three shell slots in every app; recommended) or C1 (the navbar's own names,
  only additions)?
- **Q3. Packaging.** B1 or B2?
  - B1: `ng-spark/navbar`, `ng-spark/program-units`, and the language selector in its own entry, so the apps' import of
    the selector changes.
  - B2: everything in `ng-spark/shell`.
- **Q4.** Does a group with one unit render as a dropdown or as a plain nav item?
- **Q5.** Are host tabs (`*sparkShellTab`) an extra dropdown in the navbar in this pass (S5), or do they stay shell-only?
- **Q6. Which app ships the navbar?** DemoApp is ruled out (CLAUDE.md: new features don't land there). The candidates:
  - QnA. It is an E2E host, so the E2E suite would cover the navbar.
  - SqlDemo.
  - MintPlayer. It is a production public site, which may suit a navbar better.

  Does the `SparkApp` template also get a `--chrome navbar|shell` option?
- **Q7.** Does `SparkReturnNavigationService` read from the store in this pull request (one fetch instead of two)?
- **Q8. Active marking.** *Reframed by S2:* items follow the route, because the `<a>` carries its own
  `routerLinkActive`, which ng-bootstrap styles. The trigger follows too. Neither of the original options (an
  ng-bootstrap issue with a workaround, or waiting for one) is needed. One gap is left: on a route nested below an
  in-app url unit's path, the trigger is marked (`exact: false`) and no item is. Is that accepted and documented, or
  should ng-bootstrap let `bs-dropdown-menu` take match options? *Answered: the matching is intended, and nothing
  changes (Dec9).*
- **Q9. A bar wider than the screen (S4).** Above the breakpoint the bar never wraps, and the page scrolls sideways.
  - W1: the bar wraps onto more rows.
  - W2: a priority nav that moves the groups that don't fit into a "More" menu.
  - W3: the app picks a breakpoint that fits its menu.

  *Answered: W1, in Spark's styles (Dec10).*

### 5.1 Decisions

- **Dec1 (Q6, 2026-11-28): Fleet moves to the navbar; MintPlayer stays on the shell.**
  - Fleet is a demo app, so it may be changed freely. It gets extra program-unit groups so that the bar shows several
    dropdowns; today it has one group of eight units.
  - Fleet is an E2E host, so the navbar gets an E2E test (M4).
  - The spikes run in Fleet.
- **Dec2 (Q3, 2026-11-28): nested entries under `@mintplayer/ng-spark/layout/*`, roughly one per component.** The owner:
  "almost each component needs its own sub-entrypoint, otherwise tree-shaking won't work properly". This replaces B1 and
  B2.
  - `layout/shell`: `spark-shell`.
  - `layout/navbar`: `spark-navbar`.
  - `layout/program-units`: the store and the menu types. *Superseded by Dec6: the top-level entry `program-units`.*
  - `layout/program-unit-link`: the shared link. *Amended by S2: `layout/program-unit-label`, a label inside the `<a>`
    (Part A).*
  - `layout/language-selector`.
  - `layout/program-units-accordion`: the shell's menu, still exported for apps that own their layout.
  - The navbar's dropdown menu gets its own entry if it is exported on its own.
  - `ng-spark/shell` is removed with no shim. Every app and the `SparkApp` template change their imports in this pull
    request.
- **Dec3 (Q2, 2026-11-28): shared slot directives for the shared slots (C2).**
  - `*sparkLayoutEnd`, `*sparkLayoutActions` and `*sparkLayoutMainHeader`, in their own entry `layout/slots`, are read
    by both frames.
  - The slots of one frame keep that frame's prefix:
    - shell: `*sparkShellTopbarStart`, `*sparkShellSidebarHeader`, `*sparkShellSidebarTop`, `*sparkShellSidebarFooter`
      and `*sparkShellTab`;
    - navbar: `*sparkNavbarBrand`, `*sparkNavbarMenuStart` and `*sparkNavbarMenuEnd`.
  - The shell's SidebarTop is not the navbar's menu start: CodeCoverage puts its language selector there.
  - The shell's TopbarEnd, TopbarActions and MainHeader directives are renamed in every app and in the template.
  - The trap: on a phone, End content sits in the navbar's collapse, where it stacks vertically. S4 checks this and M2
    fixes it.
- **Dec4 (Q4 and Q4a, 2026-11-28): a group is always a dropdown, with two opt-in inputs to flatten, both off by
  default.**
  - `flattenSingleUnitGroups`: a group with one unit becomes a plain nav item with that unit's icon and name. The
    group's name is not shown.
  - `flattenSingleGroup`: when the menu has exactly one group, its units become top-level items.
  - Rules:
    - The rules apply after the rights filter and after the url units are dropped (F1).
    - The rules are rendering choices of the navbar. The store's groups stay the same for both frames.
  - Fleet has one group with a single unit and turns `flattenSingleUnitGroups` on, so the demo and the E2E test cover a
    flattened item next to real dropdowns. ng-spark's specs cover both rules, including a group that drops to one unit
    after the rights filter.
  - The trap: with either input on, the menu's shape depends on the user's rights. The inputs' doc comments say so.
- **Dec5 (Q5, 2026-11-28): no navbar counterpart of `*sparkShellTab`.**
  - An app that wants an extra dropdown writes its own `<bs-dropdown-menu>`, or a plain nav item, in
    `*sparkNavbarMenuEnd`.
  - The shell needs host tabs only because the accordion finds its tabs through an Angular content query (F8). The
    navbar finds its dropdowns in the DOM (`nb/libs/mintplayer-ui-core/navbar/src/navbar.ts:243, 441`), so a slot
    already does that job.
  - Fleet's demo includes one slotted dropdown, so the E2E test covers it.
  - S5 is rewritten to check that a slotted dropdown behaves like a generated one.
  - *Amended by S5 (§6.1):* the slot directives `*sparkNavbarMenuStart` and `*sparkNavbarMenuEnd` provide
    `DROPDOWN_NESTING` = `NAVIGATION_NESTING`. Without it, a slotted `<bs-dropdown-menu>` renders as a standalone popup
    menu. The provider must not go in `spark-navbar`'s own `providers`: those reach the projected `<router-outlet>`, so
    every page's dropdowns would turn into navbar disclosures. End (`*sparkLayoutEnd`) gets no provider, so a dropdown
    there stays a popup.
- **Dec6 (Q7 and Q7a, 2026-11-28): the store is the single source of truth, and it lives in a top-level entry
  `@mintplayer/ng-spark/program-units`.** The owner: "single source of truth".
  - The entry holds the store, the menu types and `SparkReturnNavigationService`, moved out of `services`.
    - `listRouteFor()` reads the store's groups instead of fetching `/program-units` itself.
    - `services` cannot read the store: `services` would import `program-units`, which imports `services`.
  - This amends Dec2 on one point: the menu is data, not layout, because pages use it too. `layout/program-units` is
    dropped. `layout/program-unit-link` stays under `layout/`.
  - The layers:
    - `program-units` imports the root entry, `services`, `pipes` and `models`, none of which import a page entry;
    - the frames (`layout/*`) and the page entries (`grid`, `po-detail`, `soft-delete`) import `program-units`.
  - The four importers of the service change one import line each: `grid`, `po-detail`, `soft-delete` and MintPlayer's
    song page.
  - The trap: an app with no frame that calls `returnToList()` now creates the store, which then follows the auth state
    for the app's lifetime. M1's spec covers the store being used without a frame on the page.
- **Dec7 (Q6b, 2026-11-28): the `SparkApp` template gets a choice between shell and navbar.**
  - A `Layout` choice parameter in `.template.config/template.json`: `shell` (the default) or `navbar`. It sits next to
    the existing `Store`, `AuthMode` and `NoClient`.
  - Conditional markup in the template's `ClientApp/src/app/shell/shell.component.ts`.
  - A matching `--layout` option on `spark new`.
  - Tests for both values in `tests/MintPlayer.Spark.Templates.Tests/SparkTemplateGeneratorTests.cs` and
    `tests/MintPlayer.Spark.Cli.Tests/NewRequestTests.cs`.
  - The reason: the navbar is a first-class choice for new apps, not just an alternative for the few that look for it.
- **Dec8 (Q1, 2026-11-29): D2, a fixed navbar over a scrolling window.** The owner: "navbar fixed". This was read as D2,
  the option described as a fixed bar, and as ng-bootstrap's own input, `positioning="fixed"`. D1's bar also stays on
  screen, but only because `<main>` scrolls under it.
  - **A correction to S3.** `[bsNavbarContent]` in the installed 22.35.0 measures the bar with a `ResizeObserver` and
    pads the content by its live height (`nb/libs/mintplayer-ng-bootstrap/navbar/src/navbar-content/navbar-content.directive.ts:32-50`;
    the installed `fesm2022/mintplayer-ng-bootstrap-navbar.mjs` contains the observer).
    - Only the server render and a page without JavaScript use the 3.5rem estimate, `--bs-navbar-content-offset`.
    - A bar that wraps (Q9) is therefore cleared on the client. S3's "constant 3.5rem" was wrong. This was read from the
      code; M4's E2E test measures it.
  - **What M2 builds, from S3's three fixes:**
    - `<bs-navbar positioning="fixed">`, and `[bsNavbarContent]` on the element that holds `<main id="spark-main">`.
    - The bar's height as a variable, `--spark-chrome-top`, set on `spark-navbar`'s host. It holds the 3.5rem estimate
      on the server and the measured height on the client. The projected pages inherit it.
    - The action bar's `top` takes that variable when it is set. S3: `top: <bar height>` rests it flush at 56 px. The
      shell's formula, the inset subtracted, leaves it 24 px under, because the window has no padding.
    - The scroller chooses `<main>` only when `<main>` really scrolls, not by its id. Under the navbar the window
      scrolls, and the window path's origin becomes the bar's height. S3: with origin 0, a `#fragment` target lands
      31 px under the bar.
    - The skip link and native anchors must not land under the bar. S3 did not exercise the skip link, so M4 checks it.
  - **Below the breakpoint, S4's collapse cap matters more.** A fixed bar does not scroll with the window. Without the
    cap, items below the screen's bottom cannot be reached. The cap stays. The frame clipping (D1 only) is dropped.
    - *Amended 2026-11-29:* ng-bootstrap already does this for a fixed bar. Below the breakpoint,
      `.navbar.fixed-top` gets `max-height: 100dvh; overflow: hidden auto`
      (`nb/libs/mintplayer-ui-core/navbar/src/styles/navbar.scoped.scss:189-193`; the installed
      `@mintplayer/ui-core/navbar` has the rule for every breakpoint).
    - So Spark adds no cap of its own. S4 measured a static bar (D1), so this is read from the code, and M4's E2E test
      measures it.
  - **Accepted:**
    - The bar's height is read in three places: the content padding, the action bar and the scroller.
    - After a server render, a bar taller than 3.5rem shifts the content once, at hydration. Only MintPlayer
      prerenders, and it stays on the shell. An app with a taller bar sets `--bs-navbar-content-offset`.
  - **What D2 buys:** the usual public-site behaviour. On a phone, the address bar collapses as the page scrolls.
- **Dec9 (Q8, 2026-11-29): the trigger's matching is intended. Nothing changes, in ng-bootstrap or here.**
  - **How the trigger is marked.** `bs-dropdown-menu` marks its trigger through a `RouterLinkActive` host directive
    with the default `{ exact: false }`, applied to every `routerLink` in its content
    (`nb/libs/mintplayer-ng-bootstrap/dropdown/src/dropdown-menu.angular.ts:15-26`). So the trigger is marked when the
    page is at or below any of its links. An item's own `routerLinkActive` can be stricter.
  - **History.** The owner first chose C, and MintPlayer/mintplayer-ng-bootstrap#472 was filed to make the trigger
    follow its items. The owner then withdrew it:
    > In some scenarios the top menu-items can carry an `<a>` tag of their own and be a link of their own, while
    > sub-pages/sub-menus are present too. When a sub-page is active, one may want that root menu-item to be
    > highlighted too. So it all depends on what the user would want, and I don't think we should change it in the
    > ng-bootstrap repo or be bothered by it here.

    #472 was closed as not planned.
  - **Consequences.** No adoption task, no spec for the case, and no note in the guide. A trigger marked over unmarked
    items, on a route below an in-app url unit's path, is accepted behaviour.
- **Dec10 (Q9, 2026-11-29): the bar wraps (W1), through Spark's navbar styles.**
  - Above the breakpoint, the collapse and its navs get `flex-wrap: wrap`, overriding the no-wrap rule of Bootstrap's
    `.navbar-expand-<bp>`.
  - **S4's evidence:** three rows (134 px) at 800 px wide and two rows (94 px) at 1200, with no sideways scroll. A
    dropdown on the last row opens below its trigger, inside the screen.
  - S4 applied the rule as a document-level style. It therefore ships unencapsulated, as a partial in ng-spark's styles
    or with `ViewEncapsulation.None` on `spark-navbar`, and it must outrank ng-bootstrap's rule.
  - Under D2 (Dec8), the content padding (`[bsNavbarContent]`) and `--spark-chrome-top` follow the wrapped height in the
    browser. A prerendered page shifts once, at hydration.
  - **Rejected:**
    - an ng-bootstrap option, which would keep the sideways scroll until it ships;
    - a "More" menu, which needs JavaScript measuring and nests dropdowns inside a dropdown;
    - an app-chosen breakpoint, which does not fix Fleet, because its 1446 px bar is wider than `xxl` (1400).
  - **Accepted:**
    - A fixed bar that wraps takes vertical space while scrolling: 134 px at 800 px wide.
    - Spark overrides ng-bootstrap's internal layout classes, so a later release could undo the rule silently. M4's
      check that nothing scrolls sideways between the breakpoint and 1400 px catches that.

**Every question is answered** (Dec1–Dec10).

## 6. Spikes

S2–S5 change Fleet locally (Dec1) and are checked in the browser through the `playwright_node` tools. That change is
reverted and never committed.

| # | Question | Where | Done when |
|---|---|---|---|
| S1 | **The store.** Does an effect in a root service reload on `SPARK_AUTH_STATE` the way the component's does, on the server and on the client? Does the menu that SSR fetched reach the client without a second fetch (transfer state)? What does `listRouteFor()` await when the store has not loaded yet (Dec6)? | ng-spark and the apps' providers, read-only. | A paragraph on each question. M1's spec then encodes the answers. |
| S2 | **Active marking and styling in a dropdown.** Use one group holding a query unit, an in-app url unit with a query string, and an external unit, in `bs-navbar` 22.35.0. Is the `<a>`'s `.active` and `aria-current` styled inside `bs-dropdown-item`? Does the dropdown's trigger agree with the item under both match options? Does `useBootstrap(bootstrapNavPage)` matter here? | Fleet's shell, changed locally, in the browser. | A table of case × (item marked, trigger marked, styled). Each gap comes with its fix, or with an ng-bootstrap issue (Q8). |
| S3 | **Layout.** Prototype D1 and D2 in the same app. Check: the action bar on a query list and on a PO detail page; a `#fragment` link that lands below the action bar; the skip link; the first paint after SSR (no shift between `bsNavbarContent`'s 3.5rem and the real height); light and dark themes. | The same app, in the browser. | Pass or fail per layout and per case, each with a screenshot or a measurement. This feeds Q1. |
| S4 | **Narrow screens and no JavaScript.** At 375 px, check: the collapse with eight groups (does it scroll within the viewport?); the end nav with the auth bar, the language selector, the theme toggle and the bell (F4's one-line assumption). With JavaScript off, check the prerendered collapse and the dropdowns. | The same app, in the browser, with JavaScript on and off. | Pass or fail per component, with the fixes listed for M2. |
| S5 | **A slotted dropdown (Dec5).** Does a `<bs-dropdown-menu>` rendered through `*sparkNavbarMenuEnd` behave like a generated one? Check the arrow keys and Escape, that it closes on navigation and when the collapse closes, and the active marking of its trigger. | Fleet, in the browser. | Pass or fail per behaviour. A failure reopens Q5. |

### 6.1 Results (2026-11-28)

The spikes ran in Fleet at `https://localhost:5003`, in Chromium through `playwright_node`, against ng-bootstrap 22.35.0.
The prototype replaced Fleet's shell component. It also added seven groups of url units, ten dropdowns in all with the
slotted one and the end nav's. The change was reverted and never committed.

**S1, the store (read-only): passes.**
- **Transfer cache.** Spark's hydration turns on Angular's HTTP transfer cache
  (`ng/services/src/provide-spark-hydration.ts:42-44`). The GET of `/spark/program-units` made during SSR is replayed on
  the client, so a root store needs nothing of its own.
- **Root effect.** A root service can hold the component's `effect` on `SPARK_AUTH_STATE` and `reloadToken`. On the
  server the root injector exists once per request, so one user's menu never reaches another user.
- **`listRouteFor()` (Dec6)** awaits the store's first load instead of fetching. M1's spec covers a call made before
  that load ends.
- **Empty groups.** The server drops a group that the rights filter empties
  (`libs/spark/MintPlayer.Spark/Endpoints/ProgramUnits/Get.cs:60`) and always shows url units (`:51`, `:163`). See
  Part E.

**S2, active marking (Q8): passes with the `<a>` inline, fails with a link component.**

| Case | Item marked | Trigger marked | Item styled |
|---|---|---|---|
| Query unit, `<a>` inline in `bs-dropdown-item` | yes: `.active` and `aria-current="page"` | yes: `summary.nav-link.dropdown-toggle.active` | yes: white on `#0d6efd` |
| In-app url unit with a query string (`exactPath`) | yes, only on its own query | yes | yes |
| External url unit | never | no | n/a |
| Any unit, `<a>` rendered by a child component | yes | **no** | **no** |

- **The trigger is visibly marked.** In both themes the active trigger has full opacity and the others 0.65
  (`--bs-navbar-active-color` and `--bs-navbar-color`).
- **`useBootstrap(bootstrapNavPage)` changes nothing** in the navbar.
- **Why the component variant fails.** `bs-dropdown-menu`'s `RouterLinkActive` host directive and the dropdown's styles
  reach only links in the dropdown's own content. A `RouterLink` in a child component's view is invisible to its
  `ContentChildren` query. Keyboard roving still worked. This amends Part A.
- **The F6 mismatch.** F6 predicts a trigger that is marked with no item marked. That needs a route nested below an
  in-app url unit's path. Fleet has no such route (`/query/companies/below` gives NG04002), so this was reasoned, not
  reproduced. The opposite cannot happen: in every case the item's match options are at least as strict as the
  trigger's `exact: false`.

**S3, layout (Q1): D1 passes unchanged; D2 needs three fixes.** Measured at 1400×420 on `/query/companies`.

| Case | D1: a frame, `<main>` scrolls | D2: the window scrolls, fixed bar |
|---|---|---|
| Action bar after scrolling | rests at 56 px, flush under the bar (bottom 56); 1369.6 px wide in a 1370 px `<main>` | rests at −18 px, 74 px under the bar |
| Action bar with a fix | none needed | `top: <bar height>` puts it at 56. The shell's formula, height minus inset, leaves it 24 px under: the window has no padding |
| `#fragment` link (`withFragmentScrolling`) | target at 81 px: `<main>`'s top 56 + the action bar's 17 + the 8 px gap | target at 25 px, 31 px under the bar: the window path's origin is 0, so the scroller must add the bar |
| A bar of two or three rows (S4, W1) | `<main>` starts below it, with nothing to compute | *Corrected 2026-11-29 (Dec8):* on the client `bsNavbarContent` pads by the bar's measured height, so rows 2–3 are cleared. Read from the code, not measured |
| First paint after SSR | the bar is in the flow: no reserved height, no shift | the server pads the 3.5rem estimate (`--bs-navbar-content-offset`), so a taller bar shifts the content once, at hydration |
| Themes | light: bar `#f8f9fa`, menu white; dark: bar `#2b3035`, menu `#212529`; active item white on `#0d6efd` in both | the same bar |

- **Not measured.**
  - Fleet is rendered on the client; only MintPlayer prerenders, and it stays on the shell. The SSR row is therefore
    read from the CSS.
  - The skip link was not exercised. D1 keeps its target, `<main id="spark-main" tabindex="-1">`, unchanged.
  - The action bar was measured on a query list only. The PO page uses the same `.spark-actionbar` styles
    (`ng/styles/_actionbar.scss`).
- **How the fragment checks ran.** They emulated `prefers-reduced-motion: reduce`. The automated window was occluded, so
  animation frames ran at about 1 Hz and a smooth scroll never moved. That comes from the test window, not from the
  scroller.

**S4, narrow screens and no JavaScript: passes with two fixes for M2.**
- **375×667, menu closed.** The bar is 70 px (the toggler is 57×54).
- **The collapse open, with every dropdown closed.** The bar is 562 px, and `<main>` is squeezed to 105 px.
  - The end nav stacks one item per row: the theme toggle 26 px, the language selector 38, the bell 38, and the auth bar
    31, on one line. F4's one-line assumption holds.
  - Nothing scrolls sideways.
- **With dropdowns open** (two stay open at once), the bar outgrows the screen. At 375×500 it is 676 px and the window
  scrolls 176 px. Every item stays reachable, but D1's frame then scrolls the window.
- **Fix 1, checked.**
  - Cap the open collapse at `100dvh` minus the closed bar's height, with `overflow-y: auto`, and clip the frame with
    `overflow: hidden`.
  - Result: the bar fills exactly 500 px, the collapse scrolls, the window does not, and the auth bar can be reached.
  - The cap must subtract the full closed height (70 px, padding included). Subtracting 62 left 8 px of the auth bar
    clipped. M2 takes the height from a variable, not from a constant.
- **Above the breakpoint the bar never wraps.**
  - Its content is 1446 px wide: the brand 124, the ten triggers 1183 and the end nav 260. Every narrower screen scrolls
    sideways: 646 px at 800 px wide, 46 px at 1400.
  - **Fix 2, checked:** `flex-wrap: wrap` on the collapse and its navs gives three rows (134 px) at 800 px wide and two
    rows (94 px) at 1200, with no sideways scroll. A dropdown on the last row opens below its trigger, inside the
    screen.
  - ng-bootstrap's `bs-priority-nav` ("More") takes an `items` array with item and "More" templates. It is not wired
    into `bs-navbar`, and it would nest the group dropdowns inside a dropdown.
  - This is Q9.
- **No JavaScript.** The test loaded the rendered markup with no scripts into a context with JavaScript off. It carried
  its styles, including the 23 adopted stylesheets of ng-bootstrap's components, which a DOM clone otherwise loses.
  - The toggler opens and closes the collapse (0 → 492 → 0 px).
  - A group's `<details>` opens, with real `href`s and the active class from the render.
  - Fleet does not prerender, so this approximates SSR output rather than measuring it.

**S5, a slotted dropdown (Dec5): passes with a fix.**
- **The failure.** A `<bs-dropdown-menu>` rendered through a template outlet becomes a standalone popup menu, not a
  navbar disclosure. `DROPDOWN_NESTING` is an Angular DI context that `bs-navbar-nav` gives its own content, and a
  template takes the injector of the place where it is declared.
- **The fix.** Provide `DROPDOWN_NESTING` = `NAVIGATION_NESTING` (`provideCoreContext`) on an element around the
  template's declaration.
- **The result.** The slotted dropdown then behaves exactly like a generated one:
  - ArrowDown opens it, and the arrow keys move between items;
  - Escape closes it and focuses the summary;
  - a click on a link navigates and closes it.
- The amendment to Dec5 says where the provider goes. On the slot directive itself, the declaration's injector is that
  directive's own element. M2's spec checks this.

## 7. Milestones (one pull request)

- **M0. Spikes and answers.**
  - Spikes S1–S5: done (§6.1).
  - Q1–Q9 are answered (Dec1–Dec10, §5.1).
- **M1. The store and the link (A1, Dec6).**
  - A failing spec for the store first: the sort, the entry rules, empty groups, the reload on auth and on the token, and
    use without a frame.
  - Then the move into `ng-spark/program-units`. The accordion renders from the store.
  - `spark-program-unit-label` (Part A, as amended): the accordion's `<a>` stays inline and holds the label.
  - `SparkReturnNavigationService` moves there and reads the store.
  - `spark-program-units.component.spec.ts` is unchanged and passes.
- **M2. `<spark-navbar>` (Parts D and E).**
  - The menu renderer with the two flatten inputs (Dec4). Each unit's `<a>` is inline in its `bs-dropdown-item`, with
    the label inside it (S2).
  - The slots: `layout/slots` and the navbar's own (Dec3). The menu slots provide the navbar's dropdown nesting (Dec5,
    S5).
  - Below the breakpoint (S4): the fixed bar's own cap (ng-bootstrap's `max-height: 100dvh`, Dec8) keeps every item
    reachable. Spark adds no cap.
  - Above the breakpoint: the bar wraps (Dec10), through an unencapsulated rule that outranks `.navbar-expand-<bp>`.
  - The brand, the theme toggle and the language selector as the default.
  - The layout (Dec8):
    - a fixed bar, with `[bsNavbarContent]` padding;
    - `--spark-chrome-top` on the host;
    - the action bar's `top` reads that variable;
    - in `ng/fragment-scrolling`, the scroller chooses its scrollport by scrollability, and the window path's origin
      is the bar's height. A failing spec comes first;
    - the skip link clears the bar.
  - A spec that mirrors `spark-shell.component.spec.ts`.
- **M3. Packaging (Dec2, Dec3, Dec6, Dec7).**
  - The `layout/*` entries and the `program-units` entry; `ng-spark/shell` is removed.
  - The README's table.
  - Every app's imports and slot names, plus the importers of the return-navigation service.
  - The template's `Layout` choice, the `--layout` option of `spark new`, and their tests.
- **M4. Fleet on the navbar (Dec1).**
  - Extra program-unit groups, one of them with a single unit and `flattenSingleUnitGroups` on.
  - A slotted dropdown in `*sparkNavbarMenuEnd` (Dec5).
  - An E2E test that checks:
    - the menu renders;
    - a link navigates;
    - the active page is marked;
    - the flattened item and the slotted dropdown both work, the slotted one as a disclosure with the arrow keys and
      Escape;
    - the collapse works at 375 px, and with every dropdown open the collapse scrolls and its last item can be reached;
    - nothing scrolls sideways between the breakpoint and 1400 px;
    - after scrolling, the action bar rests flush under the navbar;
    - a `#fragment` link lands below the action bar;
    - the skip link's target is not hidden under the bar;
    - content starts below a bar that wraps (Dec8's correction).
- **M5. Docs.**
  - `docs/guide-program-units.md` gets a navbar section and a "choosing a frame" table.
  - The slot table (:210-219) gets its missing TopbarActions and Tab rows.
  - A release note for the moved imports and the renamed slots. It ships as a minor, per the versioning rule.
- **M6. Tests, once, at the end.** ng-spark's specs and those of the apps that changed. Then push and open the pull
  request; CI runs the rest.

## 8. Log

- **2026-11-28.** Ran three read-only investigations:
  - ng-spark's shell and its consumers;
  - ng-bootstrap's navbar and dropdown;
  - ng-bootstrap's demo layouts and docs.

  Checked these against the code:
  - The installed ng-bootstrap is 22.35.0, the newest tag. It contains `bs-dropdown-menu`, `bsNavbarContent`,
    `BsNavbarLinkDirective` and `*bsDropdownMenuLabelTemplate`.
  - The viewport scroller falls back to the window.
  - The action bar's negative `top` offset.
  - `bs-dropdown-menu`'s `RouterLinkActive` host directive.
  - The program-units component's reload.
  - The shell's breakpoint default.
  - The slots each app fills.
  - The guide's slot table.

  Wrote this file.
- **2026-11-28, filing and grilling.** Filed issue #728. The owner answered Q6, Q3, Q2, Q4 (with Q4a), Q5, Q7 (with Q7a)
  and Q6b, recorded as Dec1–Dec7. Facts checked along the way:
  - Each app's program-unit groups. Fleet has 1 group of 8 units; MintPlayer has 3 groups.
  - No E2E test touches the menu.
  - MintPlayer's own plan asks for a hand-written navbar (`docs/mintplayer_website_plan.md:60`). The owner keeps
    MintPlayer on the shell.
  - ng-spark's entry names, and who imports `ng-spark/shell`: every app and the template.
  - The navbar finds its dropdowns in the DOM, not through content queries (Dec5).
  - The return-navigation service's importers, and the import graph that rules out reading the store from `services`
    (Dec6).
  - The template's existing options and their tests (Dec7).
- **2026-11-28, spikes.** Ran S1 (read-only) and S2–S5 in Fleet with a local prototype, which was reverted afterwards.
  Results are in §6.1.
  - Amended Part A: a label inside the `<a>`, not a link component.
  - Amended Part E: empty groups are rare, and the bar is too wide.
- **2026-11-29, Q1.** The owner answered Q1 with "navbar fixed", recorded as D2 (Dec8). Checking the answer against
  ng-bootstrap showed that `[bsNavbarContent]` measures the bar on the client. S3's D2 row and Part D were corrected.
  M2 and M4 were updated for D2.
- **2026-11-29, Q8.** The owner chose C, recorded as Dec9. Filed MintPlayer/mintplayer-ng-bootstrap#472 after reading
  `bs-dropdown-menu`'s Angular extension: its host `RouterLinkActive` keeps the default options, and `[active]` can
  only add a mark. Checked every app's `programUnits.json` for in-app url units: only CodeCoverage has them, ten
  leaf pages.
- **2026-11-29, Q9, and Q8 again.**
  - Found that ng-bootstrap already caps a fixed bar below the breakpoint (Dec8's amendment).
  - The owner chose W1 for Q9 (Dec10).
  - The owner withdrew Q8's C: a trigger marked on sub-pages can be what an app wants. Dec9 now says nothing changes,
    #472 was closed as not planned, and M5's note was dropped.
  - Amended Dec5: the menu slots provide the dropdown nesting.
  - Reframed Q8, and added Q9.
  - Facts found along the way:
    - Fleet registers neither `withFragmentScrolling()` nor `anchorScrolling`; the spike added them for S3.
    - Only MintPlayer prerenders.
    - ng-bootstrap's component styles are adopted stylesheets.
- **2026-11-29, M1–M6.** Implemented as planned, with these departures and findings:
  - **`--spark-chrome-top` is set on the root element, not on the navbar's host** (M2 said "on the host"). The fragment
    scroller reads it from `document.documentElement`, and the root's `scroll-padding-top` (`var(--spark-chrome-top)`)
    has to resolve on the root itself, so that the browser's own focus scrolling (the skip link's target, the next field
    on Tab) clears the bar. A value on the host is invisible to both.
  - **Fleet's menu (M4)** is split into three groups: Fleet Management (cars, stolen, recent, registrations), Contacts
    (people, people with email, companies) and Mail (mail deliveries, one unit, so it shows as a plain link with
    `flattenSingleUnitGroups`). The unit ids are unchanged; the model hash covers only url units, so no synchronize was
    needed, and Fleet has no translations golden. A slotted "Demo" `bs-dropdown-menu` in `*sparkNavbarMenuEnd` holds a
    Home board link and a GitHub link. Fleet now registers `withFragmentScrolling()` and `anchorScrolling: 'enabled'`.
  - **The GitHub link's icon** is `<spark-icon name="github" />`. The owner asked for `<bs-icon icon="github"/>`, but
    ng-bootstrap has no `bs-icon` (not in 22.35.0, the newest release; its `icon` entry was removed in ng-bootstrap
    4c612e021, 2024-03-22, "Use icon loader (#184)"). `spark-icon` falls back to the bootstrap-icons font, which Fleet
    loads: the glyph is U+F3ED in `bootstrap-icons`.
  - **`DarkModeTests`** read the shell's DOM: its toggle selector is now `bs-theme-toggle button` and it reads the main
    area by `#spark-main`, which both frames render.
  - **E2E (`Navbar/FleetNavbarTests`)**: six tests for M4's list. A fragment probe is added by an init script, since
    Fleet's pages have no section ids.
  - **`tools/template-matrix.mjs`** gains `Navbar` and `AllOnNavbar` variants (Dec7).
  - **Release note:** `docs/release-notes-728.md`.
- **2026-11-29, browser check** (Fleet on the dev server, Chrome via Playwright; the full menu through a routed
  `/spark/program-units` response, since local Fleet signs in through SparkId):
  - **Fixed: the bar had no side padding.** Bootstrap leaves a navbar's padding to a `.container-fluid` inside it
    (`--bs-navbar-padding-x: 0`), and `bs-navbar` has none, so the brand sat at x = 0 and the auth bar at the right
    edge. `spark-navbar` now sets `--bs-navbar-padding-x: .75rem` on its `bs-navbar` (the container's half gutter):
    brand at 12 px, auth bar 12 px from the edge. E2E test 4 checks both sides at every width.
  - Confirmed:
    - Anonymous visitors see only Companies, as a plain link: the flatten runs after the rights filter.
    - The menu: three groups, the flattened Mail link, and the slotted Demo menu, in that order.
    - A link click navigates, closes its dropdown and marks one link with `aria-current="page"`.
    - Demo works by keyboard: ArrowDown opens it on its first item, Escape closes it and focuses the summary.
    - Between 800 and 1400 px nothing scrolls sideways. At 800 px the bar wraps to 94 px, and `--spark-chrome-top` and
      the main area follow it.
    - At 375 × 360, with the biggest group open, the bar is capped at 360 px (440 px of content) and the auth bar
      scrolls into view.
    - A `#fragment` deep link puts the action bar flush under the bar (56 = 56) and the section 8 px below it, with the
      window scrolled and `#spark-main` not.
    - The skip link shows at the top on focus, and its target starts at the bar's bottom.
    - `?lang` survives the brand, the units and the slotted links (`en`, the default, is left out by design).
  - **E2E corrections from the check:**
    - ng-bootstrap keeps one navbar dropdown open at a time (opening one closes the other). Test 3 therefore opens the
      biggest group on a 360 px screen, rather than opening them all.
    - The fragment scroller holds the section in place until it has been still for 1 s (5 s at most), and only user
      input ends that early. A scripted `scrollTo(0)` was undone, so test 6 now scrolls back with the mouse wheel, as a
      user would.
  - **Open, filed upstream: MintPlayer/mintplayer-ng-bootstrap#473.**
    - What happens: in the collapsed bar, a tap below an open dropdown misfires. ui-core's navbar closes open panels
      at `pointerdown`, the collapse shrinks, and the click lands on whatever moved under the finger.
    - Measured on a touchscreen: with Fleet Management open, a tap on Contacts opened the auth bar's login page. With
      Fleet Management open, a tap on Mail deliveries only closed the group.
    - A primary mouse press on a dropdown's own trigger is already handled; every other press is not.
    - Spark adds no workaround: the fix belongs in ui-core's `onPointerdown` (`navbar.ts:413`).
  - **Not a defect:** when the collapse opens, `[bsNavbarContent]` pads the page by the open bar's height, and the
    page moves below the open menu. `--spark-chrome-top` follows it.
  - **Not a defect:** "ResizeObserver loop completed with undelivered notifications" appeared only in the MCP browser,
    whose window rendered about 4 frames a second, so observers ran late. In a headless Chrome rendering normally,
    open → close → four resizes logged no error and every value tracked the bar.
