# PRD and plan: point confirmation, a click on a free spot asks for its coordinates

**Status (2026-12-23):** built (M0 to M4), for #937. The owner answered Q1 to Q4 (§3). Left for the owner: S5, a real phone.

This file is both the PRD and the plan. It finishes what `docs/mercator_point_on_shape_PRD.md` (PoS below) started: there a click
on a *shape* waits for its distances; here a click on a *free spot* waits for X, Y and Z. It amends:
- PoS D5, D13 and D17: a click with no snap "places where it is";
- PoS §7, which put coordinate boxes out of scope;
- `docs/mercator_leftovers_PRD.md` §8: "Mercator places a corner at the click".

Those places get a pointer here once the work lands. What is typed *before* a click keeps its meaning (`docs/mercator_PRD.md`
§5.34, §5.39).

Marks: **[W]** watched in Pythagoras 2025 on 2026-12-23. **[H]** Pythagoras' own help. **[C]** read in Mercator's code; nothing was
run. **[U]** not confirmed.

## 1. Goal

#937, the owner (2026-12-22): "prompt toggle setting that decides whether the app should ask for coordinates when drawing lines and
clicking in free area".

The owner, 2026-12-23:

> In the application, on the left side, you have a green checkmark saying "Puntbevestiging". This means when drawing lines and
> clicking in a free area, the application will ask you for X,Y,(Z) coordinates. From what I see, Mercator never asks for
> coordinates yet. I want a similar functionality in Mercator. Toggle point confirmation + when clicking somewhere free, the app
> asks for the coordinate, and the user just does 123 [enter] 456 [enter] and the point is placed at that position, as part of the
> shape being drawn.

In short:
1. A switch, visible while drawing.
2. On: a click on a free spot, at a command's point prompt, holds the point and asks for X, Y and, where the point has one, Z.
3. `123 Enter 456 Enter` places the point there, and the command goes on.

## 2. Findings

### F1 — Pythagoras asks in its control panel, prefilled with the click [W]

Tried with the line tool in an empty drawing, in metres, system BE/LB72:

| Step | What Pythagoras did |
|---|---|
| Hover over the green check | "Puntbevestiging staat AAN. Klik hier om UIT te zetten." |
| Click on a free spot | A dot stands at the click. X, Y and Z hold **the clicked position** (-18.254, 23.928, 0.000). X has the focus, its text selected. The status bar says "Geef X-waarde op." |
| Click for the line's end | The same, and a box **L** with the line's length (125.073). The line is drawn to the held point. |
| `60 Tab` | X is 60.000, the line and L (69.608) follow, Y is selected: "Geef Y-waarde op." |
| Escape while X is asked, at the line's first point | The point is gone. The line tool stays: "Klik om startpunt van lijn te bepalen." |
| Click on an existing endpoint | Taken at once, no question. |
| Switch off (the check becomes a red cross), click on a free spot | Placed at once. The switch can be used in the middle of a line. |
| Placed outside the page | A message, "Het nieuwe object ligt buiten de pagina!". After it, the view had moved to the new line, at the same scale. |

### F2 — In Pythagoras Enter does not go from X to Y; Tab does [W, H]

- **`123 Enter` placed the point at (123.000, 23.928):** the typed X and the *clicked* Y. The `456 Enter` after it did nothing.
- **The numeric keypad's Enter did the same,** pressed in the Y box: it placed the point.
- The help (`entering_the_location_of_an_ob.htm`) says so: Tab goes to the next box and recalculates, Enter or the OK button
  confirms, Escape cancels.
- **So the request differs from Pythagoras here.** In Pythagoras the keys are `123 Tab 456 Enter`. D3 follows the request and lets
  Tab work too. The owner confirmed it on 2026-12-23 (Q1).

### F3 — One switch in Pythagoras, for coordinates and distances [H]

