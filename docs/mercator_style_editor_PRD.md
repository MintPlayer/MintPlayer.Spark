# Mercator: one place to edit a shape, and the style library in its lists (#811)

PRD and plan in one file. Issue: [#811](https://github.com/MintPlayer/MintPlayer.Spark/issues/811). Branch:
`fix/811-style-editing`. Started 2026-12-08.

Decisions D1–D10 are Claude's, from the evidence below, and open to the owner's override. The ask behind them is the
owner's (2026-12-08): "resolve the fact that at the moment we have an 'Eigenschappen' offcanvas AND 'stijl' modal, which
both do essentially the same thing", and the Linetype list that "only shows the built-ins" for an account that imported
a Pythagoras styles file.

**§7 is a follow-up of 2026-12-09, issue [#815](https://github.com/MintPlayer/MintPlayer.Spark/issues/815):** a fill for
a circle, a polygon and every other closed shape, on the shape's own panel. It is investigated but not built. Q1–Q3 wait
for the owner.

## 1. The problems

1. **The Linetype list never offers the style drawings' line styles.** Styles PRD D21
   (`docs/mercator_styles_symbols_PRD.md:408-414`) lists every linetype a user can have: the drawing's, the built-in ISO
   set, then the style drawings' and the starter's line styles. In the running app (2026-12-08, the owner's account with
   an imported `.lib`), the Properties panel's "Specifiek lijntype" picker lists Continuous, the drawing's ISO05W100 and
   the built-in ISO set, two pages, and none of the library's.
2. **Two UIs edit the same thing.** The Properties panel ("Eigenschappen", an offcanvas) and the Style dialog ("Stijl…",
   a modal with Point, Line and Plane tabs) both set layer, colour, linetype, linetype scale, lineweight and
   transparency. Each has its own worker round trip, change kind, client-object types and tests, so problem 1 had to be
   fixed in two places.
3. **Found on the way: Paste style drops a plane's fill.** Copy style takes a hatch's fill, pattern, shading and
   background colour (`libs/mercator/snap/src/styles.ts:89-97`). Paste style sends them as a `properties` change
   (`drawing-viewer.component.ts:1985`), which the worker applies with `applyProperties` (`view.worker.ts:1018-1019`).
   `applyProperties` has no definition for those four keys (`libs/mercator/snap/src/properties.ts:470-482`; none of
   them is in `GENERAL` or the HATCH rows), so it refuses them. Apply current properties (`:2250`) goes the same way.

## 2. Findings

From three read-only investigations and checks by hand on 2026-12-08, at master `72e34081`. Paths under
`apps/Mercator/Mercator/ClientApp/src/app/viewer/` unless they say otherwise.

**The library (problem 1)**

- **F1 — Nothing loads the library when a drawing opens.** `StyleLibraryService.refresh()`
  (`styles/style-library.service.ts:86-89`) has two callers:
  - the symbol picker (`styles/styles-page.ts:234`);
  - Update from library (`:275`).

  The `'opened'` case (`drawing-viewer.component.ts:3737-3761`) calls `stylesPage.attach()`, which loads nothing
  (`styles/styles-page.ts:79-85`).
- **F2 — The lists are read once.** `StylesPage.linetypes()` reads `library.lineStyles()` when the worker's
  `properties` or `style` answer arrives (`drawing-viewer.component.ts:3923`, `:3935`). It is not read again when the
  library finishes loading.
- **F3 — The Plane tab's patterns have the same defect** (styles PRD D34). `planePatterns()` (`:1320-1325`) returns
  undefined while `patternOptions()` is empty. The built-in lookup is fetched only once library patterns exist (`:1110`).
  The Properties panel never passes patterns at all (`properties-panel.component.ts:46-54`).
- **F4 — The unit test could not see it.** `styles/styles-page.spec.ts:26-35` fakes a library that is already loaded
  (`lineStyles: () => [{ key: 'Starter$Fence' }]`). No E2E test reads a library item from the Linetype or Pattern list.
  `MercatorDraftingStylesTests.cs:158-161` picks pattern index 1 of the lookup, which passes with the bug.
- **F5 — A style drawing saved in another tab is not seen.** No BroadcastChannel carries styles. The other tab saves
  when it is hidden (`drawing-viewer.component.ts:1198-1202`), so this tab becoming visible again is the moment to look.
- **F6 — A refresh is cheap.** The service is root-scoped and keeps each drawing by its `modifiedAt` stamp
  (`style-library.service.ts:82`, `:104-109`). A refresh with nothing changed is one GET of the drawing list.

**The two UIs (problem 2)**

| | Properties panel | Style dialog |
|-|-|-|
| Files | `properties-panel.component.ts/.html`, `shape-object.ts` | `style-dialog.component.ts/.html`, `style-objects.ts` |
| Opened by | Ctrl+1 (`toggleProperties`), command `properties` (PR), shape menu, Properties tool window | command `styleDialog` (Ctrl+K in the Pythagoras preset), shape menu "Stijl…" |
| Type(s) | `MercatorShape` | `MercatorPointStyle`, `MercatorLineStyle`, `MercatorPlaneStyle` |
| Worker request | `properties` → `selectionProperties` / `currentProperties` (`view.worker.ts:1070-1086`) | `style` → `styleRows` + boundary entities (`view.worker.ts:1092-1110`) |
| Change | `{ kind: 'properties', changes: [one] }` per field (`:1784`): one undo step per field | `{ kind: 'style', changes: StyleChanges }` on OK (`:1964`): one undo step for all tabs |
| Only here | geometry and text rows, thickness, comment; follows the selection; the current properties and the drawing scale with nothing selected | per-kind tabs; the plane's fill, pattern, shading, background colour; the plane's Border; the point symbol button |
| Shared | layer, colour, linetype, linetype scale, lineweight, transparency, a hatch's pattern scale and angle | the same |

- **F7 — The two already share their machinery.** Both load and save through `loadRows`, `referenceOptions`,
  `refreshRows` and `rowChanges` (`shape-object.ts:117-233`). The plane's Fill and Border groups are attribute
  prefixes (`style-objects.ts:51-52`), which those functions take (`prefixes` parameter). So `MercatorShape` can carry
  them with no new mechanism.
- **F8 — No document says the two should stay separate.** The dialog came from the owner's ask on PR #751 (2026-12-04,
  `docs/mercator_PRD.md:6396-6420`). §5.55's D72 and D77 (`:6703`, `:6708`) make the two share their mode groups and
  colour renderers. Point-on-shape D12 and D23 (`docs/mercator_point_on_shape_PRD.md:343`, `:448`) moved Match
  properties and Update from library into the Properties tool window, and left the dialog to its key and menu.
- **F9 — Pythagoras has one place, with tabs.** Its help, `C:\Program Files\Pythagoras 2025\Manuals\edit_attributes.htm`
  ("Bewerk kenmerken"), read 2026-12-08:
  - It is one dialog box.
  - The "Alle Objecten" tab is there only "als er objecten van meerdere types geselecteerd staan". It holds the general
    properties: colour, layer, comment, level.
  - Then there is one tab per object type (Punt, Lijn, Polygoon, Tekst, …), and Data and Info tabs.
  - `default_attributes.htm` gives the defaults of new objects in the same layout.
- **F10 — `kind: 'style'` is the per-kind path, and stays useful.**
  - `applyStyle` (`libs/mercator/snap/src/styles.ts:319-333`) applies a target's changes only to entities of that kind,
    and the Border's to the planes' boundary entities (`view.worker.ts:989-1031`).
  - It already handles a hatch's fill (`applyFillChanges`, `styles.ts:234-271`).

**Entry points**

- **F11 — The commands and keys:**
  - `styleDialog`: `viewer-commands.ts:76`, run at `drawing-viewer.component.ts:2225-2227`. Bound to Mod+K in the
    Pythagoras preset (`libs/mercator/core/src/keymap-presets.ts:69`). Listed in `WHEN` as idle (`:114`) and in
    `GESTURE_COMMANDS` (`:132`).
  - The shape menu's "Stijl…" item: `drawing-viewer.component.html:16`.
- **F12 — A saved keymap that binds a removed command does nothing.** `runCommand` returns when the registry has no such
  id (`drawing-viewer.component.ts:2167-2169`). `resolve` keeps the binding (`libs/mercator/core/src/keymap.ts:336-348`).

## 3. Spikes

| | Question | Result |
|-|-|-|
| S1 | Why does the Linetype list miss the library? | F1, F2. Reproduced in the running app on 2026-12-08: the picker lists only the drawing's own and the built-in linetypes. |
| S2 | Does Paste style keep a plane's fill? | No, by reading the code (problem 3). M2's red test proves it before the fix. |
| S3 | Can one form hold the dialog's Plane and Border groups? | Yes: F7. |
| S4 | What is Pythagoras' model? | One dialog, an "all objects" tab for mixed selections, a tab per type (F9). |
| S5 | A JSON-only type's edit: what does CI's model check need? | Open, answered in M4: run `--spark-synchronize-model` and `--spark-verify-model` (spark client objects PRD D7: "after an edit, `--spark-synchronize-model` re-stamps their hash"). |
| S6 | What happens to a user's saved binding of the removed command? | It does nothing (F12). |

## 4. Decisions

- **D1 — The Properties panel is the one place to edit a shape. The Style dialog goes.**
  - **Why the panel:** it does everything the dialog does but four things, and those four move into it (D2–D5). The
    reverse is not true:
    - The panel follows the selection and stays open beside the drawing (`properties-panel.component.html:1`: no
      backdrop, no Escape).
    - It edits geometry, text, thickness and comment.
    - With nothing selected it shows the current properties and the drawing's scale.
  - **Rejected: keep the dialog and take the style rows out of the panel.** Style would sit in a modal that hides the
    drawing, geometry in the panel. That is still two places to learn.
  - **Rejected: keep both, on one shared component.** One codebase, but still two places in the UI, and the owner's ask
    is the UI.
- **D2 — Tabs, as Pythagoras has them (F9).**
  - **When tabs show:** the selection holds shapes of more than one kind. The kinds are point, line, plane and other.
    Other is a shape with no style kind: text, an insert that is not a symbol, a dimension.
  - **The tabs:** "Alle objecten (n)" first, then one per kind present: Punt, Lijn, Vlak, Overige, each with its count.
  - **One kind, no tabs.** That is the common case: one form, as the panel is today.
  - **Each tab is the same `MercatorShape` form, over that kind's shapes:** the general rows, plus that type's rows when
    they are all one type.
  - **Where an edit goes:**
    - In "Alle objecten", to every selected shape (`kind: 'properties'`).
    - In a kind's tab, only to that kind's shapes (`kind: 'style'`, `changes[kind]`).
    - `StyleTarget` gains `other`, so the Overige tab has a target. `applyStyle` maps a shape with no style kind to it.
  - **Rejected: no kind tabs, only "all".** That drops the owner's per-kind design of §5.54 ("tab for
    point/line/plane"), and Pythagoras' too.
- **D3 — The plane's fill and Border join `MercatorShape`.**
  - **The attributes:** Fill, Pattern, Shading and Background colour (`FillFill`, `FillPattern`, `FillShading`,
    `FillBackgroundColor`) in a Fill group. The `Border…` mode groups go in a Border group. Both are copied from
    `MercatorPlaneStyle.json` with new ids.
  - **When they show:** the rows come from the worker. The fill rows show over the hatches among the shapes
    (`fillRow`, `styles.ts:220-226`).
  - **The Border:** it shows when those planes have boundary entities. When they have none it shows read-only and
    empty, with the "no border" note (`showNoBorder`, `style-objects.ts:58-67`, moves to `shape-object.ts`).
  - **The Pattern list:** the built-in patterns and the style drawings' (D34). It is now given to the panel too, which
    fixes F3's second half.
- **D4 — The point symbol moves to the panel.** When the form's shapes are points (one kind, or the Punt tab), the
  panel shows the drawing's point display mode and the Symbol button. That button is the dialog's Point tab's
  (`style-dialog.component.html:21-26`).
- **D5 — Each field commits when it is changed, one undo step per field.** That is the panel's rule
  (`docs/spark_client_objects_PRD.md`, D12).
  - The dialog's "OK writes every tab as one undo step" (§5.55 D71) goes with the dialog.
  - **Rejected: an OK button in the panel.** It would break the live edit every other panel row has (§5.38) and the
    tests built on it.
- **D6 — The entry points.**
  - **The shape menu's "Stijl…" goes.** Its "Eigenschappen" item stays.
  - **The `styleDialog` command goes.**
  - **`properties` takes its place:**
    - the Pythagoras preset's Mod+K;
    - its spot in `GESTURE_COMMANDS`, where a gesture on a shape selects that shape and opens the panel;
    - `WHEN` idle.
  - **A user's saved binding of `styleDialog` does nothing (F12).** Mercator keeps no backward compatibility while it is
    a preview (the owner, `feedback_no_backward_compat_preview`).
- **D7 — The library loads with the drawing, and the lists follow it.**
  - **When it loads:** `StylesPage.attach()` (the `'opened'` case) refreshes the library. So does the tab becoming
    visible again (F5).
  - **The lists follow it:** the Linetype list and the Pattern list are computed from the library's signals, so they
    change when it loads.
  - **Rejected: refresh before each list read.** That is one GET of the drawing list per selection change (F6).
  - **Rejected: a BroadcastChannel for styles.** It is more than #811 needs. A save in another tab arrives when that
    tab hides (F5), and this tab looks when it shows again.
- **D8 — A `properties` change applies a hatch's fill.**
  - **What changes:** the worker's `properties` branch applies a change through `applyShapeChanges` (snap,
    `styles.ts`), which:
    - sends a hatch's fill keys through `applyFillChanges`;
    - sends the rest through `applyProperties`, as before.
  - **What it fixes:** Paste style, Apply current properties and the panel's "Alle objecten" fill rows.
  - **Evidence:** a red test first (M2).
