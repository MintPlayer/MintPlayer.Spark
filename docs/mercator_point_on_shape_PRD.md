# PRD and plan: a point on a shape, placed by its distances (the station bar)

**Status (2026-12-08):** investigated, not built. The owner's request (§1) has not been grilled yet: decisions D1–D14
(§3) are Claude's, taken from the evidence in §2. They answer the open questions Q1–Q10 with a recommendation each,
and the owner may override any of them. Spikes S1–S5 (§5) come first, then M1–M7 (§6).

This file is both the PRD and the plan. It widens the styles PRD's D40 (`docs/mercator_styles_symbols_PRD.md`: PERP's
and PAR's three station fields) from those two commands to every point a command asks for. It amends
`docs/mercator_PRD.md` §5.34 (point entry) and §5.39 (dynamic input). Each of those sections gets a pointer here once
the work lands.

The topic is user experience. The geometry is mostly there (F2). What is missing is how the point is held, shown,
typed and confirmed (F3–F5).

## 1. Goal

#778's first item, the owner (2026-12-05):

> perpendicular starting from a specific line + when clicking we should be able to snap to a line + then enter the
> distance to specific point on that shape

The owner, 2026-12-08, after #801 merged:

> So, while drawing a shape, the user should be able to hover another shape (line, circle, arc, ...), the
> cursor-indicator should snap to that line, and 2 textboxes in a toolbar should show the distance to the 2 neighboring
> points. clicking should first focus the first of the 2 textboxes and let the user change the distance to one of the
> points. <enter> should then confirm/commit the point. That's how pythagoras works. However our web-app doesn't seem
> to revolve around points, but the idea is still the same.
>
> So another example is: the user clicks on the perpendicular-line tool, hovers a shape, the cursor snaps to the shape
> and 2 textboxes display the distance to the 2 neighboring points. The user clicks on the line, the first textbox is
> focused and the user either hits <enter> or enters a number first. The point is placed or repositioned and the
> perpendicular-line tool can then do its job, rendering a preview of the new line up-to the cursor position.
>
> The user can also click on one line (line-A) first, and then place a new point somewhere along line-B which again
> shows the textboxes to ask the user for the distances to each neighboring point (B1 - B2), the point is committed,
> but the new line runs perpendicular to lineA.
>
> The user can also click on line-A, and then click an already-existing point, to start drawing a perpendicular from
> that point.
>
> The same counts for parallel line drawing tool.
>
> There are probably many more scenarios I haven't listed. But the idea is pretty clear.

So:
- **Every command that asks for a point** offers a point on a shape, not just PERP's and PAR's start.
- **While the cursor is snapped on a shape,** a bar shows the distances from that point to the shape's two neighbouring
  points, live.
- **A click on a shape holds the point there instead of placing it.** It focuses the bar's first box. A number typed
  moves the point, and Enter places it.
- **A click on an existing point places it at once,** as today.
- **PERP and PAR** take a reference (line A), then a start: held on A, held on another line B, or at an existing point.
  The new line runs perpendicular or parallel to A.

§4 lists the scenarios, the owner's and the ones the investigation found.

## 2. Findings

Three investigators ran on 2026-12-08:
- how a point gets from the cursor into a command, in `mercator-snap`;
- how the page shows a point request, and where a bar would hook in;
- Pythagoras' installed help, `C:\Program Files\Pythagoras 2025\Manuals`.

The other-CAD half of the third one did not run (it ran out of calls). F11 gives that half from general knowledge,
marked [U]. Four Pythagoras pages were re-read by hand: `entering_the_location_of_an_ob.htm`, `point.htm`,
`perpendicular_line.htm` and `line2.htm`. The session's hover, click and typing code, the dynamic-input box and the PERP
E2E test were re-read by hand too.

Line numbers are at master `adea257e4`. **[A]** marks a fact an investigator reported that was not re-read by hand.
**[U]** marks one not confirmed from a primary source. `app/` is `apps/Mercator/Mercator/ClientApp/src/app/`, DV is
`app/viewer/drawing-viewer.component.ts`, and CS is `libs/mercator/snap/src/command-session.ts`.

### F1 — Pythagoras: one control panel, fields by context, and Enter confirms

