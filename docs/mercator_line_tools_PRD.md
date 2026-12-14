# PRD and plan: Pythagoras' four line tools, beside AutoCAD's (#804)

**Status (2026-12-11):** built (M1–M6).
- §2 holds the findings of three investigators, and the key ones were re-read by hand.
- §3 maps every capability of today's tools onto the four.
- §4 holds the owner's decisions (D15–D27), Claude's proposals (D1–D14; D3, D6, D11 and D12 withdrawn), and what was
  decided while building (D28–D33). Every question is answered.
- The grill widened the work: a length unit and the angle unit, both kept per user (D21–D24), and files stored
  correctly whatever the settings (D25).
- The spikes are done. S1 (watching Pythagoras) waited for the HASP key and ran on 2026-12-12. The four tools behave
  as built, but for D18: Pythagoras leaves the neighbour of an extended line where it is
  (`docs/mercator_pythagoras_PRD.md` F10). Mercator does so too since 2026-12-12 (D18, as revised).

This file is both the PRD and the plan. It amends:
- `docs/mercator_styles_symbols_PRD.md` D15 and D44 (Pythagoras' extend, trim and connect commands);
- `docs/mercator_PRD.md` §5.37 and §5.40 (the modify set), and D30's alias list;
- `docs/mercator_point_on_shape_PRD.md` D15 (split in POINT only) and D12's Modify window.

Each of those sections gets a pointer here once the work lands.

## 1. Goal

Issue #804, the owner (2026-12-08):

> Pythagoras offers a smaller set of more-capable tools:
> - Verleng: extend a line with a specific length
> - Verbind/verkort: single tool that just lengthens/shortens line A up to the intersection with line B
>     - Click line A => click line B => line A is extended/shortened up to the intersection (nearest the cursor)
>     - Click line A => double-click line B => line A AND line B are both extended/shortened up to the intersection
>       (nearest the cursor)
> - This incorporates the entire functionality of several tools currntly shipped

The owner, 2026-12-11, when asking for this investigation:

> Pythagoras offers a smaller set of more capable tools, one of which is a "connect" tool:
> - Click line A once, click line B once => line A is extended to the intersection of AxB
> - Click line A once, click line B twice => both line A and B are extended to the intersection of AxB
> - Works for curves too I think
>
> Extend tool: click a line, click a point, either:
> - manually move the cursor, the line visually lengthens => click asks for a length number and enter commits
> - immediately enter a number => line is extended straightaway by x m or mm
>
> Remove slice tool:
> - click a line => click one point on the line => click another point on the line => segment inbetween is cut out
>
> Split tool:
> - click a line => click a point or intersecting line => line is split into 2 seperate parts
>
> I think we should be able to provide the exact same features/capabilities with this more limited set of tools

So:
- **Four tools:** Connect, Extend, Remove slice and Split. Their Pythagoras names are Verbind/Verkort/Projecteer,
  Verleng lijn, Knip object and Verdeel object (F1–F4).
- **`connectTrim` and `lengthenLine` grow into Connect and Extend** (F6). Remove slice and Split are new.
- **Nothing is removed** (D15). AutoCAD's TRIM, EXTEND, BREAK and LENGTHEN stay, because each is the fastest way for its
  own case. Which buttons a user sees becomes theirs to choose (#822).
- **The four reach every capability** of the length tools (§3), so a Pythagoras user needs no AutoCAD tool.
- **The defects found on the way are fixed here** (D16): F8 first.

## 2. Findings

Three investigators ran on 2026-12-11:
- Pythagoras' installed help, `C:\Program Files\Pythagoras 2025\Manuals`;
- Mercator's line-editing commands and their kernels, in `mercator-snap` and `mercator-core`;
- the decisions on record that constrain a merge, in `docs/`.

These were re-read by hand:
- the Pythagoras pages `join_object.htm`, `trim_extend_project.htm`, `extent_line.htm`, `extend_line2.htm`,
  `cut_object.htm`, `divide_object.htm`, `extend_selected_lines.htm` and `trim_selected_lines.htm`;
- `reach.ts` and the `connect`, `lengthen` and `reach` kernels;
- the BREAK, TRIM/EXTEND and D44 commands;
- the connect tests;
- the Modify window's list;
- the E2E TRIM test;
- styles PRD D15 and Q14.

Line numbers are at master `992fbfc16`. **[A]** marks a fact an investigator reported that was not re-read by hand.
MC is `libs/mercator/snap/src/modify-commands.ts`, MM is `libs/mercator/snap/src/more-modify.ts`, and KE is
`libs/mercator/snap/src/kernel-edits.ts`.

### F1 — Pythagoras: Verbind/Verkort/Projecteer (Connect)

From `join_object.htm` (the full page) and `trim_extend_project.htm` (the short one):
- **Lines and arcs are extended, shortened or connected,** and points and texts are projected onto a line, arc or
  circle.
- **One click on the second object changes the first object only. A double-click connects the second object too:**
  "bij een dubbelklik op het tweede object zal dit verbonden worden tot aan het snijpunt".
- **Line against line:**
  - When the crossing lies off the line, the line is extended.
  - When it lies on the line, the line is shortened, and **the part that was clicked stays**: "Het gedeelte van de lijn
    waarop de muis eerst werd aangeklikt, blijft over. Het andere gedeelte wordt gewist."
- **Line against an arc or a circle:**
  - The crossing nearest one of the line's ends is used: "Het snijpunt dat het dichtst bij één van de eindpunten van de
    lijn ligt".
  - Shift at the click on the arc takes the other crossing.
  - When an end of the line is already a crossing, the line goes to the other crossing.
- **An arc** is extended or shortened "zo weinig mogelijk", as little as possible. When one of its ends lies on the line,
  it is extended until both ends lie on it.
- **A point clicked first** is projected onto the second object.
- **Texts and images** are lined up with another one; Ctrl lines them up horizontally.
- **Not in the help:** polylines (Pythagoras has none: a path refers to separate lines, `path2.htm` [A]), and what
  happens when the two never meet.

### F2 — Pythagoras: Verleng lijn (Extend)

From `extent_line.htm` and `extend_line2.htm`:
- **Lines and arcs,** longer or shorter.
- **Click the object, then its start or end point,** and slide that point "langs het object of langs de geplande
  verlenging", along the object or its extension.
- **Ctrl or Alt keeps the original point:** "Houd CTRL of ALT ingedrukt om het originele punt van de lijn te
  behouden." Pythagoras draws lines between points, so without Ctrl the line's end point itself moves.
- **Not in the help:** a typed length, whether it is a change or a total, negative values, and units. The owner's §1
  says a number typed at once extends the line **by** that much.
- The control panel (`docs/mercator_point_on_shape_PRD.md` F1) is how Pythagoras takes typed values. Which of its
  fields Verleng shows was not observed (S1).

### F3 — Pythagoras: Knip object (Remove slice)

From `cut_object.htm`:
- **It removes the part of an object between two crossings:** "verwijdert een door twee snijpunten bepaald deel van
  een te knippen object".
- **Click the object, then the two objects that bound the cut.** They can be points, lines, circles and arcs.
- **The boundaries may be extended to cross the object, and a point is projected onto it:** "De grenzen of hun
  verlenging (projectie indien het om een punt gaat) moeten het te knippen object snijden."
- **A circle as a boundary** crosses the object twice, and the crossing nearest the click is used.
- **Not in the help:** a free spot on the object as a boundary, and which part of a closed object goes.

### F4 — Pythagoras: Verdeel object (Split)

From `divide_object.htm`:
- **It splits a line or an arc in two,** at one place per use.
- **The place** can be:
  - a point on the object, which must exist already;
  - the crossing with a line or an arc, where one of them is extended when they do not cross;
  - the foot of the perpendicular from a point.
- **A circle cannot be split:** "Een cirkel kan niet verdeeld worden".
- **The new points are invisible by default.**
- **Ctrl while placing a point on a line also splits the line** (`alt_or_ctrl_key2.htm` [A]). Mercator already has this
  in POINT (point-on-shape D15).

### F5 — Pythagoras: Verleng and Verkort geselecteerde lijnen

`extend_selected_lines.htm` and `trim_selected_lines.htm` are two pages for two tools. Each one: select the lines, pick
the tool, then "Klik op de grenslijn". The help does not say:
- that the boundary is extended;
- which side of a line is kept when it is shortened.

### F6 — Mercator today: eight tools change a line's length, and FILLET meets two

| Command | Alias | Does | Types | Kernel |
|---|---|---|---|---|
| `trim` (MC:233) | TR | AutoCAD's Quick mode: the picked piece goes, up to the nearest crossings with any drawn curve; repeats; Shift extends instead | LINE, ARC, CIRCLE, LWPOLYLINE, 2D POLYLINE with bulges | `trimPolyline` (`libs/mercator/core/src/modify.ts:43`), edges from `edgesNear` |
| `extend` (MC:233) | EX | Quick mode: the picked end runs on to the next curve; repeats; Shift trims instead | as `trim`; closed shapes refused | `extendPolyline` (`modify.ts:85`) |
| `break` (MC:346) | BR | Two points, the pick being the first unless `First`; the stretch between goes; `@0,0` breaks in two | as `trim`; a closed shape loses the stretch counter-clockwise from the first point to the second (KE:401) | `breakAt` (KE:372) |
| `lengthen` (MC:575 [A]) | LEN | DElta (signed, or an angle on an arc), Percent, Total, DYnamic; repeats | open lines, arcs and polylines (the end segment); circles refused | `lengthen` (MM:408) |
| `lengthenLine` (MC:275) | — | Verleng lijn: one click near an end, then the new end along the carrier, or a typed distance from the fixed end; Ctrl or Alt draws a copy | LINE, ARC | `lengthen`, mode `dynamic` |
| `extendSelected`, `trimSelected` (MC:310) | — | The selection, then a boundary; each goes to the boundary's line or circle | LINE, ARC | `reachCurve` (`reach.ts:116`) |
| `connectTrim` (MC:324) | — | A, then B; a double-click brings B too; repeats | LINE, ARC; a B that is neither stays as it is | `crossings`, `moveEnd` (`reach.ts:66`, `:138`) |
| `fillet` (MC:250) | F | Two lines or arcs, rounded; radius 0 meets them at a corner | LINE, ARC | `filletSegments` |

- **Split at one point:** BREAK with `@0,0`, and POINT's Ctrl+Enter (point-on-shape D15). There is no command of its
  own [A].
- **Each run is one undo step.** The first piece keeps the original handle, and the other pieces get new handles
  (`view.worker.ts:893-940` [A]).
- **Links** (D11 of the main PRD): a vertex that stayed at its point keeps its node, and a new one is free (§5.42).

### F7 — Two crossing paths, and Pythagoras' tools on lines and arcs only

- **TRIM, EXTEND and BREAK** work on any polyline through `intersectSegments` and their own slicing.
- **The D44 commands** turn the entity into one line or one arc first (`openCurveOf`, `reach.ts:31`) and meet carriers
  through `lineIntersection` and `circleIntersections`. Anything else is refused: an open polyline of two segments, a
  closed polyline, a circle.
- **So today the Pythagoras tools cannot do what TRIM and EXTEND do on polylines.** Survey drawings imported from DWG
  are full of LWPOLYLINEs, so the four tools need the polyline path.

### F8 — A defect: `connectTrim` keeps the wrong side when it shortens

- **The kernel moves the end of A nearest the first click** to the meeting point (`moveEnd`, `reach.ts:138`).
- **When A crosses B, the part that was clicked is therefore the part that goes.** The test `connectTrim shortens a
  line that runs past the other` (`more-modify.test.ts:286`) pins that: line 0–15, clicked at 14, wall at 10, result
  0–10.
- **Pythagoras keeps the clicked part** (F1). That is the opposite, and D44 meant Pythagoras' behaviour.

### F9 — D44 read the help differently in three places

- **Ctrl or Alt in Verleng lijn** keeps "het originele punt", the original point. D44 built a copy of the line
  (`MM:461`).
- **D44 says Verleng lijn "takes a typed length",** but the help does not say so. The build measures it from the fixed
  end, so it is a total length. The owner's §1 says the number is the change: "extended straightaway by x".
- **D44 says "the help says nothing about Projecteer".** `join_object.htm` does (F1).

### F10 — Decisions on record that a merge touches

- **Styles PRD D15 says "AutoCAD's EXTEND and FILLET stay beside them"** (`mercator_styles_symbols_PRD.md:365-367`).
  - It stands under the owner's decisions.
  - But the grill's Q14 records only "Pretty much exactly the commands Pythagoras offers", with Claude's recommendation
    "Pythagoras' Verbind plus an EXTEND upgrade" (`:394`).
  - So the "stay" clause reads as Claude's gloss. #804 supersedes it either way.
- **D30 of the main PRD (owner, grill Q14):**
  - Every tool has an English id and AutoCAD-compatible aliases, `TR` among them (`mercator_PRD.md:220`).
  - The reason was that AutoCAD users would otherwise lose speed.
  - A removed command takes its aliases with it, unless another command takes them over.
- **D5:** the desktop keeps the AutoCAD-style command line.
- **§5.50, the owner:** "You don't need to remove existing tools you already implemented" (`mercator_PRD.md:5975`). That
  allows keeping them; it does not require it.
- **Point-on-shape D15 (owner, Q12 B):** split at the point in POINT only, by Ctrl+Enter. A Split tool widens that.
- **Point-on-shape D1, D3, D5 and D17:**
  - Every point request holds a plain spot on a shape and asks for its distances; Enter places it.
  - A well-known point places at once.
  - Remove slice's and Split's places get this for free.
- **Shortcuts D18 and D23:**
  - A command's id always works.
  - A user's binding to an id that no longer exists is kept and ignored.
  - No keymap preset binds any of F6's tools (`libs/mercator/core/src/keymap-presets.ts` [A]), so only their
    aliases reach them.
- **The plan's NEXT** (`mercator_plan.md:1501`) already names #804: "in place of several of today's extend, trim and
  lengthen tools".

### F11 — Where F6's tools surface

- **The Modify window, its second group** (`apps/Mercator/Mercator/ClientApp/src/app/editor/tool-windows.ts:95`):
  `offset, trim, extend, extendSelected, trimSelected, connectTrim, lengthen, lengthenLine, break, join, fillet, chamfer,
  divide, measure`.
- **Icons:** `tool-icons.ts:96-127` [A].
- **Names:** `apps/Mercator/Mercator/App_Data/translations.json`. For example, `cmdConnectTrim` is "Verbinden" in nl,
  and `cmdDivide` (AutoCAD's DIVIDE) is "Verdelen". A Split named after Pythagoras' "Verdeel object" would sit next to
  it.
- **E2E:**
  - TRIM by `TR` (`tests/MintPlayer.Spark.E2E.Tests/Mercator/MercatorDraftingTests.cs:988`);
  - `connectTrim` from the Modify window (`MercatorDraftingStylesTests.cs:184`).
- **Unit tests:** `modify-commands.test.ts`, `more-modify-commands.test.ts`, `more-modify.test.ts`, `reach.test.ts`,
  `kernel-edits.test.ts`.

## 3. Every capability, and where it goes

| # | Capability today | Today's command | In the four | How |
|---|---|---|---|---|
| K1 | One click removes the piece between the two nearest crossings, or from a crossing to the end | TRIM (Quick) | Remove slice | The object, then its two crossings: 3 clicks. TRIM stays for the one click (D15, D17) |
| K2 | Cut a curve back to a crossing | TRIM, `trimSelected`, `connectTrim` | Connect | Click A on the part to keep, then B (D2) |
| K3 | Run an end on to a curve | EXTEND, `extendSelected`, `connectTrim` | Connect | Click A near the end, then B |
| K4 | Run an end on to the next curve in its way, without naming it | EXTEND (Quick) | Connect | Click A, then the curve: 2 clicks. EXTEND stays for the one click (D15, D17) |
| K5 | Shift switches trim and extend | TRIM, EXTEND | Connect | Not needed: Connect does whichever the crossing asks for |
| K6 | Remove the stretch between two points, picked, snapped or typed | BREAK | Remove slice | Its two places are point requests (D5) |
| K7 | Break at one point | BREAK `@0,0`, POINT's Ctrl+Enter | Split, and POINT keeps Ctrl+Enter | D8 |
| K8 | Remove part of a closed shape | BREAK (counter-clockwise from the first point), TRIM | Remove slice | The stretch under the object's click goes (D5) |
| K9 | Lengthen by a signed change, or an arc by an angle | LENGTHEN DElta | Extend | The Δ box, as a length (D19). An angle stays in LENGTHEN |
| K10 | Lengthen to a total | LENGTHEN Total | Extend | The L box (D19) |
| K11 | Lengthen by a percentage | LENGTHEN Percent | — | Stays in LENGTHEN (D19) |
| K12 | Lengthen by the cursor | LENGTHEN DYnamic, `lengthenLine` | Extend | The end follows the cursor |
| K13 | Many objects one after another | TRIM, EXTEND, LENGTHEN, `connectTrim` repeat | All four | Each repeats until Enter or Escape (D10) |
| K14 | A selection, extended or cut back to one boundary | `extendSelected`, `trimSelected` | — | Those two stay (D15, D17) |
| K15 | Two curves to their corner | FILLET radius 0, `connectTrim` double-click | Connect | A double-click on B. FILLET stays for a radius |
| K16 | Polylines with bulges | TRIM, EXTEND, BREAK, LENGTHEN | All four | D9 |
| K17 | Circles | TRIM, BREAK | Remove slice, Split | Closed-shape rules (D5, D8); Connect and Extend refuse them, as Pythagoras does |
| K18 | A copy while lengthening | `lengthenLine` Ctrl/Alt | — | Dropped (D18). COPY, then Extend |
| K19 | Project a point onto a shape | — (new) | Connect | A point picked first (D2) |

**Gaps:** none if the owner takes the recommended answers.
- **K18** is the one capability D18 drops. COPY, then Extend, still gives the same result in two steps.
- **Stays as it is:** FILLET with a radius, CHAMFER, JOIN, OFFSET, DIVIDE and MEASURE. They are not length tools, and
  none of the four does what they do.

**But the four are not as fast in every case** (the owner's question in the grill, 2026-12-11). Clicks per object:

| Case | AutoCAD's tool | The four |
|---|---|---|
| Clean up crossings, piece by piece | TRIM: 1 | Remove slice: 3 |
| Run many ends on to the next line in their way | EXTEND: 1 | Connect: 2 |
| The same change on 20 lines | LENGTHEN DElta: the value once, then 1 per line | Extend: 2 clicks and the value per line |
| Two points, the pick as the first | BREAK: 2 | Remove slice: 3 |

They also differ in habit. AutoCAD's TRIM removes the part that was clicked, and Pythagoras' Connect keeps it (F1).
Hence D15: both families stay.

## 4. Decisions

### The owner's (grilled 2026-12-11)

- **D15 — Both families stay, and the user chooses what they see** (Q1, A). This withdraws D11 and D12.
  - The owner asked first: "So do all tools currently serve a niche - a more quicker way to modify the drawing?" The
    click counts at the end of §3 say yes, for TRIM, EXTEND, LENGTHEN and BREAK.
  - Then: "Perhaps we should instead check if we can let the user modify the UI AKA show/hide buttons - move buttons
    around - create tabs/groups/..."
  - So nothing is removed. Tool-window presets (AutoCAD, Pythagoras) and a user's own changes over them are issue
    #822, its own work. They use the model of shortcuts D13: a preset in code, and a user's changes as a diff over it.
- **D16 — The defects found here are fixed in this pull request** (the owner: "Fix the discovered bugs in this
  issue/pull-request"). F8 is the first: Connect keeps the clicked part.
- **D17 — The four stay as Pythagoras has them, without D3's and D6's extra ways in** (grill Q2, A). D3 and D6 existed
  only so that TRIM, EXTEND and the selected-lines pair could go, and D15 keeps them. So:
  - Connect is A, then B, with a double-click on B for both;
  - Remove slice is the object, then two places;
  - there is no selection mode and no double-click on A or on the object.

  A one-click mode can come back as its own issue if a Pythagoras-only user (after #822) misses TRIM's speed.
- **D18 — Extend leaves the lines that share its end where they are, as Pythagoras does** (revised by the owner,
  2026-12-12: "Do as pythagoras does").
  - **The extended end leaves its node.** The node stays where it was, with the other lines and a survey point on it. TRIM,
    EXTEND and Connect do the same (§5.42 of the main PRD: a rebuilt vertex is free). To move a shared point with all its
    lines, drag its grip.
  - **Ctrl and Alt do nothing in Extend.** In Pythagoras they keep an old end that no other line uses, as a loose point.
    In Mercator the node always stays, and a node without a survey point is no object, so there is nothing to keep.
  - **The copy goes** (K18). This corrects D44's reading (F9), under D16.
  - **Before** (grill Q3, A, from the help's text alone): in linked mode the node moved and the neighbours followed, and
    Ctrl or Alt kept it. Pythagoras itself turned out to leave the neighbour (`docs/mercator_pythagoras_PRD.md` F10).
- **D19 — Extend's panel: Δ and L, two text boxes that follow each other** (grill Q4, A). The owner: "show both as text
  inputs, the user can switch between both, the other textbox updates accordingly".
  - **Δ** is the signed change. Positive makes the line longer, and negative shortens it.
  - **L** is the new total length.
  - **Both are text inputs.** Tab switches between them. Typing in one moves the end, and the other box updates live,
    as point-on-shape D17 has the untyped boxes follow the point.
  - **They are point-on-shape's `near` and `far` boxes** (`point-panel.ts:11`), with the original end as `near` and the
    fixed end as `far`. Only Δ's sign is Extend's own: positive runs away from `far`.
  - **On an arc,** both are lengths along the arc.
  - **No `%` or `°` suffixes.** Percentages and angles stay in LENGTHEN (D15).
- **D20 — Extend takes two clicks: the line, then the end that moves** (grill Q5, A), as the owner described ("click a
  line, click a point") and as Pythagoras does ("Klik op de lijn en vervolgens op één van z'n eindpunten").
  - This replaces today's one click, where the end nearest the click moved.
  - The second click snaps to the line's two ends. A click elsewhere on the line takes the nearer end, so an end
    off-screen can still be chosen without panning.
- **D21 — A length unit, chosen in a dropdown** (grill Q6). The owner: "Lets simply add a dropdown in the most
  appropriate toolbar/panel which configures the numbers used (mm / m / km / inch / mile / ...)".
  - **Today no box knows units.** Every typed length is a plain number in drawing units.
  - **The app reads `$INSUNITS` nowhere.** The library keeps it (`CadHeader.insUnits`), and a new document is
    `Unitless` (`libs/mercator/cad/Mercator.Cad/pg/header/cadheader.pg:516`). The import-into dialog takes a plain
    factor instead (`unitScale`, `import-dialog.component.ts:57`).
  - **The model stays in drawing units.** The dropdown's unit converts what is typed and what is shown, through the
    drawing's `$INSUNITS`.
  - **Where (Claude's, as the owner left it open):** the coordinate strip (`drawing-viewer.component.html:559`), beside
    the drawing scale and the second CRS. It is the status toolbar that already shows the drawing's numbers.
  - **The precedent is the angle unit** (D10 of the main PRD). `parseAngle` (`libs/mercator/core/src/angles.ts:54`)
    reads a plain number in the chosen unit, and a typed suffix (`100g`, `90°`) wins over it.
  - **What it governs, how it is kept, and the rest:** the questions that follow.
- **D22 — Every number in the editor follows the length unit** (grill Q7, "A: Pure B").
  - **It covers lengths, displacements (`@dx,dy`, `@d<a`), absolute coordinates, typed and shown, and areas** (in the
    unit squared).
  - **The exceptions:** a geographic second CRS keeps its degrees, and angles keep the angle unit.
  - **Each unit shows the decimals of a millimetre or finer,** so the coordinate strip keeps its width: `152008.123` m,
    `152008123` mm, `152.008123` km.
  - **Files keep their own units** (Claude's, from the trap in the grill): imports, coordinate-list files and exports
    are not converted. The dropdown governs only what is typed and shown in the editor.
  - **Not configurable.** A switch that kept positions in the CRS's unit was declined, as it would bring back the mix
    the owner found confusing. It can come later without changing this default.
- **D23 — A unitless drawing is in metres** (grill Q8, A), as D10 of the main PRD has it ("The model is in metres").
  - **A new Mercator drawing writes `$INSUNITS` = metres.**
  - **The coordinate strip shows the drawing's own unit** beside the dropdown, with "(assumed)" for a unitless file.
  - **Setting the drawing's unit there is an edit:** it needs the lease, is undoable and saved, and it changes only the
    header, never the geometry. That is how a mislabelled file is corrected.
- **D24 — The length unit and the angle unit are kept per user** (grill Q9, A, "for both the length and angle"), in
  `MercatorUserSettings` beside `LineWeightDisplay` (styles D55).
  - **This amends D10 of the main PRD,** which kept the angle unit per drawing. Today the angle unit is kept per session
    only (`drawing-viewer.component.ts:861`).
  - **The defaults, for a user who never chose:** metres, and the regional pack's angle unit (gon in Belgium, D10).
  - **Both dropdowns sit in the coordinate strip** (Claude's). The measuring card's angle dropdown
    (`drawing-viewer.component.html:479`) goes, because one setting has one place. The card still shows each value with
    its unit (D10).
  - **Units offered** (Claude's, after the owner's "mm / m / km / inch / mile / ..."): mm, cm, m, km, in, ft, yd and
    mi. The US survey foot is left out.
  - **A typed suffix wins over the dropdown** (Claude's, as `parseAngle` does for `100g`): `50mm` is 50 mm whatever
    the unit.
  - **In this pull request,** by the owner's standing rule of one pull request per task. The units came up while
    grilling #804.
- **D25 — The files are stored correctly whatever the settings** (the owner: "Make sure the pyt and dwg/dxf files are
  always stored correctly, no matter what settings are used").
  - **The settings never reach the model or a file.** The stored model and every export (DWG, DXF, binary DXF,
    §5.43) stay in the drawing's own units. The length and angle units live in `MercatorUserSettings` alone.
  - **No setting writes a header variable.** `$INSUNITS`, `$LUNITS`, `$LUPREC`, `$AUNITS`, `$AUPREC` and `$ANGDIR` keep
    what the file had (D32 of the main PRD).
  - **The one exception is a deliberate edit.** Setting the drawing's own unit in the strip (D23) is an edit of the
    drawing, not a setting. It needs the lease and is undoable.
  - **PYT is read, never written** (main PRD D3). Its import now writes `$INSUNITS` = metres, since Pythagoras' model is
    in metres, so a PYT never shows "(assumed)". A new drawing writes metres too (D23; `new-drawing-template.ts` sets
    none today).
  - **DWG and DXF imports keep the file's `$INSUNITS`** as read, Unitless included.
  - **Guard tests:**
    - the same drawing, exported as DWG, DXF and binary DXF under every length unit × angle unit, gives byte-identical
      files;
    - the same file, imported (DWG, DXF, PYT) under every setting, gives identical stored records.
- **D26 — Connect against a circle takes the crossing nearest the cursor** (grill Q10, A), as #804 says and as
  `connectTrim` does today. Pythagoras' rule (nearest the line's end, Shift for the other) is not followed.
- **D27 — Claude's proposals stand, the extras included** (grill Q11). The owner, on D2's point projection and D8's
  closed shapes: "You can add that, no probs. Features are welcome, as long as UX is good."
  - **D1, D2, D5, D7, D8, D9, D10 and D13 stand as written.**
  - **D8's shared node in linked mode** was asked separately (grill Q12). The owner left it to Claude ("I'll let you
    decide"), and it stands, for its UX. A linked-mode user relies on shapes that meet staying together. A split that
    left the halves free would let a parcel boundary open silently the first time its split point is dragged. Alt on
    the grip detaches one end (§5.42).

### Decided while building (Claude, 2026-12-11)

- **D28 — Connect carries a point's node, not a line end's.**
  - Connect with a POINT first moves the point, and the lines on its node follow (SC8).
  - A line's end that Connect moves leaves its node, as TRIM and EXTEND have always done (§5.42).
  - Why: SC8 names the point only. Dragging a neighbour along when a line is cut back to a wall would surprise more than it
    helps. Since D18's revision, Extend does the same.
  - Where: `view.worker.ts`, `kernelCommand` (`pointPlace`).
- **D29 — Split's shared node follows linked mode, and Alt at the last place flips it,** as Alt flips a drawn point's link
  (§5.42).
  - The command sends `link` on the op (`CommandIo.linkMode`), and the worker links the free ends at each junction.
  - The drawing's first link registers the application id in the same command, as CONNECT's does.
- **D30 — Connect's Both is an option as well as a double-click** (S3's result).
  - Its alias is `B`. On touch it is a suggestion to tap (`data-command-suggestion="B"`).
  - Chosen, the next object comes to the meeting point too.
  - **The double-click itself did not work with a mouse until 2026-12-14:** its two single clicks reached the command first. The fix is D40 of `docs/mercator_leftovers_PRD.md`.
- **~~D31 — A typed change never keeps the node~~:** void since D18's revision (2026-12-12). The node stays, typed or clicked.
- **D32 — The angle units offered are the readout's: gon, degrees and DMS.** Radians, which `parseAngle` reads as a
  suffix, are not in the dropdown, because nothing shows angles in radians. The settings validate `deg`, `gon` and `dms`.
- **D33 — Kept as they were (D22's edge):**
  - `ucs-view.ts`'s fixed decimals build SVG paths in screen pixels, not numbers for the user.
  - The properties panel's rows show their number in the user's unit, without the unit after it. The strip says which
    unit it is.

- **D34 — On a phone, the coordinate strip is compact, and it never changes its height** (2026-12-12).
  - **The first defect:** the strip wraps, and at 390 px "Drawing unit: m" took a row of its own. The canvas lost 42 px, and the
    command strip, which lies over the canvas's bottom, moved up by as much. A tap meant for the canvas hit the strip.
  - **Found by** `On_a_phone_the_lassos_check_and_cross_stay_clear_of_Enter_…` (`MercatorDraftingTests`): its third
    tap, at y = 386, was inside the strip. The test was right, and is unchanged.
  - **Measured** at 390 × 844 on `line.dxf`:

    | | Canvas height | Command strip's top |
    |---|---|---|
    | Without the three unit buttons, as before | 303.5 | 420 |
    | With them, wrapped | 261.5 | 378 |
    | Now, with or without the cursor's coordinates | 305.5 | 422 |

  - **The second defect:** a row of empty coordinate cells was 0 px high, and 20 px once a held finger showed the
    coordinates. So the canvas shrank, and the drawing moved from under the finger by half of that.
    - One such row moved it 10 px, and the snap held. That was so before the units came.
    - A wide font, as CI's, wraps the compact strip once more. Two such rows moved it 20 px, and the snap was lost: the
      phone's measure test in `MercatorViewerTests` failed on CI.
    - Reproduced on Windows with the strip in Verdana: the canvas went from 319.5 to 280.5 px and that test failed. With
      the cells as high empty as filled it stays 280.5, and the test passes.
    - The rule was there already (main PRD §5.51: the bar keeps its rows as the cursor comes and goes). Only the cells'
      width kept it.

  - **Below 576 px:**
    - the strip's buttons are 28 px high (`viewer/_strip-button.scss`), over the 24 px a finger needs;
    - an icon stands for the words "Drawing unit:", which stay the button's name for a screen reader;
    - a coordinate's cell is 15 characters of 12 px instead of 16 of 13 px. So three rows are enough in a phone's own
      font too (checked with Arial, whose digits are as wide as Android's).
  - **At every width:** an empty coordinate cell is as high as a filled one.
  - "(assumed)" still fits on the first row, in English.
  - **Rejected:** hiding the units on a phone. D24's units govern every number there too.

### Claude's proposals (from the evidence; the owner may override)

- **D1 — Four commands, two of them today's ids:**
  - **Connect** = `connectTrim` (nl "Verbind/Verkort/Projecteer");
  - **Extend** = `lengthenLine` (nl "Verleng lijn");
  - **Remove slice** = `removeSlice` (nl "Knip object");
  - **Split** = `split` (nl "Verdeel object", fr and en ours).

  Keeping the two ids keeps users' bindings and the E2E selectors. Pythagoras' names go to nl, as D44 did.
- **D2 — Connect follows Pythagoras' rules** (F1), widened to polylines (D9):
  - **Which crossing:** the meeting point nearest the click on B, as the owner wrote ("nearest the cursor") and as today.
    This differs from Pythagoras' line-against-arc rule (nearest one of the line's ends, Shift for the other). With the
    cursor rule, Shift is not needed for this. In Pythagoras 2025 it also keeps the line's slope (F10 of
    `docs/mercator_pythagoras_PRD.md`, 2026-12-14); what Mercator does with the heights is #842.
  - **Which end moves:** the end of A nearest the first click.
  - **When the crossing lies on A, the clicked part stays** (F1). This fixes F8, and the pinning test changes.
  - **An arc changes as little as possible.**
  - **A double-click on B** brings B to the meeting point too, and B keeps the part that was double-clicked.
  - **A point picked first** is projected onto B: the foot of the perpendicular, or the nearest point of a circle. In
    linked mode, the lines that share its node follow it (D11 of the main PRD).
  - **Closed shapes as A,** a circle or a closed polyline, are refused with a message that names Remove slice.
- **~~D3 — Connect, two more ways in~~** (a double-click on A, a selection mode): withdrawn by D17.
- **D4 — Extend, two clicks and a panel** (the owner's §1, F2):
  - **Click the line, then the end to move** (D20).
  - **The end follows the cursor** along the line, or round an arc's circle.
  - **A click holds the end** and focuses the panel (point-on-shape D1). The panel's two boxes are Δ and L (D19).
  - **A number typed once the end is chosen,** before any click holds it, goes into Δ at once, as the owner wrote
    ("extended straightaway by x"). Enter commits it.
  - **It works on open lines, arcs and polylines** (the end segment, as LENGTHEN does). Circles and closed shapes are
    refused.
- **D5 — Remove slice: the object, then two places** (F3):
  - **A place** can be:
    - a spot on the object, held with its distances (point-on-shape D1);
    - a well-known point on it, placed at once;
    - a point off it, projected;
    - another shape, at its crossing with the object nearest the click on that shape, either one extended when they do
      not cross;
    - a typed coordinate.
  - **The stretch between the two places goes.**
  - **On a closed shape** two stretches lie between them. The one that holds the click on the object goes: "click
    what you cut". BREAK keeps its own rule, counter-clockwise from the first point (D15). Pythagoras does so on a circle,
    but on a closed polyline the part without its first point goes, wherever one clicks (watched 2026-12-14). D5 stays.
- **~~D6 — Remove slice: a double-click on the object~~** (TRIM's one click): withdrawn by D17.
- **D7 — One crossing function for the four.**
  - Today two paths exist (F7). The four use the polyline path: `intersectSegments` over the object's segments.
  - Where nothing crosses, they fall back to the extended carriers (`crossings` in `reach.ts`).
  - `openCurveOf` stays for what still needs it.
- **D8 — Split: the object, then one place,** taken as in D5.
  - **An open object** becomes two pieces. The first keeps the handle (F6).
  - **A closed object** asks for a second place and becomes two open pieces. This is more than Pythagoras, which refuses
    a circle.
  - **In linked mode, both new ends share a new anonymous node,** as Pythagoras makes an (invisible) point there. In free
    mode they are plain coordinates.
  - **POINT's Ctrl+Enter stays.** Point-on-shape D15's "in POINT only" becomes "in POINT and Split".
- **D9 — Polylines everywhere.** The four take LINE, ARC, LWPOLYLINE and 2D POLYLINE with bulges, as TRIM and BREAK do
  today. Connect and Extend change the segment at the moving end, and cut back at a crossing anywhere along the
  polyline. CIRCLE is taken where D5 and D8 say so. ELLIPSE, SPLINE, XLINE and RAY stay refused, as they are by
  TRIM today.
- **D10 — All four repeat** until Enter or Escape, as `connectTrim` and TRIM do today. Each run is one undo step.
- **~~D11 — The tools that go~~** and **~~D12 — Their aliases to the four~~:** withdrawn by D15. Every alias stays
  where it is. Remove slice and Split get none:
  - `SPL` is SPLINE's (`drafting-commands.ts:782`), and AutoCAD's BREAKATPOINT has none either;
  - their ids, typed as `REMOVESLICE` and `SPLIT`, start them (shortcuts D18).
- **D13 — The Modify window's second group gains `removeSlice` and `split`,** after `connectTrim` and `lengthenLine`.
  That is two more buttons until #822 lets a user hide what they don't use. A saved dock layout is unaffected: it stores
  windows, not buttons.
- **D14 — Docs:**
  - **Styles PRD D15's "AutoCAD's EXTEND and FILLET stay"** gets a pointer here: both stay, and so do TRIM, BREAK and
    LENGTHEN (D15).
  - **D44's three readings (F9)** are corrected here, not rewritten there.
  - **D10 of the main PRD** gets a pointer to D21–D24: the length unit, and both units kept per user.

### Questions for the owner

| # | Question | Options | Recommended |
|---|---|---|---|
| Q1 | Merge the tools, or keep both families and let users customise? (re-asked after the owner's question) | **A:** keep both; customisation is its own issue. **B:** merge as first proposed. **C:** customisation first | **Answered: A** (D15) |
| Q2 | "By x m or mm": what unit is a typed number in? | **A:** the drawing's units, as every typed value today. **B:** a unit suffix (`0.5m`, `500mm`) in every length box. **C:** a suffix in Extend's boxes only | **Answered otherwise:** a unit dropdown (D21) |
| Q3 | Ctrl or Alt in Extend | **A:** Pythagoras' meaning. Without Ctrl, in linked mode, the node moves and the lines that share it follow; with Ctrl or Alt, the end leaves its node, which stays. **B:** today's: a copy of the line. **C:** today's default, with Ctrl or Alt moving the node | **Answered: A,** then revised on 2026-12-12: the neighbours never follow (D18) |
| Q4 | TRIM's one-click Quick mode in Remove slice | Superseded by grill Q2: do the four still need D3's and D6's extra gestures? **A:** drop them. **B:** keep both. **C:** keep D6 only | **Answered: A** (D17) |
| Q5 | Connect with a line against a circle: which crossing? | **A:** the one nearest the cursor, as #804 says (D2). **B:** Pythagoras' rule: nearest the line's end, Shift for the other. **C:** both, Shift for the other | **Answered: A** (D26) |

## 5. Scenarios

- **SC1:** Connect, A short of B. A's nearer end runs on to B.
- **SC2:** Connect, A runs past B and is clicked past it. The part past B stays (F8 fixed).
- **SC3:** Connect, a double-click on B. Both meet at the corner, and each keeps its clicked part.
- **SC4:** Connect, a line against a circle with two crossings. The crossing nearest the click on the circle is used.
- **SC5:** Connect, an arc against a line. The arc changes as little as possible.
- **SC6:** Connect, the end segment of an open polyline runs on to a line. The other segments are untouched, and their
  links stay.
- **SC7:** Connect, a polyline cut back at a crossing in its third segment. The clicked part stays.
- **SC8:** Connect, a point first. It lands on B's foot of the perpendicular. In linked mode, the lines on its node
  follow.
- **~~SC9, SC10~~:** withdrawn with D3 (D17).
- **SC11:** Connect, A parallel to B. It says they never meet, and nothing changes.
- **SC12:** Extend, a number typed at once (`2.5`), then Enter. The line is 2.5 longer at the chosen end.
- **SC13:** Extend, `-1`. The line is 1 shorter.
- **SC14:** Extend, `2` typed in Δ, then Tab. L shows the old length plus 2. Then `12` typed in L, and Δ follows.
- **SC15:** Extend, the cursor moved, a click, `12` typed in L, then Enter. The line is 12 long.
- **SC16:** Extend, an arc, Δ `1.5`. The arc is 1.5 longer along its curve.
- **SC17:** Extend, a polyline's end. Only its end segment changes.
- **SC18:** Extend in linked mode, two lines sharing the moved end's node (D18). The end leaves the node, and the other line
  stays where it is.
- **SC19:** Remove slice, two crossing lines as the places. The stretch between them goes, and the two pieces keep
  their layer and style.
- **SC20:** Remove slice, two spots held on the object with distances typed (3 and 4). The stretch between goes.
- **~~SC21~~:** withdrawn with D6 (D17).
- **SC22:** Remove slice, a circle with two places. An arc stays: the side that was not clicked.
- **SC23:** Remove slice, a typed coordinate as a place. It is projected onto the object.
- **SC24:** Split, at the crossing with another line. Two pieces result, and the first keeps the handle.
- **SC25:** Split, a spot held 4.20 from an end. Two pieces result, 4.20 and the rest.
- **SC26:** Split, a point off the line. The line splits at the foot of the perpendicular.
- **SC27:** Split, a closed polyline. It asks for a second place, and two open pieces result.
- **SC28:** Split in linked mode. Both new ends share one node, and moving its grip moves both.
- **SC29:** The command line: `TR`, `EX`, `BR` and `LEN` start AutoCAD's tools as today (D15); `REMOVESLICE` and
  `SPLIT` start the new ones.
- **SC30:** On a phone: Connect's double-click as a double tap, and the Δ box with the on-screen keyboard (S3).
- **SC31:** Every run is one undo step, and undo restores the handles and the links.
- **SC32:** The unit set to mm in a metre drawing. The coordinate strip shows `152008123`; Extend's Δ `50` adds 0.05 m;
  a typed `152008000,168006000` lands at Lambert 152008, 168006.
- **SC33:** A typed `0.5m` while the unit is mm. It means half a metre (D24's suffix).
- **SC34:** A measured area with the unit at m, then at mm. It reads `12.500 m²`, then `12500000 mm²`.
- **SC35:** A unitless DXF opened. The strip shows "m (assumed)"; set to mm there, the same geometry now reads 1000×
  smaller, and undo restores "m (assumed)".
- **SC36:** The units chosen in one drawing. The next drawing opens with the same length and angle units, and so does
  the next session (D24).
- **SC37:** An import and a coordinate-list file with the unit at mm. Their numbers are read in the file's own units
  (D22).

## 6. Spikes

- **S1 — Watch Pythagoras do the four** (needs the owner's go and a free PC; it joins point-on-shape's S1). Blocked on
  2026-12-11 by the missing HASP key, so the build followed the help and the owner's answers. **Done 2026-12-12**
  (`docs/mercator_pythagoras_PRD.md` F10). What was built matched, but for D18, since revised: the neighbour stays.
  **A second look on 2026-12-14** added Knip on a polygon (refused; a closed polyline is cut) and the heights of a moved end,
  which Mercator gets wrong (#842).
  Checked:
  - Verleng's control-panel fields: a change or a total, and units;
  - what Ctrl or Alt does to a shared point;
  - Knip object on a polygon and a circle: which part goes;
  - Verdeel object at a crossing;
  - Verbind with two parallel lines.
- **S2 — The session (code reading):**
  - whether one point request can return the shape the click snapped to (point-on-shape M2 says the snap carries its
    shape), so that Remove slice's and Split's places need no new request kind.
- **S3 — Touch:**
  - how a double tap reaches `double` today (`command-session.ts:380`), given point-on-shape D13's preview tap;
  - whether Connect's double-click on B works as a double tap, or needs a button in the panel instead.
  - **Result (2026-12-11, code reading):**
    - A command sees `double` only through the canvas's `dblclick` event (`drawing-viewer.component.ts:3768` →
      `gestureClick`, `:3056`).
    - On touch the first tap only previews (point-on-shape D13), so a double tap cannot reliably mean "both".
    - A prompt's options show as tappable suggestions in the command line (`command-line.component.html:10`).
    - So Connect's second prompt gets a **Both** option. Chosen, the next object comes to the meeting point with A, as
      a double-click does.
- **~~S4 — The quick-trim parity check~~:** withdrawn with D6 (D17).

## 7. Plan

By the owner's Mercator rule (`feedback_mercator_subagents_worktrees_allowed`), agents may write milestones in
worktrees. Code and tests are written together, and the build and the tests run once, at the end.

| # | Milestone | Depends on | Tests | Status (2026-12-11) |
|---|---|---|---|---|
| M0 | The grill (D15–D27); S2 read | — | — | Done 2026-12-11; S2 and S3 answered, S1 blocked (no HASP key) |
| M1 | The geometry (`mercator-snap`): one crossing function (D7); `connect` on polylines with the clicked part kept (D2, F8); `cutOut` with two places and the closed rule (D5); `splitAt` with one or two places (D8); Extend's Δ and L (D19) | M0 | Unit: SC1–SC7, SC11, SC13–SC17, SC19, SC20, SC22, SC24, SC25, SC27; F8's test reversed | Built 2026-12-11 |
| M2 | The commands: `connectTrim` (point first), `lengthenLine` (two clicks, the panel, Q3), `removeSlice`, `split`; linked-mode nodes (SC8, SC18, SC28) | M1 | Unit, through `command-drive.testing.ts`: every SC's command side | Built 2026-12-11 |
| M3 | The panel's Δ and L boxes for Extend, on point-on-shape's panel (D19) | M2 | App spec: the boxes, Tab between them, the other box following, typing before a click | Built 2026-12-11 |
| M4 | The page: the Modify window (D13), icons for Remove slice and Split, translations en/fr/nl, the shortcuts page's lists, POINT's Split tooltip (D8) | M2 | Unit: the tool windows' lists | Built 2026-12-11 |
| M4b | The units (D21–D24): `parseLength` and `formatLength` in `mercator-core` beside `angles.ts`, suffixes included; the conversion through `$INSUNITS` (unitless = m); every length and coordinate box and readout (command line, DYN, the point panel, the properties panel, the measuring card, the coordinate strip); both dropdowns in the strip, the angle one moved there; `MercatorUserSettings.LengthUnit` and `AngleUnit`; a new drawing's `$INSUNITS`; the drawing's unit in the strip, as an edit; PYT's import and a new drawing write `$INSUNITS` = metres (D25) | M0 | Unit: parse and format per unit, suffixes, areas; D25's guard tests (exports byte-identical and imports identical under every setting); app spec: the strip's dropdowns, a reload keeping both units | Built 2026-12-11 |
| M5 | E2E: SC32, SC35, SC36; the TRIM test as it is (D15); the connect test with SC2 and SC3; new SC12, SC19, SC24; a phone run of SC30 | M3, M4 | — | Built 2026-12-11 |
| M6 | Docs: pointers in `mercator_PRD.md` D10, §5.37 and §5.40, styles PRD D15 and D44, point-on-shape D15; this file's log; the one build and test run; the pull request | all | — | Built 2026-12-11 |

## 8. Out of scope

- **FILLET with a radius, CHAMFER, JOIN, OFFSET, DIVIDE and MEASURE.** They stay as they are.
- **Projecting texts and images** (Pythagoras' Connect with Ctrl). Only points are projected (D2).
- **Ellipses and splines** in any of the four, as in TRIM today.
- **Pythagoras' other cut tools:** the rectangle clip (`cut_off4.htm`, `cut_off_outside_all_objects.htm`) and the
  polygon booleans (`union.htm`, `difference.htm`, `intersection3.htm`). Each would be its own issue.
- **"Creëer snijpunt"** (`create_intersection_point.htm`): a point at a crossing. POINT with an intersection snap does it.

## 9. Risks

- **Two click habits in one app** (D15). TRIM removes the clicked part, and Connect keeps it. A user who mixes them
  will be surprised once. The tooltips say which part a click keeps.
- **Two code paths for the same geometry** stay (TRIM and EXTEND beside Connect, BREAK beside Remove slice), each with
  its own tests. D7's one crossing function keeps their geometry from drifting apart.
- **The Modify window grows by two buttons** (D13) until #822 lands.
- **Today's `connectTrim` users** see the shortening side flip (F8).
- **The units touch every box that takes or shows a number** (M4b). A box that M4b misses keeps reading drawing units,
  and the two disagree. A test lists every length box, so a new one cannot be missed silently.
- **Coordinates from elsewhere,** typed while the unit is not metres, land 1000× off (D22). The unit is shown beside
  the values, and undo fixes it.
- **A mislabelled unitless file** reads 1000× off until its unit is set in the strip (D23).
- **In linked mode, Extend moves shared nodes** (Q3 A). A line that the user did not click moves.
- **Double-click on touch** (S3) carries Connect's "both". If a double tap is unreliable, it needs a panel button.
  Resolved by S3: a double tap is unreliable (its first tap previews), so Both is also an option to tap (D30).
- **nl names:**
  - Split's "Verdeel object" sits beside DIVIDE's "Verdelen";
  - Extend's "Verleng lijn" sits beside EXTEND's "Verlengen", and both stay (D15).

## 10. Log

- **2026-12-11:** issue #804 investigated by three read-only agents. These were re-read by hand: the Pythagoras pages,
  `reach.ts`, the connect, lengthen and reach kernels, BREAK, TRIM/EXTEND, the D44 commands, the Modify window, and the
  E2E TRIM test. Found F8, a defect in `connectTrim`'s shortening side. This file was written on branch
  `feat/804-merge-modify-tools`. Next: the owner's answers to Q1–Q5.
- **2026-12-11, the grill:** the owner asked whether every tool serves a niche, and proposed a customisable UI instead
  of removing tools. Q1 was re-asked and answered A (D15): both families stay, and the customisation is issue #822. The
  defects found here are fixed in this pull request (D16). Q2 of the grill: D3 and D6 dropped (D17). Q3: Ctrl or Alt in Extend keeps the original point (D18). Q4: Extend's Δ and L boxes follow each other (D19). Q5: Extend takes two clicks, the line and then the end (D20). Q6: a length-unit dropdown (D21). Q7: every number follows it, coordinates too (D22). Q8: a unitless drawing is in metres (D23). Q9: both units are
  kept per user (D24). The owner added that the files must be stored correctly whatever the settings (D25). Q10: Connect
  takes the crossing nearest the cursor (D26). Q11: Claude's proposals stand, the extras welcome "as long as UX is good"
  (D27). Q12: the owner left D8's shared node to Claude, and it stands. The grill is done. Next: the build (M1–M6),
  and S1 when the owner gives the go.
- **2026-12-11, the build:** the owner asked to run every spike, build every milestone and open the pull request.
  - **Spikes.** S1 is blocked: the Sentinel HASP key is not at hand. S2: `io.snapped()` names the shape a click
    snapped to. S3: a double tap cannot mean "both", so Connect offers Both (D30).
  - **How it was built.** Two agents worked in worktrees: the snap library (M1, M2) and the units (M4b). The worker,
    the page, the translations, the E2E and the docs were written in the main thread. D28–D33 were decided along the
    way.
  - **Found by the E2E run:**
    - The page never took the worker's `drawingUnit` message, so every drawing read "m (assumed)" and a set unit never
      showed. `StylesPage.receive` now takes it, and a spec pins it.
    - Object prompts take a click, not a typed coordinate. The old `Two_lines_are_connected_to_their_corner` test
      typed its picks, so it never connected anything. It passed only because Undo was already enabled. The new class
      clicks its shapes, and the old test is removed.
    - DI is a measuring tool, not a command, so it shows no prompt.
  - **Local runs, once at the end** (CI is the sweep):
    - `mercator-core`: 280 passed. `mercator-snap`: 841 passed. `mercator-cad` (pythagoras): 50 passed.
    - `Mercator.Tests`: 60 passed.
    - `@spark-apps/mercator:test` (production build and specs): passed.
    - E2E: `MercatorUnitsTests`, `MercatorLineToolsTests`, `MercatorDraftingStylesTests` and
      `MercatorPointOnShapeTests` passed. The two new classes passed after the fixes above.