- **D9 — What goes:**
  - `style-dialog.component.*` and `style-objects.ts`;
  - the `MercatorPointStyle`, `MercatorLineStyle` and `MercatorPlaneStyle` types, with their rights in `security.json`
    and their labels in `translations.json`;
  - the `style` request and answer;
  - `styleRows` / `StyleRows`.

  `applyStyle` and `kind: 'style'` stay: they are the tabs' edits (F10).
- **D10 — The worker's `properties` answer gains what the dialog's had:**
  - the rows per kind, when there is more than one;
  - the Border rows (`BORDER_KEYS` over the boundary entities) and the count of planes without a border;
  - the drawing's point display mode;
  - the selection's one kind, or null with none or several (`kind`). The panel needs it for D4: with one kind there are
    no tabs, so the rows alone would not say the shapes are points.

Taken while building it:

- **D11 — Pattern scale and pattern angle move from the Geometry group to the Fill group.** They are the hatch's fill,
  as the dialog's Plane tab showed them; beside Fill and Pattern they read as one group. Their attribute names and rows
  are unchanged (`PatternScale`, `PatternAngle`), so `properties-model.test.ts` needs nothing for them.
- **D12 — The Fill's colour is the shape's own `Color`, not a `FillColor…` group.** `MercatorShape` already has the
  colour, transparency and their modes in General, and a hatch's colour is its fill's. The dialog's `FillColorMode`,
  `FillColorIndex`, `FillTrueColor` and `FillTransparency…` were the same rows under another name; they are not copied.
  Only `FillFill`, `FillPattern`, `FillShading` and `FillBackgroundColor` are new, plus the Border's ten.
  - **Amended by D18 (§7, proposed 2026-12-09):** on a closed shape, General's colour is the outline's, so its fill's
    colour needs rows of its own. Over hatches alone, D12 stands.