From `entering_the_location_of_an_ob.htm` ("De positie van een object invoeren met hulp van het controlepaneel"):
- **A control panel always on screen** has these fields:
  - the coordinate fields, rectangular or polar;
  - "twee afstandsvelden … de afstand van een punt tot de eindpunten van een bestaande lijn" (two distance fields: the
    distance from a point to the end points of an existing line);
  - the line-length field **L**;
  - the perpendicular-distance field **D**. L and D share one place, and the letter says which it is.
- **One field is the first to fill.** "Pythagoras zal u alleen toestaan die velden te wijzigen, die in de gegeven context
  mogen gewijzigd worden" (only the fields that make sense in the context can be changed). Its example: when a new line
  ends on another line, you type either the distance to one of that line's ends, or the new line's length.
- **Tab** moves to the next field: "zullen alle velden in het controlepaneel opnieuw berekend worden en de positie van het
  punt of van de lijn zal op de tekening verschijnen" (every field is recalculated and the point or line shows in the
  drawing).
- **Enter or OK confirms; Escape or Annuleer cancels.**
- **Shift+Tab** makes the current field the default one, until Pythagoras closes.
- **A negative distance** puts the point "buiten het lijnsegment" (outside the segment), on the line's extension.

From `point.htm` ("Punt"):
- **A click while the sight shows the cursor on a line** asks for "de afstand van het nieuwe punt tot één van de
  eindpunten van de lijn" (the new point's distance to one of the line's end points). The elevation is interpolated.
- **A click elsewhere** asks for the coordinates, "tenzij u in het controlepaneel het item 'Puntenbevestiging' uitgezet
  heeft" (unless point confirmation is turned off in the control panel). **So Pythagoras' click-then-confirm can be
  switched off.**
- **Ctrl at the confirmation splits the line in two** at the new point. Both pieces keep the colour, layer and style.
  Without Ctrl the line stays whole, and the point is a separate object.
- **Shift lock** keeps the tool going, for several points on one line.
- **The digits 2 to 9** divide the line into that many equal parts, and the cursor then takes only the division points.
- **On a path** (a selected chain), the CDZ system takes a cumulative distance C, an offset D and a height Z.

From `line2.htm` ("Lijn"):
- **Each end of a line** is an existing point, a point on an existing line, or coordinates. A start that is not an
  existing point "zal op dezelfde manier gedefinieerd worden als de positie van een eenvoudig punt" (is defined the way
  a single point is).
- **An end on another line** may instead be given by the new line's length. The end is then where a circle meets that
  line.
- **While a start is held,** the user can still scroll and zoom.
- **The end's automatic snaps** include 1/2 to 1/19 of a line's or an arc's length, with the matching digit key.

From `perpendicular_line.htm` ("Loodrechte lijn"):
- **The reference is one click,** which puts the perpendicular symbol on it. The start is a second step: an existing
  point, a point on an existing line, or coordinates.
- **A start on a line** takes either the distance to one of that line's ends, or the perpendicular distance to the
  reference. "Het eerste veld dat in het Pythagoras-controlepaneel opblinkt, is dat van de loodrechte afstand" (the first
  field to blink is the perpendicular distance); Tab reaches the others.
- **The end** follows the mouse, held perpendicular. Near a line it takes the intersection, which the sight shows. A
  click elsewhere asks for the length.

[A]: `parallel_line.htm` is the same with parallel. `arcs.htm` (an arc tangent to a line) asks for "de afstand tot het
begin- of het eindpunt van de lijn", without saying whether an arc's distance runs along it or along its chord.
Pythagoras has no polyline: its lines are single segments, so "the two neighbouring points" are a segment's two ends.

### F2 — Mercator: PERP and PAR already have the geometry, for straight segments only

- **D40 is built** (`libs/mercator/snap/src/stations.ts`):
  - `StationField` is `'perpendicular' | 'fromNear' | 'fromFar'` (`:23`);
  - `STATION_FIELDS` keeps D40's order, the perpendicular distance first (`:26`);
  - `stationPoint(reference, line, field, value, near)` (`:40`) gives the start on a `StationLine` (`{a, b}`) from a
    typed value. `near` picks the end the distances count from, and the nearer of the two perpendicular solutions.
