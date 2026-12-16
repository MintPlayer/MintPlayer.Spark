# PRD and plan: Lasso select, and Select, Lasso and Pan in the Navigate window (#760)

**Status (2026-12-05):** built, in pull request #765 (branch `feat/760-mercator-lasso-select`), one for the whole of
#760. Decisions D1–D9 (§3) are the owner's; D10–D22 are Claude's, taken from the evidence below and open to the owner's
override. M0–M6 are done (§6). S1 and S2 are closed, and so is S3's emulated half. The only open item is the owner's
look on their own phone (S3).

This file is both the PRD and the plan. It amends `docs/mercator_PRD.md` §5.53 (Select and Pan in the top bar, the
touch toggles beside them, a phone's front tab) and §5.37 (the shapes a selection takes). Those sections get a pointer
here when the work lands.

## 1. Goal

Issue #760, the owner (2026-12-05):

> The first 3 items/tools in the "Navigate" panel should be:
> - Select (rectangular select)
> - Lasso select (a new tool)
> - Pan: currently lives in the bottom bar, but should be moved to the Navigate panel - and instead of the
>   4-arrows-pointing-outward icon it should be a hand icon
>
> In the Modify panel, there's also a "Move" tool with 4-arrows-pointing-outward icon, that one can remain where it is,
> and keep its icon

So:
- **A new Lasso select tool:** a freehand loop with a mouse, and a polygon of taps with a finger (D3, D4).
- **Select, Lasso and Pan lead the Navigate window** and leave the toolbar (D1).
- **Pan's icon is an open hand,** as Pythagoras' is (F8, D8). Move keeps `arrows-move`.

## 2. Findings

Three investigators ran on 2026-12-05: where Select and Pan live, the selection's geometry, and AutoCAD's, Pythagoras'
and touch apps' conventions with the icon sets. Pythagoras' help was read by hand. Line numbers are at master
`6579d6cfc`. **[A]** marks a fact an investigator reported that was not re-read by hand. `app/` is
`apps/Mercator/Mercator/ClientApp/src/app/`, and DV is `app/viewer/drawing-viewer.component.ts` (DVH its `.html`).

### F1 — Select and Pan are in the toolbar, which a drawing opens in the top tray

- **The pair** (`data-viewer-pointer`) is in `#topBar` (DVH:178-241). While Select is armed, the groups toggle
  (`data-viewer-group-selection`) follows it, then the touch-only Add and Remove (`data-viewer-touch-select`, hidden by
  `@media (pointer: fine)`, `drawing-viewer.component.scss:394`).
- **The editor puts `#topBar` in the toolbar pane** (`app/editor/editor.component.html:10-15`), and `defaultToolLayout`
  puts that pane in the top tray (`app/editor/tool-windows.ts:193-198`). The issue's "bottom bar" is the toolbar
  wherever the owner's saved layout keeps it. By default it is at the top.
- **The dev-only lab** passes `[editable]="false"` (`app/lab/view-bench.component.ts:45`) [A], so it never showed them.

### F2 — Select and Pan are a remembered choice, and commands too

- **`pointerTool`** (DV:501) is `'select' | 'pan'`, set by `choosePointer` (DV:1134).
- **`pointerArmed`** (DV:599-603) is null while another tool runs. It is Pan in a tab that only views, and the
  remembered choice otherwise. So a drafting tool that ends gives back the pointer tool the user chose.
- **`select` and `pan` are registry commands** (`app/viewer/viewer-commands.ts:53-54`, group `view`; Pan's alias is
  `P`).
  - Pythagoras' preset binds Pan to Mod+H, AutoCAD's binds only `P`, and `select` has no key in either
    (`libs/mercator/core/src/keymap-presets.ts:45, 55, 73`) [A].
  - `runCommand('pan')` toggles back through `panToggled` (DV:1715).
- **The touch Add and Remove are not commands:** they are the `touchSelect` signal (DV:503) and `toggleTouchSelect`
  (DV:1142).

### F3 — A tool window's palette holds commands only

- **A palette** takes `tools: ViewerCommand[]` (`app/editor/tool-palette.component.ts:27`). A button is pressed when
  `state().active === tool.id` (`tool-palette.component.html:9`), and its icon is `tool-<id>` (`:14`).
- **`toolState.active`** is a drafting or measuring tool, or `zoomWindow` (DV:586-594) [A]. It cannot be the pointer
  tool, because `pointerArmed` reads it. Pressed modes need a state of their own.
- **The palette disables what `needsEditing` says** (`tool-windows.ts:103`). `select`'s group is `view`, so nothing
  would disable it in a tab that only views.
- **Navigate holds 9 tools** (`tool-windows.ts:58-71`): zoom in, zoom out, zoom window, zoom extents, layers,
  properties, hide, isolate and unisolate. A palette row is 6 wide (`MercatorDraftingTests.cs:804-827` checks it) [A].

### F4 — A phone shows Draw in front

Below `WIDE_DOCK` (992 px), the five windows are one stack of tabs below the drawing, with `NARROW_FRONT = 'draw'` in
front (`tool-windows.ts:183`).

### F5 — How a window selection is computed

- **The selection runs on the page, not in the worker.** The worker packs each cell's snap primitives (`packSnaps`,
  `libs/mercator/snap/src/cell-snaps.ts:50`) [A], and the page keeps each cell's in a Flatbush [A].