- **D13 — "Alle objecten" shows the Fill and the Border too, when the selection holds planes.** Its Fill rows go to
  every shape as a `properties` change, where only the hatches take them (D8); its Border goes to the planes' boundary
  entities, as the Vlak tab's does (target `border`). The alternative, hiding them from "all", would make a user switch
  tabs for the one plane in a mixed selection.
- **D14 — A mode and then its field are two undo steps.** The form commits each field (D5): choosing "Index colour"
  writes the default index, 7, and the swatch writes the chosen one. The E2E tests that undo a colour set this way undo
  twice. Merging the two would need the form to hold a mode back until its field is set, which the panel's other rows
  do not do either (§5.38).
- **D15 — The E2E tests close the panel with Ctrl+1 before the next press on the canvas.** The panel has no backdrop
  and stays open (D1), and on the desktop's 1280 px it covers the drawing's right side, where the styles test's plane
  is. Playwright's press waits until nothing covers its point, so an open panel would time it out.

## 5. Plan

| | Milestone | Tests | Status |
|-|-|-|-|
| M0 | Issue #811, this PRD, the branch | — | Done |
| M1 | The library loads with the drawing and on a visible tab; the Linetype and Pattern lists follow it (D7) | Unit, red first: the list gains a library line style that loads after it was built; `attach()` refreshes the library | Done |
| M2 | A `properties` change applies a hatch's fill (D8) | Unit (snap), red first: a hatch's fill keys under `applyShapeChanges` | Done |
| M3 | Snap and worker: rows per kind, Border rows, the `other` target, the answer of D10 | Unit (snap): `kindRows` and `applyStyle` with `other` | Done |
| M4 | `MercatorShape` gains Fill and Border; `shape-object.ts` loads them; the three style types go (D3, D9); model re-stamped (S5) | Unit: `properties-model.test.ts`; `--spark-verify-model`, `--spark-verify-security` | Done |
| M5 | The panel's tabs and point symbol; the dialog, its command and its menu item go; Mod+K and the gesture (D2, D4, D6) | Unit: keymap presets; the Nx app build | Done |
| M6 | E2E: the dialog's tests drive the panel; a new test picks a starter line style from the Linetype list | E2E on CI | Written |
| M7 | The older docs marked superseded (§5.54, §5.55 D70/D71, styles PRD D21/D28/D34, shortcuts PRD Ctrl+K and D28); push, pull request, queue | CI | Docs done |

