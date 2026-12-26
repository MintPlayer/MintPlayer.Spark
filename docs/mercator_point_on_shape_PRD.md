# PRD and plan: a point on a shape, placed by its distances, and the tools re-grouped

**Status (2026-12-08):** grilled and built (M0–M8); S1 (Pythagoras watched) not run.
- D1–D16 (§3) are the owner's: the request (§1) and the grill's Q1–Q13. D17–D20 are Claude's, from the evidence in §2.
- The owner asked to go straight on to the spikes and the implementation, the goal a green pull request.
- S1 waits for the PC to be free. S6's map waits for the owner's approval.

This file is both the PRD and the plan. It widens the styles PRD's D40 (`docs/mercator_styles_symbols_PRD.md`: PERP's
and PAR's three station fields) from those two commands to every point a command asks for. It amends:
- `docs/mercator_PRD.md` §5.34 (point entry) and §5.39 (dynamic input);
- §5.50–§5.54 (the tool windows, the toolbar, the status bar), through the re-group (D12).

Each of those sections gets a pointer here once the work lands.

**Amended by `docs/mercator_point_confirmation_PRD.md` (#937, 2026-12-23):** with point confirmation on, a click with no snap no longer
places at once (D5, D13, D17) but asks for its coordinates, in the same panel. It is off by default.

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

### The owner's (asked and grilled 2026-12-08)

- **D1 — A click on a plain spot on a shape holds the point and focuses the panel's first box; Enter places it.**
  - Typing a number first moves the point along the shape.
  - The owner confirmed §1's summary: "exactly".
- **D2 — The boxes show the distances to the shape's two neighbouring points,** live while the cursor hovers. Where they
  sit: D11.
- **D3 — Every command that asks for a point takes part,** PERP and PAR included.
- **D4 — PERP and PAR take a reference P first, then a start:**
  - held on P;
  - held on another line X, the new line still perpendicular or parallel to P;
  - or at an existing point.

  The owner's sequence is D9.
- **D5 — A well-known point never asks** (Q1). The owner: "If the cursor snapped to a well-known point, the app doesn't
  need to ask for distances or x/y coordinates."
  - **Placed at once:** every named snap:
    - endpoint, node and insertion;
    - intersection;
    - centre (the owner's example: "the center of a 3-point circle");
    - midpoint, perpendicular, tangent and quadrant;
    - the tracked points and the divisions (D16).
  - **Waits:** `nearest` alone, a plain spot on a shape. That includes a circle's or an ellipse's circumference: "if the
    cursor just snapped to the circumference of a circle/ellipse, you can ask for the distance to the neighboring lines".
  - **No snap** (OSNAP off): the click places where it is, as today.
  - **Hovering a well-known point on a shape,** the panel may still show its distances; the click does not wait.
- **D6 — The wait can be switched off** (Q2, B).
  - The switch is "Confirm a point on a shape", among the snap settings (a right click or a long press on OSNAP).
  - It is kept per browser with the other drafting toggles (`mercator.drafting`), and is on by default.
  - It is Pythagoras' Puntenbevestiging (F1).
  - Off, a click on a shape places at once, and the panel only shows the distances.
- **D7 — The neighbouring points** (Q3, A):
  - **An open shape measures to its own ends:**
    - a line's ends;
    - a polyline segment's two vertices, a closed polyline's too;
    - an arc's or a bulge's ends.
  - **A circle or an ellipse,** which has no ends, measures to the nearest crossing shape on either side, along it:
    - crossed once: both boxes count from that crossing, one each way round;
    - crossed by nothing: there is nothing to measure from, so a click places at once;
    - only shapes that can be snapped count: a layer set to Frozen or Hidden gives no neighbour.
  - **Other points lying on an open shape** (POINTs, symbols, other shapes' crossings) **do not count,** as in
    Pythagoras (F1).
- **D8 — Along the curve** (Q4, A): on an arc, a bulge, a circle and an ellipse the distance runs along the curve, so
  the two boxes add up to the curve's length between its neighbours. Straight (taped) distances are not offered.
- **D9 — PERP and PAR take two clicks, as in Pythagoras** (Q5, B). The owner's sequence:
  1. "You click the base-line P you want to draw perpendicular to - the line is marked with a ⟂ symbol".
  2. "You click anywhere else in the drawing, for example on another straight line X (between X1 and X2), the position
     of the point isn't well know, so the app asks for the distance to X1 or X2".
  3. "The user enters either the first or last distance value. The point is repositioned along the line X". Enter
     places it (D1).
  4. "The user moves the cursor, a preview line is drawn, starting from X perpendicular to P".

  More:
  - A click on P itself holds the start on P.
  - A click on a well-known point places the start there at once (D5).
  - PAR is the same, held parallel.
- **D10 — A third box, D or L, in one place** (Q6, C: "C is fine. Otherwise B"):
  - **D,** the perpendicular distance to P, applies when PERP's or PAR's start is on another shape than P.
    - D is focused first, as in Pythagoras and D40.
    - On P itself D is 0 and disabled, and the first distance is focused.
  - **L,** the new line's length, applies when the request has a last point (LINE's second point, a PLINE vertex, MOVE's
    second point).
    - The point is where the circle of radius L round the last point meets the shape: the meeting nearer the held
      point.
    - L comes after the distances in the Tab order. S1 checks Pythagoras' order.
  - D and L never apply together, so they share one place, as Pythagoras' L/D field does.
- **D11 — The panel floats at the cursor** (Q7). The owner, on "your eyes travel from the cursor to the bottom of the
  screen and back for every number": "Oh indeed, you placed the inputs in a floating overlay panel. Yes, I think i like
  that more actually when the user is drawing". D18 gives its details.
- **D12 — Re-group every tool, button and input to its logical place, in this pull request** (Q8, A). The owner:
  "Re-group all tools/buttons/inputs to their logical place".
  - Spike S6 audits every one and proposes a map.
  - The owner approves the map.
  - M6 builds it.
  - **Since #822** the map is the content of the tool set "All tools", which a user can change
    (`docs/mercator_tool_customization_PRD.md` D23).
- **D13 — Touch: a first tap previews, and a tap on its marker clicks.** The owner: "tap on a line should probably first
  show a red sparkling icon which disappears after 3 seconds, tapping that red icon again means actually clicking".
  - Which taps preview (Q9, Q10, B): a tap that snapped to something, a well-known point or a shape.
  - A tap on empty space places at once, as today.
  - D20 gives the details.
- **D14 — Grips** (Q11, A):
  - **The two-click grip edit waits** like any other point: click the grip, release, move, then click a plain spot on a
    shape.
  - **A drag released on a shape places at once.**
  - **Enter, during a grip edit:** with a point held it places the point; with none held it still goes to the next mode.
- **D15 — Split at the point, in POINT only** (Q12, B), as in Pythagoras' point tool. **Since #804**
  (`docs/mercator_line_tools_PRD.md` D8): in POINT and Split. Ctrl+Enter stays POINT's, and the tooltip names the Split
  tool for a split without a point:
  - Ctrl+Enter in the panel places the point and splits the shape there.
  - Both pieces keep the colour, layer and style.
  - On touch, a Split button in the panel does the same.
  - The tooltip says POINT only.
- **D16 — Dividers as a one-off snap, `/n`** (Q13, B):
  - `/3` typed at a point prompt makes the next point take only the hovered shape's points at thirds, along it (D8).
  - n runs from 2 to 19.
  - Like END, MID and INT, it serves one point.
  - A division point is well known, so it places at once (D5).
  - The help and the command line's suggestions show it.

### Claude's (from the evidence; the owner may override)

- **D17 — The hold, and the keys while it lasts:**
  - **The held point stays put** while the mouse moves on. The crosshair follows the mouse, and wheel zoom and pan still
    work (Pythagoras, `line2.htm`).
  - **The preview** is drawn with the held point: LINE's rubber band ends there, and PERP's perpendicular passes
    through it.
  - **The first distance counts from the neighbour nearer the click,** fixed at the click. It does not flip when a
    typed value passes the middle.
  - **A box typed** moves the point at once and recomputes the others.
    - The two distances add up to the length between the neighbours.
    - A negative value, or one past the other neighbour, continues along the shape: on a line's extension (F1), round
      an arc's or a circle's curve, up to a full turn.
    - A text that gives no point marks its box as invalid, and the point stays where it was.
  - **Number format:** a decimal point or comma (`typedNumber`). The values show in the drawing's unit, to 3 decimals as
    DYN does (DV `:3144`).
  - **Enter, or OK in the panel,** places the held point. Enter with nothing typed places it where it was clicked.
  - **Tab and Shift+Tab** move between the boxes. Pythagoras' Shift+Tab default field is left out (§7).
  - **Escape** lets the point go: hovering again, the command still running. A second Escape ends the command. The panel
    stops the key, which also fixes F4's double Escape.
  - **A click elsewhere** depends on where it lands:
    - on a plain spot on a shape, it holds again there;
    - on a well-known point, it places there;
    - on nothing, it places there.
  - **Space** is a character in a box, not Enter.
  - **Typing while only hovering** (nothing held) goes where it goes today: DYN's box or the command line, as a
    coordinate or a direct distance. The panel's boxes take keys only once a point is held. A direct distance typed
    while the cursor happens to cross a line keeps its meaning.
- **D18 — The panel at the cursor** (D11's details):
  - **One panel, with DYN on or off.** Q2's switch already decides the wait.
  - **While hovering** it follows the cursor, 18 px off as DYN's box does, and shows the live distances.
    - Off a shape it shows DYN's distance and angle when DYN is on, and nothing otherwise.
  - **Once a point is held** it stops following and pins beside the held point, in world coordinates. It stays with the
    point when the user zooms or pans, and the mouse can reach it.
  - **DYN's box and D40's three fields become this one panel.**
- **D19 — The canvas shows which end is which:**
  - two dimension-like legs along the shape, from the first neighbour to the point and from the point to the second;
  - each leg labelled with its box's letter and value, so the values can be read at the cursor;
  - the held point drawn with its own marker, filled where the hover marker is hollow.
- **D20 — The touch preview's details:**
  - The red marker pulses for 3 seconds. Its target is at least 44 px.
  - During the preview the panel shows the live distances.
  - **A tap on the marker is the click:**
    - a well-known point places;
    - a plain spot holds the point and focuses the first box. The keyboard opens, and its Enter places the point.
    - **The box keeps the focus** (fixed in #822's pull request, 2026-12-12). A browser sends a tap's mouse down after its
      touch, and the drawing took the focus with it. Measured with Chromium's touch emulation, the box is focused 11–80 ms
      after that mouse down, so it won. With the order forced the other way the box lost the focus, 4 times out of 4, and
      a phone would close its keyboard. A tap that gives a field the focus now keeps it there (`tapGaveFocus`); that covers
      the text editor too.
  - **A tap elsewhere** moves the preview there.
  - **As today:** a drag pans, and a long press aims with the loupe.
  - **Near the screen's edges** the panel flips to the other side of the point, and keeps clear of the ↵ (S5).
- **D21 — D6's switch brings the on-shape snap with it.** The default OSNAP set leaves `nearest` out, as AutoCAD's does
  (`app/viewer/drafting-aids.ts:61-62`), so D5's wait would never be seen by most users.
  - **Switch on:** a point request offers the on-shape position on a shape under the cursor, kind `nearest`, whether or
    not Nearest is ticked.
    - It stays the fallback it already is: `snapAmong` returns `best ?? nearest` (`snap-index.ts:307`), so every exact
      snap within the aperture still wins.
    - A one-off snap (`END`, `/3`, `NON` …) still decides its point alone.
  - **Switch off:** `nearest` comes only from the running kinds, as today.
  - **Why not tick Nearest by default instead:** a browser that already saved its drafting settings would keep its old
    set, so the feature would not reach an existing user.

### The owner's, after the grill (2026-12-08)

- **D22 — While D6's switch is on, a circle's or an arc's centre snaps near the centre alone.**
  - **The conflict:**
    - Mercator offers the centre from anywhere on the curve, as AutoCAD does (`docs/mercator_PRD.md` §5.24;
      `snap-index.ts:284`, measured as `min(toCurve, toCentre)`).
    - The centre is well known (D5), so on a circle or an arc it always beat the plain spot. The plain spot is only
      the fallback.
    - So the owner's "the circumference of a circle asks for distances" never showed while Center was ticked, and it is
      ticked by default.
  - **The owner chose** "Centre only at the centre, when confirm is on", from three options. The other two were always
    at the centre, or keep it from the curve.
  - **Built:** `SnapOptions.centerFromCurve`.
    - The session sets it false while the switch is on and no one-off snap is typed.
    - A typed `CEN` keeps AutoCAD's centre from the curve for its one point.
    - With the switch off, nothing changes.
  - **Tests:** four in `point-on-shape.test.ts`:
    - red without the change: a circle's curve holds; an arc's centre is found from the arc's far side;
    - guards that passed before and after: the switch off; `CEN`.
- **D23 — The re-group map in S6 is approved as posted** (Q14, "Build it as posted"). It amends
  `docs/mercator_lasso_select_PRD.md` D1: Pan moves to View, apart from Select and Lasso.
  - **Measured after the build:** the four default stacks need about 924 px of height, from `tool-windows.ts`'s
    measures:
    - Draw and Modify start each group on a new row: 7 and 6 rows;
    - the fourth window adds its frame and tabs.
  - **Available:** about 694 px at the E2E desktop (1520 × 860), and about 914 at 1920 × 1080. So the windows wrap into a
    second column that covers about 40% of the drawing. The three stacks before needed about 663 px and fitted one
    column.
  - **The owner (Q16):** "The panel content scrolls anyway. So i don't really consider it problematic." Kept as built.

### Claude's, after the build (2026-12-08)

- **D24 — The point panel keeps clear of what lies over the canvas.**
  - **Found in the browser:** at 1280 × 800, a point held near the windows' columns put its panel under the Modify and
    Properties windows, out of sight. The flip (D20) knew only the canvas's edges.
  - **Now:** the edges choose first. Then the first of the four placements is taken that stays on the canvas, above the
    ↵ strip, and under nothing but the viewer's own elements: `document.elementFromPoint` at the panel's corners and
    middle.
  - **The size** is the panel's own once shown (measured 176 × 190), not the estimate (190 × 150), the open point the
    page's agent left. Its first showing is placed by the estimate, and placed again once drawn (`afterNextRender`).
  - **A phone's canvas** is about as narrow as the panel beside its point, so neither side fits. The panel slides across
    to stay on the canvas, still 18 px above or below the point, which stays in sight. Found by the phone E2E: once D25
    let the panel show, it ran off the canvas's width.
  - **Test:** the PERP E2E asserts that the held panel overlaps no `.dock-floating`.
- **D25 — A tap's preview outlives the finger's lift.** A touch pointer leaves the canvas as it lifts, and the gestures
  report that as a hover of nothing. That cleared the hover the tap had just set, and with it the panel, while the marker
  stayed.
  - **Now:** while a tap's preview is up, a leave is ignored.
  - **The preview's end** clears a finger's hover.
  - **Found by** the phone E2E, red on its first run.

### The owner's, after the pull request was queued (2026-12-08)

- **D26 — A synchronize writes each file in the line endings it already has.**
  - **Found by the owner's question**, "does running the synchronize change the JSON files?". On this branch Mercator's
    `--spark-synchronize-model` rewrote three files:
    - `translations.json`: key order only (the seeder's ordinal order, `description` before `label`). Its parsed
      content was identical. Committed.
    - `Model/Drawing.json` and `modelHashes.json`: line endings alone. Git normalizes them away on add.
  - **The cause:** `.gitattributes` checks `apps/*/*/App_Data/**/*.json` out as LF (`eol=lf`, which beats this machine's
    `core.autocrlf=true`), and `.editorconfig` says LF too. But on Windows the writers wrote CRLF:
    - the model files (`ModelSynchronizer.WriteModelFile`) and `modelHashes.json` (`ModelHashFile.Write`) took
      System.Text.Json's `Environment.NewLine`;
    - the translations seeder meant to keep the file's own ending, but for an LF file it fell back to
      `Environment.NewLine`.
    - So every synchronize on Windows listed the files in `git status` though nothing had changed. That is what
      `.gitattributes`' `eol=lf` comment says it prevents.
  - **The owner chose, in two steps:**
    1. "Fix the writers", from three options. The other two were to change `.gitattributes`, or to file an issue only.
    2. Then: "The gitattributes method is still the most reliable. So the crlf for the model-json files should be set
       correctly, and we can run it on all applications in this repo this one time to normalize all json files."
  - **Built, the writers:** `SparkTextFile` (Abstractions, internal).
    - The three writers write in the line ending the file already has: CRLF if it has any, LF if it has lines without
      one.
    - A new file takes the platform's ending, as before.
    - It is kept beside step 2: without it, a synchronize on Linux (a developer's, CI's) would write LF into the CRLF
      checkout, the same churn the other way round.
    - The security baseline already writes `\n` and is left alone. `SparkJson.Write`, a library delta, writes `\n`, and
      is now converted like the rest.
  - **Built, the attributes:**
    - `.gitattributes`: `apps/*/*/App_Data/**/*.json` and `benchmarks/*/App_Data/**/*.json` are `eol=crlf`. The
      security baseline `.txt` stays `eol=lf`.
    - `.editorconfig` follows, as does the repository CLAUDE.md's section, now "Regenerated files have a fixed line
      ending".
    - The repository stores LF as before, so no committed file changes by the attribute alone.
    - The model hashes are structural (`ModelFileShape`, `ConfigFileShape` parse the JSON), so a CRLF checkout in an
      app's image changes no hash and cannot stop a deployed app.
    - The merge queue's regenerate step builds its patch through `git add`, which normalizes line endings.
  - **The one-time normalization:**
    - The 165 App_Data JSON files were checked out again: 72 had been CRLF on this machine, 93 LF, all LF in the
      repository.
    - Then every app was built and synchronized once.
  - **Test:** `SynchronizeLineEndingsTests`, LF and CRLF for the model and hash files and for a seed. The LF cases are red
    on Windows before the change (2 of 4 failed), and the model files' CRLF case on Linux. With the change, it and the
    synchronize classes passed: 228 tests.

### Questions and answers (grilled 2026-12-08)

The first draft's table (Q1–Q10) is replaced by the questions as they were asked.

| # | Question | The owner's answer |
|---|---|---|
| Q1 | Which clicks wait for the distances? | A well-known point never asks; a plain spot on a shape waits, a circle's or an ellipse's circumference included (D5) |
| Q2 | Can the wait be switched off? | B: a switch among the snap settings, per browser, on by default (D6) |
| Q3 | What counts as a neighbouring point? | A: an open shape's own ends; a circle's or an ellipse's nearest crossings (D7) |
| Q4 | On a curve, along it or straight? | A: along (D8) |
| Q5 | PERP and PAR: one click or two before the start? | B: two, with the owner's sequence (D9) |
| Q6 | A third box besides the two distances? | C: D or L, D first in PERP and PAR (D10) |
| Q7 | Where do the boxes sit? | A floating panel at the cursor (D11) |
| Q8 | The re-group: in this work or separately? | A: in this pull request, after an audit (D12) |
| Q9 | Touch: does a tap open the keyboard? | A first tap previews with a red marker for 3 s; a tap on it clicks (D13) |
| Q10 | Which taps preview? | B: a tap that snapped to something (D13) |
| Q11 | Does a grip's new position wait? | A: the two-click way waits, a drag does not (D14) |
| Q12 | Split at the point (Pythagoras' Ctrl)? | B: in POINT only, Ctrl+Enter, a Split button on touch (D15) |
| Q13 | Dividers (Pythagoras' digits)? | B: a one-off snap `/n` (D16) |
| Q14 | Build S6's re-group map as posted? | "Build it as posted" (D23) |
| Q15 | What wins on a circle's curve, the centre or the distances? | "Centre only at the centre, when confirm is on" (D22) |
| Q16 | The four default stacks wrap into two columns: what should the default be? | "Not really problematic": a window's content scrolls; kept as built (D23) |

## 4. Scenarios

Each comes with its source and its place in the work. "Free" means it follows from D3 with no work of its own.

| # | Scenario | Source | In this work |
|---|---|---|---|
| SC1 | A point on a line at a distance from one of its ends, in any command (POINT, LINE, MOVE's base …) | owner, F1 | M3 |
| SC2 | The same past an end: a negative distance, or one longer than the line | F1 | M1 |
| SC3 | PERP from a point on its own reference P (click P, then P again) | owner | M3 |
| SC4 | PERP with reference P, its start on line X, by a distance along X or the perpendicular distance D to P | owner (D9), D40 | M3 |
| SC5 | PERP with reference P, its start an existing point | owner | works today |
| SC6 | SC3–SC5 for PAR | owner | M3 |
| SC7 | PAR on an arc or circle (a tangent), PERP on one (a radius) | F1, D40 | built |
| SC8 | A line's end on another line, by the new line's length L | F1 (`line2.htm`) | M1, M3 |
| SC9 | PERP's and PAR's end at the first line met, or at a typed length | D40 | built |
| SC10 | A point on an arc or a polyline's bulge, along it | owner, D8 | M1 |
| SC11 | A point on a circle or an ellipse, between its nearest crossings | owner (Q1), D7 | M1, M2 |
| SC12 | A polyline: the point between the clicked segment's vertices | D7 | M2 |
| SC13 | A symbol inserted at a distance along a line (a manhole 12.30 m along a kerb) | F6 | free |
| SC14 | MOVE or COPY to a point at a distance along a line | F6 | free |
| SC15 | BREAK at a distance along a line | F6 | free |
| SC16 | Several points along one line in a row (Pythagoras' Shift lock) | F1 | free: POINT repeats (`drafting-commands.ts:551-557`) |
| SC17 | Repositioning: a second click elsewhere before Enter | owner | M3 (D17) |
| SC18 | A tap previews, a tap on the red marker clicks, then a typed distance | owner (D13) | M5 |
| SC19 | POINT splits the shape at the point: Ctrl+Enter, or Split on touch | owner (D15) | M3, M4 |
| SC20 | `/3`: the next point at a third of the hovered shape | owner (D16) | M1, M3 |
| SC21 | A grip moved to a distance along a line, the two-click way | owner (D14) | M3 |
| SC22 | A well-known point placed at once: an end, an intersection, a 3-point circle's centre | owner (D5) | M3 (a regression test) |
| SC23 | The wait switched off: a click on a shape places at once | owner (D6) | M3 |
| SC24 | A point on a chain by cumulative distance and offset (Pythagoras' CDZ on a path) | F1 | §7 |
| SC25 | The new point's Z, interpolated along the line | F1 | §7 (Stage 3's points) |

## 5. Spikes

Each spike ends with its findings written into this file, with their evidence. The owner asked to go straight on to
the spikes and the implementation (2026-12-08). S2, S3 and S5 are therefore done inside their milestones, with their
evidence written here.

- **S1 — Pythagoras, watched.** The help and the grill leave these open:
  - which end is the first distance field;
  - whether the mouse moves a held point;
  - which comes first for a line's end on a line: the distances or L;
  - whether the digits stay active for several points;
  - where the control panel sits.

  **How:** Claude drives Pythagoras through `windows-mcp`, in a new tab on a drawing Claude makes, leaving the owner's
  tabs alone. This takes over the mouse and the keyboard, so it runs only while the owner is away from the PC, with the
  owner's go. Until then D17 and D10 stand.

  **Done when:** a table of the five answers, each with a scrubbed screenshot.
- **S2 — One query for the snap and its shape** (in M1 and M2):
  - The cursor's snap carries the shape it lies on, from the same query: a segment, an arc, or a circle or an ellipse
    between its crossings. `lineAt`'s second query goes (F3).
  - The crossings of a circle or an ellipse come only from shapes that can be snapped.
  - A bulge's arc does not need its polyline's direction (F8). The first distance counts from the neighbour nearer the
    click, whichever way the arc was stored.

  **Done when:** red tests, then green:
  - the cursor at a polyline's vertex, near an intersection, and on a bulge;
  - a circle crossed by nothing, once, twice and many times; an ellipse;
  - one hover's cost unchanged in `bench.ts`, and a circle's crossings in a dense drawing costing about one snap query.

  **Findings (2026-12-08, `e8ce4cc70`, the library's agent):**
  - **The snap carries its shape:** `SnapResult.on`, from the same query; `lineAt` is gone. `station-finder.ts` builds
    the station shape. An ellipse's chords carry an `ellipse` pack tag (`cell-snaps.ts`), so it is a chain of chords
    measured along.
  - **Cost** (`benchStations`: 20,000 entities in a 150 m square, a circle of radius 60):
    - one hover's snap: p50 0.33 ms, the same with the station on a line;
    - `benchSnap` against `f2150d4e6`: p50 0.010–0.023 ms before, 0.011–0.024 ms after;
    - a circle's crossings: about 7 ms (p95 11 ms) on the first hover over it, then 0.6 ms while the cursor stays on it.
  - **Missed the target** of "about one snap query": the crossings cost about 20 snaps, once per shape. That is accepted:
    7 ms happens once, when the cursor first reaches a circle.
  - **Found, and fixed:** a closed ellipse offered an `intersection` at its chain's start vertex, which placed at once.
    - **The cause:** an entity's primitives are indexed in runs of 32, so one curve of chords is several index items.
      `snapAmong` skips only neighbouring primitives within one item.
    - **So it also offered crossings** where two chords of one curve meet across items: the chain's close, and every
      run boundary.
    - **The fix:** `chordsShare` in `snap-index.ts` skips a crossing at a vertex two chords of the same entity share.
    - **Test:** `point-on-shape.test.ts`, "a closed ellipse offers no intersection where its chain of chords closes".
      It was red first, and its first fix (the same item only) stayed red until the items of one entity were matched by
      id.
- **S3 — Focus and keys** (in M4): a key table for D17 (key, where the focus is, what happens), checked in the browser
  against:
  - the keymap, `steer`, `measureKey` and the command line;
  - wheel zoom and pan while a point is held;
  - a click on the canvas while a box has focus.

  **As built (`5778b061b`, the page's agent; the browser check is still to do).** With the focus in a box, once a point
  is held:

  | Key | Effect |
  |---|---|
  | typing | `typePanel` moves the point live; text that gives no point marks the box `aria-invalid` |
  | Tab, Shift+Tab | the next or previous enabled box, wrapping |
  | Enter | `placeHeld()` |
  | Ctrl+Enter | `placeHeld({ split: true })`, only where the panel `splits` |
  | Escape | `releaseHeld()`; the key is stopped only when that returned true, so the command keeps running |
  | Space | a character |

  - **With the focus on the canvas:** Enter places a held point, and otherwise is `enter()` as before. The first Escape
    lets a held point go; the second ends the command.
  - **While hovering with DYN on,** DYN's fields stay under the panel's boxes, so typing still reaches them. With DYN
    off, typing goes to the command line.
- **S4 — The opt-outs.** Every point request (F6) is listed as "waits" or "places at once", with the reason for each
  opt-out:
  - PLANE's `raw`;
  - a grip's drag (D14);
  - the distance and angle requests (a radius picked on a line);
  - the UCS points.

  **Findings (2026-12-08, `e8ce4cc70`):**
  - **Holds on a plain spot**, with the switch on:
    - every drafting and modify point request, but those below;
    - the grips' two-click prompts;
    - `detachVertex`;
    - the UCS points.
  - **Places at once:**
    - any snap but `nearest`, and no snap;
    - a request already tied to a line, with `hold`, `constrain` or Draw parallel's lock: PERP's and PAR's end, Draw
      parallel;
    - `raw` (PLANE);
    - a drag's release (`PickKeys.drag`);
    - the distance and angle requests;
    - a typed one-off snap, `/n` included.
  - **Changed by it:** `modify-commands.test.ts`'s BREAK test picked on a line, which now holds. It gained Enter steps.
- **S5 — The panel and the touch preview on three screens** (in M5): the panel's placement and flip, and the red marker,
  on a desktop, a tablet and a phone.

  **Done when:** an emulated E2E screenshot of each, and the owner's look on their own phone.
- **S6 — The re-group audit** (D12). It lists every tool, button and input, wherever it is:
  - the top bar;
  - the tool windows;
  - the bottom tray's panes;
  - the cursor panel;
  - the menus.

  For each: where it is, where it belongs by task, and what moving it changes in the E2E tests and the saved dock
  layouts. The grill's first look:
  - Import into sits in Navigate.
  - Layers and Properties are in both the top bar and Navigate.
  - The UCS panel and Plan view sit in Navigate.
  - Measure shares Navigate's window, and Quick select sits in Organise.
  - The input aids are spread over three places.

  **Done when:** the owner approves the map. Nothing moves before that.

  **Findings (2026-12-08, read by hand at `f2150d4e6`):**
  - **The tool windows** (`app/editor/tool-windows.ts:65-124`; default stacks Navigate + Measure, Draw, Modify +
    Organise, `:58`):
    - **Navigate** holds five jobs:
      - the pointer and the selection: Select, Lasso, Pan, Groups whole, Add, Remove;
      - the view: the zooms, Plan view, Hide, Isolate, End isolation;
      - two panels: Layers and Properties;
      - the coordinate systems: the UCS commands and the UCS panel;
      - a file action, Import into;
      - plus the palettes' own size toggle (`cycleSize`).
    - **Draw** holds every drafting command, text included, in one run: about 30.
    - **Modify** holds every modify command and Match properties.
    - **Organise** holds draw order and groups, Quick select, Update from library and the node commands.
    - **Styles/Layers** is a panel, with no tools.
  - **The editor's top toolbar** holds:
    - the progress, Report, Save and the command-line toggle;
    - the window toggles, and the Windows menu with Reset.

    Its zoom, Layers and Properties buttons show only outside the editor (`!barsOutside()`,
    `viewer/drawing-viewer.component.html:245, 272`). Named views and Snapshots show in both.
  - **The bottom tray** holds the layouts, the drafting aids (GRID … LINK) and the status (coordinates, CRS, second CRS,
    scale). The command line opens on demand. DYN's box sits at the cursor.
  - **Keyboard and menu only:** Select all, the clipboard, Duplicate, the style dialog, copy and paste style, the current
    properties, Open library, the palette (Ctrl+K) (`viewer/viewer-commands.ts:39-120`).

  **Proposed map:** one task per window, in the Windows menu's order. The commands keep their ids, keys and icons.

  | Window | Holds | From |
  |---|---|---|
  | **Select** (new) | Select, Lasso, Add, Remove, Groups whole, Quick select | Navigate; Quick select from Organise |
  | **View** (Navigate, renamed) | Pan, Zoom in, Zoom out, Zoom window, Zoom extents, Plan view, Hide, Isolate, End isolation | Navigate |
  | **Measure** | unchanged | — |
  | **Draw** | five groups with a separator between them:<br>• lines: Line, Polyline, Construction line, Ray<br>• curves: the arcs, circles and ellipses, Spline<br>• construction: Parallel, Perpendicular, Draw parallel, Bisector<br>• areas: Rectangle, Polygon, Plane<br>• points: Point, Insert symbol (Hotspot and Snap point in a style drawing) | Draw |
  | **Annotate** (new) | Text, MText; the home of dimensions and labels later | Draw |
  | **Modify** | three groups with a separator between them:<br>• transform: Move, Copy, Rotate, Scale, Mirror, Align, Stretch, the arrays<br>• shape: Offset, Trim, Extend, Pythagoras' three, Lengthen, Lengthen line, Break, Join, Fillet, Chamfer<br>• clean-up: Erase, Explode, Overkill, Reverse | Modify |
  | **Organise** | Draw order, Text to front, Group, Ungroup, Group edit, the node commands | Organise |
  | **Properties** (new) | Layers, Properties, Match properties, Update from library | Navigate, Modify, Organise |
  | **Coordinate systems** (new) | the UCS commands, the UCS panel | Navigate |

  **Outside the windows:**
  - **The top toolbar,** in three groups:
    - drawing: Save, Undo, Redo, Import into (from Navigate), Report, Snapshots;
    - windows: the toggles, and the Windows menu with the palettes' size (from Navigate) and Reset;
    - input: the command line's toggle and the palette (Ctrl+K).
  - **The bottom tray:**
    - Input: the drafting aids, with D6's switch in OSNAP's settings;
    - Status: coordinates, CRS, second CRS and scale;
    - Layouts: unchanged.
  - **At the cursor:** the point panel (D11).
  - **Default stacks:** Select + View + Measure; Draw + Annotate; Modify + Organise; Properties + Coordinate systems.

## 6. Plan

TDD: a red test first for every behaviour. By the owner's Mercator rule
(`feedback_mercator_subagents_worktrees_allowed`):
- Agents write each milestone's code and tests in worktrees, and run only their own unit-test files.
- The main thread merges, then runs the Nx app build and the E2E tests once, at the end.
- Shared files (`translations.json`, the viewer, this PRD) are written by one agent at a time, or in the main thread.
- **The library's new API is stubbed on the branch first** (`point-panel.ts`, the session's methods), so the page's
  agent types against it. A worktree resolves `@mintplayer/mercator-snap` from the main checkout.
- **New keys in `apps/Mercator/Mercator/App_Data/translations.json` move no golden.**
  `tests/MintPlayer.Spark.Tests/Layering/Golden/` holds CodeCoverage's and QnA's translations only.

| # | Milestone | Depends on | Red tests first | Status (2026-12-08) |
|---|---|---|---|---|
| M0 | The library's API stubbed on the branch; S6's audit for the owner | — | — | Done (`f2150d4e6`, `a02f7a69e`) |
| M1 | The geometry: a station shape (segment, arc, circle or ellipse between crossings); the two distances along it, past its neighbours; D to a line or a circle; L from a last point; the live values; the `/n` division points | M0 | Unit: each field on a segment and an arc, both ways; a circle with one and two crossings; an ellipse; negative and past a neighbour; L with two meetings and none; D parallel; `/n` on a line and an arc | Done (`e8ce4cc70`) |
| M2 | The snap carries its shape (S2); the crossings of a circle or an ellipse; `lineAt` goes | M1 | Unit: S2's cases | Done (`e8ce4cc70`, `ae558784e`) |
| M3 | The session: `nearest` waits and a well-known point places (D5); the switch (D6); the hold, Enter, Escape, a click elsewhere, typing (D17); every point request (S4); PERP's and PAR's two clicks with D first (D9, D10); the grip's two-click way (D14); POINT's split (D15); `/n` (D16) | M2 | Unit, through `command-drive.testing.ts`: SC1–SC6, SC8, SC10–SC12, SC17, SC19–SC23 | Done (`e8ce4cc70`; D22 `ae558784e`) |
| M4 | The panel at the cursor (D11, D18), its focus and keys (S3), the canvas legs and marker (D19), DYN's box merged, the switch in the snap settings, the translations | M0 | App spec: the panel's boxes by context, the first focus, Tab, Escape not ending the command, Ctrl+Enter | Done (`5778b061b`; D24 `396e3132b`) |
| M5 | Touch (D13, D20): the preview, the tap on the marker, the panel's flip near the edges | M4 | E2E (phone): a tap previews, a tap on the marker holds, a typed distance, ↵ | Done (`5778b061b`; D25 `396e3132b`) |
| M6 | The re-group (D12), by S6's approved map: panes, windows and the top bar; the saved layouts | S6 | Unit: the tool windows' lists. E2E: the moved tools in their new places | Done (`a9dcd98ac`) |
| M7 | E2E: F4's hollow test replaced; the owner's sequence (D9) end to end; SC1, SC8, SC11, SC19, SC21, SC22; the tests that clicked a point on a line adapted (F7) | M3–M6 | — | Done (`5778b061b`, `396e3132b`); M6's changed classes not run locally |
| M8 | Docs: pointers in `mercator_PRD.md` §5.24, §5.34, §5.39 and §5.50–§5.54, in the styles PRD's D40 and the lasso PRD's D1; this file's log; the one build and test run; the pull request | all | — | Done: pointers, log, the app build and specs, the point-on-shape E2E class, the browser check |

## 7. Out of scope

- **A chain's cumulative distance and offset,** Pythagoras' CDZ on a path (SC24). It belongs with alignments and
  stationing, if they come.
- **The new point's Z** (SC25). Mercator's drawn points have no survey Z until Stage 3.
- **Splines and hatch edges:** no distance along them until the index keeps them as curves.
- **Other points lying on an open shape as neighbours** (D7).
- **A split in any command but POINT** (Q12's C), and a running divider (Q13's C).
- **A touch way to choose a one-off snap,** an existing gap (`docs/mercator_PRD.md` §5.39). `/n` is typed, so a phone
  has no dividers.
- **Pythagoras' Shift+Tab default field.**
- **The control panel's coordinate fields.** DYN and the command line take coordinates already.
- **AutoCAD's FROM and temporary tracking point** (F11).
- **A T-junction node** where a new line starts on another in linked mode (`docs/mercator_PRD.md` §5.42). Today only
  `VERTEX_SNAPS` link (F3).

## 8. Risks

- **The click changes for every drawing command.** A user used to AutoCAD expects a click on a line to place the
  point.
  - D6's switch is the way out.
  - The tests that click on lines change with it (F7, M7).
- **Focus moving from the canvas into the panel** must not swallow the next click or key (S3).
- **Escape changes meaning** while a point is held (D17): the first Escape no longer ends the command.
- **Enter means two things during a grip edit** (D14).
- **Almost every tap previews.** In a dense survey nearly every tap snaps to something, so most touch points take two
  taps (D13).
- **The re-group (D12):**
  - saved dock layouts may reset once;
  - many E2E tests click tools by their window;
  - the pull request mixes two changes.
- **A circle's or an ellipse's crossings** are searched on every hover in a dense drawing (S2).
- **A phone:** the panel's placement and the keyboard (S5).

## 9. Log

- 2026-12-08:
  - #801 merged (`adea257e4`), closing #778; its leftovers are #802. This work starts from master on
    `feat/mercator-point-on-shape`.
  - Three investigators ran: the session and snaps, the page's input, and Pythagoras' help. The other-CAD half did not
    run (F11 is [U]).
  - Four Pythagoras pages were read by hand (F1). Its Puntenbevestiging switch (F1) became D6.
  - Found by hand: #778's E2E test for D40 tests nothing (F4). The station fields are in DYN's box only, follow the
    cursor and are never focused.
  - The first draft was written (`7d399c6d0`): D1–D4 from the owner's request, Claude's D5–D14, Q1–Q10 open.
  - **The owner confirmed §1's summary and was grilled: Q1–Q13** (§3). Changed from the first draft:
    - the boxes float at the cursor, not in a dock pane;
    - circles and ellipses measure to their nearest crossings; the draft had no boxes on them;
    - PERP and PAR take two clicks, as in Pythagoras;
    - the split (POINT only) and the dividers (`/n`) came into scope;
    - touch got the owner's preview tap;
    - the re-group of every tool, button and input joined this pull request (S6, M6).

    The decisions were renumbered D1–D20.
  - The owner: "You can immediately move to the spikes + implementation", the goal a green pull request.
  - **M0:** the API stubbed (`f2150d4e6`); S6's audit and map written (`a02f7a69e`).
  - **Two agents built in worktrees, in parallel:** the library (M1–M3) and the page (M4, M5, M7). Their commits were
    cherry-picked unchanged: `e8ce4cc70` and `5778b061b`.
    - **The library's agent did not keep to TDD or the run limit:** it wrote tests and code together. One existing test
      broke on the new behaviour, BREAK's pick on a line, and gained Enter steps (S4's findings).
    - **The page's agent could not build in its worktree:** it had no .NET restore and no installed `node_modules`.
      It ran the app's specs with `--excludeTaskDependencies` and a junction to the main checkout's `node_modules`.
      Three runs beyond the limit: two failed on that environment, and one passed (212 tests, 31 files). The junction
      was removed before the worktree.
    - **Its E2E tests were compiled, not run,** and against the stubs: the panel showed nothing until the library
      landed.
  - **Found while merging:**
    - Nearest is off in the default snaps, so the panel would never show. D21: the switch brings it.
    - The centre snap from a circle's curve outranked the curve. The owner chose D22.
    - A closed ellipse offered a crossing at its own start (S2's findings).

    Both fixes were red first: `ae558784e`.
  - **The owner approved S6's map as posted** (D23). M6 went to an agent in a worktree.
  - The snap library's suite, once after the fixes: 51 files, 776 passed, 1 skipped.
  - The pointers went into `mercator_PRD.md` §5.24, §5.34, §5.39 and §5.50–§5.54, the styles PRD's D40 and the lasso
    PRD's D1.
  - **The `/n` suggestions** were listed under every point prompt, before anything was typed: nine lines under LINE's
    Undo and Close. A suggestion can now be `typedOnly`, listed once its hint is typed (`optionsFor`,
    `command-line.component.spec.ts`). It was not run red: a single spec file needs the whole app build, and the code
    plainly lacked the filter. It ran green in the one app run below.
  - **M6, the re-group, by an agent in a worktree** (`a9dcd98ac`, cherry-picked unchanged):
    - **The windows** are S6's map. Two commands the map left out went into Modify's shape group: DIVIDE and MEASURE.
      Export joined the top bar's drawing group, beside Import into.
    - **The View window keeps the pane id `navigate`;** only its title changed.
    - **The size toggle** is an item of the Windows menu (`data-tool-window-size`).
    - **A saved layout that lacks a new window,** open or closed, is not restored (`restoreToolLayout`): the new default
      opens once and is saved from then on. Replaced in #822: the new window is placed in the layout that was kept
      (`docs/mercator_tool_customization_PRD.md` D14).
    - **It did not keep to TDD:** it wrote `tool-windows.spec.ts` after the code.
    - **Its one E2E build ran `npm install` in the worktree,** which has no `node_modules`. It was still installing five
      minutes in, when the main thread stopped the build and then the agent. The agent then reported the install's exit
      code 1, most likely from that stop. The build compiled nothing. The 20 workspace junctions the install left
      pointed inside the worktree, and were removed before it.
    - **E2E edits:**
      - `MercatorDraftingTests`: Select's and Lasso's window; the View tab clicked before Zoom and Pan; four floating
        windows, the right-edge bound 0.5 of the width.
      - `MercatorDraftingStylesTests`: Layers in Properties.
      - `MercatorSymbolsTests`: the size toggle in the Windows menu.
      - `MercatorViewerTests`: a phone opens on Select.
  - **The one integration run, in the main checkout** (the Mercator host stopped first, with the owner's go):
    - `nx run @spark-apps/mercator:test -c local`, which builds the production bundle first: 32 files, 224 tests passed.
    - `dotnet build tests/MintPlayer.Spark.E2E.Tests`: 0 errors.
  - **`MercatorPointOnShapeTests`, run alone, four times:**
    1. **All 8 failed at once.** `localStorage` was written before the page had left `about:blank`. Now the test opens
       the app's page first.
    2. **6 passed and 2 failed:**
       - **PERP:** the reference click on the bottom line landed on the command line's strip, which covers the
         canvas's foot. And `line.dxf`'s three lines are parallel, so D was rightly disabled on X. The test now clicks the
         top line, draws an upright X across the three, and types both D and the last distance. The browser showed the
         same values: D 13.855 to 10 gives 12.320 and 12.680; the last distance 5 gives 20.000.
       - **The phone:** D25.
    3. **7 passed:** the phone's panel ran off the canvas's width (D24's slide).
    4. **8 passed.**
  - **The browser check** (a dev host, the scratch drawing `line.dxf`, deleted afterwards):
    - the owner's sequence end to end in Dutch;
    - Tab from D to A to B;
    - the panel under the windows (D24) and the two columns (Q16).
  - **Found on the way, not this work's:** Spark's `delete-many` answers 204 with a JSON body, so Kestrel throws after
    the delete. Deleting the scratch drawing hit it. Filed as #803.
  - **Not run here:** the E2E classes M6 changed (`MercatorDraftingTests`, `MercatorDraftingStylesTests`,
    `MercatorSymbolsTests`, `MercatorViewerTests`). They are left to the pull request's checks.
  - **Two faults in M6's E2E edits**, which the pull request's checks found (4 tests):
    - **The size toggle:** the Windows menu closes after a choice, as the test assumed. But it keeps its items in the
      page, hidden, so the test's check that the item was gone (a count of 0) never held. Run locally, a first fix that
      kept the menu open failed: the item was hidden at the second press. The test now checks that the item is hidden,
      and waits for each mode in `localStorage`.
    - **The lasso:** three tests zoom out first through `ZoomOutAsync`, which now clicks View's tab. View then stays in
      front of Select, in the same stack, so the Lasso button is hidden. The helper brings Select back to the front.
      The phone's lasso test does not zoom, and passed.