`control_panel_and_confirm.htm`: with it on, Pythagoras stops to ask for "locatie-informatie (coördinaten, afstand, lengte, ...)".
For surveying it is "meestal" on; where sizes don't matter, drawing is faster with it off. It is also in Standaardinstellingen >
Algemeen. `point.htm`: a click off a line asks for coordinates, a click on a line for the distance to an end.

### F4 — Mercator can already take typed coordinates, but nothing asks for them [C]

- **On the command line,** and in the box at the cursor (DYN, F12, off by default): `x,y`, `x;y` (decimal comma), `x,y,z`,
  `@dx,dy`, `@d<a`, a bare distance (`libs/mercator/core/src/commands.ts:102-147`). Typing outside a field goes there without a
  click.
- **`123 Enter` at a first point is refused as invalid.** At a next point it is a distance towards the cursor. So the two-step
  entry the owner describes does not exist, and a number in the new X box must never go through `CommandSession.type()`.

### F5 — Mercator has half of the feature: a held point [C]

- `aids.confirm`, "Confirm a point on a shape" (PoS D6), is on by default and is described as Pythagoras' Puntenbevestiging. It is
  hidden in OSNAP's right-click settings, with no command and no key.
- It holds a click only on a plain `nearest` snap (`CommandSession.holds`, `libs/mercator/snap/src/command-session.ts`).
- A held point has everything needed here: the panel at the cursor (`app-dynamic-input`), focus on the first box, Tab in a circle,
  live redraw while typing, Enter, OK, and an Escape that only lets the point go. Extend's end (`extending`) already is a second
  kind of held point.
- **Enter in a box places; it never goes to the next box** (`dynamic-input.component.ts`, `panelKey`).
- The panel has a Z box, prefilled with the previous corner's height (leftovers D28, D29, D34). It shows only where a point has a height.

### F6 — One place in the code sees every click [C]

- `CommandSession.pick` handles every point click of a command: `locate` (snap, tracking, ortho, polar, grid) → `holds` →
  `respondPoint`. A free click there is `cursor.snap === null`; ortho, polar, tracking or the grid may still have moved it.
- 164 calls of `io.point(` in `libs/mercator/snap/src` ask for a point. **For some, coordinates make no sense:** the side of an
  offset, the corners of a window (stretch, clip, a sheet view), where to break, which vertex to detach, dragging a PCB part.
  `raw` marks only a few of them.
- `constrain`, `hold` and the draw-parallel lock put a point on a line. A typed X and Y would then be moved to that line silently.
- Measure is not a `CommandSession` command.

### F7 — A typed point can lie far outside the view [C]

- Lambert 72 coordinates are around 150000, 170000. In an empty drawing near 0,0 the typed point is kilometres away.
- The panel stands beside the *held point*, so it would leave the screen with the point as soon as the X is typed.
- I found nothing that moves the view to a point typed on the command line. `bringIntoView` serves only questions over the drawing.

### F8 — Touch [C]

- A tap that snaps previews for 3 s, and a second tap places it. **A tap on a free spot places at once** (PoS D13).
- The panel's boxes have `inputmode="decimal"`. On iOS that keypad may have no minus sign [U].

### F9 — Other CADs [U]

AutoCAD and BricsCAD take typed coordinates *instead of* a click, not after one; a comma goes to the next field. None of the pages
found describes asking after a click, so Pythagoras is the only model here.

## 3. Decisions

D3, D7 and D12 follow the owner's answers (2026-12-23). The others, and the details within those three, are Claude's, from the
evidence; the owner may override them.

- **D1 — A free click at a point prompt holds the point and asks for X and Y,** in the panel at the cursor that a point on a shape
  already uses. No second panel, and no modal dialog.
- **D2 — The boxes hold the clicked position,** and X is selected, as in Pythagoras (F1). A box that isn't typed in keeps the exact
  clicked value, not the rounded text it shows.
