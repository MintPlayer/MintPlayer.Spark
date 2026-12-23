# Program Units — the server-driven menu, composed pages, and the application frame

The application menu is data, not markup. `App_Data/programUnits.json` declares it, the server
filters it per caller against `security.json`, and the application frame renders it: the sidebar of
`@mintplayer/ng-spark/layout/shell` or the top bar of `@mintplayer/ng-spark/layout/navbar`.
**Consumers write zero router links for navigation** — every group, unit, icon, label and link
comes from the file, and the menu re-fetches itself when the user signs in or out.

## programUnits.json

```jsonc
{
  "programUnitGroups": [
    {
      "id": "…guid…",
      "name": "programUnits.groups.fleetManagement",
      "icon": "bi-truck",
      "order": 1,
      "programUnits": [
        {
          // A grid: opens /query/{alias ?? queryId}. Visible iff the caller holds Query on the
          // entity type behind the query.
          "id": "…guid…", "name": "programUnits.cars", "icon": "bi-car-front-fill",
          "type": "query", "queryId": "…guid…", "alias": "cars", "order": 1
        },
        {
          // A page: opens /po/{alias ?? typeId}/{objectId}. Visible iff the caller holds Read
          // on the type. Without objectId it opens the type's default list instead.
          "id": "…guid…", "name": "programUnits.start", "icon": "bi-house-door",
          "type": "persistentObject", "persistentObjectId": "…guid…",
          "alias": "startpage", "objectId": "start", "order": 2
        },
        {
          // A page of this app the model cannot describe: a router link (same tab), always visible.
          "id": "…guid…", "name": "programUnits.reports", "icon": "bi-bar-chart",
          "type": "url", "url": "/reports?range=week", "order": 3
        },
        {
          // Another site: a new tab, always visible.
          "id": "…guid…", "name": "programUnits.statusPage", "icon": "bi-activity",
          "type": "url", "url": "https://status.example.com", "order": 4
        }
      ]
    }
  ]
}
```