- **The path:** `windowDrag` (DV:1162) → `SelectionSet.drag` (`selection.ts:117`) → `SnapCellSet.select` →
  `CellSnaps.select(window, crossing, hidden)` (`cell-snaps.ts:128-150`). It searches the tree by the rectangle, then
  tests each index item (a run of up to 32 primitives [A]):
  - **A window** needs the item's box inside the rectangle (`boxInside`, `selection.ts:246`). An entity is found when
    all its items are.
  - **A crossing** needs the box inside, or any primitive crossing the rectangle (`crossesRect`, `selection.ts:253`).
- **For a rectangle, "the item's box is inside" is exact. For a concave lasso it is not:** a box can poke out of the
  loop while every primitive lies inside it. The lasso needs a per-primitive test wherever a box straddles the loop's
  edge.
- **Every entity reaches the test as points, segments and arcs** [A]:
  - ellipses and splines as chords;
  - a hatch as its loop edges only, so a lasso inside a hatch's interior touches nothing, as a crossing rectangle
    does today;
  - text as its glyph box and insertion point;
  - inserts and dimensions as their contents and insertion point.
- **Raster cells hold no primitives,** so nothing in them can be selected, as now [A].
- **Hidden layers** are filtered while decoding (`layerFilter`). Locked layers are filtered nowhere [A].

### F6 — There is no polygon query, but some pieces exist

- **No WPolygon, CPolygon or Fence.** `SelectRequest` (`libs/mercator/snap/src/command-session.ts:111-117`) has a
  prompt, `single` and `fresh`, and `CommandSession.drag` takes a rectangle [A].
- **`insideWindow(polygon, point)`** (`libs/mercator/snap/src/more-modify.ts:288`) is an even-odd point-in-polygon test
  written for STRETCH.
- **`segmentIntersection` and `lineCircleIntersections`** are in `libs/mercator/core/src/geometry.ts:174, 187` [A].
- Nothing clips a polygon, or tests a segment against one.

### F7 — The gestures carry a rectangle, not a path

- **`PressKind`** is `'pan' | 'window' | 'grab'` (`libs/mercator/render/src/gestures.ts:84`). **`DragCallback`** gets
  `from`, the current point and `done` (`:90`), on every pointermove [A]. Nothing reads `getCoalescedEvents`, and
  nothing simplifies a path [A].
- **`pressKind`** (DV:1151):
  - a finger always pans;
  - at a command's multi-select prompt, a mouse draws a window;
  - with Select armed, a press on a grip or a node grabs it, and a press anywhere else draws a window.
- **The rectangle** is an SVG `<rect class="select-window">` (DVH:59-69) [A]. A window is blue and solid, and a
  crossing green, dashed `6 4` (`drawing-viewer.component.scss:183`) [A].

### F8 — Pythagoras' and AutoCAD's lassos

- **Pythagoras 2025's help** (local, `C:\Program Files\Pythagoras 2025\Manuals`):
  - **`lasso2.htm`:** "De lasso selectie laat toe om een willekeurig gebied met de losse hand te tekenen. Alle objecten
    die binnen dit gebied liggen, worden geselecteerd. Houdt CTRL of ALT ingedrukt om objecten die slechts gedeeltelijk
    binnen het gebied liggen, ook mee te selecteren." So the loop is freehand and takes what lies wholly inside, and
    Ctrl or Alt takes what lies partly inside too.
  - **`selection_crosshair.htm`:** its rectangle ("Cursor kruisdraden") has the same Ctrl and Alt rule.
  - **`selecting__zooming_and_panning.htm`:** the top row of the Drawing tools bar is Selection cursor, Zoom out, Zoom
    in, Fit and Pan. Its Pan icon (`clip0010.png`) is an open palm, and its Select (`clip0006.png`) an arrow cursor.