- **Only PAR and PERP pass `stations`** (`drafting-commands.ts:403`), with the picked curve as the reference.
- **A station counts along a straight `{a, b}` only** [A]:
  - A polyline's straight segment gives its two vertices (`render/src/draw.ts:605-621`).
  - An arc, a bulge and a circle give no station.
  - `TangentCurve` (`core/src/constructions.ts:31-33`) is a line or a whole circle, with no sweep.
  - Ellipses, splines and hatch edges are chords (`primitives.ts:35, 183, 213`).
- **A value below zero gives no point** (`stations.ts:41`), so Pythagoras' "outside the segment" (F1) is refused today.
  A value past the far end is not checked [A].
- **A lone number takes a decimal comma** (`typedNumber`, CS `:981-984`).

### F3 — Mercator: a click places the point at once

- **`pick`** (CS `:591`) takes a point request through `locate` (`:619`), then `respondPoint` (`:625`). Nothing holds
  the point.
- **`VERTEX_SNAPS`** (CS `:22`) is `endpoint`, `node` and `insertion`: Mercator's "existing points". Linked mode shares
  a node there (`:624`).
- **The station line comes from a second query:**
  - `locate` sets `stationLine = lineAt(point)` (`:918`).
  - `lineAt` (`:933-936`) runs `pickObject` again and keeps only a `segment`.
  - The snap itself (`:892`) is a separate query. Its `SnapResult` (`snap-index.ts:45-52`) carries the kind, the point
    and the entity ids, but not the segment it lies on [A for the field list].
  - Where two segments meet, the two queries can name different curves [A].
- **Typing** (`type`, CS `:697`) works like this:
  - a lone number at a held end is a length along the held line (`:758-765`);
  - a lone number at a start on a line is the perpendicular distance (`:768`);
  - anything else is `parsePointEntry` (`:769`).
- **`stationFields()`** (`:834`) returns the field names, not their values. **`typeStation`** (`:842`) places the start
  at once (`respondPoint`, `:852`). Nothing moves a point and waits.

### F4 — Mercator: the station fields hide in the box that follows the cursor

- **They exist only in the dynamic-input box** (`app/viewer/dynamic-input.component.html:4-19`), only with DYN on, and
  only while the cursor is snapped on a segment at PAR's or PERP's start (DV `:3134-3149`).
- **The box sits 18 px from the cursor** (`[style.left.px]="x() + 18"`; DV `:3140` feeds it `hoverCss`). Moving the
  mouse towards a field moves the box and can leave the line, and then the fields are gone [A for the second half].
- **The fields show their labels, never the distances.** Nothing focuses them: `steer` focuses `#first`
  (`dynamic-input.component.ts:65-67`), which the station branch does not render.
- **Enter in a field** emits `stationTyped`, and `submitStation` (DV `:2329`) places the start.
- **Escape in a field** clears it and blurs (`:78-80`). Nothing stops the key, so the page's `measureKey` Escape also
  ends the command [A].
- **The command line has no station fields.** Its Tab completes suggestions (`command-line.component.ts:174`) [A].
- **#778's E2E test tests nothing.**
  - `A_perpendicular_start_is_typed_as_a_distance_along_a_line`
    (`tests/MintPlayer.Spark.E2E.Tests/Mercator/MercatorDraftingStylesTests.cs:187-205`) runs PERP and hovers at
    (300, 300).
  - It never picks the reference, so the prompt is still the object prompt, no field exists, and the `if` skips.
  - It asserts nothing.

This is why D40 reads as built and still feels missing: the owner has, in effect, never seen the fields.

### F5 — Mercator: where the page takes input [A]

- **The host:** `startDrafting` builds the `CommandHost` (DV `:2372-2397`). `attachGestures` (DV `:3349`) takes the
  pointer:
  - a click or a tap goes to `pick` (DV `:2848`, `:2860`);
  - a hover goes to `updateMeasure` (DV `:3046-3097`) and `tool.hover`;
  - a held finger is `aim` (DV `:3373`); touch has no hover otherwise.
- **The overlay is SVG** (`viewer/drawing-viewer.component.html:47-127`, the marker at `:112`). `MeasureOverlay`
  (DV `:338`) carries the marker, the preview, the dots and the guides.
- **The keys:**
  - `measureKey` (DV `:2878`) takes Enter, Backspace, Space and Escape;
  - the keymap's capture listener (DV `:1153`, `editKey` `:2909`) skips a target that types itself (`typesItself`,
    `command-line.component.ts:14`; `keymap-dispatch.ts:9, 20`).
