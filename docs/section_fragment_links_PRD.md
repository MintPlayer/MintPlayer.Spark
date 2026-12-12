# Object pages: DOM ids on sections, and fragment links that reach them (#721) — PRD and plan

Issue #721 (enhancement). One pull request. This file holds the findings, the options, the owner's questions, the spikes
and the milestones; the decisions and the log follow as they are made. Paths are under `libs/node_packages/ng-spark/`
unless they start with `apps/`, `libs/spark/`, `libs/model/`, `libs/authorization/`, `tests/`, `docs/` or `node_modules/`.

Status: **implemented, 2026-11-28: M1–M7 done, in one pull request, #725 (§8, "Implementation").** Dec12 (the sign-in
hop keeps a section id, amending R2-L4) and Dec13 (`?lang` survives every rebuilt URL) followed in the same pull request,
with a fix for the canonical-URL rewrite, which dropped the fragment (F10, corrected). Dec14 moved the code that carries
`?lang` and the fragment out of CodeCoverage into ng-spark.

Decided 2026-11-28. §2 holds the investigation: three read-only lookups, with every
load-bearing claim re-read by hand. It corrects four points of the issue (F2, F6, F7, F5). The owner answered Q1–Q7 and
asked for Angular's fragment support (§5.1, Dec1–Dec8). **Spikes S1–S5 are done (§6.1):**
- A2 is feasible.
- An absolute `redirectTo` drops the fragment.
- A target below a growing sub-query card moves by up to 800 px after the first scroll, and the browser's scroll
  anchoring does not hold it.
- The sticky action bar covers a section scrolled to the top.

Parts E and F and Q1 are updated to match.

## 1. Why

A notification, a bot comment or a doc often has to send someone to **one section** of an object page. Today such a link
can only open the page. The case that raised it is #714's ruleset bell (Dec5 in
`docs/merge_queue_required_check_renames_PRD.md`). It links to an account page (`/{forge}/a/{owner}`), and the
repository list the manager needs comes last on that page:
- eight attribute-group cards: Identity, Installation, Connection, Defaults, MergeQueue, DependencyUpdates, PrSizeLabels,
  Versioning;
- then three sub-query cards: `account-repositories`, `account-projects`, `account-upload-tokens`.

`/github/a/MintPlayer#account-repositories` should land on the list.

## 2. Findings (2026-11-28)

### F1. What the object pages render, and where

- **Detail page.** `po-detail/src/spark-po-presenter.component.html`:
  - The tabs are one `<bs-tab-page>` per `resolvedTabs()` entry inside one `<bs-tab-control>` (`:13-20`).
  - A tab's content comes from the `#detailTabContent` template (`:23-56`).
  - The card of ungrouped attributes is rendered only on the default tab (`:24-37`).
  - One `<bs-card class="m-3">` per group follows (`:38-55`). **A group card is rendered only when the group has at
    least one visible attribute** (`:40`). It has a header only when the group has a label (`:42-44`).
  - The `compact` mode renders one flat grid, with no tabs and no cards (`:3-11`).
- **Sub-queries.** `po-detail/src/spark-po-detail.component.html:75-82` renders one `<spark-query-card>` per sub-query.
  The cards sit below the presenter (`:70`) and outside the tab control.
- **Edit and new pages.** The form has the same structure (`po-form/src/spark-po-form.component.html:4-41`, ts
  `:433-463`) and iterates `editableAttributes`. The routed pages that host it are:
  - `po-edit/src/spark-po-edit.component.html:36`;
  - `po-create/src/spark-po-create.component.html:11`.
- **No ids.** None of these elements gets an `id`, and nothing selects a tab from outside.
- **The model is complete.** `AttributeGroup { id, name, label?, tab?, order }` and `AttributeTab { id, name, label?,
  order }` (`models/src/entity-type.ts:114-130`).

### F2. The default tab has no usable name (corrects the issue)

The presenter puts a synthetic tab first, `{ id: '__default__', name: 'Algemeen' }`
(`po-detail/src/spark-po-presenter.component.ts:119`). It does so whenever any of these holds (`:127-137`):
- there are ungrouped attributes;
- a group has no tab;
- the type defines no tabs at all.

So the tab control is always there. The issue's rule "a tab page gets its id from its tab's name" breaks on this tab:
- `kebab('Algemeen')` gives `algemeen`, a hard-coded Dutch word.
- HR's Person defines a tab of its own named `General` (`apps/HR/HR/App_Data/Model/Person.json:11-40`), so `general`
  is not free either.

### F3. The tab control: every pane is in the DOM, and `activeTab` selects one

The control is `@mintplayer/ng-bootstrap`'s (`node_modules/@mintplayer/ng-bootstrap/types/mintplayer-ng-bootstrap-tab-control.d.ts`).
- **Selecting a tab.** `activeTab` is a two-way `model<string | null>`: the shown page's `tabId`, or its position (`d.ts:7-8, 18`).
  `bs-tab-page` takes a `tabId` input (`d.ts:52`). The presenter and the form set no `tabId` today.
- **Panes are not lazy.** Every page's content is rendered in its pane, and a native radio hides the inactive ones
  (`d.ts:7-12`; the template in `fesm2022/mintplayer-ng-bootstrap-tab-control.mjs:90`). A section on a hidden tab
  therefore exists in the DOM before its tab is shown, so it can be found first and its tab opened afterwards.
- **The id needs an inner wrapper.** The `bs-tab-page` host is `hidden`, and its content is moved into the pane
  (`fesm:45, 51-53`). An id on the host would sit on an empty, hidden element.
- **The control makes ids of its own,** with the prefix `bs-tab-control` (`fesm:83`). Their format is in §6.1, S1.

### F4. When the sections exist, and when they stop moving

- **State.** `sparkObjectPage` keeps the page state in signals (`po-detail/src/spark-object-page.ts:62-68`).
- **Loading.** The route is a `combineLatest` (`:83-90`), and `load()` is async (`:121-153`). It sets `entityType` and
  `item` after `beforePublish` (`:140-141`).
- **"Loaded"** means both are non-null: that is the gate in `spark-po-detail.component.html:6-7`.
- **The cards exist after the next render.**
- **Late layout shifts.** The presenter's labels load afterwards (`spark-po-presenter.component.ts:206-219`), and the
  query cards fetch their rows afterwards. Either can move a target that has already been scrolled to.
- **A precedent to reuse.** `afterRenderEffect` is already used, with a comment on why it beats `afterNextRender` and
  `effect` (`po-form/src/spark-primitive-list-editor.component.ts:70-81`).
- **Nothing reads a fragment yet.** The library has no fragment, `ViewportScroller` or `scrollIntoView` code.
- **The fragment survives the canonical-URL rewrite.** `objectUrl.apply` keeps any `?…#…` suffix when it rewrites the
  address bar (`services/src/spark-object-url.service.ts:18-26`).

### F5. The page does not scroll the window, so the router's anchor scrolling can never work (strengthens the issue)

ng-spark's shell scrolls its own `<main id="spark-main">` (`shell/src/spark-shell.component.html:52`, with
`height: 100%; overflow: auto` in `shell/src/spark-shell.component.scss:114-120`). The apps wrap the shell in a `100vh`
host (`apps/CodeCoverage/CodeCoverage/ClientApp/src/app/shell/shell.component.scss:4`; Fleet does the same).
- `withInMemoryScrolling({ anchorScrolling })` and `ViewportScroller` scroll the **window**, which never scrolls here.
  The issue said they would scroll too early. In fact they would not scroll at all.
- `element.scrollIntoView()` scrolls the nearest scrollable ancestor. CodeCoverage already uses it
  (`apps/CodeCoverage/CodeCoverage/ClientApp/src/app/pages/merge-queue-setup/merge-queue-setup.component.ts:194`).
- A PO detail page has a sticky action bar (`styles/_actionbar.scss:1, 25`). A section scrolled to `block: 'start'`
  may land under it (S2).

### F6. A sub-query's alias is not guaranteed kebab-case, and an entry may hold an id (corrects the issue)

- A sub-query entry's `query` is "the query's alias **or id**" (`models/src/sub-query.ts:7`; server side
  `libs/spark/.../SparkSubQuery.cs:23-26, 61-79`).
- An alias is either explicit (`SparkQuery.Alias`) or derived by `SparkQueryAliases.Derive`, which strips a `Get` prefix
  and lowercases (`libs/model/MintPlayer.Spark.Model/SparkQueryAliases.cs:18-24`). So `GetPrSizeLabels` → `prsizelabels`,
  which is lower-case but has no hyphens. A new alias that collides gets a `-2` suffix
  (`libs/spark/MintPlayer.Spark/Services/ModelSynchronizer.cs:1358-1360`).