A group's or unit's `name` is a **translation key** (#467, D25), resolved from `translations.json`;
an untranslated key shows its last segment humanized (`programUnits.statusPage` → "Status Page").
Inline text (`{ "en": "Cars" }`) is refused at startup.

Semantics:

| `type` | required field | visible iff | opens |
|---|---|---|---|
| `query` | `queryId` | `Query` right on the entity type | `/query/{alias ?? queryId}` |
| `persistentObject` | `persistentObjectId` | `Read` right on the type | `/po/{alias ?? typeId}` (list), or `/po/…/{objectId}` when `objectId` is set |
| `url` | `url` | always | a page of this app (same tab) or another site (new tab); see [`url` units](#url-units-links-into-and-out-of-the-app) |

⚠️ **The `alias` in that last column is the identifier the client actually uses**, not the id. A unit
whose alias does not resolve to the same target as its id will 404 at runtime with a perfectly
correct id sitting in the file — and that 404 is indistinguishable from a missing right, because the
endpoint answers the same for both. `--spark-verify-model` refuses the mismatch; see
[Aliases → A program unit's alias must resolve to its own target](guide-aliases.md#a-program-units-alias-must-resolve-to-its-own-target).

The loader (`ProgramUnitsLoader`) canonicalizes `type` casing and validates these combinations
when the application starts (`UseSpark` loads the menu) — an unknown type, a missing required
field or a `url` outside the [allowed forms](#url-units-links-into-and-out-of-the-app) **throws**
(`SparkProgramUnitsConfigurationException`) and the application does not start, rather than
silently dropping the unit, because a silently missing menu entry reads exactly like an
authorization problem. `--spark-verify-model` applies the same rule, so the merge queue refuses
what startup would. A missing `programUnits.json` is fine: no menu is a valid choice.

There is deliberately **no visibility data in the file**, and a file with a `rights` field refuses
startup. What a caller sees is derived from
`security.json` rights on each unit's target; groups whose units all filtered away are not sent
at all. `GET /spark/program-units` is therefore caller-scoped — which is why the client re-fetches
it on sign-in/out.

## `url` units: links into and out of the app

A `url` is one of two forms, and nothing else:

- an **app path**: one leading `/`, not `//` (`/merge-queue/setup?provider=github#permissions`). It
  resolves below the app's base, like a router link, with its query and fragment;
- an **absolute `http`/`https` URL** with a host (`https://status.example.com`).

Everything else is refused: a blank value, whitespace or a control character anywhere, a `\`,
credentials (`https://github.com@evil.example/` reads as GitHub and goes to evil.example), a relative
path, and every other scheme (`javascript:`, `data:`, `file:`, `mailto:`, …). It is validated **at
startup and by `--spark-verify-model`**, in the same words; `SparkLinkUrl` in
`MintPlayer.Spark.Abstractions` is the rule, which notification links share.

The client decides where a link leads, from the page's origin and the router's base href (not the
server's `PublicBaseUrl`, which is for links that leave the request):

| The url | Renders as |
|---|---|
| an app path, or an absolute URL on the page's origin at the base or below it | a router link in the same tab, query and fragment kept; current (`aria-current="page"`) on exactly its path |
| any other `http`/`https` URL, including the page's origin outside the base | the parsed `href` in a new tab, `rel="noopener noreferrer"`, an external icon and an "opens in a new tab" text for screen readers (`common.opensInNewTab`) |
| anything else | nothing |

"Below the base" is compared per path segment and case-sensitively: under `/app/`, `/application/x`
and `/APP/x` are other sites. A port, `http` from an `https` page, or a different host is another
origin. The browser's reading wins: `//host`, `/\host` and `/<TAB>/host` all go to `host`.

⚠️ **A `url` unit is visible to everyone, anonymous visitors included.** No right gates it: the
server shows it whatever the caller holds, because it names no entity type to check. A link whose
existence must stay hidden from some callers does not belong in a `url` unit: give it a typed unit
(whose target the server checks per caller), or render it from a [slot](#the-application-frame)
behind the app's own check.

### The model hash covers the addresses

Of `programUnits.json`, the [model hash](model-hash.md) covers the `url` units' addresses, keyed by
each unit's id, and nothing else: names, icons, order, groups, the other unit types and `_comment`
lines never need a synchronize run, and a unit moves between groups without moving the hash. A
changed address does: outside Development the application **refuses to start** until
`--spark-synchronize-model` records it (Development warns, as for any model drift), so an external
link tampered with after the build cannot be served.

## Composed pages: a menu entry that opens code, not a document

A `persistentObject` unit with an `objectId` can target a type that has **no documents and no
CLR class at all** — a start page, a dashboard, a per-user landing page. The recipe (DemoApp's
`StartPage` is the worked example):

1. **A hand-authored model file** — `App_Data/Model/StartPage.json` declaring the attributes
   (read-only), tabs/groups, breadcrumb — and **no `clrType`**. That absence is what makes the
   type virtual: everything document-shaped (load, query, save) 404s for it, unless the actions class
   serves it (below). Run
   `--spark-synchronize-model` afterwards so `modelHashes.json` covers the file; synchronize
   preserves hand-authored files.

2. **The load hook** — a plain class named `{Name}Actions`, resolved by name exactly like
   entity Actions classes; no base class. The hook has the one signature every actions class
   has — id in, page out — and, since there is no document, the class scaffolds its object from
   the model via `IManager` (the same idiom dialog POs use), fills **only the attribute
   values**, and returns it. The framework squares the envelope — each only when the hook didn't
   set it itself: `Id` defaults to the requested id, `Breadcrumb` (the page title) renders from
   the model file's `breadcrumb` template over the values just filled, and `can` is forced
   read-only:

   ```csharp
   public partial class StartPageActions
   {
       [Inject] private readonly IManager manager;
       [Inject] private readonly ISparkSession session;

       public async Task<PersistentObject?> OnLoadAsync(string id, PersistentObject? parent)
       {
           var obj = await manager.GetPersistentObjectAsync("StartPage");   // for this caller, null values
           obj["Welcome"].Value = "Hello!";
           obj["PeopleCount"].Value = await session.CountAsync(session.Query<Person>());
           return obj;                                           // null ⇒ 404
       }
   }
   ```

   The signature is checked reflectively and loudly: a method named `OnLoadAsync` with any other
   shape throws at first load rather than silently 404ing. A virtual type with no Actions class
   (or none with the hook) has no page — 404.

3. **A grant** — `Read/StartPage` in `security.json`. No grant, no page and no menu entry.

4. **The unit** — `type: "persistentObject"`, the type's id, and any stable `objectId` string
   (`"start"`); the page is free to ignore it.

The same JSON-only shape serves dialog/popup POs: declare the model file, scaffold with
`IManager.GetPersistentObjectAsync(...)` inside a custom action, and hand it to a retry action —
no class needed there either (Fleet's `ConfirmDeleteCar` is the worked example).

What the framework does with a composed object: it is served after the type-level `Read` check
and **instead of** the entity pipeline — no document load, no collection guard, no row security
(the hook hand-picks every value it exposes and is the same authority those guards defer to),
no Etag. `can.edit`/`can.delete` are forced false unless the hook sets them, so the generic
detail page renders it read-only with the breadcrumb as heading. Anything interactive on such a
page is a custom action, which carries its own authorization.

**A class-less type that stores itself (#551).** A type with no `clrType` can also be saved and
deleted, when its actions class owns the storage. Two more hooks, checked the same reflective way:

```csharp
public Task<PersistentObject> OnSaveAsync(PersistentObject obj);   // set obj.Id on a create; return it
public Task<bool> OnDeleteAsync(string id, string? etag);          // false ⇒ there was no such row
```

The framework still checks the `New`/`Edit` (or `Delete`) right, drops the attributes the caller may
not write, and runs the save validation and the reference checks. Then it hands over and writes
nothing itself. Per-row gates and the etag check are the hook's job, because only it knows the row.
For the page to offer Edit and Delete, `OnLoadAsync` sets `can`, and an `Etag` if the hook checks one.
Without `OnSaveAsync`, a create is confirmed, not stored, as a picker's Add new is. Without
`OnDeleteAsync`, a delete finds nothing to delete. A purge, a sync and a bulk delete stay refused:
each needs a stored document.

## The application frame

ng-spark ships two frames. Both render the same rights-filtered menu, from one shared store
(`SparkProgramUnitsStore` in `@mintplayer/ng-spark/program-units`, fetched once however many
components read it), and both re-fetch it on sign-in and sign-out. They differ in where the menu sits:

| | `<spark-shell>` | `<spark-navbar>` |
|---|---|---|
| Entry point | `@mintplayer/ng-spark/layout/shell` | `@mintplayer/ng-spark/layout/navbar` |
| Built on | ng-bootstrap's `bs-shell` | ng-bootstrap's `bs-navbar` |
| A group is | an accordion tab in the sidebar | a dropdown in the top bar |
| Scrolls | the main region | the window, under a fixed bar |
| Suits | many groups and units, a back-office app | a handful of groups, a public site |

Each is a single import; the menu, the unit label and the language selector are their own entry
points (`layout/program-units-accordion`, `layout/program-unit-label`, `layout/language-selector`),
so a frame you don't use is never bundled.

### Slots

Everything around the menu is a **slot**: a structural directive whose template replaces one
region. An omitted slot renders its default. Three slots are shared, so an app moves between the
frames without renaming them; they live in `@mintplayer/ng-spark/layout/slots`:

| Slot | Region | Default |
|---|---|---|
| `*sparkLayoutEnd` | the bar's trailing edge | `<spark-language-selector />` |
| `*sparkLayoutActions` | before the theme toggle and the trailing edge, which stay | — |
| `*sparkLayoutMainHeader` | main, above the content | — |

The rest belong to one frame and carry its prefix (`*sparkShell…`, `*sparkNavbar…`), listed under
each frame below. Every slot also exists as a `TemplateRef` input (`endTemplate`, `actionsTemplate`,
`mainHeaderTemplate`, `topbarStartTemplate`, `brandTemplate`, …) for hosts that can't use content
projection.

Auth is app territory: ng-spark's frames cannot import `ng-spark/auth`, so the auth bar is always
slotted. Include the language selector again if you still want it:

```html
<ng-container *sparkLayoutEnd>
  <spark-language-selector />
  <spark-auth-bar />
</ng-container>
```

**The menu is not a slot.** If you're writing unit anchors in a slot, add units to
`programUnits.json` instead.

### `spark-shell` — the sidebar frame

`<spark-shell>` ships the whole chrome: topbar + sidebar + main over ng-bootstrap's `bs-shell`
(whose web component owns all responsive behavior — breakpoints, the overlay drawer,
dismiss-on-navigate). The minimal app shell is:

```html
<spark-shell title="My App">
  <router-outlet />   <!-- default content = the main region -->
</spark-shell>
```

Its own slots:

| Slot | Region | Default |
|---|---|---|
| `*sparkShellTopbarStart` | topbar, left | the sidebar toggler |
| `*sparkShellSidebarHeader` | sidebar, top | `<h5>{{ title }}</h5>` |
| `*sparkShellSidebarTop` | between header and menu | — |
| `*sparkShellSidebarFooter` | sidebar, bottom | — |
| `*sparkShellTab` | an extra accordion tab (below) | — |

```html
<spark-shell title="Spark Demo">
  <ng-container *sparkLayoutEnd>
    <spark-language-selector />
    <spark-auth-bar />
  </ng-container>

  <!-- an app-specific page that isn't in the model, hence not a program unit -->
  <a *sparkShellSidebarTop routerLink="/reports" class="d-block px-3 py-2 text-decoration-none nav-link">Reports</a>

  <router-outlet />
</spark-shell>
```

Notes:

- **Extra accordion tabs** — for a page the model cannot describe — use `*sparkShellTab`, which
  contributes a header and a body and lets the menu build the tab:

  ```html
  <ng-container *sparkShellTab="'Component demos'; icon: 'palette'">
    <a routerLink="/query-slots" routerLinkActive="active" class="d-block px-3 py-2 text-decoration-none nav-link">Query card slots</a>
  </ng-container>
  ```

  Don't declare your own `<bs-accordion>` in a sidebar slot: single-open is enforced *per
  accordion element* — over the children it owns and over `<details name>`, whose grouping cannot
  cross a shadow root — so a second accordion is a second exclusivity group, and its tab would
  stay open while a generated group opens. `*sparkShellTab` exists so the tab element is created
  by the menu, inside the one accordion. (`sparkShellTabHeader` takes a `TemplateRef` if the
  header needs its own markup; `sidebarTabs` is the same thing as a data input.)
- Inputs: `title`, `breakpoint` (default `md`), `themeToggle` (default `true`: the Auto / Light /
  Dark toggle in the topbar), `reloadToken` (forwarded to the menu). The former `sidebarTheme`
  input is **removed** (#462): the whole shell, sidebar included, follows the page's
  `data-bs-theme`.
- Theming: the chrome is six tokens, declared per colour scheme under `:root, [data-bs-theme=light]`
  and `[data-bs-theme=dark]`, built only from Bootstrap tokens (so they follow any `--bs-*`
  customisation). The defaults are the same in both schemes and resolve to that scheme's values:

  | Token | Default | Light | Dark |
  |---|---|---|---|
  | `--spark-shell-topbar-bg` / `--spark-shell-sidebar-bg` | `var(--bs-tertiary-bg)` | `#f8f9fa` | `#2b3035` |
  | `--spark-shell-topbar-color` / `--spark-shell-sidebar-color` | `var(--bs-body-color)` | `#212529` | `#dee2e6` |
  | `--spark-shell-main-bg` | `var(--bs-body-bg)` | `#fff` | `#212529` |
  | `--spark-shell-main-color` | `var(--bs-body-color)` | `#212529` | `#dee2e6` |

  The topbar and sidebar form one tinted chrome surface, separated from the main area by a
  `--bs-border-color` border; the main area is the plain page background, so cards and tables look
  as they do on any Bootstrap page. The sticky `.spark-actionbar` uses `--spark-shell-main-bg` too
  (opaque, with a bottom border), so it never looks like it floats above the page. Sidebar hover /
  active tints are `rgba(var(--bs-emphasis-color-rgb), .1 / .2)`, which darken in light mode and
  lighten in dark mode. Override a token globally per scheme
  (`[data-bs-theme=dark] { --spark-shell-sidebar-bg: #1a1a2e; }`) or per instance on the
  `<spark-shell>` element (`spark-shell { --spark-shell-topbar-bg: var(--bs-primary); --spark-shell-topbar-color: #fff; }`).

### `spark-navbar` — the top-bar frame

`<spark-navbar>` puts the menu in a fixed bar over ng-bootstrap's `bs-navbar`, and the window
scrolls under it. Each group is a dropdown; each unit is an item in it, with its icon and name. Below
the breakpoint the bar collapses behind a toggler, and a group opens in place as a disclosure.

```html
<spark-navbar title="My App">
  <router-outlet />
</spark-navbar>
```

Its own slots:

| Slot | Region | Default |
|---|---|---|
| `*sparkNavbarBrand` | the bar's left edge | `title`, as a link to `/` |
| `*sparkNavbarMenuStart` | the menu, before the groups | — |
| `*sparkNavbarMenuEnd` | the menu, after the groups | — |

```html
<spark-navbar title="Fleet" [flattenSingleUnitGroups]="true">
  <ng-container *sparkLayoutEnd>
    <spark-language-selector />
    <spark-auth-bar />
  </ng-container>

  <!-- an app-specific menu that isn't in the model -->
  <bs-dropdown-menu *sparkNavbarMenuEnd label="Help">
    <bs-dropdown-item><a routerLink="/about">About</a></bs-dropdown-item>
  </bs-dropdown-menu>

  <router-outlet />
</spark-navbar>
```

Notes:

- **A dropdown in a menu slot behaves like a generated group**: a disclosure inside the collapsed
  bar, with the same keyboard handling. The same `<bs-dropdown-menu>` in `*sparkLayoutEnd` is a popup
  menu instead, so put menus in `*sparkNavbarMenuStart` / `*sparkNavbarMenuEnd`.
- **A group is always a dropdown**, also when it holds one unit, so the menu keeps one shape.
  Two inputs opt out, and both apply after the per-caller rights filter:
  - `[flattenSingleUnitGroups]="true"` renders a group with one unit as a plain link in the bar,
    labelled with the unit's name.
  - `[flattenSingleGroup]="true"` renders the units of the only group directly in the bar. With
    several groups it changes nothing.
- **The bar's height** is published as `--spark-chrome-top` on `<html>`, which also gets
  `scroll-padding-top` from it: a native `#anchor`, a focused field and the skip link's target land
  below the bar. The sticky `.spark-actionbar` rests under the bar, and `withFragmentScrolling()`
  offsets by the bar. The navbar measures itself, so a bar that wraps is covered. Both properties
  are removed when the navbar is destroyed.
- **Above the breakpoint the bar wraps** onto a second row when the menu does not fit, instead of
  scrolling sideways. Below it, an open menu taller than the screen scrolls inside the bar.
- A virtual-scrolling `spark-query-list` gets the screen's height minus the bar's, since the
  window, not `<main>`, is the scroller here.
- Inputs: `title`, `breakpoint` (default `md`), `color` (ng-bootstrap's navbar colour, default
  `body-tertiary`), `themeToggle` (default `true`), `reloadToken`, `flattenSingleUnitGroups` and
  `flattenSingleGroup` (both default `false`).
- Theming: the bar follows `data-bs-theme` through its `color`; there are no `--spark-navbar-*`
  tokens. The main region is the plain page background.

### Choosing between them

`spark new --layout navbar` (or the template's `Layout` choice) starts an app on the navbar; the
default is the shell. Switching later is the frame's element and import; the shared `*sparkLayout*`
slots move as they are. Take the shell when the menu is long (it scrolls in its own sidebar), and the
navbar when it is a few groups that fit a bar, or the app is a public site whose visitors expect a
top menu.

### Sign-in/out re-fetch

The menu tracks the optional `SPARK_AUTH_STATE` token — a `Signal<unknown>` that changes when
the user changes. `withAuth()` supplies it automatically from `SparkAuthService.user`,
so apps using `@mintplayer/ng-spark/auth` get the re-fetch with no wiring. An app with its own
auth stack provides its own signal:

```ts
{ provide: SPARK_AUTH_STATE, useFactory: () => inject(MyAuthService).currentUser }
```

Without a provider the menu is fetched once; `reloadToken` / `reload()` are the manual hatches.

### Without a frame

A host that owns its own layout has two levels to build on:

- `<spark-program-units />` (`@mintplayer/ng-spark/layout/program-units-accordion`): the shell's
  accordion menu on its own — same menu, same auth re-fetch, no frame.
- `SparkProgramUnitsStore` (`@mintplayer/ng-spark/program-units`): the menu as a signal, `groups()`,
  already sorted and rights-filtered. Each entry holds the `unit`, and either a router `route` with
  its `routerLinkActive` options (`active`) or an external `href`; a url that is not http(s) is
  dropped. `<spark-program-unit-label [entry]>` renders a unit's icon and name inside your own link.
  `reload()` re-fetches; `reloadProgramUnitsOn(token)`, called in an injection context, re-fetches
  whenever the token changes.