- **The bars:** the viewer's bottom bar holds `#layoutsBar`, `#aidsBar` (`drafting-toggles`), `#statusBar` and
  `app-command-line` (`viewer/drawing-viewer.component.html:467-488`). In the editor they are dock panes
  (`app/editor/editor.component.html:20-83`, `app/editor/tool-windows.ts:22-29`).

### F6 — Mercator: which commands ask for points [A]

- **`drafting-commands.ts`:** about 58 calls:
  - LINE (`:115`, `:122`), PLINE (`:178`);
  - the circles and arcs (`:245-365`);
  - TEXT, ELLIPSE, SPLINE and Insert symbol (`:728`).
- **`modify-commands.ts`:** about 32: MOVE and COPY (`:52-68`), ROTATE, SCALE, MIRROR, BREAK, the arrays, STRETCH,
  LENGTHEN and ALIGN.
- **Others:** `grip-commands.ts:52-100`, `node-commands.ts:19` and `ucs-commands.ts:27-87`.
- **`plane.ts:295` asks with `raw`:** PLANE picks the curve itself.
- **No points:** `more-modify.ts`, `organise-commands.ts` and `selection-commands.ts`.
- **Commands that place points already exist:** `point`, `snapPoint`, `divide`, `measure` and `break`, in the
  registry.

### F7 — Mercator: the tests that touch this

- `libs/mercator/snap/src/stations.test.ts` and `held-line-commands.test.ts` [A].
- The hollow E2E test of F4.
- There is no app spec for dynamic input [A].
- **E2E tests that click a point on a line** to answer a point prompt would hold the point under D3 and wait. M6 finds
  and adapts them.

### F8 — Mercator: snapping on a curve [A]

- `snapAmong` (`snap-index.ts:218`) offers `nearest` and `perpendicular` on a segment (`:255`, `:258`), and
  `nearest`, `perpendicular` and `tangent` on an arc or a circle (`:272-282`).
- `ObjectPick` (`snap-index.ts:309-316`) returns the primitive.
- Primitives are indexed in runs of 32 (`primitives.ts:46`).
- An arc's sweep is stored counter-clockwise (`draw.ts:619`), so a polyline's own direction through a bulge is lost.
  The station's ends still are the bulge's ends.

### F9 — Touch

- **No hover** (F5): a tap places at once, as a click does.
- **A long press aims with the loupe** (`docs/mercator_PRD.md` §5.29). That is the only time a finger has a live cursor.
- **A focused text field opens the phone's keyboard,** which covers about half the screen.

### F10 — Typing and focus

- **The keymap ignores keys in a field that types** (F5), so a focused box keeps its digits, and `L`, `M` and the other
  shortcuts are not run.
- **`steer`** moves printable keys into DYN's first field when nothing has focus (F4). The box's focus must win over it.
- **Space is Enter** in `measureKey` and in DYN's single field when it is empty (`dynamic-input.component.ts:75`),
  AutoCAD's habit.

### F11 — Other CADs [U]

Not checked against their documentation; the third investigator ran out of calls. A spike can confirm any line that a
decision leans on.
- **AutoCAD** has no "distance from an end, along an object" in point entry. The nearest ways are:
  - FROM, a base point plus an offset;
  - a temporary tracking point;
  - EXT with a direct distance along a line's extension;
  - MEASURE and DIVIDE, which place points;
  - in grip editing, dynamic input's dimension fields at the cursor (length, angle), with Tab between them.