- **D3 — Enter goes from X to Y, and in Y it places** (owner, Q1). The owner: "Pythagoras only uses tab - My suggestion is
  probably more user-friendly".

  | Box | Enter |
  |---|---|
  | X, typed in | go to Y, its text selected |
  | X, not typed in | place: Enter right after a click accepts the click |
  | Y | place |
  | Z | place |
  | L (D12) | place |

  - Tab and Shift+Tab go round the boxes: X, Y, Z, L, and X again. **Z and L are optional that way:** `123 Enter 456 Enter` never stops at Z, and
    `123 Enter 456 Tab 12.5 Enter` sets it.
  - The OK button places from any box.
  - Text that is no number marks its box, and Enter then does nothing.
  - The boxes of a point on a shape keep PoS D17: there each box gives the whole point, so Enter places.
- **D4 — Which clicks ask.**
  - **Ask:** no object snap, also when ortho, polar, tracking or the grid moved the click. The boxes then hold the moved position.
  - **Don't ask:** every named snap (PoS D5: "If the cursor snapped to a well-known point, the app doesn't need to ask").
  - **As today:** a plain spot on a shape asks for its distances (PoS D1, D6).
  - **Never:** a drag's release, the repeated pick of a double click, and prompts with `raw`, `constrain`, `hold`, `extend`, `area` (a
    number there is an area) or the draw-parallel lock.
