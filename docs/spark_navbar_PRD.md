# Spark navbar: the program units in a top navbar, next to the shell (#728) — PRD and plan

Issue #728 (enhancement). One pull request. This file holds the findings, the options, the owner's questions, the spikes and the
milestones; the decisions and the log follow as they are made.

Paths:
- `ng/` is `libs/node_packages/ng-spark/`.
- `nb/` is the ng-bootstrap checkout, `C:\Repos\mintplayer-ng-bootstrap\`.
- Every other path is relative to this repository's root.

Status: **draft, 2026-11-28.** §2 holds the findings of three read-only investigations, checked against the code. The
owner answered Q2–Q7 in a grilling round (Dec1–Dec7, §5.1). Q1 (layout) and Q8 (active marking) wait for spikes S2–S4.
No spike has run yet.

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

**In every option, one shared component renders a unit's link** (`spark-program-unit-link`). The two menus then cannot
drift apart on the icon, the external mark or the screen-reader text. The renderer passes the link's class: `nav-link`
in the accordion, the dropdown item's class in the navbar.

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

### Part E: the navbar menu

- **Markup.** A group becomes a `<bs-dropdown-menu>` with `*bsDropdownMenuLabelTemplate` (the icon and the translated
  name). A unit becomes a `<bs-dropdown-item>` that holds the shared link.
- **A group with one unit.** Either a dropdown (consistent with the accordion) or a plain nav item (one click fewer).
  This is Q4.
- **A group with no entry left** (every one of its url units dropped, F1). The accordion renders an empty tab today, and
  the navbar should not render an empty dropdown. Proposal: the store drops empty groups for both frames.
- **Breakpoint.** The default is `md`, the same as the shell and `bs-navbar`. The collapse takes over below it.

## 5. Questions for the owner

- **Q1. Layout.** D1 (an application frame where `<main>` scrolls; recommended), D2 (the window scrolls, with a fixed
  bar), or both?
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
- **Q8.** If S2 finds that dropdown items do not follow the route, which of these?
  - File an ng-bootstrap issue (per-item highlighting is already open there) and add a Spark-side workaround until it
    ships.
  - File the issue and wait for it.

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
  - `layout/program-unit-link`: the shared link.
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

**Still open:** Q1 (layout) and Q8 (active marking). Both wait for the evidence from S2–S4.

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

## 7. Milestones (one pull request)

- **M0. Spikes and answers.**
  - Spikes S1–S5.
  - Q2–Q7 are answered (Dec1–Dec7, §5.1). Q1 and Q8 wait for S2–S4.
- **M1. The store and the link (A1, Dec6).**
  - A failing spec for the store first: the sort, the entry rules, empty groups, the reload on auth and on the token, and
    use without a frame.
  - Then the move into `ng-spark/program-units`. The accordion renders from the store.
  - `SparkReturnNavigationService` moves there and reads the store.
  - `spark-program-units.component.spec.ts` is unchanged and passes.
- **M2. `<spark-navbar>` (Parts D and E).**
  - The menu renderer with the two flatten inputs (Dec4).
  - The slots: `layout/slots` and the navbar's own (Dec3).
  - The brand, the theme toggle and the language selector as the default.
  - The skip link and the `<main>` contract (per Q1), with the shared partial for `<main>`'s styles.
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
    - the flattened item and the slotted dropdown both work;
    - the collapse works at 375 px.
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