- **MicroStation:**
  - AccuDraw, a compass at the last point with distance and angle or X and Y fields;
  - the keypoint snap divisor, n equal parts (Pythagoras' digits);
  - a "Construct Point at Distance Along" tool.
- **QCAD:**
  - a "distance from endpoint" snap, whose distance is typed in its **options toolbar** above the drawing;
  - "on entity" and "middle" snaps, the middle with n points.

  The options toolbar is the nearest precedent for "textboxes in a toolbar".

**What follows:** only Pythagoras, MicroStation's tool and QCAD's snap place a point along an object by a typed
distance. Pythagoras alone asks after the click.

## 3. Decisions

### The owner's (from the request, §1; to confirm when grilled)

- **D1 — A click on a shape holds the point and focuses the first box; Enter places it.** Typing a number first moves
  the point. A click on an existing point places it at once ("click an already-existing point").
- **D2 — The boxes show the distances to the shape's two neighbouring points, live while hovering,** and sit in a
  toolbar, not at the cursor.
- **D3 — This holds in every tool that asks for a point**, PERP and PAR included ("while drawing a shape").
- **D4 — PERP and PAR take three starts after the reference A:** a point held on a line B, the new line still
  perpendicular or parallel to A; an existing point; and (D40) coordinates.

### Claude's (from the evidence; the owner may override)

- **D5 — Which snaps hold, and which place at once** (Q2):
  - **Hold:** `nearest`, the on-shape snap. Its marker is what the user sees on the shape, and it is the only snap whose
    position is not already exact.
  - **Place at once:** every exact point:
    - `VERTEX_SNAPS` (endpoint, node, insertion);
    - intersection, midpoint, centre, quadrant;
    - perpendicular and tangent (measured from the last point);
    - the tracked ones.

    These are "an already-existing point" (D1), or a construction the user already chose.
  - **No snap, no hold:** with OSNAP off, a click places where it is, as today.
- **D6 — A per-user switch, "Confirm a point on a shape", on by default** (Q1). It is Pythagoras' Puntenbevestiging
  (F1). Off, a click on a shape places at once and the bar only shows the distances.
  - It lives with the drafting aids (`mercator.drafting` in `localStorage`, `docs/mercator_PRD.md` §5.39).
  - If the owner wants it saved per account, it moves to `MercatorUserSettings` with the display settings (#801 D55).
- **D7 — The shapes and their neighbouring points** (Q3, Q4):
  - **A line:** its two ends.
  - **A polyline:** the clicked segment's two vertices. A polyline is a chain of Pythagoras' lines (F1).
  - **An arc, or a polyline's bulge:** its two ends, measured **along the arc**. A chord distance would mean a different
    point for the same number on a different radius; along the arc is what a surveyor's stationing measures. S1 checks
    what Pythagoras does.
  - **A full circle:** no ends, so no A or B: the bar shows nothing to type, and a click on a circle places at once.
  - **An ellipse, a spline or a hatch edge:** none in this work. They are chords in the index (F2), and a distance
    along a chord is not along the shape.
  - **Other points lying on a shape** (POINTs, symbols, other shapes' crossings) **do not count,** as in Pythagoras
    (F1). A user who wants one of them uses its snap.
- **D8 — The bar's fields:**
  - **A:** the distance from the end nearer to the click, along the shape.
  - **B:** the distance from the other end.
  - **D or L, in one place** (Pythagoras' L/D, F1):
    - **D:** the perpendicular distance to PERP's or PAR's reference, when the point is on another shape than the
      reference (D40).
    - **L:** the new line's length, when the request has a last point. LINE's second point, a PLINE vertex and MOVE's
      second point are examples. The point is then where the circle of radius L round the last point meets the shape,
      the meeting nearer the held point.
  - **Nearer end, frozen:** A's end is fixed at the click. It does not flip when the typed value passes the middle.
  - **First field:** D when D applies (Pythagoras: "het eerste veld … is dat van de loodrechte afstand"), otherwise A.
    S1 checks L against Pythagoras' line tool.
  - **Values:** A + B is the shape's length.
    - A field typed moves the point at once and recomputes the others. Pythagoras recomputes on Tab; a web page can do
      it on every key.
    - A negative value, or one past the other end, puts the point on the extension (F1). On an arc it continues round
      the arc's circle, up to a full turn.
  - **Number format:** a decimal point or comma (`typedNumber`). Distances show in the drawing's unit, to 3 decimals as
    DYN does (DV `:3144`).
- **D9 — The hold, and the keys while it lasts:**
  - **The held point stays put** while the mouse moves on. The crosshair still follows the mouse, and wheel zoom and
    pan still work (Pythagoras, F1).
  - **The preview** is drawn with the held point. LINE's rubber band ends there; PERP's perpendicular passes through it.
  - **Enter, or OK in the bar,** places the held point. Enter with nothing typed places it where it was clicked, so a
    click and Enter is the owner's "hits <enter>".
  - **Tab and Shift+Tab** move between the fields. Pythagoras' Shift+Tab default field is left out (§7).
  - **Escape** lets the point go: hovering again, the command still running. A second Escape ends the command.
    - The box stops the key, which also fixes F4's double Escape.
  - **A click elsewhere repositions:**
    - on a shape, it holds again there (the owner's "placed or repositioned");
    - on an existing point, it places there at once;
    - on nothing, it places there.
  - **Space** is a character in a box, not Enter. A typed value must not be lost to a stray Space.
- **D10 — The bar lives in the dock, next to the command line** (Q5).
  - It is always present while a command runs, so the layout does not jump.
  - Its fields are disabled (empty, greyed) when the cursor is on no shape.
  - It is a dock pane like the drafting aids and the status bar (F5), so the user can move it.
  - S5 places it on a tablet and a phone.
- **D11 — DYN loses its station fields** (Q5). One place for the distances; DYN keeps its distance and angle at the
  cursor.
- **D12 — The canvas shows which end is which** (S3 checks it):
  - two dimension-like legs along the shape, from A's end to the point and from the point to B's end;
  - each leg labelled with its box's letter and value;
  - the held point drawn with its own marker, filled where the hover marker is hollow.

  The boxes alone cannot say which end is "nearer" once the user zooms.
- **D13 — PERP and PAR: one click on the reference holds the start on it** (Q6). The owner's second example: "clicks
  on the line, the first textbox is focused … The point is placed".
  - The reference click picks A and also holds the start on A at the click, with D disabled since D is 0 on A itself.
  - From there:
    - Enter places the start on A;
    - a click on a line B holds the start on B, the reference staying A, with D first (the owner's third example);
    - a click on an existing point places the start there (the fourth);
    - coordinates typed place it there.
  - Pythagoras takes two clicks, the reference and then the start (F1). This saves the second click on the same line
    and loses nothing.
- **D14 — On touch, a tap holds the point and shows the bar, without focusing a box** (Q9).
  - The phone's keyboard would cover half the drawing (F9).
  - A tap on a box focuses it.
  - The page's ↵ places the held point.
  - A long press (the loupe) shows the live distances while it aims.

### Open questions for the owner (each has a recommendation above)

| # | Question | Recommendation |
|---|---|---|
| Q1 | Confirming a point on a shape: always, or a per-user switch? On by default? | D6: a switch, on by default |
| Q2 | Which snaps hold the point for the bar, and which place at once? | D5: `nearest` holds; every exact point places |
| Q3 | Arcs: distance along the arc or along the chord? A full circle: no fields? | D7: along the arc; a circle has no fields |
| Q4 | "Neighbouring points": the shape's ends (a polyline segment's vertices), or also other points lying on it? | D7: the ends only, as Pythagoras |
| Q5 | Where does the bar sit: a dock pane by the command line, a top toolbar, or at the cursor? Does DYN lose its station fields? | D10, D11: a dock pane; DYN loses them |
| Q6 | PERP and PAR: does the reference click also hold the start on it (one click), or is the start a second click as in Pythagoras? | D13: one click |
| Q7 | Pythagoras' Ctrl at the confirmation splits the shape at the point. Wanted, and in which commands? | Out of this work (§7); POINT and BREAK first if wanted |
| Q8 | Pythagoras' digits 2–9 divide a shape and snap to the division points. Mercator's digits start typed input. Wanted, and on which key? | Out of this work (§7) |
| Q9 | On touch, does a tap focus the box (opening the keyboard), or only show the bar? | D14: show only; a tap on the box focuses it |
| Q10 | Grip drags (a grip dropped on a line): hold for the bar too, or place at once? | Place at once; S4 confirms |

## 4. Scenarios

Each comes with its source and its place in the work. "Free" means it follows from D3 with no work of its own.

| # | Scenario | Source | In this work |
|---|---|---|---|
| SC1 | A point on a line at a distance from one of its ends, in any command (POINT, LINE, MOVE's base …) | owner, F1 | M3 |
| SC2 | The same past an end: a negative distance, or one longer than the line | F1 | M1 |
| SC3 | PERP from a point on its own reference, at a distance along it | owner (2nd example) | M3 (D13) |
| SC4 | PERP with reference A, its start on line B, by a distance along B or the perpendicular distance D to A | owner (3rd), D40 | M3 |
| SC5 | PERP with reference A, its start an existing point | owner (4th) | M3 (works today) |
| SC6 | SC3–SC5 for PAR | owner | M3 |
| SC7 | PAR on an arc or circle (a tangent), PERP on one (a radius) | F1, D40 | built |
| SC8 | A line's end on another line, by the new line's length L | F1 (`line2.htm`) | M1, M3 |
| SC9 | PERP's and PAR's end at the first line met, or at a typed length | D40 | built |
| SC10 | A point on an arc or a polyline's bulge, along it | owner ("arc"), Q3 | M1 |
| SC11 | A point on a full circle | owner ("circle"), Q3 | no fields (D7) |
| SC12 | A polyline: the point between the clicked segment's vertices | D7 | M2 |
| SC13 | A symbol inserted at a distance along a line (a manhole 12.30 m along a kerb) | F6 | free |
| SC14 | MOVE or COPY to a point at a distance along a line | F6 | free |
| SC15 | BREAK at a distance along a line | F6 | free |
| SC16 | Several points along one line in a row (Pythagoras' Shift lock) | F1 | free (POINT repeats) |
| SC17 | Repositioning: a second click elsewhere before Enter | owner ("placed or repositioned") | M3 (D9) |
| SC18 | A tap on a phone, then a typed distance | F9 | M5 |
| SC19 | Split the shape at the placed point (Pythagoras' Ctrl) | F1 | Q7, §7 |
| SC20 | Divide a shape into n parts and take a division point (Pythagoras' digits, MicroStation's divisor) | F1, F11 | Q8, §7 |
| SC21 | A point on a chain by cumulative distance and offset (Pythagoras' CDZ on a path) | F1 | §7 |
| SC22 | The new point's Z, interpolated along the line | F1 | §7 (Stage 3's points) |

## 5. Spikes

Each spike ends with its findings written into this file, with their evidence.

- **S1 — Pythagoras, watched.** The help leaves these open:
  - which end is the first distance field;
  - whether a click on the reference also asks for the start (D13);
  - whether an arc's distance is along it or its chord (D7);
  - which field comes first for a line's end on a line: the distances or L (D8);
  - whether the mouse moves a held point;
  - where the control panel sits.

  **How:** the owner shows it, or Claude drives Pythagoras through `windows-mcp`, in a new tab on a drawing Claude
  makes, leaving the owner's tabs alone. It needs the owner's go, and an unlocked PC.

  **Done when:** a table of the six answers, each with a screenshot (scrubbed) or the owner's word.
- **S2 — One query for the snap and its shape.**
  - `SnapResult` carries the shape it lies on, from the same query: a segment `{a, b}`, or an arc
    `{center, radius, start, sweep}` in the polyline's own direction.
  - `lineAt`'s second query goes (F3).

  **Done when:** red tests, then green:
  - the cursor at a polyline's vertex, near an intersection, and on a bulge drawn clockwise;
  - the cost of one hover unchanged in `bench.ts`.
- **S3 — The hold, focus and keys, in a throwaway prototype on the viewer.** A click holds and focuses a box in the
  dock; typing moves the point; Enter, Escape and Tab behave as D9 says. Checked against:
  - the keymap;
  - `steer`;
  - `measureKey`;
  - the command line's focus;
  - wheel zoom and pan while held;
  - a click on the canvas while a box has focus.

  **Done when:** a key table (key, where focus is, what happens) in this file, and D12's legs looked at by the owner.
- **S4 — The opt-outs.** Every point request (F6) is listed with "holds" or "places at once":
  - PLANE's `raw`;
  - grip drags (Q10);
  - the distance and angle requests (a radius picked on a line);
  - UCS points.

  **Done when:** the list is in §4's table or a new one, with the reason for each opt-out.
- **S5 — The bar on three screens.** The bar's three fields and its OK in the dock:
  - on a desktop;
  - on a tablet;
  - on a phone, where the bottom bar is narrow and the keyboard covers half the screen.

  **Done when:** an emulated E2E screenshot of each, and the owner's look on their own phone.

## 6. Plan

TDD: a red test first for every behaviour. By the owner's Mercator rule
(`feedback_mercator_subagents_worktrees_allowed`):
- Agents write each milestone's code and tests in worktrees, and run only their own unit-test files.
- The main thread merges, then runs the Nx app build and the E2E tests once, at the end.
- Shared files (`translations.json`, the viewer, this PRD) are written by one agent at a time, or in the main thread.
- **New keys in `apps/Mercator/Mercator/App_Data/translations.json` move no golden.**
  `tests/MintPlayer.Spark.Tests/Layering/Golden/` holds CodeCoverage's and QnA's translations only.

| # | Milestone | Depends on | Red tests first | Status (2026-12-08) |
|---|---|---|---|---|
| M0 | Spikes S1–S5 | — | — | Not started |
| M1 | The geometry: a `StationShape` (segment, arc with its direction); A and B along it, past its ends too; D to a line or a circle; L from a last point; the live values of a point | S2 | Unit: each field on a segment and an arc, both directions; negative and past the end; L with two meetings and none; D parallel (no point) | Not started |
| M2 | The snap carries its shape (S2); `lineAt` goes | M1 | Unit: S2's cases | Not started |
| M3 | The session's hold: `nearest` holds (D5), the switch (D6), Enter, Escape, a click elsewhere (D9), typing moves the point, every point request (S4's list), PERP and PAR's one click (D13) | M2, S1, S4 | Unit, through `command-drive.testing.ts`: SC1–SC6, SC8, SC10, SC12, SC17; a vertex places at once; the switch off places at once | Not started |
| M4 | The station bar in the dock (D10), its focus and keys (D9, S3), D12's legs and marker, DYN loses its fields (D11), the translations and their golden | M3, S3, S5 | App spec: the bar's fields, enabled by context, first focus, Tab, Escape not ending the command | Not started |
| M5 | Touch (D14): a tap holds without focus, ↵ places, the loupe shows the values | M4 | E2E (phone): a tap on a line, a tap on A, 5, ↵ | Not started |
| M6 | E2E: replace F4's hollow test; the owner's four examples (SC1, SC3, SC4, SC5) and SC8; adapt the tests that clicked a point on a line (F7) | M4, M5 | — | Not started |
| M7 | Docs: pointers in `mercator_PRD.md` §5.34 and §5.39 and in the styles PRD's D40, this file's log; then the one build and test run; the pull request | all | — | Not started |

## 7. Out of scope

- **Splitting the shape at the placed point,** Pythagoras' Ctrl (SC19, Q7).
- **Dividers:** Pythagoras' digits 2–9 and MicroStation's divisor (SC20, Q8). In Mercator a digit starts typed input
  (F10), so a divider needs a key of its own first.
- **A chain's cumulative distance and offset,** Pythagoras' CDZ on a path (SC21). It belongs with alignments and
  stationing, if they come.
- **The new point's Z** (SC22). Mercator's drawn points have no survey Z until Stage 3.
- **Ellipses, splines and hatch edges** (D7): no distance along them until the index keeps them as curves.
- **Other points lying on a shape as neighbours** (D7, Q4).
- **Pythagoras' Shift+Tab default field.**
- **The control panel's coordinate fields.** DYN and the command line take coordinates already.
- **AutoCAD's FROM and temporary tracking point** (F11).
- **A T-junction node** where a new line starts on another in linked mode (`docs/mercator_PRD.md` §5.42). Today only
  `VERTEX_SNAPS` link (F3).

## 8. Risks

- **The click changes for every drawing command.** A user used to AutoCAD expects a click on a line to place the
  point.
  - D6's switch is the way out. Its default is Q1.
  - The tests that click on lines change with it (F7, M6).
- **Focus moving from the canvas to the dock** must not swallow the next click or key. S3 proves the key table first.
- **Escape's meaning changes** while a point is held (D9). The first Escape no longer ends the command.
- **A phone's bar:**
  - the bottom bar is already full;
  - the keyboard covers the drawing.

  S5 and M5 address both, and the owner's phone has the last word, as with the lasso (#760, S3).
- **Arc stations in the polyline's direction** depend on S2 recovering a bulge's direction (F8).

## 9. Log

- 2026-12-08:
  - #801 merged (`adea257e4`), closing #778; its leftovers are #802. This work starts from master on
    `feat/mercator-point-on-shape`.
  - Three investigators ran: the session and snaps, the page's input, and Pythagoras' help. The other-CAD half did not
    run (F11 is [U]).
  - Four Pythagoras pages were read by hand (F1). Its Puntenbevestiging switch (F1) became D6.
  - Found by hand: #778's E2E test for D40 tests nothing (F4). The station fields are in DYN's box only, follow the
    cursor and are never focused.
  - This file was written: D1–D4 from the owner's request, D5–D14 Claude's, Q1–Q10 open for the owner.