Order: M1 and M2 are independent. M3, M4 and M5 build on each other. M6 needs M5's selectors.

**Test runs (CLAUDE.md, "Running the test suites"):**

- Locally: the unit tests this change touches, once, at the end of M5. The Mercator Nx build runs once too.
- The E2E and the sweep are CI's.

## 6. Log

- **2026-12-08:** M0. Issue #811 created; three read-only investigations (the library, the two UIs' code, their
  documented decisions); F1–F12 and S1–S6 written; D1–D10 taken.
- **2026-12-08:** M1–M7 built; D11–D15 taken on the way.
  - **Red first.** The characterization test found Paste style's dropped fill: `applyProperties` returns `fill` as refused.
    `applyShapeChanges` then made the 19 red snap cases green, 37 of 37 in the two style test files.
  - **S5 answered.**
    - `--spark-synchronize-model` re-stamped `modelHashes.json`. The three style types left it, and `MercatorShape`'s
      hash moved.
    - `--spark-synchronize-security` dropped the six rights from `securityPosture.txt`. `--spark-verify-security`
      passes.
    - Both ran with `--no-build` beside the owner's running host: no C# changed, and the Spark command returns before
      `UseSpa`, so no second dev server starts.
  - **A finding older than #811: `--spark-verify-model` fails on Mercator.**
    - The cause is `MercatorShape`'s refresh triggers: `ColorMode` and the other modes, and now `FillFill` and the
      Border modes. No C# `MercatorShapeActions.OnRefreshAsync` implements them; the client object's `onRefresh` does.
    - The check does not know client objects (`SparkDevelopmentExtensions.VerifyRefreshTriggersAreImplemented`).
    - CI's "Verify Spark models are in sync" step does not run Mercator. Left as it was.
  - **Local checks, once at the end:**
    - snap: `properties-model.test.ts` and the style tests;
    - core: keymap and commands, 85 tests;
    - `tsc` over snap and core;
    - the Mercator Nx build and its unit tests, 31 files and 223 tests;
    - the E2E project's build.

    The Angular build and tests ran in a separate worktree, so the owner's dev server and its `.angular/cache` stayed
    untouched. The E2E tests themselves are CI's.
  - **The point-on-shape PRD's mention of the style dialog stays.** It is that PRD's inventory of the time, not a
    decision.
