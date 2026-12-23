# PRD and plan: Mercator's leftovers

**Status (2026-12-14):** M1 to M12 are built, on `feat/mercator-leftovers`, in one pull request (#845). Open: three tests in Pythagoras itself (S1). §4 holds the owner's answers, and §2 describes the code
as it was before.

This file is both the PRD and the plan. Five investigators and the main session went over the open issues, the Mercator documents and the code of
today. The main claims were checked again in the code. F2's counts are an investigator's; M6 counted again, on another sample.
"Measured" means a probe counted it, "read" means it was only seen in the code.

## 1. Goal

The owner, 2026-12-14:

> launch a team to investigate ALL remaining nits we still need to address, create a PRD/Plan file, which may include several spikes.

So:
- **Heights are kept.** No tool and no import changes a height without being asked.
- **Messages are right,** in all three languages, and name what the user has to look at.
- **What can't be changed looks that way.**
- **Small defects that Mercator's users or its deploys meet are gone,** also when they sit in Spark.
- **What stays open is written down with the reason,** in §7.

**When is it done?** Open an old `.pyt` with a slope. The lines have the heights of their points. Trim one, connect it to another, join two: the
heights still follow the slope. Upload a survey: the summary names only what is really missing. Delete the drawing in My drawings: the row is gone
at once.

## 2. Findings

### F1 — The modify tools flatten a sloped line (#842)

- **Measured 2026-12-14:** Connect, Remove slice, Split, Break, Join, Trim, Extend, Offset, Fillet and Lengthen give both ends of a line the height of
  its start. 29 % of the lines in 100 real DWG and DXF drawings slope by more than 1 mm (6,737 of 23,439).
- **It is one defect in one place.** Every tool goes through `polylineEntities` (`libs/mercator/snap/src/kernel-edits.ts:236`), and the LINE, the arc and
  the polyline it makes take `elevationOf(original)`, which is `startPoint.z` for a line.
- **More of the same, not in the issue (read):**
  - Chamfer builds its line from the first line alone, so the end on the second line gets the first one's height (`more-modify.ts:261`).
  - DIVIDE and MEASURE put every point at the start's height (`more-modify.ts:565`).
  - Overkill moves the ends of the line it keeps, and leaves the old heights on them (`more-modify.ts:711`).
  - Join takes two lines that run on in the plan for one line, also when their slopes differ (`kernel-edits.ts:421`).
- **Not affected (read):** grips, Stretch, Move, Copy, Rotate, Mirror, Paste special and Exchange axes.
- No test pins the flat result: every fixture is at height 0.

### F2 — A line from a `.pyt` is flat, although the file has its heights

- `pyt-document.ts:641` gives both ends height 0. **No document decides that.** F10 of `docs/mercator_pythagoras_PRD.md` and #842 named it as a fact,
  which was wrong to leave at that: it is a defect.
- A line in the file has no heights of its own. It names its **two points**, and those have them. Both readers pass over the two numbers (new format: v5 and
  v6; old format: the 8 bytes skipped at `pyt-old-format.ts:239`).
- **Measured on a sample:**

  | | Lines | Sloped | Level, not at 0 | No height at all | One end only |
  |---|---|---|---|---|---|
  | New format, 44 files | 27,403 | 34 % | 39 % | 6,437 | 887 |
  | Old format, 41 files | 33,044 | 44 % | 21 % | 11,336 | 220 |

  So 73 % and 65 % of the lines lose a height. In the old format all 33,044 lines name two points, and the points lie exactly on the line's ends. In
  the new format 30 lines name a point that isn't there.
- In the new format, 6,464 lines come before their points, so the heights can only be filled in when the whole file is read.
- **A polyline loses its heights too** (`pyt-document.ts:840`). The readers do read them. Sloped: 243 of 2,227 in the new format, 2,482 of 9,053 in the old.
- 40 drawings lie beside a DWG or DXF of the same name. Those have 14,146 sloped lines where the `.pyt` files have 16,281, and they hold 3D polylines. So Pythagoras'
  export most likely writes these heights. S1 checks it.

### F3 — A 3D polyline is refused by every modify tool

- **Measured:** 49 of 100 real drawings hold 3D polylines: 550 of 4,922 polylines, 526 of them sloped and 69 closed.
- `entityPolyline` (`kernel-edits.ts:109`) has no case for one, so Trim, Extend, Connect, Join, Offset and the others say they can't take it.
- The Properties window has no geometry rows for one, it can't be a parcel, and its vertices take no linked node (read).
- Drawing, snapping, grips, Move and the change of coordinate system do take them.
- F2 makes it more pressing: a sloped polyline from a `.pyt` can only be right as a 3D polyline.

### F4 — The Properties window lets one type what can't be changed (owner, 2026-12-14)

The owner: "the Area attribute is NOT readonly, while the circumference attribute is", and then asked for others. All 14 kinds of shape and the 9 object types were
gone through (read):
- **A circle's Area** can be typed, and then sets the radius. It was on purpose (`docs/mercator_PRD.md`, §5.38), but it is the only shape that does so.
- **A drawing's Kind** is "never changed" by its own description (`Drawing.cs:40`), but neither the model nor the server holds it to that. The edit page can turn a
  drawing into a style drawing.
- **Every field, while the drawing can't be edited** (another tab is editing it). The edit is dropped, with a line in the command line. The scale field beside
  them does it right.
- The rest is right: what is calculated is read-only, and what is stored can be typed. Diameter stays, because it is the radius written twice.

### F5 — The messages after a survey upload (#840)

- **Placed points are listed as left out.** A free station is stored twice, first without coordinates. The first record is named as left out, the second one is placed
  (`job-total-station.ts`, the last loop). The issue measured 80 wrong names in 47 jobs.
- **"More than 5 mm off" names the station,** not the known point that is off. `worst()` (`job-network.ts:110`) keeps the distance alone.
- **The base station of a correction network is offered as a point.** Measured on all 246 different jobs, without reading the login itself:

  | Jobs | Login to a correction service | Base stations |
  |---|---|---|
  | 139 | no | none |
  | 104 | yes | only the network's, named `PRS…` |
  | 3 | yes | the network's and another one |

  So "has a login" alone would hide a real base in three jobs, and the name decides which one is the network's. What `PRS` stands for was not found in a public source.
- **A tie between code libraries** goes to the first in the list, and the server lists Pythagoras before Trimble (`CodeLibraryStarters.cs:42`).
- **A `.job` of the older Trimble Survey Controller** is told that it is not a Trimble job, and to export it from Trimble Access. 20 real files get that. So does a `.job` of another
  maker (#837).
- **A code corrected in the Properties window** keeps the point's mark, where the points window takes it away (survey upload PRD D22).

### F6 — The editor and its pages

- **A library upload stops halfway at the drawing quota.** A `.lib` makes one style drawing per group: 19 of the 100 allowed, for a real one. Nothing is counted first
  (`drawing-upload.service.ts:161`).
- **Three quota messages are in English only,** whatever the language: drawings, folders and code libraries.
- **A placed symbol is picked at its insertion point only** (`selection.ts:265`). A click on what one sees selects nothing.
- **14 descriptions have no French or Dutch** (measured), and some of them show our decision numbers: "(D6)".
- **The legal texts:**
  - The terms say Mercator opens "DWG and DXF" only.
  - The privacy policy doesn't name the settings, folders, snapshots, code libraries and error reports that the server keeps.
  - The version is still 1 of 2026-12-03, though the text changed on 12-13 and 12-14.
  - Both texts promise that a new version is "announced in the app". Nothing does that, in Mercator or in Spark.

### F7 — Defects in Spark that Mercator meets

- **#803:** delete-many answers 204 with a body (`DeleteMany.cs:163`, `:168`). The browser reports a protocol error, and the deleted row stays in My drawings.
- **#755:** a page that was left while it was still loading writes its own address back (`spark-object-page.ts:125`: `stale()` doesn't know the page is gone).
- **#825:** four of the five app images still build with Nx's daemon, which can stop halfway. Only Mercator's is fixed. Three of the four are production.
- **#839 and #808:** tests that failed on Mercator's own pull requests, both in run 49251679895 on SQL Server. That points to one cause in the messaging, but nothing says which: the
  tests report neither the stored error nor the messages.
- **#723:** the coverage site's small graphs answer 500 for an account whose commits spell the repository in two ways (`BrowseController.cs:315`).
- **#748** is done: the packages go to npmjs without a token. Only the issue is open.

### F8 — What runs in the browser counts as not covered

- `drawing-viewer.component.ts` has 0 of 2,436 lines covered, `view.worker.ts` 0 of 1,505. The browser tests drive both on every run, but only the server process is measured.
- **Tried 2026-12-14:** one Playwright session can read the coverage of a page **and** of its worker, block by block, with the driver the tests use.
- A trap showed at once: a function of the worker that nothing uses was missing from the answer, so it would count as covered.
- All Mercator browser tests open their pages in one method (`MercatorBrowserTest.NewPageAsync`).
- The test pages under `lab/` are in development builds only, so they should not count.

## 3. Decisions

They are Claude's, from the evidence, unless one says otherwise.

### Heights

- **D1 — The rule** (owner, 2026-12-14, for #842): an end that doesn't move keeps its height, and a new end lies on the line's own slope.
- **D2 — Connect and Extend onto another line take the height of the line clicked last, and Shift keeps each line's own slope** (owner, G5, 2026-12-14), as Pythagoras does.
  - This turns round what the owner had accepted for #842 the same day. Claude had advised that, because in Mercator 0 also means "no height" and would pull many ends down to 0. The next
    line answers that argument, and the test in S1 showed what the old rule does: every connected corner gets two heights.
  - **When the line clicked last has no height there, the other line keeps its own slope.** Pythagoras loses the height then (S1).
  - A double-click closes the corner at one height. Mercator makes no point there: both lines end at the same X, Y and Z. With Shift they end at the same X and Y with two heights.
  - Past the other line's end, its slope is carried on, as the plan does with its direction. Pythagoras does the same (S1).
  - A touch screen has no Shift, so both commands get an option for it, as "Both" is one.
- **D40 — A double-click in Connect brings both lines** (Claude's, 2026-12-14). The owner asked for it in #804 and the prompt promises it, but in the browser it never worked: the last check found it.
  - A mouse's double-click arrives as two clicks and then a marked one. The first click connected A alone, the second took B for the next first object, and the marked one then heard "Pick a different object".
    The unit test handed the command one marked pick, and the browser test typed the option B, so neither saw it. Now both tests do what a mouse does.
  - The marked click on the B of the last connection does that connection again with both. The worker takes the single one back first, so the user has one undo step.
  - It only takes back that very step, by identity. When the first click connected nothing, the double-click does nothing more, so it can never undo another edit.
  - Rejected: waiting after each click to see whether a second one follows (every Connect would feel slow), and connecting B to A afterwards (two undo steps, and with a polyline another crossing could be taken).
- **D3 — One height function, not ten repairs.** `heightsOf(...entities)` answers the height at a place in the plan: along a line its slope, along a 3D polyline that of the segment, for
  an arc or a flat polyline its one height. With more than one entity, the nearest answers. `polylineEntities` asks it for every corner it makes. Rejected: carrying a third coordinate
  through the kernel, because every crossing and offset is a thing of the plan.
- **D4 — A fillet's arc lies at the first line's height where it starts.** An arc has one height, so it can't meet two lines at different ones.
- **D5 — The tools take 3D polylines** (owner, G3):
  - What comes out of one is a 3D polyline again.
  - Join makes one when the lines are at different heights. With an arc among them it refuses, and says why.
  - Their corners can be linked to a point, because G2 needs it, and they can be a parcel (D32).
- **D6 — Lines from a `.pyt` take the heights of their points,** in both formats. One end without a height gets 0, unless S1 shows that Pythagoras does otherwise.
- **D7 — Mercator chooses the kind of polyline** (owner, G3), for one that is drawn and for one from a `.pyt`. Level corners make a flat one at their height, other corners a 3D one, as in
  Pythagoras' export. One with an arc can't be 3D: it stays flat at its first corner's height, and the command line says so. The user only sees "polyline".
- **D8 — "Blocks as points" keeps the block's height** (`import-into.ts:198`), and a Pythagoras group that is not carried over is named in the import's notes.
- **D27 — Every shape shows its height, and it can be typed** (owner, G1).
  - A line has Start height, End height and Slope. The slope is calculated, so it is read-only.
  - An arc, a circle, an ellipse, a text and a symbol have one Height. A 3D polyline has the list of D30.
  - A height of exactly 0 shows as empty, "no height", as a plain point's does today, and there is no slope with it. Only a survey point can tell 0.00 from none.
- **D28 — A corner takes the height of what was clicked, and follows it while it is linked** (owner, G2).
  - On a point or a line's end: its height. On a line between its ends: the height there, along its slope. Pythagoras shows that height under the cursor as well.
  - **Where more than one height lies at the place, a dropdown asks** (owner, G3, G5). It lists every different height once, with the point's number and code where there is one. Escape takes
    the click back. "At the place" is within 0.5 mm: what lies further apart is told apart by zooming in. A crossing of two lines at different heights asks too (Claude's, for the same
    reason: no silent choice). What has no height is not listed.
- **D29 — On an empty place the popover has a Z field,** with the previous corner's height in it (owner, G4). It can be typed over or cleared. `x,y,z` on the command line does the same.
- **D30 — A corner's height is changed at its handle, or in a list of all corners** in the Properties window (owner, G6). What happens to a linked corner is what happens with its X and Y.

- **D33 — What the tools do where D1 to D5 don't say** (Claude's, while building, 2026-12-14):
  - Trim on a selected line keeps the slope of what stays. Overkill counts lines at different heights as different. Join reads 0 as "no height": a line without heights takes those of its
    neighbour, and only two real heights that differ make a 3D polyline.
  - A polyline with an arc whose corners would get different heights keeps one, and the command line says so (`heightFlat`).
  - A 3D polyline that a program drew as a smooth curve is refused by the tools, because its corners don't lie on the curve.
  - Where a polyline crosses itself, the height at the crossing is that of the piece the corner belongs to (`heightsOf`' `beside`).
  - Offset cuts a very sharp corner off at four times the distance (`SHARP_LIMIT`). A hairpin otherwise put a corner kilometres away, at a height far off the line.
  - The option for touch in Connect and Extend (D2) is "Own slopes" (`O`).
- **D34 — Which points of a tool have a height** (Claude's, while building, 2026-12-14):
  - The corners of a line and a polyline, the start and the end of a parallel and a perpendicular, and a survey point.
  - A circle, an arc, an ellipse, a rectangle and a polygon have one height, so their first point asks for it and the others don't.
  - A text, a symbol, a spline, a ray and a construction line get none. A spline has heights in the file, but nothing in Mercator shows or uses them.
  - A survey point doesn't get the height of the point before it: a height is one point's. On another shape it gets that shape's, and the Z can be typed for it too.
  - On a sheet and in a style drawing nothing is measured, so there is no Z.
- **D35 — When a height moves along** (Claude's, while building, 2026-12-14):
  - A corner follows its point in height only when it was at the point's height. One that was given no height, or another one on purpose, keeps what it has. In the plan every corner follows, as before.
  - A survey point that is corrected in the Properties window or in the points window takes its linked corners along, in X, Y and height. Before this, a typed X or Y left them behind. Reason: a
    correction is the case the owner named in G2.
  - A height typed for a line or a corner in the Properties window frees that corner from its point, as a typed X or Y does (G6). The Height of a whole shape frees nothing.
  - A corner that is dragged keeps its own height on an empty place and takes that of the shape it is put on. One without a height takes none, so a flat drawing stays flat.
  - A new corner is linked to the point at the height that was chosen, and not to the one above or below it.
- **D36 — The polyline in the place of the old one.** When one corner of a flat polyline gets another height, it becomes a 3D one under the same handle, so its links, its comment and the planes it
  bounds stay. One that becomes level again stays a 3D polyline: the user sees no difference, and changing it back would gain nothing.
  - The corners of a 3D polyline are records of their own, so a changed polyline can have records that it had not before. They are saved in its cell, with it (`EditSaves.joinOwner`). The browser test
    of the list of corners found this: the save refused a record without a known place, and the drawing stayed "Not saved yet".

### What can't be typed

- **D9 — A circle's Area is read-only** (owner, 2026-12-14). This takes back the exception in `docs/mercator_PRD.md` §5.38. Rejected: making Circumference editable too, as AutoCAD does.
- **D39 — A height of 0 shows as empty** (Claude's, while building D27, 2026-12-14), and an empty field sets 0, because in DXF and DWG a shape has no other way to say "no height". A survey point does: there 0.00
  is a height. The slope is in percent of the plan length, calculated, and empty when an end has no height. The size of a text is now called "Text height", so it can't be taken for its place's height.
- **D10 — A drawing's Kind is read-only in the model,** which the server also holds saves to. New makes a drawing, and New style drawing a style drawing, as today.
- **D11 — While the drawing can't be edited, every field of the Properties window is read-only.**

### Surveys

- **D12 — A record typed in without coordinates is not named as left out when a point of that name was placed.** A measurement without a position stays named.
- **D13 — "Off" names the station, the known point and the distance:** "station → point (61 mm)". For more than 10 cm as well.
- **D14 — The network's base station is not mentioned:** named `PRS…` in a job with a login. Any other base is. The choice in the Import points window stays. Rejected: the login alone (F5's
  table), and the name alone, which a surveyor could use too.
- **D15 — Trimble comes first among the starter libraries.** An own library that fits as well still wins, because the user made it.
- **D16 — A Survey Controller job is named for what it is,** with the way out that works. A `.job` that is no Trimble file gets a text without Trimble's advice.
- **D17 — A code corrected in the Properties window takes the mark away,** as the points window does.

### The editor and its pages

- **D18 — A library that doesn't fit the quota is refused before anything is made,** and the message says how many drawings it needs and how many are free.
- **D19 — Every refusal the user can see comes in their language:** the server sends a code, and the page has the text.
- **D20 — A symbol is picked inside its box, and the kind of shape decides who wins** (owner, G7): points, lines, point symbols and texts, symbols along a line, planes. Within a kind the nearest.
- **D37 — How picking is done** (Claude's, while building D20, 2026-12-14):
  - A symbol with a fixed or a smallest size is picked at the size it has on paper, because that is the size one sees. Its box turns with it.
  - A window takes a symbol by its whole drawn box. A lasso takes it when its box or only its place lies inside, so a corner of the box that sticks out doesn't matter.
  - The packed snaps hold the heights (S7). Of an array of symbols only the first has the height of its place, and the ends of an ellipse have none.
  - The cost: 0.006 ms for a click among 100,000 symbols (the middle of many clicks, measured on Claude's machine).
- **D41 — A plane is picked anywhere inside it, when nothing else lies under the cursor** (Claude's, 2026-12-14, after a browser test failed).
  - Until then only its edge counted, and that edge is most often the lines round it. With the owner's order (D20) those lines always win, so such a plane could not be clicked at all any more. Before D20 a
    click just inside the edge took it, by chance of a tie.
  - The order stays the owner's: at the edge the line goes first, and inside a plane every point, line and symbol goes before the plane.
  - Of planes that lie in each other the smallest is picked. A hole is not inside.
  - **A single tap with a finger doesn't do this.** On an empty place it starts a selection rectangle, and it must keep doing that on a drawing full of planes. A finger held on the plane opens its menu.
  - Pythagoras picks a polygon at its centre point (its manual). Rejected: such a point, because nothing in Mercator shows it; and letting the plane win just inside its edge, because that breaks the owner's order.
- **D42 — The schemas know `$remove`** (Claude's, 2026-12-14). D31 takes the library's menu group out of Mercator's `programUnits.json` with it, as every library's guide says. The server has always read it, but the JSON
  schema called it an error, in an editor too. The schemas of `programUnits.json` and of a model file now allow it, and nothing but the key beside it. Rejected: leaving that one file out of the test.
- **D38 — What a refusal says** (Claude's, while building D19, 2026-12-14). `MercatorRefusal` holds the code, the numbers and an English text for a log. The texts stand once, in the translations: the page reads
  them for what it shows itself, and the server for what Spark shows. For that, Spark's `SparkValidationException` takes a text in every language. A test holds that every code has a text in the three
  languages, with no more places for numbers than the server fills. The refusals a user can't cause (`ops.*`, `raster.*`, `settings.*`) stay English: they mean a defect in our own page.
- **D21 — The legal texts name what is there today,** as version 2. The owner approved the words and the date on 2026-12-14.
  - New in it: folders, code libraries, the settings, snapshots, symbol libraries, what the browser keeps on the device, the notices in the bell, and all that "Download my data" holds.
  - It takes effect on 2026-12-21. The date must not lie before the day the text goes live (D31), so it is a week ahead.
- **D31 — A new version of them is announced in Spark's notification bell** (owner, G8), which Mercator gets with this. One notification per account and version, whoever signs in when.
  - The page asks for it when the app opens with someone signed in, and right after a sign-in. Rejected: on the server at the sign-in, because most people stay signed in.
  - An account made on or after the day the version takes effect read it at sign-up, so it gets none.
  - A marker per account and version is saved together with the notification, and only when there is none yet, so two tabs give one notice. It goes with the account.
  - Only in the bell: no e-mail and no push. The pages for those, which Spark's library adds to the menu, are taken out: Mercator has no push keys, and one kind of notice needs no preferences.
  - Spark's client asked the server for a push key at every start, and the 404 stood as an error in the browser's console. `withNotifications({ push: false })` is new and never asks.
- **D32 — The places that only knew flat polylines take 3D ones.** A boundary that is drawn over measured points is a 3D polyline from now on (D7), and the user only sees "polyline". Three
  things that worked for a flat one would stop working, so they take both kinds:
  - **Parcels.** The table of areas and Divide take a closed 3D polyline as well. Areas are plan areas, as for a flat one. Divide gives 3D polylines: a corner that stays keeps its
    height, and a corner that the dividing line makes lies on the slope of the side it cuts (D1). The links of corners that stay are kept.
  - **Planes that follow their boundary.** A 3D polyline works as a boundary of a plane: the plane follows when a corner moves, and it goes when the polyline is deleted. The plane itself stays
    flat. A flat polyline that becomes a 3D one under the same handle (and back, by undo) stays a boundary. A style change works on it, and it counts as a line.
  - **Lines drawn from field codes.** They take the heights of their points by D28 and D7: all at one height gives a flat one at that height, different heights a 3D one, one with an arc stays
    flat at its first corner's height, and a point without a height counts as 0. A line beside another one takes the heights of the line it follows, corner by corner. A redraw changes the
    line it drew before under the same handle, also from flat to 3D and back, and leaves alone a line that the user changed by hand.

### Spark

- **D22 — Delete-many answers 200 with its envelope,** the one shape every other action has. Rejected: 204 without a body, which would need a second way for the operations.
- **D23 — A page that is gone writes no address** (#755). The browser tests get one helper that reports the address and the router's events when a click doesn't navigate (#755, #769).
- **D24 — #839, #808 and #745 get evidence, not a fix.** The waits report the stored error and the messages, and the one wait without an end gets one. No wait becomes longer.
  - **#808 is fixed after all** (owner, 2026-12-14: "If you can fix that failure in the current pull-request, you can do so, yes"). The new report showed the cause on this pull request's own run: a
    repair of a copy could be older than an edit that was sent before it. What was decided, with the evidence, is D20 in [replication_any_store_PRD.md](replication_any_store_PRD.md). It has no
    connection with #839, which stays open.
- **D25 — #825 and #723 are fixed, and #748 is closed.**

### Coverage

- **D26 — The browser tests measure what runs in the browser** (S3), and report it like the server's coverage. The lab pages, `bench.ts` and `synthetic.ts` don't count. Rejected: unit
  tests for lines that a browser test already runs.

## 4. The grill (the owner, 2026-12-14)

| # | Question | Answer |
|---|---|---|
| G1 | A line's heights are shown nowhere in Mercator: only survey points and flat polylines have a height field. Show them? | **Show and edit, for points and every other shape.** "That's basic functionality that we cannot leave out." A slope is calculated, so read-only. The owner added that the data in the dev and prod databases is not important yet: the model may change freely, and documents that are in the way may be removed. |
| G2 | A line drawn on a survey point: does it take the point's height? | **Yes, and it follows:** while an end is linked to a point, it keeps that point's height, also after the point's height is corrected. This takes the first two items out of §7. It is smaller than §7 said: the snapped points already reach `linkNew` (`nodes.ts:218`) through the worker, whatever the tool. |
| G3 (Q1) | A polyline whose corners have different heights? | **Mercator chooses the kind:** a 3D polyline when the heights differ, a flat one when they are level, and the tools take both. The owner's own idea, for a shape that can have one height only (a polyline with an arc): **a dropdown with all the different heights, and the user picks the right one.** Corrected by the owner right after: the dropdown belongs to the **click**. A click where several points lie on top of each other opens it, and the user picks the point they mean; the corner takes that point's height. Where one point lies, the corner takes its height without a question. Today `snapAmong` silently takes the first of them. Measured 2026-12-14 in 131 drawings with 20,000 points or fewer: 76 of them have points at the same place (within 0.5 mm) with another height, 8,301 of 178,931 points. Nine in ten of those places have two points. Two thirds of them differ by less than 10 cm. |
| G4 | What height does a corner get on an empty place? | **The popover gets a Z field with the previous corner's height in it.** It can be typed over, or cleared for "no height". Claude first advised an empty field, and changed that after S1: Pythagoras fills it in the same way. A height that is calculated (a crossing, a slope) is never asked. Rejected: an empty field and always 0, because a forgotten height then makes the line dive to 0 in the export. |
| G5 | Connect: one height at the corner, or two? | **One, as Pythagoras:** the line clicked last decides, and Shift keeps each line's own slope (D2). The dropdown of G3 therefore lists **every different height at the place**, from survey points and from the ends of lines: with Shift, two ends can lie on top of each other without any point. |
| G6 | How does one change the height of one corner of a polyline? | **Both ways:** on the drawing (click the corner's handle, type Z in the popover), and in a list of all corners in the Properties window, where a chosen row marks its corner. The owner left the details to Claude. **A linked corner's height follows the rules its X and Y have today:** with the handle, the shared node changes, so the survey point and every line on it go along, and Alt frees the corner first; typed in Properties, the corner is freed from its point (`moveSharedNodes` and `detachMoved` in `view.worker.ts`). |
| G7 (Q2) | Where can one click to select a symbol? | **Anywhere inside its box, and the kind of shape decides who wins.** The owner's order: insertion points and other points, lines, point symbols, line symbols, planes. Within one kind the nearest wins. Today only the distance counts (`pickEntityAmong`). Claude fills in the rest: a text comes with the point symbols, a symbol that a line style draws selects its line, and a plane is picked at its edge, as today. |
| G8 (Q3) | How do we tell people that the terms have changed? | **With Spark's notification bell, which Mercator gets now:** "it's already a built feature". Every account gets one notification per version, with a link to the text. Claude had advised a bar after signing in. Rejected: the bar, because it would be a second way beside the bell, and taking the promise out of the texts. |
| G9 (Q4) | Six Spark issues are larger than a nit: #726, #742, #734, #774, #772 and #297. In or out? | **Out, and later:** "First work on the mercator leftovers, and have it merged first." Nothing here depends on them. They get a pull request of their own afterwards. |

## 5. Spikes

- [ ] **S1 — Pythagoras, about a quarter of an hour** (needs the owner's PC and key). With drawings of known coordinates. **The first three are still open** (2026-12-14), so D5, D6 and D7 rest on
  less than a test. A line's heights are those of the two points the file names for its ends, and drawings beside an export of the same name have about as many sloped lines there (F2). That fits, but it doesn't
  prove that Pythagoras writes the same heights, or what it does with a height at one end only.
  - the DXF export of a sloped line, a level line at 5 m and a line with a height at one end, with "Objecten in 2D" on and off (D6);
  - the export of a sloped polyline (D7);
  - joining two lines of different slopes (D5).
  - [x] **Verbind on two lines with four different heights** (2026-12-14, the owner's question in the grill). Line A runs from height 100 to 102 and is at 103 where they
    meet. Line B runs from 50 to 55 and is at 48.5 there. Both end before that place. Read back from the saved `.pyt`:

    | What was clicked | Height at the corner |
    |---|---|
    | A, then double-click B | one point, 48.5: **B's** slope, carried on past its end |
    | B, then double-click A | one point, 103: A's |
    | A, then Shift and double-click B, and the other way round | **two points at the same place:** A ends at 103, B at 48.5 |
    | A, then a single click on B | A ends at 48.5, B stays as it was |
    | A has no heights; A, then double-click B | one point, 48.5 |
    | A has no heights; B, then double-click A | one point without a height, so B loses its slope |

    So the height of a crossing is always calculated, never asked, and the line clicked last decides. Shift is one way in which points come to lie on top of each other (G3).
  - [x] **Drawing a line in Pythagoras** (same day). After a click on an empty place it asks for X, Y and Z, and Z already holds the height of the line's start (100.000). Accepted, the new
    end has that height. This is with "Puntbevestiging" on, its switch for that question; with it off was not tried. A click on two points at the same place takes one of them without asking.
- [x] **S2 — 3D polylines in the kernel** (code, 2026-12-14): do Trim, Connect, Offset and Join give the right corners through D3's function? What does a spline-fitted one do? **Gate:** if one tool needs more than
  that function, it keeps refusing 3D polylines, and the message says so.
  - **Yes, every tool does,** so none keeps refusing them. Two things came up: Offset needed a limit for very sharp corners, and a line that crosses itself needed to say which piece is meant (D33). Spline-fitted ones
    are refused. Tests: `heights.test.ts`, `more-modify.test.ts`, `modify-commands.test.ts`.
- [x] **S3 — Coverage from the browser** (2026-12-14):
  - the production bundle with source maps beside it, not served: **yes**;
  - a function that is never called must count as not covered (F8's trap): **yes** (`tools/browser-coverage.test.mjs`). Seven tests gave 34.5 % of 60,796 lines, with 1,102 of the 2,307 lines of `view.worker.ts`;
  - the extra time of one test class. **Gate:** at most 10 % longer, else it runs in one E2E job only.
    - **The gate was missed, so one job measures** (`E2E 2/2`, half of Mercator's browser classes). Seven tests took 57.9 s without and 66.0 s with it (+13.9 %), and in a second pair 59.9 and 69.5 s (+16.0 %).
    - Reading the workers every 5 s instead of every second was tried in that second pair. It didn't help, so the cost is per test and not per reading, and the interval stayed at a second.
    - The report is therefore too low: what only the other job's tests run counts as not covered.
- [x] **S7 — The heights at a place** (D28): the snaps on the page know only X and Y, and the worker has the shapes (`entitiesAt`). Can it answer between the click and the dropdown? **Gate:** within 100 ms
  in the largest test drawing, else the packed snaps carry the heights.
  - **The packed snaps carry them** (Claude, 2026-12-14), without measuring the worker. The Z box shows the height under the cursor while it moves, which is many questions a second, and a worker that is loading or
    saving answers late. A drawing without heights pays nothing: a line packs to the same 7 numbers as before, which a test holds (`cell-heights.test.ts`).
- [x] **S4 — Which base station is the network's** (2026-12-14): F5's table. It changed the plan: one investigator advised the login alone.
- [x] **S5 — Can a test read a worker's coverage** (2026-12-14): yes (F8).
- [x] **S6 — What announces a new version of the legal texts** (2026-12-14): nothing.

## 6. Plan

All code and tests first, then build and test once. The pull request's checks are the sweep.

- [x] **M1 — Heights in the tools** (D1, D3, D4). `heightsOf` in `kernel-edits.ts`, used by `polylineEntities`, Chamfer, Fillet, DIVIDE, MEASURE and Overkill.
  - Tests: every tool on the line (0, 0, 100) to (10, 0, 105), with the numbers of #842's table.
- [x] **M2 — 3D polylines in the tools** (D5, D7; after S2). `entityPolyline`, `polylineEntity`, `vertexSlots`, Join's message.
- [x] **M3 — Connect and Extend onto another line** (D2). The height of the line clicked last, Shift, the option for touch, the prompts in three languages. Extend's operation gets the boundary's heights as
  data, because it goes to the worker. Tests: the table of S1.
- [x] **M4 — Heights shown and typed** (D27, D30). The rows per shape, the list of corners, Z at a handle, the model through the synchronizer.
- [x] **M5 — Heights while drawing** (D28, D29; after S7). `linkNew` and `moveNode` carry the height, the dropdown at the click, the popover's Z field.
  - A browser test: draw over a point, over two points at one place (pick the second), and on an empty place; then correct the point's height and see the line follow.
- [x] **M6 — Heights from a `.pyt`** (D6, D7, D8). Both readers keep the numbers of a line's points, and the document fills in the heights once everything is read.
  - Tests with synthetic files: a line before its points, a point without a height, a level and a sloped polyline.
  - On real files, counts only. The plan said all of them; **132 of the 1,620 different drawings were read** (every tenth, until a time limit), 106 of them in the old format:
    - Of 117,216 lines, 37,755 are sloped now and 19,900 are level above 0. Before, every one of them was at 0. No line moved in the plan, and none is missing.
    - Of 17,188 polylines, 4,699 became 3D ones and 2,144 are flat above 0. All corners are in the same place in the plan.
- [x] **M7 — What can't be typed** (D9, D10, D11). `properties.ts`, the two models through the synchronizer, the panel's input. `docs/mercator_PRD.md` §5.38 changes with it.
- [x] **M8 — Surveys** (D12–D17).
  - The builder's sample job gets a free station that is stored twice.
  - On the 246 real jobs: the same 33,739 points. The messages name 79 stations fewer that had been placed after all; 4 are left, in one job.
- [x] **M9 — The editor and its pages** (D18–D21, D31). The count before a library upload, the quota texts, picking by box and kind, the 14 descriptions without our numbers in them, the legal texts, the bell.
- [x] **M10 — Spark** (D22–D25). A delete-many test that reads the answer through a compressed response. A page that is destroyed while it loads. The messages in the failing tests' reports. `NX_DAEMON=false` in
  four images, with one test over all of them.
- [x] **M11 — Coverage from the browser** (D26; after S3). In one E2E job.
- [x] **M12 — Documents and the last check** (2026-12-14).
  - The route snapshot of Mercator moved; no golden did.
  - By hand in the browser, on a drawing with known numbers and on copies of a real one:
    - An old `.pyt` opens with its heights. Typing an end height of 9.34 beside 8.34 over 20.04 m gave a slope of 4.99 %, and undo took it back.
    - Connect gave S1's table: 48.5 at the corner for both lines, and 103 and 48.5 with Shift. Trim ended a line with a slope of 20 % at 12.
    - A symbol is picked by its turned box, a line and a small symbol inside it go first, and a window takes the symbols without the line that sticks out.
    - When another tab takes the drawing over, nothing in the open Properties window can be typed any more.
    - Delete in My drawings answers 200, and the row goes without a reload. The bell leads to the terms.
    - Not by hand: the survey upload, because the dev server had lost its worker file after a rebuild. `MercatorSurveyingTests` does it on the production bundle. A line over points at one place is in
      `MercatorHeightsTests`.

**Order:** M1 to M6 in this order. M6 must not go out without M1: it would give two thirds of the imported lines a height that the tools then destroy. M7 to M11 stand on their own, so agents can
build them side by side.

## 7. Not in this pull request

**Filed as its own issue:**
- **#843: the text files of older Trimble controllers** (`.dc`, SDR33). D29 of the surveying PRD waited for a real file, and 15 have turned up. For most Survey Controller jobs this is the easier way in than #837.
- **#844: the pattern of a Pythagoras plane** is filled evenly, and its groups are not carried over.

**Open issues that stay open:**
- #837: the Survey Controller's own `.job` is built differently, and 19 files are little to learn it from.
- #834 (AutoCAD blocks as symbols): its own project. The conversion and the window to choose in don't exist, and it needs a few real block libraries.
- #733 (DXF tables): none of 99 sampled drawings has a table.
- #815, #762, and G9's six, which get a pull request of their own.

**Dropped, with the reason:**
- A hatch whose boundary is edited in a part of the drawing that isn't loaded: one in four hatches could meet it, and it needs a change of the stored format.
- Import of a file several times larger than the worker's memory: no such file is known.
- Writing `.shx` files; labels that follow their object (Pythagoras' own export doesn't keep that either); the parts of a `.lib` that change nothing one sees.

**For the owner, outside the code:** anyone can sign up, and each account may store 500 MB, without a limit on the total. `docs/mercator_PRD.md` still has that open.

## 8. Risks

- **A drawing that was imported before keeps its flat lines.** The file has the heights, so importing it again gives them. There is no migration: the drawing doesn't say which lines came from where, and the
  owner doesn't need the data that is there now (G1).
- **A height that was filled in looks measured** (D29). Pythagoras has the same, but asks to confirm each point; Mercator places a corner at the click.
  Since #937 it asks too, with point confirmation on (`docs/mercator_point_confirmation_PRD.md`).
- **The wrong order of clicks in Connect gives the corner the less accurate height** (D2). Shift and Undo are the way out.
- **A 3D polyline has no arcs.** Join and Fillet with one must refuse rather than flatten (D5).
- **Coverage from the browser can look better than it is** (F8's trap). S3 decides that before anything is reported.
- **D22 changes what every Spark app's delete-many answers.** The client package reads the status, so it is checked too.

## 9. Log

- 2026-12-14: #841 merged, branch made from master. Five investigators and the main session; S4, S5 and S6 done. This file written.
- 2026-12-14, later: the owner asked to be grilled (§4). Heights became the largest part: shown and typed for every shape, taken from what is clicked, and one height at a connected corner. Two
  answers rest on tests in Pythagoras that day (S1). Three of Claude's own proposals were turned round: the default in Connect, the empty Z field, and the bar instead of the bell.
- 2026-12-14, evening: M1 to M12 built, partly by agents. S3 missed its gate, so one browser job measures instead of two. The last checks found five defects that no unit test had seen:
  - a polyline that got heights through the list of corners could not be saved (D36);
  - a double-click in Connect never brought the second line (D40);
  - the test project of Spark did not compile, so a green run had used an old build;
  - the height field in the list of corners had no form control, so a wrong height got no red border;
  - the console error of the push key (D31).
- The same day, after that: three more. A plane between lines could not be clicked any more (D41), the schema refused Mercator's menu file (D42), and Mercator's deploy didn't watch the notifications libraries.