- **AutoCAD**
  ([lasso](https://help.autodesk.com/cloudhelp/2022/ENU/AutoCAD-DidYouKnow/files/GUID-D0D5C0C3-F092-448A-8E81-D38F27094639.htm)):
  - Press in empty space and drag; the release completes it.
  - Dragging to the right makes a window lasso, and to the left a crossing lasso.
  - Space, while the button is held, cycles Window, Crossing and Fence.
  - `PICKAUTO` bit 4 turns it on
    ([PICKAUTO](https://help.autodesk.com/cloudhelp/2015/ENU/AutoCAD-LT/files/GUID-7BAAA374-8409-4296-B520-C5355941C836.htm)).
  - How a self-intersecting or open lasso behaves is not documented.
- **Touch apps:** Concepts pans with two fingers, and a one-finger hold of 0.5 s starts its lasso
  ([Concepts](https://concepts.app/en/tutorials/the-top-gestures-of-concepts-pros/)). No common convention for CAD on a
  phone was found.

### F9 — Icons

- **Bootstrap Icons 1.13.2** (installed, and its latest release) has no open hand and no lasso: only `hand-index`, the
  thumbs and the like.
- **Mercator's own tool icons** are 16 px line drawings with `stroke-width="1.2"`, `currentColor` and the accent
  `#3d8bfd` (`app/editor/tool-icons.ts:26-44`). Move is Bootstrap's `arrows-move` (`tool-icons.ts:76`), and so is Pan
  today (`app/icons.ts:65`) [A].
- **Lucide** (ISC licence) has `hand` and `lasso` ([hand](https://lucide.dev/icons/hand-grab),
  [lasso](https://lucide.dev/icons/lasso)): line icons on a 24 px grid with stroke 2 [A].
  - At 16 px, a stroke of 2 renders 1.33 px wide.
  - The house's 1.2 px is a stroke of 1.8 on Lucide's grid.

### F10 — The tests that change

- **E2E:**
  - `MercatorDraftingTests.cs:243-244`: the read-only tab, with Select disabled and Pan pressed.
  - `:804-827`: the Navigate window's six columns.
  - `:1179-1187`: Ctrl+H switches to Pan.
  - `MercatorViewerTests.cs:58` [A].
  - `MercatorBrowserTest.cs` already sets `HasTouch` for its touch contexts.
- **Unit:**
  - To change: `app/viewer/keymap-dispatch.spec.ts` and `libs/mercator/core/src/keymap.test.ts` [A].
  - The lasso's tests sit beside `libs/mercator/snap/src/selection.test.ts`, `cell-snaps.test.ts`,
    `group-selection.test.ts` and `libs/mercator/render/src/gestures.test.ts` [A].
- **No Mercator translations golden** exists in `tests/MintPlayer.Spark.Tests/Layering/Golden`, so new keys move no
  golden.

## 3. Decisions

### The owner's (grilled 2026-12-05)

- **D1 — Navigate only.** Select, Lasso and Pan are the Navigate window's first three tools, and they leave the toolbar.

  > **Amended** by `docs/mercator_point_on_shape_PRD.md` D23 (the owner, 2026-12-08): Select and Lasso lead a Select
  > window of their own, and Pan moved to View, as the Navigate window is now called. A phone's front window is Select.

  The toolbar keeps:
  - the window toggles;
  - the drawing's name and save state;
  - the views, snapshots, Undo, Redo, export and "didn't open right".
- **D2 — The selecting modifiers follow Pan in Navigate:** groups select whole (Ctrl+Shift+A), then Add and Remove,
  which show only on a touch screen.
  - They are always there, and disabled unless Select or Lasso is armed.
  - On a phone, the first row is therefore Select, Lasso, Pan, Groups, Add and Remove.
- **D3 — A mouse draws a freehand lasso:** press, drag and release, and the release closes the loop to its start.
  - A click that does not travel does what Select's click does: it picks, or clears on nothing.
  - A press on a grip or a node moves it, as with Select, and a press anywhere else starts the lasso.
- **D4 — A finger draws a polygon, one tap per vertex.**
  - With Lasso armed, every tap places a vertex and never picks; Select is for picking.
  - A tap on the first vertex, or the ✓, closes the polygon and selects. ✕ or Escape cancels it.
  - A pinch or a pan keeps the vertices placed so far.
- **D5 — With Lasso armed on a phone, a one-finger touch and move pans** (the owner, after Q5). Only taps place
  vertices, as on touch with Select.
- **D6 — Window or crossing by direction, as for the rectangle.**
  - With a mouse, the first movement past the slop decides: to the right a window, to the left a crossing.
  - With a finger, it is whether the second vertex lies right or left of the first.
  - The outline shows it while it is drawn: blue and solid for a window, green and dashed for a crossing.
- **D7 — The "Select objects" prompt follows the armed tool.** With Lasso armed before the command, a drag there draws a
  lasso (taps on a phone). With Select armed, it draws a rectangle.
- **D8 — Lucide's `hand` and `lasso`**, through the `lucide-static` package (ISC). They are imported as the Bootstrap
  SVGs are, with their stroke scaled to the house's 1.2 px. S2 shows them first.
- **D9 — A phone shows Navigate in front** (`NARROW_FRONT = 'navigate'`), and Draw is one tap away.

The questions as asked, with Claude's recommendation each time:

| Q | Question | Chosen |
|---|---|---|
| Q1 | Select, Lasso and Pan: Navigate only, both places, or the toolbar too on a phone? | Navigate only (recommended) |
| Q2 | The groups toggle and the touch Add and Remove: after Pan in Navigate, in the toolbar, or Groups to Organise? | After Pan (recommended) |
| Q3 | A mouse's lasso: a freehand drag, a click per vertex, or both? | A freehand drag; **on a phone, a tap per vertex** (the owner's own split) |
| Q4 | The touch polygon: every tap a vertex, the first tap picks, or a double tap closes? | Every tap a vertex (recommended) |
| Q5 | Window or crossing: by direction, Alt, a toggle, or the winding? | By direction (recommended) |
| Q6 | The lasso at a "Select objects" prompt: follows the armed tool, rectangle only, or typed WP/CP/F too? | Follows the armed tool (recommended) |
| Q7 | The icons: Lucide's, our own, or Lucide's hand with our own lasso? | Lucide's (recommended) |
| Q8 | A phone's front tab: Navigate, Draw, or by whether the tab edits? | Navigate (recommended) |

### Claude's (from the evidence; the owner may override)

- **D10 — Lasso is a third pointer tool.** `pointerTool` becomes `'select' | 'lasso' | 'pan'`, remembered as now, and a
  tool that ends gives it back (F2).
  - A tab that only views arms Pan.
  - Select, Lasso, Groups, Add and Remove are disabled there.
- **D11 — Commands.**
  - **A new registry command `lasso`:** group `view`, no alias, and no key in either preset. A user can bind one on
    `account/shortcuts`.
  - **`selectAdd` and `selectRemove` become commands,** so that a palette can hold them (F3). They are marked
    touch-only and hidden by `@media (pointer: fine)`, as now.
- **D12 — The palette shows modes pressed.** The viewer's tool state gains the pressed modes, computed apart from
  `active` to avoid F3's cycle: the armed pointer tool, groups whole, and the touch toggle.
  - A palette click arms Select, Lasso or Pan, and a pressed one stays pressed.
  - The key still toggles Pan back (#761).
  - Groups, Add and Remove toggle.
- **D13 — Navigate's order:** Select, Lasso, Pan, Groups, Add, Remove; then zoom in, zoom out, zoom window, zoom
  extents, layers, properties, hide, isolate and unisolate. That is 13 tools on a desktop (3 rows) and 15 on touch.
- **D14 — The loop's inside is by the nonzero winding rule.** A freehand loop that overshoots its start encloses a
  sliver twice: nonzero keeps it inside, and even-odd (`insideWindow`, F6) would leave it out. A figure eight's two lobes
  are inside either way. S1 checks it.
- **D15 — The geometry** (S1 settles the details): the tree is searched by the loop's bounding box, then each item is
  tested.
  - A box wholly inside the loop is inside, and a box apart from it is outside. A box that straddles the loop's edge is
    decided per primitive.
  - A point is inside or not. A segment is inside when both its ends are and it crosses no edge. **An arc is tested
    exactly** (S1): it is inside when its start is and no edge meets it (`segmentCircle`). That costs what a segment
    does, so chords would only add error.
  - **The loop keeps a grid of its edges** (S1): up to 64 × 64 cells, each holding the edges that touch it. Without it,
    a 1,000-vertex loop took 0.8–2.6 s on the dense survey drawings; with it, about what the rectangle costs.
  - **A window** takes an entity whose primitives are all inside. **A crossing** takes one with any primitive inside or
    crossing an edge.
  - Groups whole, hidden layers and the modes (replace, add, toggle, remove) go through `SelectionSet.change`, as a
    rectangle's do.
- **D16 — The freehand path is thinned as it is drawn:** a point is kept when it lies at least 2 CSS px from the last
  kept one. M3 settles the number, and whether coalesced events are needed, in the browser (S1 measured no pointer
  path). The path is stored in drawing coordinates, so a wheel zoom during the drag keeps it.
- **D17 — Cancelling and empty loops.**
  - Escape cancels a lasso in progress: a mouse's drag, or a finger's open polygon. The rectangle's drag had no Escape
    of its own to copy (`cancelWindow` is the zoom window's), so the lasso has `cancelLasso`, first in `editKey`: it
    stops the key there, and the rest of that press does nothing (M3).
  - A loop that encloses no area (shoelace) selects as a click on nothing does: it clears on replace. At a prompt it
    does nothing.
- **D18 — The outline** is an SVG polygon beside the rectangle (`.select-lasso`, with `.crossing`). It is drawn closed
  while it is drawn, so the user sees the closing edge before letting go.
- **D19 — The touch controls** (S3 places them):
  - The first vertex is a close target of at least 24 px.
  - The ✓ and ✕ float on the canvas beside the open polygon. They must not stand on the command line's ↵: at 390 × 844,
    a tap at about (380, 480) hits it (§5.53).
  - Add and Remove work on a closed polygon as on a rectangle (`selectionModeOf`).
- **D20 — The prompt (D7):**
  - `CommandSession` gets `lasso(polygon, crossing, context, mode)` beside `drag`.
  - `pressKind` returns `'lasso'` at a multi-select prompt when `pointerTool()` is Lasso.
  - `SelectRequest` is unchanged. A `single` prompt (MATCHPROP's) still answers a click and ignores a lasso, as it
    ignores a window.
- **D21 — Names and icons.**
  - Pan's icon is the hand wherever Pan shows: the palette, the command palette and the shortcuts page.
  - Move keeps `arrows-move` (the issue), and Select keeps Bootstrap's `cursor`.
  - Select's tooltip says "Select (rectangle)", and the new tool "Lasso select", in en, fr and nl
    (`apps/Mercator/Mercator/App_Data/translations.json`).
- **D22 — The toolbar's pointer block goes whole:** DVH:178-241, and the `data-viewer-pointer`,
  `data-viewer-group-selection` and `data-viewer-touch-select` selectors with it. The E2E tests address the tools in
  their window (`[data-tool-window='navigate'] [data-tool='lasso']`, §5.53's selectors).

## 4. Where each piece lands

| Piece | Files |
|---|---|
| Commands `lasso`, `selectAdd`, `selectRemove`; the hand | `app/viewer/viewer-commands.ts`, `app/editor/tool-windows.ts` (Navigate, `NARROW_FRONT`), `app/editor/tool-icons.ts`, `app/icons.ts`, `translations.json` |
| Pressed and disabled modes in a palette | `app/editor/tool-palette.component.*`, DV's tool state |
| The toolbar loses the pointer block | DVH, `app/editor/editor.component.html` |
| The polygon query | `libs/mercator/snap/src/cell-snaps.ts` (`CellSnaps.selectPolygon`, `SnapCellSet`), `selection.ts` (`SelectionSet.lasso`), a winding-number helper beside `insideWindow` |
| The mouse's lasso | `libs/mercator/render/src/gestures.ts` (`PressKind` gains `'lasso'`), DV (`pressKind`, a `lassoDrag` beside `windowDrag`, the outline) |
| The finger's polygon | DV (taps while Lasso is armed, ✓ and ✕), DVH and scss |
| The prompt | `libs/mercator/snap/src/command-session.ts` (`CommandSession.lasso`), DV (`pressKind`) |

## 5. Spikes

Each spike ends with its findings written into this file, with their evidence.

- **S1 — Closed 2026-12-05** (`48edd37ef`; it also built M2).
  - **Built:** `libs/mercator/snap/src/lasso.ts` (`Loop`: the nonzero winding test, the primitive tests and the edge
    grid), `CellSnaps.selectPolygon` and `SnapCellSet.selectPolygon` (`cell-snaps.ts`), and `SelectionSet.lasso`
    (`selection.ts`).
  - **Tests:** `lasso.test.ts`, 19, red on the missing module, then green.
    - The cases are the C-shaped loop round an L-shaped polyline, an arc whose bulge leaves the loop, a circle touched
      but not held, a figure eight, and a spiral with a twice-enclosed sliver.
    - Each runs as a window and as a crossing, in the four modes, with groups whole and a hidden layer.
    - Hatches, texts and inserts have no case of their own: they reach the test as points, segments and arcs (F5).
  - **D14 holds:** nonzero keeps the spiral's twice-enclosed sliver, which even-odd drops.
  - **D15 holds:** the C-loop's box straddles the L-polyline's, so the per-primitive test is needed. Arcs are tested
    exactly, and the loop keeps a grid of its edges (D15 above).
  - **The time, from the five largest survey DWGs** (median ms, window / crossing, on a jittered circle over half the
    extent, against the rectangle `select` on the same box; raw data in the session scratchpad, `s1/timing.jsonl`):

    | File (entities) | 50 vertices | 200 vertices | 1,000 vertices | Rectangle on the box |
    |---|---|---|---|---|
    | 40462G1_5 (177k; the circle fell on an empty area) | 0.5 / 0.6 | 0.4 / 0.2 | 0.1 / 0.2 | 0.1–0.9 |
    | Ronse - Scheldekouter (81, huge polylines) | 44 / 0.9 | 39 / 0.7 | 71 / 1.2 | 24–27 window, ~1 crossing |
    | Kruisem_tekenacademie (383k) | 305 / 235 | 252 / 246 | 368 / 290 | 125–250 |
    | Snede 5-6 (209k) | 104 / 100 | 149 / 111 | 133 / 108 | 68–117 |
    | Snede 1-2 (185k) | 85 / 95 | 138 / 116 | 136 / 103 | 61–126 |

  - **The 100 ms budget fails on the three dense files, and so does today's rectangle:** 60–250 ms on the same box. The
    time goes to decoding and collecting the 100–290k entities found, not to the loop. The criterion becomes "a lasso
    costs about what the rectangle on its box costs", which holds. Making a large selection faster, for the rectangle
    and the lasso alike, is outside #760.
  - **The owner accepts the cost** (2026-12-05): "That's a known performance issue for lasso-selects. Pythagoras has a
    similar experience." No issue is filed for it.
  - The original question follows.
- **S1 (original question) — The lasso's geometry, and what it costs.**
  - **Question:** do D14–D16 hold, and does a lasso select fast enough on a dense drawing?
  - **Write `selectPolygon` in `libs/mercator/snap` behind unit tests:**
    - a C-shaped loop round an L-shaped polyline (the box pokes out, every primitive is inside);
    - an arc whose ends are inside and whose bulge leaves the loop;
    - a figure eight, and a loop that overshoots its start (nonzero against even-odd);
    - a hatch, a text, a block insert and a point.
  - **Measure** on the densest vector view of the real-survey corpus (`D:\Papa\Opmetingen`: read it, never copy it into
    the repository; DWGs first, scoped to the question). Time a loop round half the view at 50, 200 and 1,000 vertices,
    from the release to the selection. Under 100 ms on the owner's machine passes. Otherwise the loop's edges get an
    index of their own.
  - **Measure** the thinning distance, and whether `getCoalescedEvents` changes the outline on a fast drag.
  - **Output:** D14–D16 confirmed or replaced, with the numbers.
- **S2 — Closed 2026-12-05, pending the owner's look at the screenshot.**
  - **The package:** `lucide-static` 1.88.0, ISC ("Copyright (c) 2026 Lucide Icons and Contributors"). It has `hand`,
    `hand-grab`, `lasso` and `lasso-select` (`icons/*.svg`), and no `exports` field, so a deep import of
    `lucide-static/icons/hand.svg` resolves. The download is 8.2 MB and the unpacked package 57.2 MB in 6,897 files.
    Only the two imported SVGs reach the bundle (Mercator loads `.svg` as text, `ClientApp/project.json:47-49`).
  - **/licenses lists it by itself:** Mercator's page reads the production build's `3rdpartylicenses.txt`
    (`apps/Mercator/Mercator/Legal/MercatorLegalPages.cs:298-299`). That file already holds `Package: bootstrap-icons`,
    which the app imports only as `.svg` text, so an SVG-only package is listed. `SparkWritePackageLicences` covers the
    NuGet packages only (`spark.targets:224-230`).
  - **The stroke:** Lucide draws on a 24 px grid with stroke 2. At stroke 1.8 the icons render 1.2 px wide at 16 px,
    the house's weight, and sit beside `cursor` and the house's measure-area and connect icons without standing out,
    light and dark (screenshot `s2-icons.png`, in the session scratchpad). At stroke 2 the hand is heavier than its
    neighbours.
  - **Chosen:** `hand` (an open palm, as Pythagoras' Pan) and `lasso` (a plain loop), both at stroke 1.8. `hand-grab`
    reads as a fist at 16 px. `lasso-select` adds a cursor that is too busy at 16 px.
  - The original question follows.
- **S2 (original question) — The icons.**
  - **Add `lucide-static`** at a pinned version. Check that its licence ships, and that `SparkWritePackageLicences`
    lists it on /licenses when the build imports only its SVG files.
  - **Render `hand` and `lasso`** at stroke 1.8 on their grid, beside `cursor`, `arrows-move` and two house icons, at
    100% and 200%, light and dark. Screenshots (scrubbed) go to the owner.
  - **Output:** D8 confirmed with the stroke chosen, or the owner chooses to draw our own.
- **S3 — The touch polygon on a phone.**
  - **At 390 × 844 with touch emulated** (CDP), then on the owner's phone: where the ✓ and ✕ stand, the close target's
    size, a tap against a pan (`TOUCH_SLOP`, 10 px), a pinch keeping the vertices, and Add and Remove.
  - **Output:** D19 placed, with screenshots.
  - **Outcome of the emulated half (2026-12-05):** at 390 × 844 with touch, the canvas is 390 × 372 and a "Select objects"
    prompt's strip lies over its bottom 70 px, with ↵ at its right (35 × 38). Measured, and kept as the E2E test
    `On_a_phone_the_lassos_check_and_cross_stay_clear_of_Enter_…`:
    - ✓ and ✕ are 44 px, side by side, beside the last vertex and above it. They stay on the canvas and above the strip,
      also with the last vertex just above ↵ at the right edge, where the clamp moves them up and left. The finger at the
      last vertex never covers them.
    - A tap within the first vertex's 24 px closes the polygon. A pinch zooms about the fingers and keeps the vertices.
    - A tap on the strip places no vertex: the strip takes it. Under a prompt, the canvas's bottom 70 px takes vertices
      only after a pan.
    - **Found:** the Lasso and Pan icons were drawn filled, a speech bubble and a fist. `<spark-icon>` styles every svg
      `fill: currentColor`, which beats Lucide's `fill="none"`. `lucide()` now wraps the shapes in `<g fill="none">`, as
      the house icons do (`tool-icons.spec.ts`, red then green).
    - **Still open:** the same on the owner's own phone.
  - **The test needs the canvas's height.** Its third tap lies 200 px below the canvas's top. With
    `@mintplayer/ng-bootstrap` 22.41.0 the tools below the drawing took half the dock, the canvas was 206 px high, and that tap
    fell on the strip. The tools are fitted to their content again since `docs/mercator_library_update_PRD.md` D23.

## 6. Plan

TDD: a red test first for every behaviour. By the owner's Mercator rule
(`feedback_mercator_subagents_worktrees_allowed`):
- Agents write each milestone's code and tests, and run only their own unit-test files.
- The main thread merges, then runs the Nx app build and the E2E tests once, at the end.
- Shared files (`translations.json`, the viewer, this PRD) are written by one agent at a time, or in the main thread.

| # | Milestone | Depends on | Red tests first | Status (2026-12-05) |
|---|---|---|---|---|
| M0 | Spikes S1, S2 and S3 | — | — | S1 closed (`48edd37ef`); S2 closed (`8e74b9aec`); S3's emulated half closed (§5), the check on the owner's own phone still open |
| M1 | Navigate holds the pointer tools: the commands `lasso`, `selectAdd` and `selectRemove`; a palette's pressed and disabled modes; the toolbar loses them; `NARROW_FRONT`; the hand | S2 | Unit: the palette's pressed and disabled states; the keymap's command list. E2E: Navigate's first row; the read-only tab (Select and Lasso disabled, Pan pressed) in Navigate; Ctrl+H; a phone opens with Navigate in front | Done (`4d75b95b3`). A palette click arms through a new `runTool`, because `runCommand('pan')` toggles for the key; `pointerBeforePan` sends the Pan key back to Select or Lasso. Pan's icon shows only in the palette, so `icons.ts` keeps `arrows-move` for Move alone. Pressed and disabled modes are `editor/tool-modes.ts` (`modePressed`, `modeDisabled`) |
| M2 | The polygon query: `CellSnaps.selectPolygon`, `SnapCellSet`, `SelectionSet.lasso` | S1 | Unit: S1's cases as a window and as a crossing; the four modes; groups whole; hidden layers | Done with S1 (`48edd37ef`): 19 tests |
| M3 | The mouse's lasso: `PressKind` `'lasso'`, the path, its outline and its direction, Escape | M1, M2 | Unit: the gestures. E2E: a window lasso takes the line wholly inside a concave loop, and not the one it crosses; a leftward lasso crosses; Shift adds; Escape cancels; a click with Lasso armed picks | Done (`2142b0737`). `PressKind` is unchanged: a Lasso press is Select's (`'window'`, or `'grab'` on a grip or node), and `windowDrag` hands the drag to `lassoDrag` by the armed tool. The viewer passes the path as `Vec2[]`; `Loop` stays inside `lasso.ts`. E2E: one test for the six cases. Its first run, on the pull request's CI, failed: its last loop started below the canvas (§8). It passes since it zooms out first |
| M4 | The finger's polygon: taps, ✓ and ✕, closing on the first vertex; a pan and a pinch keep it | M3, S3 | E2E (touch): three taps and ✓ select; a drag between taps pans and keeps the vertices; ✕ cancels; Add adds | Done (`77103fda6`), but for S3. The open polygon lives in `SelectionSet` beside the rectangle's open corner, so Select and a prompt share it (`lassoTap`, `closeLasso`, `cancelLasso`; `CommandSession.closeLasso` for the ✓). Its outline is closed over the vertices alone, since the finger's last position goes stale after a pan. A tap near the first vertex before the third is ignored. ✓ and ✕ are 44 px, 28 px above the last vertex, on its inward side, kept out of the right 72 px and the bottom 120 px (the ↵): S3 checks that on a phone. Unit: 4 red, then 28 of 28 green. E2E: one tablet test, compiled once its `BeApproximately` became `BeCloseTo`. Its first run, on CI, failed: its triangle lay off the canvas (§8). It passes with four vertices on the canvas, and a phone test now checks D19's placement (S3) |
| M5 | The lasso at a "Select objects" prompt | M3 | Unit: `CommandSession.lasso`. E2E: Erase with nothing selected, a lasso, then Enter erases what it held | Done (`2142b0737`). Unit: 2 new `CommandSession.lasso` tests pass (14 of 14 in the file), written after the code, so no red run. E2E: its first run, on CI, failed as M3's did (§8), and passes since it zooms out first |
| M6 | Docs: pointers in `mercator_PRD.md` §5.37 and §5.53, and this file's log; then the one build and test run | all | — | Pointers done (`5a46c4432`). Local checks, 2026-12-05: `nx run @spark-apps/mercator:build` 28 of 28 tasks, no errors or warnings, `lucide-static` in `3rdpartylicenses.txt`; `@mintplayer/mercator-snap` 427 passed, 1 skipped; `@spark-apps/mercator:test -c local` 30 of 30 tasks; the E2E project compiles once M4's `BeApproximately` is `BeCloseTo` (MintPlayer.Assertions has no `BeApproximately`). The E2E tests run on the pull request's CI. S3 waits on the owner's phone |

## 7. Out of scope

- Fence selection, and AutoCAD's Space cycling Window, Crossing and Fence during a drag.
- Typed WP, CP and F at a prompt (Q6 offered them; they were not chosen).
- Selecting a hatch from its interior, or text from its glyphs. The lasso does what the crossing rectangle does (F5).
- Locked layers: nothing filters them today (F5).
- Pythagoras' Ctrl or Alt for "partly inside". Ctrl toggles in Mercator (§5.53), and D6 decides by direction.
- A one-finger hold that starts a lasso (Concepts' way).
- Taking back one misplaced vertex on touch: ✕ starts over.

## 8. Log

- 2026-12-05:
  - Three investigators: Select's and Pan's place and the palette; the selection's geometry; AutoCAD, Pythagoras,
    touch apps and the icon sets. Pythagoras' help was read by hand (F8).
  - The owner was grilled: Q1–Q8 and the one-finger pan, giving D1–D9.
  - S2 closed: `lucide-static` 1.88.0 added (`8e74b9aec`). S1 closed with M2 (`48edd37ef`), in a worktree: the 100 ms
    budget became "about what the rectangle costs" (S1). M1 started in a worktree.
  - M1, M3 + M5 and M4 were built in worktrees and cherry-picked. M6's pointers and the one local build and test run
    followed; the only compile error was an assertion name in M4's E2E test.
  - Pull request #765 opened, one for the whole issue. The owner accepted the dense-drawing cost (S1). S3, the phone
    check of ✓ and ✕, stays the owner's.
- 2026-12-05, after the pull request's first CI run:
  - **Three lasso E2E tests failed, their first run.** At zoom extents (`FIT_MARGIN` 1.05) the lines lie 0.375 units
    (about 8 px) from the canvas's top and bottom. A loop round the bottom line started at y 167999, below the canvas, so
    no lasso began. The finger test's triangle lay 50 units outside the canvas. Each test now zooms out once first
    (`ZoomOutAsync`), and the finger's polygon has four vertices on the canvas. The behaviour was right; the tests aimed
    off the canvas.
  - **ng-spark's form-control guard failed** on the shortcuts page (#763): three inputs in `<bs-form>` without
    `BsFormControlDirective`, so they rendered unstyled. The guard runs only when ng-spark is affected, which #763 was
    not, and `lucide-static` made it affected here.
  - **S3's emulated half** (§5): the placement holds, and a phone E2E test keeps it. It also found the filled Lasso and
    Pan icons, fixed in `lucide()`.
  - The branch is rebased onto master once #768 (replication on every store) is merged, as the owner asked.