- **2026-12-09: the follow-up of §7.**
  - **The owner's report:** a circle or a polygon still has no fill style or fill colours in the panel.
  - **The investigation:** three read-only investigations, checked by hand at master `f06e3942`:
    - the panel's rows;
    - the HATCH model, the renderer and the Plane command;
    - the decisions in the docs, and Pythagoras' help.
  - **Written:** F13–F25, S7–S9, Q1–Q3, and the proposals D16–D22 with milestones M8–M14. Nothing is built.

## 7. Follow-up: a fill for a circle, a polygon and every other closed shape (2026-12-09)

The owner (2026-12-09), after #811 merged: "For shapes like a circle/polygon/..., I still don't see an option in the
styling offcanvas that allows the user to pick a fill-style and fill-colors." This is #771's ask again. The styles PRD
quotes it at `docs/mercator_styles_symbols_PRD.md:32`: "I don't think the user can set the fill-style for a plane
(polygon, circle, ellips, ...)".

**Status:** investigated, not built. The decisions D16–D22 are Claude's proposals. Q1–Q3 are the owner's, and wait for an
answer before M9.

### 7.1 Findings

Paths under `apps/Mercator/Mercator/ClientApp/src/app/viewer/` unless they say otherwise, at master `f06e3942`.

**Why the panel has no fill for a circle**

- **F13 — Only a HATCH has Fill rows.**
  - `fillRow` keeps the hatches among the shapes. With none, it gives no row (`libs/mercator/snap/src/styles.ts:225-227`).
  - The HATCH rows (pattern scale and angle) also test for a hatch (`libs/mercator/snap/src/properties.ts:366-371`).
  - `loadRows` hides an attribute that has no row (`shape-object.ts:144-146`). So the Fill group never shows for a
    circle.