- In the repo's apps, all 23 sub-query entries are explicit kebab aliases, and none is an id. "Already kebab-case" holds
  by convention, not by rule.
- An id-form entry is still possible. Its card would only learn its alias once its query has loaded (`SparkQuery.alias`,
  `models/src/spark-query.ts:18`), so the id would appear late.

### F7. Group and tab names are hand-typed, and the synchronizer does not own them (corrects the issue)

- The synchronizer copies `tabs` and `groups` from the existing file unchanged (`ModelSynchronizer.cs:843-845`, "Preserve
  manually-defined tabs and groups").
- `AttributeTab.Name` and `AttributeGroup.Name` keep the casing they were typed in
  (`libs/spark/MintPlayer.Spark.Abstractions/EntityTypeDefinition.cs:564, 584`). Labels resolve from
  `model.{Type}.tabs|groups.{Name}.label`, with a fallback to `SparkText.Humanize` (`ModelLoader.cs:257-261`).
- The issue has "the model synchronizer fails" on a duplicate. A name the synchronizer only copies is better checked
  where the model is verified and loaded (F8).

**Scan of every `apps/*/*/App_Data/Model/*.json`** (entity types that have groups / tabs / sub-queries):

| App | Files | Groups | Tabs | Sub-queries |
|---|---|---|---|---|
| CodeCoverage | 35 | 2 | 1 | 6 |
| DemoApp | 8 | 0 | 0 | 1 |
| Fleet | 6 | 0 | 0 | 0 |
| HR | 7 | 1 | 1 | 1 |
| MintPlayer | 12 | 0 | 0 | 4 |
| QnA | 7 | 0 | 0 | 1 |
| SeoTester | 10 | 4 | 3 | 2 |
| SqlDemo | 2 | 0 | 0 | 0 |

- Three names have more than one word: `MergeQueue` → `merge-queue`, `DependencyUpdates` → `dependency-updates`,
  `PrSizeLabels` → `pr-size-labels`. The other 33 group and tab names are single words.
- No name has an acronym run, a digit, a space or a non-ASCII letter, and none is empty.
- **No two sections of one type would share an id today.**
- An acronym run would split differently by method: `URLPath` gives `u-r-l-path` with a naive split and `url-path` with
  an acronym-aware one.

### F8. Where the model is already validated, and no kebab helper exists

- **The synchronizer** throws on a duplicate attribute name, and names the file (`ModelSynchronizer.cs:876-886`). This
  is the closest precedent for a throw.
- **`--spark-verify-model`** collects problems and exits with 3 (`libs/spark/.../SparkDevelopmentExtensions.cs:166-190`;
  `VerifyQueryAliasesAreUnique` at `:981`; `ReportVerificationProblems` at `:1407`).
- **Startup** builds the alias index and validates it (`libs/spark/.../SparkMiddleware.cs:704-725`).
  `SparkSubQueries.ValidateParentReferences` is the precedent for one static validator called from both places
  (verify at `SparkDevelopmentExtensions.cs:1151`, startup at `SparkMiddleware.cs:708`).
- **Diagnostics.** SPARK045 and SPARK046 check only library model files. Nothing checks an app's group or tab names.
- **No kebab helper exists.** The nearest relatives:
  - `IsKebab` checks a string but is private (`libs/spark/Shared/Layering/SparkSecurityLayers.cs:620`).
  - `Slugify` does not split PascalCase (`libs/authorization/.../SparkExternalProviderPolicy.cs:92`).
  - `SparkText.Humanize` keeps acronym runs together (`libs/spark/MintPlayer.Spark.Abstractions/SparkText.cs:52`).
  - The TS library has none.

### F9. Where a form or presenter is not the page

- **`spark-po-form` in modals:**
  - the AsDetail row edit (`po-form/src/spark-po-form.component.html:480-498`), which is also where a nested AsDetail
    recurses (`:139-141`);
  - the new-object modal (`po-form/src/spark-po-new-modal.component.ts:62`);
  - the retry-action modal (`retry-action-modal/src/spark-retry-action-modal.component.ts:42`).
- **No flag says "in a modal".** `BsModalComponent` provides nothing a child could inject for it.
- **The routed pages are exactly three:** po-detail, po-edit and po-create (F1).

### F10. Where the fragment survives a rebuilt URL, and where it is lost

- **Lost:** CodeCoverage's three vanity redirect guards rebuild the URL with `queryParams` and no `fragment`
  (`apps/CodeCoverage/CodeCoverage/ClientApp/src/app/spark/vanity-redirects.ts:24, 39, 54`). The bell's link goes through
  the first one. Their spec has no fragment case (`app.routes.spec.ts:188-202`), and no host or E2E test covers them.
- **Dropped on purpose:** a 401 on a non-API request sends the user to sign in with `returnUrl` cut at `?` and `#`
  (`auth/interceptors/src/spark-auth.interceptor.ts:18-24`, "R2-L4: drop query string and fragment… leaks… into the next
  access log entry"). That is a documented security decision, and it stays as it is. *Amended by Dec12:* a fragment
  that is a section id is kept. *And by Dec13:* so is a `?lang` with a language tag's shape.
- *Found later (Dec14):* ng-spark's own forward from `account/passkeys` to `/po/passkeys/me`
  (`auth/routes/src/spark-auth-routes.ts`, `parseUrl(SPARK_PASSKEYS_PAGE_URL)`) dropped the query string and the
  fragment. This investigation missed it; it uses `sparkForwardOptions` now.
- **Survives:**
  - `sparkAuthGuard` puts `state.url` into `returnUrl`, hash included (`auth/guards/src/spark-auth.guard.ts:23-24`).
    `isSafeReturnUrl` allows `#` (`auth/models/src/return-url.ts:16-22`).
  - Sign-in, login and two-factor all end in `navigateByUrl`.
  - The server's `SanitizeReturnUrl` keeps `#` (`libs/spark/.../SparkAuthenticationExtensions.cs:694-701`).
  - `SparkUrlSerializer` passes `tree.fragment` through (`services/src/spark-url-serializer.ts:23`).
  - ~~`objectUrl.apply` (F4).~~ *Corrected 2026-11-28 (Dec13 round): it did not.* It rebuilt the address bar from
    `Location.path()`, which leaves the hash out unless called as `path(true)`. Every page whose link was not already
    its canonical URL lost the `#fragment` from the address bar once the object loaded. The scroll still worked: the
    router had passed the anchor on before the rewrite. The E2E sign-in test caught it on CI (run 46162492449: the
    Career card was revealed, `new Uri(page.Url).Fragment` was empty). Fixed in `spark-object-url.service.ts` with
    `path(true)`, and its new spec covers both cases.
  - The bell click and the push click both go through `sparkAppUrl`, which keeps the hash (`models/src/spark-app-url.ts:59`),
    then call `navigateByUrl`. The calls are at `notifications/src/spark-notifications.service.ts:317-328` and
    `pwa/src/spark-notification-clicks.ts:49-55`.
  - `SparkLinkUrl` only validates a URL, and allows `#` (`libs/spark/.../SparkLinkUrl.cs:29-51`).
- **Static `redirectTo` routes:** an absolute target drops the fragment, a relative one keeps it (§6.1, S4).
  - CodeCoverage's two `HOME_URL` redirects (`app.routes.ts:19, 28`) are the only absolute ones in the apps.
  - The other nine (`'home'`, `'account/passkeys'`) are relative.
- **Not confirmed:** the last hop of an external login.

### F11. Router, SSR and tests

- **Router.** Every app calls a bare `provideRouter(routes)`: CodeCoverage, Fleet, HR, QnA, DemoApp and MintPlayer.
- **SSR.** Only MintPlayer renders on the server (`withHydration()`, `apps/MintPlayer/MintPlayer/ClientApp/src/app/app.config.ts:37`). A fragment
  never reaches the server, so scrolling is browser-only. `afterRender*` hooks do not run on the server.
- **Vitest.** Zoneless, on jsdom (`src/test-setup.ts:3`, `vitest.config.ts:20-21`).
  - The presenter spec uses `createComponent` + `setInput` + `whenStable` (`po-detail/src/spark-po-presenter.component.spec.ts:30-44`).
  - The detail spec uses `RouterTestingHarness` (`po-detail/src/spark-po-detail.component.spec.ts:105-119`).
  - `settle()` lives in `src/test-utils.ts:46`.
  - jsdom probably has no `scrollIntoView`, so a spec would stub it (S1).
- **E2E.** `tests/MintPlayer.Spark.E2E.Tests` runs xUnit with Microsoft.Playwright 1.64.1. It hosts Fleet, HR, QnA,
  MintPlayer, SparkId, SqlDemo and CrossModule. Targets:
  - **A group on a second tab:** HR's Person. Its tabs are General and Employment, and the Career group sits on Employment
    (`Person.json:11-40`).
  - **A sub-query card:** HR's Company has `company-people` (`Company.json:101-103`). QnA's Question has
    `question-answers`, already tested in `QnASubQueryTests.cs:114`.

### F12. The bell

`RulesetNoticeBell.AccountUrl` (`apps/CodeCoverage/CodeCoverage/MergeQueue/RulesetNoticeBell.cs:111-112`) feeds the
notification's `Url` (`:87`) and carries no fragment yet. Once F10's redirect is fixed, the hash survives the whole path:
`SparkLinkUrl` → bell or push → `navigateByUrl` → vanity guard → `/po/account/{id}#account-repositories`.

## 3. Goals and non-goals

**Goals:**
- **G1.** On the object pages (detail, edit, new), every group card, every tab and every sub-query card carries a stable,
  readable id.
- **G2.** A URL with `#{id}` opens the tab that holds the section and scrolls the section into view. This happens when
  the page loads and when only the fragment changes.
- **G3.** The fragment survives every URL that the library and the apps rebuild, R2-L4 apart. Since Dec12 it survives
  R2-L4's sign-in hop too, when it is a section id. Since Dec13, `?lang` survives them all as well.
- **G4.** A model that would give two sections of one type the same id fails before it ships.
- **G5.** The ruleset bell links to `#account-repositories`.

**Non-goals:**
- **A URL that runs a query action on a chosen row** (the issue's out of scope; #714 Dec5's ideal). It needs a URL
  contract for actions.
- **Ids for single attributes,** and ids inside modals or nested forms.
- **Writing the fragment back to the URL** when the user switches tabs or scrolls (unless Q6 says otherwise).

## 4. Options

### Part A: where the id is computed (Q1)

- **A1. In both languages.** ng-spark computes `kebab(name)` in TS for rendering. The validator computes it in C#. One
  shared list of test vectors (name → id) keeps the two in step, and both suites read it.
- **A2. Once, on the server.** The type as served carries the id: an `anchor` on each group and tab, and each sub-query
  entry in its alias form even when the file holds an id (F6). The client renders what it gets, and the validator uses
  the same C# function. This depends on the served payload being able to differ from the model file, so that the
  synchronizer never writes `anchor` back. **S3 shows it can (§6.1):**
  - a contract modifier on the HTTP `JsonOptions` adds the property, as `SparkFileUrls.AddUrlProperty` already does for
    `url`;
  - the catalogue's per-caller copy swaps an id-form sub-query entry for its alias.
- **A3. An explicit `anchor` in the model JSON,** defaulting to `kebab(name)`, which an author may override. Nothing
  needs an override today (F7). This adds a field to every hand-typed model.

### Part B: the kebab rule (Q2)

- **Acronym-aware:**
  - A word boundary comes before an upper-case letter that follows a lower-case letter or a digit.
  - Inside an upper-case run, the boundary comes before its last letter when a lower-case letter follows.
  - Everything is then lower-cased.
  - Examples: `PrSizeLabels` → `pr-size-labels`, `URLPath` → `url-path`, `Step2Details` → `step2-details`.
- **A name whose result does not match `^[a-z][a-z0-9]*(-[a-z0-9]+)*$` is refused, not stripped.** Group and tab names
  are identifiers already: translation keys use them (F7).
- **Reserved prefixes:** `spark-` and `bs-`. The shell's own `spark-main` and the tab control's `bs-tab-control…` (F3,
  F5) can then never clash with a section id.

### Part C: which elements get an id (Q3)

- **A group card:** on the `bs-card` host. The host *is* the `.card`.
- **A tab:** on an inner wrapper inside its pane (F3).
- **A sub-query card:** on the `spark-query-card` host.
- **The ungrouped card:** none, because it has no name.
- **The default tab** (F2):
  - **C1. No id.** A plain link to the page already opens it.
  - **C2. A fixed `general`.** The validator would have to reserve it, because HR's Person already defines a `General`
    tab.

### Part D: where ids are rendered (Q4)

- **D1. Opt-in.** The presenter and the form get an input (working name `sectionIds`, default `false`). po-detail,
  po-edit and po-create set it. Modals, the nested AsDetail form, `compact` mode and an app's own embedding get no ids,
  and nothing has to detect a modal.
- **D2. On by default,** switched off in a modal by injecting `BsModalComponent`. It misses modals that apps build
  without `<bs-modal>`. **Chosen (Dec4).** S5 confirmed the detection works (§6.1).

### Part E: the scroll, through Angular's fragment support (Dec8)

> Rewritten after the owner's "use the angular fragments feature" (2026-11-28). The first version had a helper per
> routed page that read `ActivatedRoute.fragment` and listened for `NavigationSkipped` itself.

- **Opt-in per app** (Dec9, Dec10). An app adds two lines: `provideSpark(withFragmentScrolling())` and
  `withInMemoryScrolling({ anchorScrolling: 'enabled' })` in `provideRouter`. CodeCoverage and HR do so in this PR. A
  half setup gets a dev-mode warning (Dec11).
- **Angular triggers the scroll.** With anchor scrolling on, the router's scroller calls
  `ViewportScroller.scrollToAnchor(fragment)`:
  - one frame after every `NavigationEnd` whose URL has a fragment;
  - after an ignored same-URL navigation (`NavigationSkipped`, code 0), so a second click on the bell's link scrolls
    again.

  Source: `@angular/router` 22.2.2, `RouterScroller.createScrollEvents` and `consumeScrollEvents` in
  `node_modules/@angular/router/fesm2022/_router_module-chunk.mjs`.
  - `scrollPositionRestoration` stays `'disabled'`, so a navigation without a fragment behaves as it does today.
  - Links inside the apps use `routerLink` with `[fragment]`, or `createUrlTree(…, { fragment })`. Nothing parses
    `location.hash`.
- **ng-spark supplies the `ViewportScroller`** (working name `SparkViewportScroller`). `withFragmentScrolling()`
  registers it, only in the browser. Angular's own implementation scrolls the window, which never scrolls in
  Spark's shell (F5). `ViewportScroller` is an abstract, injectable class, and it has `setOffset` and `ScrollOptions`
  (`@angular/common` `types/common.d.ts`). Spark's `scrollToAnchor`:
  1. **looks for the anchor inside `#spark-main`.** With no shell on the page, it falls back to Angular's window
     behaviour.
  2. **waits for the anchor when it is not there yet.** An object page renders its sections only after its data has
     loaded (F4; S2 measured 0.7–1.5 s). The wait is bounded: a `MutationObserver` on `#spark-main` for up to 10 s,
     cancelled by the next navigation. An unknown fragment times out silently.
  3. **opens the anchor's tab.** It dispatches a bubbling `spark-reveal` DOM event from the section. The presenter and
     the form listen on their host, find the tab wrapper (`data-spark-tab`) that holds the section, and set
     `activeTab` (S1). The tabs get `[tabId]="tab.id"`.
  4. **scrolls the section to the top of `#spark-main`, below the sticky action bar.** S2 found the bar covers 54 px
     otherwise. `setOffset` defaults to the bar's measured height plus a small gap. The scroll is smooth, and instant
     under `prefers-reduced-motion: reduce`.
  5. **keeps the section there while the page still settles** (S2). A sub-query card above the target loads its rows
     after the first render, and that moved the target by up to 800 px within a second. The first scroll can also stop
     short because the page is not tall enough yet. The browser's scroll anchoring does not compensate, because the
     card that grows is the anchor itself.
     - So the scroller re-aligns the section whenever it drifts.
     - It stops after 1 s without drift, after 5 s at most, or at the user's first wheel, touch, pointer-down or key in
       `#spark-main`.
  6. **outlines the section briefly** (Dec5): a class held for about 1.5 s. Under reduced motion the outline is static,
     with no transition.
- **Hydration.** The router skips the first `Scroll` event while the app hydrates (`RouterScroller.isHydrating`). Only
  MintPlayer hydrates (F11). For it, ng-spark asks for the first anchor itself once the app is stable, if the URL has a
  fragment.
- **No helper per page.** In an app that opts in, any page that carries ids, the app's own pages included, gets
  fragment scrolling. The object pages only add the tab opening.
- **Edge cases:**
  - An unknown fragment does nothing.
  - A group without visible attributes renders no card (F1), so its fragment does nothing either.
  - On the server, Angular's `NullViewportScroller` stays in place and nothing runs.
  - A fragment-only navigation fires the router's `Scroll` event (S4 b).
  - The same fragment navigated twice fires it too, through `NavigationSkipped` (S4 c).

### Part F: the fragment through rebuilt URLs

- **The three vanity guards** pass `fragment: route.fragment ?? undefined`, each with a spec case.
- **CodeCoverage's two absolute `HOME_URL` redirects** become redirect functions that keep the fragment, each with a spec
  case. S4 shows that an absolute `redirectTo` string drops it, and that a function returning
  `createUrlTree([...], { fragment })` keeps it. The relative redirects in the apps already keep it.
- **R2-L4 stays as it is** (F10). *Superseded by Dec12:* the interceptor keeps a fragment that is a section id, through
  `signInReturnUrl`. *And by Dec13:* it keeps `?lang` too.
- *Amended by Dec14:* the redirect function and the guards' options are generic, so they live in
  `@mintplayer/ng-spark/routes` (`sparkRedirect`, `sparkForwardOptions`, `sparkFallbackOptions`). CodeCoverage calls
  them. ng-spark's own `account/passkeys` forward, which dropped both, uses `sparkForwardOptions` as well.

### Part G: validation (Q7)

**One static validator** (working name `SparkSectionIds.Validate`), modelled on `ValidateParentReferences`.
- **Per entity type,** it computes:
  - the kebab of every group name;
  - the kebab of every tab name;
  - every sub-query's alias, with id-form entries resolved.
- **It reports a problem for:**
  - two equal ids;
  - an id that breaks Part B's pattern;
  - a reserved prefix.
- **It runs in three places:**
  - **`--spark-verify-model`,** which collects the problems and exits with 3;
  - **startup,** which throws;
  - **the synchronizer,** which throws next to the duplicate-attribute check and names the file.

### Part H: the bell and the docs

- **The bell:** `AccountUrl(repository) + "#account-repositories"`, with `RulesetNoticeBellTests` updated.
- **The docs:**
  - `docs/guide-attribute-grouping.md`: the ids, the default tab, the validator.
  - `docs/guide-object-urls.md`: the fragment, where it survives, and the two opt-in lines together (Dec11). Since
    Dec14 also the redirect and guard helpers ("Redirects and guards keep `?lang` and the fragment").
  - `docs/code-coverage/merge-queue.md`: the bell's link.
  - `docs/prd/PRD-SecurityAudit.md`: R2-L4's amendments (Dec12, Dec13).

## 5. Questions for the owner

Each question has a recommendation and its trap. They will be asked one at a time.

- **Q1. Where is the id computed?** Recommended: **A2**, through an HTTP-only contract modifier. S3 found the
  precedent, and the synchronizer's idempotency test would catch an `anchor` that leaks into a file. A1 would keep two
  kebab functions in step. A3 adds a field that nothing needs.
  *Trap:* A2 changes the wire contract of every type, and a custom client of the protocol would see the new property.
  That is allowed while Spark is in preview. The MCP tools also return catalogue output, through a serializer that
  nobody has checked. They would show `anchor`, or not, depending on which options they use.
- **Q2. The kebab rule, refusing odd names, and the reserved prefixes:** recommended as Part B.
  *Trap:* an app whose group names contain spaces or accents stops starting until they are renamed. None exists in this
  repo (F7). Outside apps are unknown.
- **Q3. The default tab's id:** recommended **C1**, none.
  *Trap:* nobody can link "back to the first tab" from another tab of the same page. That is only a same-page case.
- **Q4. Where ids render:** recommended **D1**, opt-in on the three routed pages.
  *Trap:* an app that builds its own detail page from `spark-po-presenter` has to set the input to get ids.
- **Q5. A brief highlight of the target card on arrival?** Recommended: **no**. The card's header already says where
  the reader is, and nothing new needs styling under the ng-bootstrap rules.
  *Trap:* on a long page of similar cards, the eye may not find the one that was meant.
- **Q6. Should switching tabs write `#{tab}` back to the URL?** Recommended: **no**, as in the non-goals. History stays
  clean and the issue does not ask for it.
  *Trap:* a user cannot copy a link to the tab they are on. They would have to type the fragment.
- **Q7. Where does validation run?** Recommended: **all three,** as Part G.
  *Trap:* a duplicate in an external app now stops startup rather than rendering two equal ids.

### 5.1 Decisions (owner, 2026-11-28)

Asked one at a time, after spikes S1–S4. Each decision follows §4 unless it says otherwise.

- **Dec1 (Q1): A2. The server computes the id.**
  - Groups and tabs carry `anchor` on the wire only, through an HTTP-only contract modifier on ASP.NET's `JsonOptions`.
    The precedent is `SparkFileUrls.AddUrlProperty` (S3). The model files never get it, and the synchronizer's
    idempotency test guards that.
  - An id-form sub-query entry is served in its alias form, from the catalogue's per-caller copy.
  - The C# kebab function is the only one: the client renders what it receives.
- **Dec2 (Q2): Part B as written.**
  - The kebab split is acronym-aware.
  - A name whose result is not `^[a-z][a-z0-9]*(-[a-z0-9]+)*$` is a model problem, never stripped.
  - Ids starting with `spark-` or `bs-` are refused.
- **Dec3 (Q3): C1. The default tab and the card of ungrouped attributes get no id.**
- **Dec4 (Q4): D2, against the recommendation (D1). Ids are on by default** in the presenter and the form.
  - They are off when `inject(BsModalComponent, { optional: true })` finds a modal. S5 shows this works under `@if` and
    through a component nested inside the modal.
  - That covers ng-spark's three form modals, the nested AsDetail form (which opens in the row modal), and any app
    content inside a `<bs-modal>`.
  - Accepted trap: a modal built without `<bs-modal>` renders ids, and these can then duplicate the page's.
  - `compact` mode has no cards anyway.
- **Dec5 (Q5): a brief outline, against the recommendation (no highlight).**
  - The target is outlined for about 1.5 s, with no transition under `prefers-reduced-motion: reduce`.
  - The style lives in ng-spark's own stylesheets, as a shared partial next to `styles/_actionbar.scss`, and is
    `@use`d by the components that render sections. It uses Bootstrap's CSS variables, not utility classes.
- **Dec6 (Q6): no.** Switching tabs leaves the URL alone, as in the non-goals.
- **Dec7 (Q7): all three.** The validator runs in `--spark-verify-model`, at startup and in the synchronizer (Part G).
- **Dec8 (owner, during the questions): "Also: use the angular fragments feature".** Part E is rebuilt on Angular's own
  fragment support:
  - the router's anchor scrolling (`withInMemoryScrolling({ anchorScrolling: 'enabled' })`, per app since Dec9);
  - `routerLink [fragment]` and `createUrlTree(…, { fragment })` for links;
  - an ng-spark `ViewportScroller` that does the scrolling in `#spark-main`.

  The per-page helper and its own `NavigationSkipped` listener are gone: the router covers both. This was my reading of
  a one-line instruction. The owner accepted it ("Good.") when shown the decisions. Dec9 makes it opt-in per app.

Dec9–Dec11 came from a second round on 2026-11-28, because Dec8 opened questions the first round predates.

- **Dec9: the scroller is opt-in, against the recommendation (always on).** An app turns it on with
  `provideSpark(withFragmentScrolling())` (working name). It follows `provideSpark`'s feature pattern
  (`provide-spark.ts:22-46`) and lives in its own entry point, so an app that doesn't opt in never bundles it.
  - An app that doesn't opt in keeps Angular's `ViewportScroller`. Its fragment links open the page, the ids still
    render (Dec4), and nothing scrolls.
  - The presenter's and form's `spark-reveal` listener stays in the core components. Nothing fires it without the
    feature.
  - My call, which the owner can overrule: Angular's abstract class needs every method. So when the feature is on,
    `scrollToPosition`, `getScrollPosition` and `setOffset` also act on `#spark-main` when the shell is present, and on
    the window otherwise. Anything that calls `ViewportScroller` then moves the element that actually scrolls.
- **Dec10: CodeCoverage and HR opt in**, the recommendation. CodeCoverage needs it for the bell (M5), and HR hosts the
  E2E (M6, `HRTestHost`). The other apps opt in when something links to their sections.
  - The trap the owner accepted: MintPlayer, the only app that hydrates, does not opt in. The first-anchor-after-hydration
    path is covered by vitest only.
- **Dec11: docs, plus a dev-mode warning for a half setup**, the recommendation.
  - Angular does not export the router's scroller token. It is defined at `_router_module-chunk.mjs:1131`, missing from
    the export list at :1968, and read only by the internal `NavigationStateManager` (:1266). So ng-spark can neither add
    `withInMemoryScrolling` itself nor detect its absence at startup.
  - The guide shows both lines together.
  - In dev builds, `withFragmentScrolling` logs a console warning naming the missing router line when a navigation with
    a fragment ends and the router never calls `scrollToAnchor`. The first navigation during hydration is excluded.
    `ngDevMode` strips the check from production builds.
  - The trap: the check relies on the router's timing (one frame after `NavigationEnd` in 22.2.2). A later Angular that
    changes it may give a false warning in dev builds.
  - The other half, the router line without the feature, cannot be seen from ng-spark: the feature isn't loaded. The
    docs cover it.
- **Dec12 (owner, 2026-11-28, after M1–M7; amends R2-L4): the sign-in hop keeps a fragment that is a section id**, the
  recommendation.
  - What happened: the owner opened an HR section link signed out and landed on
    `/login?returnUrl=%2Fpo%2Fperson%2FPeople%252F…`, without the `#career`. HR has no route guard, so the page's 401 went
    through `sparkAuthInterceptor`, which cuts `returnUrl` at `?` and `#` (R2-L4, `docs/prd/PRD-SecurityAudit.md:1087`).
    F10 had recorded that and left R2-L4 alone. That was a gap: the bell's link loses its section after a sign-in.
  - The decision: the interceptor still drops the query string, and keeps the fragment only when `isSparkSectionId`
    passes (`@mintplayer/ng-spark/models`). That means the server's rule (`^[a-z][a-z0-9]*(-[a-z0-9]+)*$`, no `spark-` or
    `bs-`) and at most 64 characters. Any other fragment (a token, free text) is dropped as before.
    - R2-L4's concern was in-app state: draft text, search queries and document ids in the `/login` access log.
    - Spark never writes a fragment itself (Dec6), so a kept fragment always comes from the link. Its shape allows no
      spaces, punctuation or upper case.
  - The server's rule gains the same bound: `SparkSectionIds.MaxLength = 64`. Every id it serves therefore passes the
    client's check, and the two state one rule. A read-only scan of every model in `apps/` and `libs/` found the longest
    group, tab or query name at 33 characters, so no app's id changes.
  - The logic is one function, `signInReturnUrl(url, defaultUrl)` in `@mintplayer/ng-spark/auth/models`, beside
    `sanitizeReturnUrl`. The interceptor calls it.
  - The accepted trap: a link author can put words in kebab case into a fragment, and these reach the access log of
    `/login`. They are words from the link, not from the visitor's session. *Made precise by the review (2026-11-28):*
    the check is on the shape, not on the page's ids, which have not loaded when the 401 answers. So a bare
    lower-case token that starts with a letter (`#a9f3c…`) would pass too. No Spark flow puts a token in a fragment:
    the identity provider answers by `query` or `form_post` only (`OidcAuthorizationResponse.Supported`), external
    sign-in uses `OpenIdConnectResponseMode.Query` (`SparkExternalProviderExtensions.cs:237`), and the code never reads
    `location.hash`. An implicit-flow `#access_token=…` has `_` and `=`, and would be dropped.
  - `sparkAuthGuard` puts the whole `state.url` into `returnUrl`, query string and fragment included
    (`auth/guards/src/spark-auth.guard.ts:23-25`). *Settled 2026-11-28 (owner): intended, not a gap.* The guard
    protects a page the app chose to put behind sign-in, and that page's query is its input: CodeCoverage's
    `dependency-updates/onboard` needs `installation_id` after the sign-in (dependency-updates PRD R36). R2-L4 is about
    the interceptor, which answers any API 401 on any page, where the query can hold draft text. In the browser,
    signed out, `/dependency-updates/onboard?lang=nl&installation_id=123#top` went to
    `/sign-in?returnUrl=%2Fdependency-updates%2Fonboard%3Flang%3Dnl%26installation_id%3D123%23top&lang=nl`, with
    `<html lang="nl">`.
- **Dec13 (owner, 2026-11-28, after Dec12): the page's language survives every rebuilt URL.** The owner's words, after
  checking Dec12 in the browser: "the lang-queryparameter needs to be preserved at all time".
  - **The sign-in hop:**
    - `signInReturnUrl` keeps `?lang` and still drops every other query parameter.
    - It keeps it only with a language tag's shape: `^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$`, at most 35 characters, the
      length RFC 5646 §4.4.1 asks every implementation to support.
    - When the URL names `lang` twice, the first counts, as in the router's `queryParamMap.get`.
    - The sign-in page's own URL already had `?lang`: `SparkUrlSerializer` adds it (#604 D4), and every app installs
      `withLanguageUrls()`.
  - **Why a shape and not the configured languages:**
    - `signInReturnUrl` is a pure function in `@mintplayer/ng-spark/auth/models`, which does not know `culture.json`.
    - A tag that names no configured language is ignored on arrival by `SparkLanguageService.known()`, and by the
      server's `Known()` (`SparkPrerenderingService.cs:109`).
    - The shape is what answers R2-L4: no spaces, punctuation or free text reach the `/login` access log.
  - **CodeCoverage:**
    - The `/` and `/home` redirects keep the whole query string, `?lang` among it. They are aliases of Home, so they
      keep the query string the way the vanity guards keep it for their target.
    - The vanity guards' fallback to Home (the lookup failed) keeps only `?lang`. The rest of the query string belonged
      to the page that was not found.
    - Private and missing still answer alike (#453): both fall back the same way.
    - *Moved by Dec14:* both were first written in the app (`redirectToHome`, `languageQueryParams`); they are now
      ng-spark's `sparkRedirect` and `sparkFallbackOptions`.
  - **The accepted trap:** a language tag reaches the `/login` access log. It names a language, nothing of the session.
- **Dec14 (owner, 2026-11-28, after Dec13): the code that carries `?lang` and the fragment lives in ng-spark.** The
  owner's words, on reading the diff: "It seems that currently the applications carry a lot of changes for a framework
  behavior change that should be generic. Remember: The entire spark framework is generic".
  - **`@mintplayer/ng-spark/models`:** `SPARK_LANGUAGE_QUERY_PARAM` (`'lang'`) and `isSparkLanguageTag` (Dec13's
    shape), beside `isSparkSectionId`. `signInReturnUrl`, `SparkLanguageService` and `SparkUrlSerializer` use them, so
    the param's name and shape are written once.
  - **`@mintplayer/ng-spark/routes`** (`spark-url-state.ts`):
    - `sparkRedirect(target)`, a `RedirectFunction` that keeps the query string and the fragment. The target's own
      query params and fragment win.
    - `sparkForwardOptions(route)`, the query string and the fragment, for a guard that forwards.
    - `sparkFallbackOptions(route)`, `?lang` alone, for a guard that falls back to an unrelated page.
    - `sparkLanguageParams(queryParams)`, `?lang` alone, for a URL built some other way.
  - **The options are pure functions, not tree builders.** An async guard (CodeCoverage's vanity guards look up the
    document id) builds its tree after an `await`, where `inject()` throws NG0203. The guard injects the `Router` first
    and passes the options to `createUrlTree`. The first draft injected inside the helper; the spec for an async guard
    would have caught it, and now does.
  - **Why not the serializer:** `SparkUrlSerializer` adds `?lang` only to URLs the router builds, only for a non-default
    language, and only once the culture has loaded. `SparkLanguageService` loads it without blocking the app, so during
    the first navigation every redirect and guard sees the default language. Only the URL the visitor followed has the
    `?lang`. A string `returnUrl` is never serialized at all.
  - **Found on the way:** ng-spark's own forward from `account/passkeys` to `/po/passkeys/me` built a tree with neither
    the query string nor the fragment. It uses `sparkForwardOptions` now.
  - **What stays in the apps:** the opt-in lines (Dec11), the bell's link (M5), and one call per redirect or guard.
    CodeCoverage's `spark/home-route.ts` is back to its two constants.
  - **The trap:** an app that rebuilds a URL without these helpers still drops both. The guide documents them where it
    names the rule (`guide-object-urls.md`, "Redirects and guards keep `?lang` and the fragment").

## 6. Spikes

| # | Question | Where | Done when |
|---|---|---|---|
| S1 | Does an element inside `bs-tab-page` content keep its id once the control moves it into the pane, and appear exactly once in the DOM? Does setting `activeTab` to a page's `tabId` show that page? What format do the control's own ids have, and can a kebab id clash with them? Does jsdom lack `scrollIntoView`, and how do the existing specs stub DOM APIs? | `node_modules/@mintplayer/ng-bootstrap` and `@mintplayer/ui-core`, read-only, plus a throwaway vitest spec in ng-spark that is not committed | Each answered with file:line, and the throwaway spec's output recorded. **Done 2026-11-28 (§6.1).** |
| S2 | On a real page, where does the target land and when does it stop moving? On coverage.mintplayer.com's account page for MintPlayer (eight group cards, then three query cards): the `account-repositories` card's offset inside `#spark-main` at the first render of the cards, after the labels load, and after the query cards have loaded their rows. Does `scrollIntoView({ block: 'start' })` leave it under the sticky action bar? | `playwright_node`, read-only: navigation, an init script that records the offsets, no clicks that write | The offsets recorded. Part E's trigger chosen (one scroll, or a bounded re-scroll), and whether `scroll-margin-top` is needed. **Done 2026-11-28: a bounded re-scroll, and an offset is needed (§6.1).** |
| S3 | How are entity types served to the client (endpoint, serializer, the DTO or `EntityTypeDefinition` itself), and how does the synchronizer write the file? Can a group or tab carry a computed `anchor` on the wire but not in the file? Can a sub-query entry be served in its alias form while the file holds an id? | `libs/spark`, read-only | Answered with file:line. Decides Q1 between A1 and A2. **Done 2026-11-28: A2 is feasible (§6.1).** |
| S4 | Router behaviour. (a) Do CodeCoverage's static `redirectTo` routes keep the fragment? (b) Does a fragment-only navigation on the same object page reuse the component, with `ActivatedRoute.fragment` emitting? (c) Is the same fragment navigated twice ignored? | A throwaway vitest with `RouterTestingHarness`. Case (a) becomes a committed spec if the fragment survives | Three answers recorded. **Done 2026-11-28: an absolute redirect drops the fragment (§6.1).** |
| S5 | Added after Dec4 chose D2. Does `inject(BsModalComponent, { optional: true })` in a component inside `<bs-modal>` find the modal, even though the modal moves its DOM to the end of `<body>`? Does it work under `@if`, and through a component nested inside the modal? | A throwaway vitest in ng-spark, deleted after the run | The three cases recorded. **Done 2026-11-28: yes in all three cases, and `null` outside (§6.1).** |

### 6.1 Results (2026-11-28)

**S1. The tab control is safe for ids, and `activeTab` takes a page's `tabId`.** Throwaway spec: two `bs-tab-page`s with
`tabId`s `__default__` and `g-guid-2`, each holding a `<div id="sec-…">`.
- **The id renders exactly once,** inside the pane (`bs-tab-control-1-p1`) and not inside the `bs-tab-page` host. A page
  captures its content in `<ng-template #lent><ng-content/></ng-template>` (`fesm2022/mintplayer-ng-bootstrap-tab-control.mjs:45`),
  and the control stamps it into the pane with `ngTemplateOutlet` (`:90`). An id on a wrapper inside the page's content
  therefore works.
- **Selection.** Setting `activeTab` to `'g-guid-2'` flipped the radios from `true,false` to `false,true`.
  `node_modules/@mintplayer/ui-core/tab-control/index.mjs:101-113` keys each page by its `tabId`, or by its position when
  the `tabId` is empty, and selects the page whose key equals `activeTab`.
- **The control's own ids** are:
  - `{host}-r{i}` for a radio, `{host}-t{i}` for a tab and `{host}-p{i}` for a pane, plus the radio group's name
    `{host}-group` (`index.mjs:7-9, 43`);
  - `{host}` is the host's own `id` attribute, else `bs-tab-control-{n}` (`ui-core/component/index.mjs:117`), and
    `bs-tab-control-ssr` on the server (`:107`).

  All of them start with `bs-`, which Part B reserves.
- **jsdom has no `Element.prototype.scrollIntoView`** (it is `undefined`), so the specs stub it.

**S2. On the live account page, a target can move after it has been scrolled to, and the action bar covers it.**
Method: `playwright_node` (Chromium), signed in, `https://coverage.mintplayer.com/github/a/MintPlayer`, 2026-11-28 around
12:40. Read-only: an init script sampled positions every 25 ms. The only other actions were navigations and
`scrollIntoView` calls.
- **The cards appear 0.7–1.5 s after the navigation starts.** The redirect and the canonical rewrite end at
  `/po/account/…/mintplayer`.
- **`account-repositories`, the first sub-query card,** sat at 2528 px from its first render on and never moved. Neither
  the labels loading nor anything else above it shifted it.
- **The cards below it moved,** because `account-repositories` loads its rows after the first render:
  - `account-projects`: 2693 → 2841 → 3274 px;
  - `account-upload-tokens`: 2857 → 3006 → 3169 → 3656 px;
  - all within about 0.8 s, with gaps of up to 0.47 s between shifts.
- **One `scrollIntoView` on `account-upload-tokens` at its first render** stopped at `scrollTop` 2434, the maximum while
  the page was still short. That left the card 423 px below the top. It was then pushed to 1222 px while `scrollTop`
  stayed at 2434, although `overflow-anchor` was `auto`: the growing card was the anchor. So one scroll is not enough,
  and Part E re-aligns.
- **After `scrollIntoView({ block: 'start' })`,** the card's top was main's top (55 px), and the sticky
  `div.spark-actionbar` spanned 55–109 px: 54 px of the card were hidden. No `--spark-actionbar-height` variable exists.
  So Part E offsets by the bar's measured height.
- **Seen on the side:** each load logs the sparklines 500 (#723, already filed) and a 404 from
  `spark/notifications/push/key`.

**S3. A2 is feasible.**
- **Serving.** `GET /spark/types` and `GET /spark/types/{id}` return `Results.Json(EntityTypeDefinition)` directly, with
  ASP.NET's `JsonOptions` (`libs/spark/.../Endpoints/EntityTypes/List.cs:11, 21`, `Get.cs:12, 33-36`).
  `SparkPresentation.Install` adds one contract modifier to those options (`libs/spark/.../SparkMiddleware.cs:104-105`;
  `libs/spark/MintPlayer.Spark/Services/SparkPresentation.cs:55-56`).
- **Writing.** The synchronizer writes the same types with its own static options: camelCase, `WhenWritingNull`, no
  modifier (`ModelSynchronizer.cs:52-58, 809`).
- **So a plain `public string Anchor => …` would leak into the files.** An HTTP-only contract property would not. The
  precedent is `SparkFileUrls.AddUrlProperty`, a `url` that is served but never written (`libs/spark/MintPlayer.Spark/Services/SparkFileUrls.cs:123-133`,
  hooked at `SparkPresentation.cs:77-79`; re-read by hand).
- **The guard.** No golden covers the served types. `SynchronizeIdempotencyTests.cs:55` compares the model files' text,
  so it would catch a leak.
- **Sub-queries are served as written** (`SubQueryPruner.cs:43-47`; the converter writes `Query` verbatim,
  `SparkSubQuery.cs:102-119`). The catalogue's per-caller `kept` copy (`SubQueryPruner.cs:41-54`) is where an id-form
  entry can take its resolved alias.
- **Not checked:** the serializer of the MCP tools, which also return catalogue output
  (`Mcp/Tools/SparkGenericTools.cs:47, 84`).

**S4. The router.** Throwaway spec with `RouterTestingHarness`:
- **(a) Redirects.**
  - An **absolute** `redirectTo: '/po/x/1'` turned `/from#merge-queue` into `/po/x/1`: **the fragment is dropped.**
  - A **relative** `redirectTo: 'po/x/2'` kept it: `/po/x/2#merge-queue`.
  - A redirect **function** returning `createUrlTree([...], { fragment })` kept it too.
- **(b) A fragment-only navigation** created no new component, and `ActivatedRoute.fragment` emitted `[null,
  "dependency-updates"]`.
- **(c) The same URL and fragment again** resolved `false`, with no new emission. The router emitted
  `NavigationSkipped` with code 0, which the helper can listen for.
- **(d) Dropping the fragment** emitted `null`.

**S5. Modal detection works.** Throwaway spec: a probe component with
`readonly inModal = !!inject(BsModalComponent, { optional: true })`, placed in three spots:
- outside the modal: `false`;
- directly inside `<bs-modal>` under `@if (open())`: `true`;
- inside another component that sits inside the modal: `true`.

The element injector follows the template, not the DOM, so the modal's move to the end of `<body>` does not matter.
ng-spark's three form modals all put `<spark-po-form>` inside `<bs-modal>`:
- `po-form/src/spark-po-form.component.html:480-498`;
- `po-form/src/spark-po-new-modal.component.ts:52-81`;
- `retry-action-modal/src/spark-retry-action-modal.component.ts:33-72`.

## 7. Milestones (one pull request)

TDD throughout: each behaviour gets a failing test first. Only the touched test classes run along the way, and the run
over everything happens once, at the end.

- **M0.** Done 2026-11-28: S1–S5 run (§6.1), and Q1–Q7 answered (§5.1).
- **M1. Server.**
  - The kebab function and `SparkSectionIds.Validate`, wired into verify, startup and the synchronizer (Part G, Dec2,
    Dec7).
  - The served `anchor` on groups and tabs, through the HTTP-only contract modifier. The alias-form sub-query entries in
    the catalogue's copy (Dec1).
  - Tests:
    - the kebab vectors;
    - a collision between a group and a tab, between a group and a sub-query, and between two groups;
    - an odd name, and a reserved prefix;
    - an id-form sub-query;
    - the synchronizer's throw, and startup's throw;
    - `anchor` served by `/spark/types` but absent from a synchronized model file.
  - No new endpoint, so the route snapshot does not move. No golden covers the served types (S3).
- **M2. ng-spark ids.**
  - The presenter and form templates (Part C) render `anchor`. Ids are on by default and off inside `<bs-modal>` (Dec4).
  - The tabs get `[tabId]`, and each pane's content gets a wrapper carrying the id and `data-spark-tab`.
  - The sub-query cards get their alias.
  - Vitest: the ids are present on the three pages; absent in the three modals and in `compact` mode; the default tab and
    the ungrouped card have none.
- **M3. ng-spark scroll** (Part E, Dec8–Dec11).
  - `withFragmentScrolling()` in its own entry point, registering `SparkViewportScroller`, browser only. It covers:
    - finding the anchor inside `#spark-main`, with the fallback when there is no shell;
    - the bounded wait for the anchor;
    - `spark-reveal`, which makes the presenter or form set `activeTab`;
    - the action bar's offset;
    - re-aligning until the page settles, and stopping at the user's first input;
    - reduced motion;
    - the outline (Dec5);
    - the first anchor after hydration;
    - `scrollToPosition` and `getScrollPosition` on `#spark-main` (Dec9);
    - the dev-mode warning when the router line is missing (Dec11).
  - CodeCoverage and HR opt in (Dec10): `withFragmentScrolling()` in `provideSpark` and
    `withInMemoryScrolling({ anchorScrolling: 'enabled' })` in `provideRouter`.
  - Vitest, with the scroll APIs stubbed (S1). Router-driven cases go through `RouterTestingHarness`:
    - a fragment on load;
    - a fragment-only change;
    - the same fragment again;
    - the warning, with and without the router line.
- **M4. The fragment through rebuilt URLs.** The three vanity guards and CodeCoverage's two absolute `HOME_URL`
  redirects, each with a spec. *Since Dec14 through ng-spark's `sparkRedirect` and `sparkForwardOptions`.*
- **M5. CodeCoverage's bell.** `#account-repositories`, with `RulesetNoticeBellTests`.
- **M6. E2E.**
  - HR Person `#career`: the Employment tab is shown and the Career card is in the viewport.
  - HR Company `#company-people`: the card is in the viewport.
  - *Added by Dec12 and Dec13:* a section link opened signed out survives signing in, with `?lang`.
- **M7. Docs** (Part H), and this file's log.

**Status: M1–M7 done 2026-11-28** (§8, "Implementation"). Dec12, Dec13 and Dec14 followed in the same pull request
(§8, one log entry each), as did the canonical-URL fix (F10).

Versions come from tags. ng-spark and the NuGet packages get a minor from the engine, and nobody bumps one by hand.

## 8. Log

- **2026-11-28. Investigation.**
  - Three read-only lookups ran in parallel: the ng-spark rendering, the model and validation, and the URLs, router and
    tests.
  - The load-bearing claims were re-read by hand:
    - the presenter and detail templates;
    - the default tab;
    - the tab control's `activeTab` and `tabId`;
    - the vanity guards;
    - the shell's scroll container;
    - the synchronizer's copying of tabs and groups, and its duplicate-attribute throw;
    - `SparkQueryAliases.Derive`;
    - the sub-query entry type;
    - the R2-L4 interceptor.
  - Branch `feat/issue721-section-fragment-links` was cut from master `c7620f9d1`.
- **2026-11-28. Spikes S1–S4** (owner: "Go ahead"). Results in §6.1.
  - S1 and S4 ran as one throwaway vitest spec in ng-spark. It was deleted after the run and never committed.
  - S3 was a read-only lookup. Its served-but-not-written precedent was re-read by hand.
  - S2 ran read-only on production through `playwright_node`.
  - Consequences:
    - Q1 now recommends A2 through an HTTP-only contract modifier.
    - Part E gains the action bar's offset, the bounded re-alignment and `NavigationSkipped`.
    - Part F gains CodeCoverage's two absolute `HOME_URL` redirects.
- **2026-11-28. Decisions.**
  - The owner answered Q1–Q7 one at a time (§5.1). Two answers went against the recommendation: Dec4, ids on by default
    with modal detection; Dec5, a brief outline.
  - During the questions the owner added "use the angular fragments feature", which became Dec8. Part E now rests on
    the router's anchor scrolling and an ng-spark `ViewportScroller`. Angular 22.2.2's `RouterScroller` and the
    `ViewportScroller` API were read in `node_modules` to confirm it.
  - S5 (a throwaway vitest, deleted) confirmed Dec4's modal detection.
  - Milestones M1–M3 were updated to match.
- **2026-11-28. Second round, Dec9–Dec11** (owner: "Are there any open decisions that still need a grilling round?").
  - Dec8 had opened questions the first round predates.
  - The owner chose an opt-in scroller (Dec9, against the recommendation), CodeCoverage and HR as the apps that opt in
    (Dec10), and a dev-mode warning for a half setup (Dec11).
  - Read for Dec11: `@angular/router` 22.2.2 keeps the scroller token unexported. For Dec10: `HRTestHost` exists, and
    HR is in `E2E_APPS` (`tools/test-local.mjs:36`).
- **2026-11-28. Implementation, M1–M7** (owner: "Implement all milestones, create the pull-request"). Only the touched
  test classes ran; each count below is that class's run, all green.
  - **M1, M2** (commit `61b6fd845`):
    - `SparkSectionIdsTests`: 38 tests. They cover the kebab vectors, the three kinds of collision, odd names and reserved
      prefixes, the id-form sub-query, the throws of the synchronizer and startup, and `anchor` served but not written.
    - ng-spark vitest:
      - `spark-po-presenter.sections.spec.ts`, 7 tests: ids present, each once, none on the default tab or the
        ungrouped card, none in a modal or in `compact` mode, and `spark-reveal` opening a tab;
      - `spark-po-form.sections.spec.ts`, 3 tests;
      - a new case in `spark-po-detail.component.spec.ts` for the sub-query cards' aliases.
    - Dec4's modal case is one `inject(BsModalComponent)` check per component, tested in the presenter and the form. The
      form also renders no ids when nested (`outerForm`).
  - **M3:**
    - `@mintplayer/ng-spark/fragment-scrolling` holds `withFragmentScrolling()`, `SparkViewportScroller` and
      `SparkFragmentScrolling`.
    - `spark-viewport-scroller.spec.ts`, 10 tests, with the geometry stubbed (jsdom has no layout, `matchMedia` or element
      `scrollTo`).
    - `with-fragment-scrolling.spec.ts`, 7 tests, through `RouterTestingHarness`. They cover a fragment navigation, a
      fragment-only change, the same fragment again (`NavigationSkipped`), the first anchor when the router did not ask,
      and the dev warning with and without the router line.
    - A finding for the router-driven specs: `RouterScroller.init()` runs only in the router's `APP_BOOTSTRAP_LISTENER`,
      which TestBed never runs. The specs that enable `anchorScrolling` run those listeners themselves.
    - CodeCoverage and HR opt in (Dec10).
    - The library build (`nx run @mintplayer/ng-spark:build`, ng-packagr with `strictTemplates`) is green. Its one warning
      is the existing NG8102 in `shell/src/spark-language-selector.component.html`.
    - `tsc --noEmit` on both apps' `tsconfig.app.json` reports no error other than TS6059, the path mapping into the
      library's sources.
  - **M4:**
    - The three vanity guards pass `fragment: route.fragment`.
    - The two absolute `HOME_URL` redirects became the redirect function `redirectToHome`, because an absolute string
      `redirectTo` drops the fragment (S4).
    - `app.routes.spec.ts` and `vanity-redirects.spec.ts`: 23 tests.
  - **M5:**
    - `RulesetNoticeBell.AccountUrl` ends in `#account-repositories`.
    - `RulesetNoticeBellTests`: 5 tests.
  - **M6:**
    - `tests/MintPlayer.Spark.E2E.Tests/FragmentLinks/HRSectionFragmentTests.cs` covers Person `#career` and Company
      `#company-people` in a 400 px high viewport.
    - It compiles. It was not run locally, where it builds the HR bundle first; the pull request's E2E job runs it. A new
      class lands in the last shard.
  - **M7:**
    - `guide-attribute-grouping.md` gains "Section ids and `#fragment` links", plus corrected paths and template.
    - `guide-object-urls.md` gains "Section links: `#fragment`".
    - `code-coverage/merge-queue.md` documents the bell's link.
  - No new endpoint, so no route snapshot or CSRF surface moves. No translations change, so no golden does.
  - CI on PR #725 (run 46148682025): all 31 required checks green. `HRSectionFragmentTests` passed in E2E shard 2/2,
    read from the trx. Patch coverage was 98% (291/297).
- **2026-11-28. Dec12, the sign-in hop** (the owner, trying it locally: "we already lost the fragment … Wasn't the code
  supposed to address that scenario?").
  - `isSparkSectionId` and `SPARK_SECTION_ID_MAX_LENGTH` were added to `@mintplayer/ng-spark/models`, and
    `signInReturnUrl` to `@mintplayer/ng-spark/auth/models`. The interceptor calls `signInReturnUrl`.
  - On the server, `SparkSectionIds.MaxLength = 64` is part of the rule (anchor, validation message).
  - TDD; the specs were red first:
    - `spark-section-reveal.spec.ts` (new), every accepted and refused shape;
    - `return-url.spec.ts`, `signInReturnUrl`;
    - `spark-auth.interceptor.spec.ts`, keeping `#career`, dropping `?q=` and other fragments;
    - `SparkSectionIdsTests`, the 64-character bound on an anchor and on a sub-query alias.
  - E2E: `HRSectionFragmentTests.A_section_link_survives_signing_in` opens `#career` signed out, checks the sign-in URL's
    `returnUrl`, signs in through the form, and expects the Career card revealed and in view.
  - Docs: R2-L4 in `docs/prd/PRD-SecurityAudit.md` carries the amendment. Both guides name the bound and the sign-in
    behaviour.
- **2026-11-28. CI on Dec12 (run 46162492449): red, two E2E tests.**
  - `HRSectionFragmentTests.A_section_link_survives_signing_in`: the Career card was revealed after signing in, but
    `new Uri(page.Url).Fragment` was empty. The cause was `SparkObjectUrlService.apply`, which rebuilt the address bar
    from `Location.path()`, without the hash (F10, corrected). The test's URL names the type by id and has no slug, so
    the rewrite ran.
  - `McpAgentJourneyTests.An_agent_signs_the_user_in_through_OAuth_in_the_browser_and_calls_tools_as_that_user`: the
    callback reached the agent's loopback (line 97), then `WaitForURLAsync` with `WaitUntil = Commit` timed out after
    30 s (line 101). The flow runs through Fleet's server-rendered sign-in and consent pages. This pull request changes
    nothing there: its server changes are the section-id validation at startup and in verify. The test passed on
    `f5f3aed67`. The cause is not located yet.
- **2026-11-28. Dec13, `?lang` survives every rebuilt URL, and the canonical-URL fix.**
  - `signInReturnUrl` keeps a `?lang` with a language tag's shape. CodeCoverage's `redirectToHome` keeps the query
    string, and the vanity guards' fallback to Home keeps `?lang` (`languageQueryParams`).
  - `SparkObjectUrlService.apply` reads `Location.path(true)`, so the rewrite keeps the `#fragment`.
  - TDD; the specs were red first:
    - `return-url.spec.ts`, keeping `?lang` (alone, beside `?q=`, with `#career`, twice) and dropping a value of any
      other shape;
    - `spark-auth.interceptor.spec.ts`, `?q=draft&lang=nl#career` giving `/current/page?lang=nl#career`;
    - `spark-object-url.service.spec.ts` (new): the real `Location` over `MockPlatformLocation`, with the fragment kept
      with and without a query string.
  - CodeCoverage specs: `app.routes.spec.ts` (`/?lang=nl#merge-queue`, `/home?lang=nl`) and `vanity-redirects.spec.ts`
    (each guard's fallback keeps `?lang` and only `?lang`).
  - E2E: `A_section_link_survives_signing_in` now opens `…?q=draft&lang=nl#career`. It expects the `returnUrl`
    `…?lang=nl#career`, and after signing in an address bar with `#career` and `?lang=nl`.
  - In the browser (local HR and CodeCoverage):
    - HR, signed out, `/po/person/People%2F…?lang=nl#career` went to
      `/login?returnUrl=%2Fpo%2Fperson%2FPeople%252F…%3Flang%3Dnl%23career&lang=nl`, titled "Inloggen".
    - CodeCoverage `/?lang=nl#merge-queue` landed on `/po/home/main/welkom-bij-coverage?lang=nl#merge-queue`. Before the
      fix it landed on `/po/home/main/welkom-bij-coverage?lang=nl`.
  - CI on Dec13 (run 46164329476): all required checks green, E2E included. `McpAgentJourneyTests` passed this time; its
    failure on Dec12 is still not explained.
- **2026-11-28. Dec14, the generic code moves into ng-spark.**
  - New: `models/src/spark-language-param.ts` and `routes/src/spark-url-state.ts`, each with a spec. The specs test the
    options as plain objects, in an async guard that builds its tree after an `await`, and `sparkRedirect` through
    `RouterTestingHarness` (query and fragment kept, nothing added, the target's own winning).
  - `return-url.ts`, `SparkLanguageService` and `SparkUrlSerializer` use `SPARK_LANGUAGE_QUERY_PARAM` and
    `isSparkLanguageTag`; the private copies in `return-url.ts` are gone.
  - `spark-auth-routes.ts`: the `account/passkeys` forward uses `sparkForwardOptions`, with a spec case
    (`?lang=nl#devices` → `/po/passkeys/me?lang=nl#devices`).
  - CodeCoverage:
    - `app.routes.ts` uses `sparkRedirect(HOME_URL)` twice.
    - `vanity-redirects.ts` passes `sparkForwardOptions(route)` and `sparkFallbackOptions(route)`.
    - `home-route.ts` and most of `vanity-redirects.spec.ts` are back to master; three fallback cases now pass `lang` and
      expect `?lang` alone.
  - ng-spark specs: 10 files, 123 tests green (`return-url`, the interceptor, the auth routes, the language service,
    the serializer, the object URL service, both new specs).
- **2026-11-28. Review before queueing** (an independent read of the whole diff, and a pass over every doc).
  - **Fixed, a bug:** `SparkSectionIds`' pattern ended in `$`, which in .NET also matches before a final newline. A group
    named `"Career\n"` (a hand-edited model file) gave the id `"career\n"`. The server would have served it, and the
    client's `isSparkSectionId` refuses it. The pattern now ends in `\z`. The new `SparkSectionIdsTests` case was red
    first.
  - **Made precise, no change:** the sign-in hop checks a fragment's shape, not the page's ids, so Dec12's accepted trap
    covers a bare lower-case token as well. The trap's note and `signInReturnUrl`'s doc comment now say so, with the
    evidence that no Spark flow puts a token in a fragment.
  - **Looked at, fine:**
    - `sparkLanguageParams` passes a duplicate `lang` through as an array. The router writes it back as repeated params,
      and the language service reads the first.
    - A hidden tab pane measures 0 before the reveal. That does not happen: every pane is in the DOM (F3), and the
      scroller measures two frames after the reveal.
    - The first-anchor scroll waits for `whenStable`. ng-spark adds `PendingTasks` only per load, so nothing holds it
      open.
  - **CI on `a13b942b6` (run 46167775757): the SQL Server job hit its 20-minute step timeout.**
    - `MintPlayer.Spark.Tests` passed (525). `MintPlayer.Spark.Relational.Tests` printed its last line 81 s into its run
      (17:00:56, the skipped PostgreSQL classes), then nothing until the runner killed it at 17:19:23.
    - The suite had really run twice before on this pull request's server code, on `f5f3aed67` and `9bb8ab1c8`, and
      passed both times (140 passed, 1.5 and 2 min). On the runs in between, Nx replayed its result from the remote
      cache. `a13b942b6` changed `SparkSectionIds.cs`, a dependency, so it ran again. The change (`$` → `\z`) cannot
      block anything.
    - The log does not name the test. Unlike `MintPlayer.Spark.Tests`, this suite ran without `--blame-hang`, and
      normal verbosity prints only skips and failures. Its test target now carries
      `--blame-hang --blame-hang-timeout 5m --blame-hang-dump-type none`, as the large suites do. A hang then fails in
      5 minutes and names the test that was running. **The cause is not located yet.**
  - **Docs:** the interceptor's comment named only the fragment's exception, and now names `?lang` too.
    `guide-object-urls.md` states the `sparkAuthGuard` case. The ng-spark README lists `/fragment-scrolling` and the
    `/routes` helpers. R2-L4's Dec12 paragraph points to Dec13, and R36 in the dependency-updates PRD says the
    interceptor keeps `?lang`.