- **D5 — A command can say that its point is only an indication.** `PointRequest` gets `indicates: true` ("this click shows a side,
  a window or a place on something"), and those prompts never ask. All others do, new commands included, as PoS D3 wants. S3 has
  the list.
- **D6 — X and Y are absolute, in the active coordinate system and the user's length unit,** as `x,y` on the command line is
  (styles PRD D37, line tools PRD D21). A typed value is exact: ortho, polar and the grid do not change it. A decimal comma and a
  decimal point both work.
- **D7 — A switch of its own in the status bar** (owner, Q2: "Seperate"), **off by default.**
  - `coords` in `DraftingAids`, kept per browser with the others (owner, Q4).
  - Label: en "POINT", nl "PUNT", fr "POINT". Title: "Point confirmation", "Puntbevestiging", "Confirmation de point".
  - Command `toggleCoords`, findable in the command search. No default key: F3, F4 and F7 to F12 are taken. The user can give it one.
  - It works in the middle of a command. Switched off while a point is held, that point stays held.
  - "Confirm a point on a shape" keeps its own switch and its default.
- **D8 — While a point is held:**
  - Escape lets it go and the command stays; a second Escape ends the command (PoS D17).
  - A click on a named snap places there. A click on another free spot holds again there, and what was typed is gone.
  - With this switch on, a click on a free spot while a point *on a shape* is held holds there too. PoS D17 placed it.
- **D9 — The panel stays at the click,** not at the held point, so it can't leave the screen (F7). The rubber band follows the typed
  values, as it does for a point on a shape.
- **D10 — A placed point that is off the screen is brought into view,** at the same scale, as Pythagoras does (F1). Only after
  placing, never while typing. `x,y` on the command line leaves the view alone, as before (S2).
- **D11 — Touch follows the switch.** On, a tap on a free spot holds the point and opens the keyboard. Off, it places at once, as today.
- **D12 — Tab goes on to L, the length** (owner, Q3): "Similar to how we tab to get to Y and Z, tab then goes to 'length', and the
  user can enter the length. The line is extended in that same direction".
  - It shows at prompts with a last point, prefilled with the length from there to the held point.
  - Typing L moves the point along the line from the last point through the held point, as X and Y last put it. So
    `200 Enter 456 Tab Tab 50 Enter` gives a line of 50 *towards* 200,456. X and Y follow while typing; Z stays.
  - Typing X or Y after L moves the point again, and L follows. The last box typed in decides.
  - L is the length in plan, without the difference in height. It must be more than 0. While the held point is on the last point
    there is no direction, and the box is greyed.
  - Where a point has no Z, Tab goes from Y to L.

### Questions and answers (2026-12-23)

| # | Question | Answer |
|---|---|---|
| Q1 | Enter from X to Y as in the request, or placing at once as in Pythagoras (F2)? | From X to Y: "probably more user-friendly" (D3) |
| Q2 | One switch for free spots and shapes, or a second one? | "Seperate" (D7) |
| Q3 | The L box as well? | Yes, after Z in the Tab order; the line runs on in the same direction (D12) |
| Q4 | Kept per browser, as the other drafting switches? | Yes (D7) |

## 4. Scenarios

With the switch on, unless it says otherwise.

- **SC1:** Line, click free, `123 Enter 456 Enter`: the line starts at 123,456. Click free, `200 Enter 456 Enter`: the line ends there.
- **SC2:** Click free, `Enter`: the point is where the click was, to the last decimal.
- **SC3:** Click free, `123 Tab 456 Enter`: as SC1.
- **SC4:** Click free, `123 Enter 456 Tab 12,5 Enter`: the corner has height 12.5.
- **SC5:** A click on an endpoint places at once. A click on a plain spot of a line asks for the distances.
- **SC6:** Switch off: a free click places at once, and nothing else differs from before this work.
- **SC7:** Escape while Y is asked: the point is let go and the polyline's earlier corners stay. Escape again ends the polyline.
- **SC8:** In a rotated coordinate system, X and Y are read in it, and an untouched box doesn't move the point.
- **SC9:** Ortho on: the held point is on the axis; `123 Enter 456 Enter` still gives exactly 123,456.
- **SC10:** An empty drawing at 0,0: `150000 Enter 170000 Enter` places the point, the panel stays readable while typing, and the
  view then shows the point.
- **SC11:** Offset's side, a stretch window and a PCB drag never ask.
- **SC12:** A double click on a free spot holds one point and places none.
- **SC13:** The switch is used in the middle of a polyline: the next click follows it.
- **SC14:** The digits typed at once after the click all land in the X box, the first one too.
- **SC15:** A line from 0,0: click free, `30 Enter 40 Tab Tab 100 Enter`. It ends at 60,80, with the height it would have had without L.
- **SC16:** L, then Shift+Tab back to Y and another Y: the point is at that Y, and L shows the new length.
- **SC17:** Phone: a tap opens the numeric keyboard, and the panel stays above it.

## 5. Spikes

- [ ] **S1 — Pythagoras watched.** Done on 2026-12-23: F1 and F2. Left:
  - Escape at the line's *second* point: does the start stay?
  - Caps Lock, which should repeat the question for the next point [H].

  What L does there no longer matters: the owner described it (D12). **Gate:** none; these two only inform D8.
- [x] **S2 — The view and a far point** (code, 2026-12-23). Nothing moves the view for a point typed on the command line. The session now
  tells the page where a point from the panel was placed (`CommandHost.placed`), and the page centres on it when it is off the screen.
  The command line keeps its behaviour: nobody asked for it to change, and many browser tests type far points and then click by place.
- [x] **S3 — Which prompts ask** (code, 2026-12-23). All 164 `io.point(` calls read. Most ask. These only indicate (`indicates`, D5):

  | Where | Prompts |
  |---|---|
  | Dimensions | where the dimension line, arc, radius, ordinate or text stands |
  | Leaders | every point after the arrow's; the arrow to remove |
  | Offset, Break, Split, Remove slice, Lengthen (dynamic) | the side; the places on the picked object, which takes its nearest point |
  | Stretch, image and PDF clip, sheet views | the corners of a window or a clip |
  | Detach vertex, tie to an anchor, follow a view, pixel of a picture | which one is meant |
  | PCB | the track to tune or drag, where it is dragged to; a pin, which goes onto its own grid |

  "Offset through a point" does ask, and so do the points a dimension measures. The other PCB prompts have `raw` or `constrain`.
- [x] **S4 — The first digit after the click** (code, 2026-12-23). The focus came with the next render, so a digit in between went to the
  command line. The page now draws within the click (`ApplicationRef.tick`), and a digit typed outside a box goes to X, never to the
  command line. SC14 is in the E2E class.
- [ ] **S5 — A phone** (the owner's, Android and iOS). Does the keyboard open on a tap, does it cover the panel, and does its
  numeric keypad have a minus sign (F8)? **Gate:** without a minus sign the boxes get a ± button.

## 6. Plan

One pull request, this file included. Tests are written with each milestone and run once, at the end.

- [x] **M0 — Spikes** S2, S3 and S4.
- [x] **M1 — The session** (`libs/mercator/snap`). A third kind of held point, `Asked`, beside `held` and `extending`: it has no station,
  so one type for the three would have been mostly empty fields. It keeps the coordinates in the active system, so an untouched box
  stays exact in a turned one. `PanelField` has `x` and `y`; `InputSettings.coords`; `PointRequest.indicates`. Tests:
  `point-confirmation.test.ts`.
- [x] **M2 — The panel** (`app-dynamic-input`). X, Y, Z and L in the order of Tab, Enter as in D3, the panel at the click (D9). Each
  click has a number (`PointPanel.turn`): a second click on the same spot moves nothing, but takes the focus from the box.
- [x] **M3 — The switch.** The status bar, its settings text, the command, the three languages, and touch (D11), which needed nothing of
  its own. The command line's help has no row for it: nothing is typed there. No golden covers Mercator's texts.
- [x] **M4 — L** (D12).
- [x] **M5 — Closing.** `MercatorPointConfirmationTests`: SC1, SC5 to SC7, SC10, SC14 and the length. The pointers in PoS and the
  leftovers PRD. A check in the browser. S5 goes to the owner.
  - Checked by hand in Chromium (2026-12-23), at 1.25 device pixels: SC1, SC5, SC6, SC10, SC14, the length, bad input, a double click
    and the switch turned off within a command. Not in Firefox.
  - Found there: with four boxes the panel is higher than a low canvas has room for beside the click, and X was cut off. `panelPlace`
    now slides it down or up to stay whole.
  - A spot on a line that no snap catches is a free spot: it asks.
  - Found when the steps of `MercatorPointConfirmationTests` were done in the browser (2026-12-23): typing was drawn a frame later, so with
    quick keys Tab selected a length that then changed, and `2.5` was typed behind it (`5.0002.5`). Enter right after X could take X for
    untouched. The page now draws within the key too, as within the click (S4), also for the panel of a point on a shape.

## 7. Out of scope

- Polar input (angle and distance) in the panel. `@d<a` on the command line does it.
- Relative X and Y (`@`) in the boxes.
- Pasting `x;y` into the X box.
- Measure, the 3D views, and the pickers for image zones and hot spots: they are not command points (F6).
- Asking where a click gives a distance or an angle, such as a circle's radius. Typing the number already works there.
- Pythagoras' Caps Lock repeat: Mercator's commands already go on by themselves.

## 8. Risks

- **A prompt that should not ask, asks** (F6). S3's list is the guard. The switch is off by default, so nobody meets it unasked.
- **Two switches for what Pythagoras calls one thing** (D7). The titles must say which click each one is about.
- **D3 has two meanings for Enter in X,** by whether it was typed in. If it confuses the owner in the hand check, Enter always goes
  on to Y, and accepting a click takes two Enters.
- **The untouched box** (D2): the panel shows 23.928 and the point gets 23.92834. Whoever wants the round value types it.

## 9. Log

- 2026-12-23: the owner's request. Three investigators read the click path, the typed input and switches, and the earlier decisions
  with Pythagoras' help. Pythagoras itself was watched on the owner's PC, in an empty drawing: F1 and F2. The investigation
  corrected two starting points: Mercator does accept typed coordinates (F4), and in Pythagoras Enter doesn't go from X to Y (F2).
- 2026-12-23: the owner answered Q1 to Q4, all as recommended. For Q3 the owner described the L box: D12 is rewritten to it.