- **F14 — A closed shape is a line.**
  - `styleKindOf` makes a circle, an ellipse, a polyline and a spline `'line'`, closed or open
    (`libs/mercator/snap/src/styles.ts:69-88`).
  - A fill key sent to one is refused (`libs/mercator/snap/src/properties.ts:473`).
  - `styles-plane.test.ts:197-199` pins this.
- **F15 — That is the design, not a broken check.**
  - Styles PRD F2 (`:112-113`): "A closed polyline, circle or ellipse is a line, with no fill".
  - Styles PRD D7 (`:329-340`, the owner's Q6): a plane is an associative HATCH, made by the Plane command, and "a click on
    a circle makes it a plane".
  - So a circle gets a fill only through the Plane command, and nothing on the circle's panel leads there. The owner did
    not find it.

**What already exists**

- **F16 — A closed shape becomes a plane in one call.**
  - Three snap functions make the associative hatch of a closed source, in a given fill:
    - `planeSourceOf` (`libs/mercator/snap/src/plane.ts:50-60`);
    - `wholeLoop` (`:171-177`);
    - `hatchFromDraft` (`:224-237`).
  - The Plane command uses them when a closed shape is clicked (`:329-334`).
  - The worker adds the hatch and registers MERCATOR_STYLE in one command (`addPlane`, `view.worker.ts:791-814`).
- **F17 — An ellipse or a spline cannot be a plane in the app.**
  - **On the page:** the plane sources leave out every shape drawn in chords, ellipses included (`plane-host.ts:22-28`).
  - **In snap:** an ellipse becomes 128 chords, and a spline gives no source (`libs/mercator/snap/src/plane.ts:47-59`).
  - **The edges:** `edgeOf` writes line and arc edges only (`plane.ts:243-260`). The model also has elliptic-arc and
    spline edges (`libs/mercator/cad/src/generated/entities/hatch.ts:15-75`), and the renderer draws all five
    (`libs/mercator/render/src/draw.ts:834-935`).
- **F18 — A shape's planes can be found.**
  - Mercator writes no reactors.
  - `withAssociates` still finds the associative hatches that name a handle: it searches the cells that meet the changed
    entities' boxes (`view.worker.ts:822-862`, the search at `:841`).
  - The properties answer can search the same way. S7 measures what that costs.

**The colours**

- **F19 — A fill has two colours today, as in Pythagoras.**
  - The pattern or the solid is drawn in the hatch's own colour (#811 D12; `applyPlaneFill`,
    `libs/mercator/snap/src/styles.ts:176`).
  - The background colour is `FillBackgroundColor`, kept as MERCATOR_STYLE xdata `background` (`styles.ts:115-128`). The
    renderer draws it as an opaque solid under the pattern (`libs/mercator/render/src/draw.ts:900-901`, `:950-954`).
  - On a lone hatch, General's colour is the fill colour, so D12 holds there. On a circle, General's colour is the
    outline's, and its fill's colour needs a row of its own.
- **F20 — The background colour is Mercator's alone.**
  - Styles PRD D34 gives it as "DXF group 63, AutoCAD's HPBACKGROUNDCOLOR". That is not what was built.
    - The model has no such field (`libs/mercator/snap/src/styles.ts:115-118`).
    - The DXF reader reads group 63 only as a gradient's colour
      (`libs/mercator/cad/src/generated/io/dxf/dxfentityreader.ts:1064-1067`).
  - So AutoCAD and Pythagoras never see a background colour that Mercator sets, and Mercator never shows one that AutoCAD
    set. S8 finds where AutoCAD keeps it.
- **F21 — Gradients are read but never drawn.**
  - The model keeps a hatch's `gradientColor` and its colours (`libs/mercator/cad/src/generated/entities/hatch.ts:113-129`).
  - `libs/mercator/render/src` never mentions gradients, and no row sets one.
  - Pythagoras has no gradients (F24).
- **F22 — Shading and Transparency write the same field.**
  - Shading is a solid at transparency 100 − level (styles PRD D36; `libs/mercator/snap/src/styles.ts:178`).
  - General's Transparency row writes the same field.
  - So setting Transparency on a shaded plane changes its shading. No document says which one wins.
- **F23 — The current fill style has no row.**
  - A new plane takes the fill of the user's current style (`planeFillOf`, `plane-host.ts:56-72`).
  - Only Take current properties from a plane sets that style (`drawing-viewer.component.ts:2237-2240`).
  - With nothing selected, the panel shows four rows, all read-only: layer, colour, linetype and lineweight
    (`currentProperties`, `libs/mercator/snap/src/properties.ts:428-447`).

**Pythagoras** (its help in `C:\Program Files\Pythagoras 2025\Manuals\`, read 2026-12-09)

- **F24 — The fill belongs to the polygon object.**
  - **The object:** a *polygoon* is an object of its own, built over points, lines and arcs. A click on a circle makes
    one (`polygons.htm`, `polygon4.htm`).
  - **Where its fill is set:** the Polygoon tab of Bewerk kenmerken (`polygon_page.htm`, `edit_attributes.htm`). The
    fields:
    - patroon: geen, horizontaal, ±45°, kruis, the *bies* variants, 100/75/50/25/12 % inkleuring, or a library or
      document pattern;
    - schaalfactor, rotatie, houd horizontaal and rand;
    - **one Kleur and an Achtergrond**.
  - **No transparency** on that tab.
  - **Patterns are for polygons only:** "Patronen bijvoorbeeld kunnen enkel geselecteerd worden voor polygonen"
    (`graphical_attributes.htm`).
  - **The defaults** are on the Polygoon tab of Standaardinstellingen (`default_attributes.htm`).
  - **DWG export** writes a HATCH, or an anonymous block when that fails (`export_autocad_drawing.htm`).

**Stale lines in the docs**

- **F25 — The fill colour is described as the plane's own in two older places.**
  - **Styles PRD D34** still lists a fill colour and a transparency of the plane's own.
  - **The main PRD's D72** (§5.55) names "the plane's Fill and Border colour".
  - **#811 D12** replaced that fill colour with the shape's own colour.
  - Both places are marked in this edit.

### 7.2 Spikes

| | Question | How |
|-|-|-|
| S7 | How long does it take to find the planes of the selected closed shapes on every selection change, on the densest survey, for 1 shape and for 2,000? | Time F18's cell search in the worker. Above 50 ms at 2,000 shapes, keep an index from boundary to plane in the worker instead. |
| S8 | Where do AutoCAD and Pythagoras keep a hatch's background colour, in DXF and in DWG? | Two sample files: a hatch with a background colour from AutoCAD, and Pythagoras' DWG export of a polygon with an Achtergrond (from the owner's `.pyt` files). Read both with our reader and with ezdxf. |
| S9 | Does an associative hatch with an elliptic-arc or spline edge regenerate, export and reopen? | Red tests in snap, the DXF round trip, and CI's ezdxf and LibreDWG audit. |

### 7.3 Questions for the owner

| | Question | Recommended |
|-|-|-|
| Q1 | Where does a circle's fill live? | In its associative plane, shown and made on the circle's own panel (D16). |
| Q2 | Should fills also offer AutoCAD's two-colour gradients? | Not in this piece. Pythagoras has none, and the fill colour and background colour are already the two colours (F19, F24). Gradients get an issue of their own. |
| Q3 | Do Copy, Mirror, Array and Erase of a filled shape take its plane along? | Yes (D22). |

### 7.4 Decisions (proposed)

- **D16 — A closed shape's fill is its plane, and the shape's panel shows it (Q1).**
  - **Closed shapes:**
    - a circle;
    - a closed polyline, so POLYGON's result too;
    - a whole ellipse;
    - a closed spline.
  - **Its plane:** an associative hatch whose outer loop names that shape alone. A plane whose outline runs over several
    shapes, such as one the Plane command made over lines, is not any one shape's fill. It stays on its own panel.
  - **The plane stays an associative HATCH** (styles PRD D7, the owner's Q6). DWG and DXF know that entity, and
    Pythagoras' own export writes it (F24).
  - **Rejected: a fill property on the shape itself.**
    - AutoCAD and Pythagoras would see no fill.
    - The renderer, the snaps and the export would have two kinds of fill to handle.
  - **Rejected: a "make a plane" button that runs the Plane command.** It keeps the fill out of the panel, and the panel
    is where the owner asked for it.
- **D17 — The Fill rows on a closed shape.**
  - **The rows:**
    - Fill: None, Solid, Pattern or Shading;
    - Pattern, Shading, Pattern scale and Pattern angle;
    - Fill colour and Background colour (D18).
  - **A shape with no plane yet:**
    - Fill reads None.
    - Choosing Solid, Pattern or Shading makes the plane (F16) with the rows' values, on the shape's layer.
    - That is one undo step.
  - **A shape with a plane:** the rows read and write that plane. With several closed shapes selected, each has its own
    plane.
  - **None on a shape that has a plane:**
    - It sets the plane's fill to None (styles PRD D34).
    - The plane stays, as an object of its own, with its area, comment and Border. Pythagoras' polygon with pattern
      *geen* stays too.
    - Erasing the plane removes it.
  - **Rejected: None erases the plane.** It would erase what the Plane command made, comment included, from the panel of
    a shape the user did not erase.
  - **Where the rows show:** wherever the form's shapes include a closed shape. That is the one-kind form, the Lijn tab,
    and "Alle objecten", by D13's rule.
- **D18 — A fill's colours are the Fill colour and the Background colour.** This amends D12.
  - **Fill colour:**
    - A mode group, `FillColorMode`, `FillColorIndex` and `FillTrueColor`: ByLayer, ByBlock, Index or True colour, as
      in the main PRD's D72.
    - It shows when the form's shapes include a closed shape.
    - It sets the colour of their planes, and of any hatches selected with them.
  - **Over hatches alone, D12 stands:** General's colour is the fill colour, with no second row.
  - **A new plane starts in the shape's colour,** so a red circle fills red. After that, changing one colour leaves the
    other as it is.
  - **Background colour:** `FillBackgroundColor`, as today, now also over closed shapes.
  - **The fill has no transparency of its own:**
    - Pythagoras has none (F24).
    - Shading is the half-tone (styles PRD D36).
- **D19 — Shading owns its plane's transparency (F22).**
  - While a plane's Fill is Shading, its Transparency rows do not show, on the plane's own panel or through its shape.
  - Leaving Shading for Solid or Pattern sets the plane's transparency back to ByLayer, so the half-tone does not stay
    behind. M9 first tests what `applyFillChanges` does today.
- **D20 — An ellipse or a closed spline bounds its plane with its own curve (F17).**
  - A whole ellipse gives one elliptic-arc edge, and a closed spline one spline edge.
  - The panel's route runs in the worker, which holds the entity, so the page's chord filter (`plane-host.ts:22-28`) is
    not in the way.
  - The Plane command still cannot pick an ellipse or a spline: the page would need to know an entity's type, and this
    piece does not add that.
- **D21 — The background colour goes where AutoCAD reads it (S8).**
  - The writer writes it there and the reader reads it, so a background colour survives in both directions.
  - Styles PRD D34's "DXF group 63" is struck (F20).
- **D22 — A shape's plane goes along with the shape (Q3).**
  - Copy, Move, Mirror, Rotate, Scale, Array and Erase take the planes of the closed shapes they are given, as if those
    planes were selected too.
  - **Today:** Erase leaves the plane behind, detached (styles PRD D35, AutoCAD's way), and Copy leaves it out.
  - **Rejected: AutoCAD's way, D35 as it stands.** The panel shows the fill as the shape's own (D16), so a copy without it
    would look like a bug.
  - Only a plane that belongs to one shape (D16) goes along. A plane over several lines keeps D35.
- **Left out: the current fill style (F23).**
  - The panel's current rows are read-only by #761 §4.4's design, and Take current properties sets them.
  - Whether the owner wants a row for it is a separate question.

### 7.5 Plan

| | Milestone | Tests | Status |
|-|-|-|-|
| M8 | The owner answers Q1–Q3; issue #815; the branch `feat/mercator-closed-shape-fill` (this PRD's update is its first commit), as a draft pull request | — | Issue and branch made; the work is parked (the owner, 2026-12-09) |
| M9 | Snap: `closedShapeOf`, a shape's plane, Fill rows over closed shapes, `applyShapeChanges` makes or edits the plane (D16, D17, D19); ellipse and spline edges (D20) | Unit, red first: a circle's rows list Fill; choosing Solid makes one associative hatch; an ellipse's plane has one elliptic-arc edge and follows a move (S9) | Open |
| M10 | Worker and protocol: the properties answer finds the shapes' planes (S7 first); the change makes the plane in one command with its application id | Unit (snap); S7's timing written here | Open |
| M11 | `MercatorShape`: the Fill colour group (D18) and D19's rule. Synchronize the model, then add the translations (en, fr, nl) and the layering golden in the same commit | `properties-model.test.ts`; the Nx app build | Open |
| M12 | S8, then the background colour in the DXF and DWG readers and writers (D21) | Round-trip tests; CI's ezdxf and LibreDWG audit | Open |
| M13 | D22, if the answer to Q3 is yes | Unit: copying and erasing a filled circle | Open |
| M14 | E2E: fill a circle solid from its panel, then with a pattern and a background colour, and undo; fill a closed polyline. Mark the older docs; push; open the pull request | E2E on CI | Open |

Order: M8 first. M9 and M12 are independent of each other. M10 needs M9, M11 needs M10, and M14 needs M11.
